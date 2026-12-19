import type { TLSSocket } from 'node:tls'
import type { Socket } from 'socket.io'
import { z } from 'zod'
import {
  HOST_PLAYER_INTENTS,
  IntentSchemas,
  LOBBY_ERROR_MESSAGES,
  type HostPlayerIntent,
  type LobbyConnectErrorData,
  type LobbyErrorCode
} from '../../../shared/lobby/contract.ts'
import { normalizeLobbyCode } from '../../../shared/lobby/code.ts'
import type { ClientToServerEvents, IntentAck, ServerToClientEvents } from '../../../shared/realtime/contract.ts'
import { HOST_SESSION_COOKIE, PLAYER_SESSION_COOKIE, readCookie } from '../lobby/cookies.ts'
import { LobbyError, isLobbyError } from '../lobby/errors.ts'
import { boardUrl, joinUrl, type PublicUrlSource } from '../lobby/public-url.ts'
import type { LobbyRuntime } from '../lobby/runtime.ts'
import type { LobbyState } from '../lobby/service.ts'
import { toBoardSnapshot, toHostSnapshot, toPlayerSnapshot } from '../lobby/snapshots.ts'
import { HOST_GAME_INTENTS, HostGameIntentSchemas, type HostGameIntent } from '../../../shared/game/intents.ts'
import { PLAYER_ACTIONS, PlayerIntentSchemas, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import { toBoardGameSnapshot, toHostGameSnapshot, toPlayerGameSnapshot } from '../game/snapshots.ts'
import type { GameStateRecord } from '../game/state.ts'
import type { HostCatalog, UndoView } from '../../../shared/game/contract.ts'
import type { Logger } from '../logger.ts'
import type { RealtimeServer } from './transport.ts'
import { createRevealTimers, type RevealTimers } from './reveal-timers.ts'
import { createDeadlineTimers, type DeadlineTimers } from './deadline-timers.ts'
import type { RevealRequest } from '../../../shared/game/reveal.ts'

/**
 * Lobby realtime.
 *
 * Handshake middlewares (run for polling and WebSocket alike):
 * origin validation -> per-IP connection rate limit -> session/role/game
 * resolution. Host and Player identities come only from HttpOnly session
 * cookies; the Board subscribes read-only with the public lobby code; a
 * client without `auth.view` is a transport-only connection (system events).
 *
 * Intents follow: authenticate (socket identity) -> authorize (role, game) ->
 * rate limit -> validate (Zod) -> requestId dedupe -> revision check +
 * transaction (service) -> role-specific snapshot fan-out.
 *
 * Snapshots: `lobby:snapshot` while the game is in `lobby`; once it is
 * `playing` the Board, the Host and the Player
 * receive `game:snapshot`. Host control-plane intents
 * and Player game requests (boundary, Classic engine) follow
 * the same pipeline as the player-management intents.
 */

type LobbySocketData =
  | { role: 'anonymous' }
  | { role: 'board'; gameId: string; baseUrl: string; baseSource: PublicUrlSource }
  | { role: 'host'; gameId: string; sessionId: string; baseUrl: string; baseSource: PublicUrlSource }
  | { role: 'player'; gameId: string; sessionId: string; playerId: string }

type LobbySocket = Socket<ClientToServerEvents, ServerToClientEvents>

const HandshakeAuthSchema = z.discriminatedUnion('view', [
  z.object({ view: z.literal('board'), code: z.string().max(32) }),
  z.object({ view: z.literal('host') }),
  z.object({ view: z.literal('player') })
])

/** Delay before closing an eliminated player's sockets, so the final snapshot is delivered. */
const ELIMINATION_DISCONNECT_DELAY_MS = 250

const dataOf = (socket: LobbySocket): LobbySocketData => socket.data as LobbySocketData

function connectError(code: LobbyErrorCode): Error {
  const error = new Error(code) as Error & { data?: LobbyConnectErrorData }
  error.data = { code }
  return error
}

function failure(code: LobbyErrorCode, revision: number, message?: string): IntentAck {
  return { ok: false, code, message: message ?? LOBBY_ERROR_MESSAGES[code], revision }
}

function requestProtocol(socket: LobbySocket): 'http' | 'https' {
  return (socket.request.socket as Partial<TLSSocket>).encrypted ? 'https' : 'http'
}

export type LobbyRealtime = {
  /** Sends every connected socket of the game its role-specific snapshot (and re-arms its server turn deadline). */
  broadcast(gameId: string): void
  /** Sends fresh snapshots to every game with connected clients (content editor change: the Host catalog summary). */
  broadcastAll(): void
  /** Stops the server-side deadline timers (shutdown). */
  close(): void
}

export function registerLobbyRealtime(io: RealtimeServer, deps: { lobby: LobbyRuntime; logger: Logger }): LobbyRealtime {
  const { lobby } = deps
  const { service, limiter, presence } = lobby
  const log = deps.logger.child('lobby')
  let closing = false

  io.use((socket, next) => {
    const { origin, host } = socket.handshake.headers
    if (!lobby.originPolicy.isAllowed(origin, host)) {
      log.warn('realtime handshake rejected: origin not allowed')
      return next(connectError('FORBIDDEN_ORIGIN'))
    }
    if (!limiter.consume('socket:connect', socket.handshake.address)) return next(connectError('RATE_LIMITED'))
    next()
  })

  io.use((socket, next) => {
    const raw = socket.handshake.auth as Record<string, unknown> | undefined
    if (!raw || raw.view === undefined) {
      socket.data = { role: 'anonymous' } satisfies LobbySocketData
      return next()
    }
    const auth = HandshakeAuthSchema.safeParse(raw)
    if (!auth.success) return next(connectError('INVALID_PAYLOAD'))
    const cookies = socket.handshake.headers.cookie
    try {
      if (auth.data.view === 'board') {
        if (!normalizeLobbyCode(auth.data.code)) return next(connectError('INVALID_CODE'))
        const game = service.findOpenGameByCode(auth.data.code)
        const base = lobby.resolveBaseUrl(socket.handshake.headers.host, requestProtocol(socket))
        socket.data = { role: 'board', gameId: game.id, baseUrl: base.baseUrl, baseSource: base.source } satisfies LobbySocketData
        return next()
      }
      if (auth.data.view === 'host') {
        const session = service.resolveHostSession(readCookie(cookies, HOST_SESSION_COOKIE))
        if (!session) return next(connectError('UNAUTHORIZED'))
        const base = lobby.resolveBaseUrl(socket.handshake.headers.host, requestProtocol(socket))
        socket.data = {
          role: 'host',
          gameId: session.gameId,
          sessionId: session.sessionId,
          baseUrl: base.baseUrl,
          baseSource: base.source
        } satisfies LobbySocketData
        return next()
      }
      const session = service.resolvePlayerSession(readCookie(cookies, PLAYER_SESSION_COOKIE))
      if (!session) return next(connectError('UNAUTHORIZED'))
      // An eliminated player never comes back as an active participant by reconnecting.
      if (session.status === 'eliminated') return next(connectError('PLAYER_ELIMINATED'))
      socket.data = { role: 'player', gameId: session.gameId, sessionId: session.sessionId, playerId: session.playerId } satisfies LobbySocketData
      return next()
    } catch (error) {
      if (isLobbyError(error)) return next(connectError(error.code))
      log.error('realtime handshake failed', { error })
      return next(connectError('INTERNAL_ERROR'))
    }
  })

  /**
   * Lobby roster plus, for Boards of a `playing` game, the in-game read model
   * (loaded at most once per fan-out, only when a Board needs it). A failure
   * there is contained: the Board gets no snapshot, Host and Player keep
   * receiving theirs.
   */
  type LoadedState = {
    lobby: LobbyState
    game(): GameStateRecord | null
    /** Host view: falls back to a tolerant read so a broken round never locks the Host out. */
    hostState(): { state: GameStateRecord; roundUnavailable: boolean } | null
    host(): { catalog: HostCatalog; undo: UndoView }
  }

  // Check again at delivery and execution, including packets already queued.
  // Defer disconnect so presence updates cannot recursively modify this fan-out.
  const revoked = new WeakSet<LobbySocket>()
  function expired(socket: LobbySocket): boolean {
    const data = dataOf(socket)
    if (revoked.has(socket)) return true
    if (data.role !== 'host' && data.role !== 'player') return false
    if (service.sessionLive(data.role, data.sessionId)) return false
    revoked.add(socket)
    socket.emit('session:revoked')
    setImmediate(() => socket.disconnect(true))
    return true
  }

  const emitSnapshot = (socket: LobbySocket, loaded: LoadedState): void => {
    const data = dataOf(socket)
    if (expired(socket)) return
    const state = loaded.lobby
    if (data.role === 'host' && state.game.status === 'playing' && lobby.director.active(data.gameId)) {
      const game = loaded.game()
      if (game?.round) socket.emit('game:automatic', lobby.director.view(game))
      return
    }
    if (data.role !== 'anonymous' && state.game.status === 'playing' && lobby.controls.paused(data.gameId)) {
      const revision = state.game.revision
      socket.emit('game:paused', data.role === 'host' ? {
        status: 'paused', view: 'host', gameId: data.gameId, revision, code: state.game.code,
        players: state.players.map(({ id, username, status }) => ({ id, username, status }))
      } : { status: 'paused', view: data.role, revision })
      return
    }
    if (state.game.status === 'finished') {
      if (data.role === 'anonymous') return
      const me = data.role === 'player' ? state.players.find(p => p.id === data.playerId) : null
      socket.emit('game:final', service.finalResult(state.game, data.role, me?.username ?? null))
      return
    }
    switch (data.role) {
      case 'board': {
        if (state.game.status === 'playing') {
          const game = loaded.game()
          if (game) {
            const snapshot = toBoardGameSnapshot(game, { hostConnected: presence.isHostConnected(state.game.id), nowMs: lobby.now() })
            if (lobby.director.active(data.gameId)) snapshot.automatic = true
            socket.emit('game:snapshot', snapshot)
          }
          break
        }
        socket.emit(
          'lobby:snapshot',
          toBoardSnapshot(state, { joinUrl: joinUrl(data.baseUrl, state.game.code), hostConnected: presence.isHostConnected(state.game.id) })
        )
        break
      }
      case 'host': {
        const hostState = loaded.hostState()
        if (!hostState) break
        const game = hostState.state
        const links = {
          joinUrl: joinUrl(data.baseUrl, state.game.code),
          joinUrlSource: data.baseSource,
          boardUrl: boardUrl(data.baseUrl, state.game.code)
        }
        const host = loaded.host()
        if (state.game.status === 'playing') {
          const snapshot = toHostGameSnapshot(game, {
              ...links,
              nowMs: lobby.now(),
              catalog: host.catalog,
              undo: host.undo,
              hintUsage: lobby.host.hintUsage(state.game.id, game.round?.phraseId ?? null),
              roundUnavailable: hostState.roundUnavailable
            })
          if (snapshot.round?.status === 'ended') {
            snapshot.admissions = { open: lobby.controls.admissionsOpen(data.gameId), reserved: service.reserved(data.gameId) }
          }
          socket.emit('game:snapshot', snapshot)
          break
        }
        socket.emit(
          'lobby:snapshot',
          { lanAddresses: lobby.lanAddresses(), ...toHostSnapshot(state, {
            ...links,
            settings: { vowelCost: game.game.vowelCost, showHints: game.game.showHints },
            catalog: host.catalog,
            undo: host.undo
          }) }
        )
        break
      }
      case 'player': {
        if (state.game.status === 'playing') {
          // Tolerant read: an unreadable round never blanks the Player screen (it shows no round).
          const playing = loaded.hostState()
          const snapshot = playing ? toPlayerGameSnapshot(playing.state, data.playerId, { nowMs: lobby.now() }) : null
          if (snapshot) {
            if (lobby.director.active(data.gameId)) snapshot.automatic = true
            socket.emit('game:snapshot', snapshot)
            break
          }
        }
        // Lobby, or an eliminated player (final lobby snapshot, then the socket is closed).
        const snapshot = toPlayerSnapshot(state, data.playerId)
        if (snapshot) socket.emit('lobby:snapshot', snapshot)
        break
      }
      case 'anonymous':
        break
    }
  }

  // Last revision seen per game: answers flood refusals without a database read.
  const knownRevision = new Map<string, number>()

  const loadGame = (gameId: string): GameStateRecord | null => {
    try {
      return lobby.game.load(gameId)
    } catch (error) {
      if (!isLobbyError(error)) log.error('cannot load game state', { error })
      return null
    }
  }

  const loadState = (gameId: string): LoadedState | null => {
    let state: LobbyState
    try {
      state = service.loadLobby(gameId)
    } catch (error) {
      if (!isLobbyError(error)) log.error('cannot load lobby state', { error })
      return null
    }
    knownRevision.set(gameId, state.game.revision)
    let game: GameStateRecord | null | undefined
    let host: { catalog: HostCatalog; undo: UndoView } | undefined
    return {
      lobby: state,
      game: () => {
        if (game === undefined) game = loadGame(gameId)
        return game
      },
      hostState: () => {
        const strict = game === undefined ? (game = loadGame(gameId)) : game
        if (strict) return { state: strict, roundUnavailable: false }
        try {
          return lobby.game.loadTolerant(gameId)
        } catch (error) {
          if (!isLobbyError(error)) log.error('cannot load game state for the Host', { error })
          return null
        }
      },
      host: () => (host ??= { catalog: lobby.host.catalogView(gameId), undo: lobby.host.undoView(gameId) })
    }
  }

  let timers: RevealTimers | null = null
  let modeTimers: DeadlineTimers[] = []

  const broadcast = (gameId: string): void => {
    // Every mutation ends with a broadcast: the running Reveal Rounds turn, flash window or Timed clock (if any) gets its deadline timer.
    timers?.sync(gameId)
    for (const deadlines of modeTimers) deadlines.sync(gameId)
    const room = io.sockets.adapter.rooms.get(`game:${gameId}`)
    if (!room || room.size === 0) return
    const state = loadState(gameId)
    if (!state) return
    for (const socketId of room) {
      const socket = io.sockets.sockets.get(socketId)
      if (socket) emitSnapshot(socket, state)
    }
  }

  const currentRevision = (gameId: string | undefined): number => (gameId ? (loadState(gameId)?.lobby.game.revision ?? 0) : 0)

  const handleHostIntent = (socket: LobbySocket, action: HostPlayerIntent) => (raw: unknown, ack: unknown) => {
    if (typeof ack !== 'function') return
    const reply = ack as (response: IntentAck) => void
    if (expired(socket)) return reply(failure('UNAUTHORIZED', 0))
    const data = dataOf(socket)
    // Authorization comes from the socket identity, never from the payload.
    if (data.role !== 'host') {
      return reply(failure('FORBIDDEN', currentRevision(data.role === 'anonymous' ? undefined : data.gameId)))
    }
    if (!limiter.consume('socket:host-intent', data.sessionId)) return reply(failure('RATE_LIMITED', currentRevision(data.gameId)))
    const parsed = IntentSchemas[action].safeParse(raw)
    if (!parsed.success) return reply(failure('INVALID_PAYLOAD', currentRevision(data.gameId)))
    const intent = parsed.data
    if (intent.gameId !== data.gameId) return reply(failure('FORBIDDEN', currentRevision(data.gameId)))

    const result = lobby.dedupe.run(`host:${data.sessionId}:${action}`, intent.requestId, (): IntentAck => {
      try {
        if (lobby.controls.paused(data.gameId)) throw new LobbyError('INVALID_STATE', 'Partita in pausa.')
        if (lobby.director.active(data.gameId)) throw new LobbyError('FORBIDDEN')
        const revision = service.applyHostAction(data.gameId, intent.expectedRevision, action, intent.payload)
        broadcast(data.gameId)
        if (action === 'player:eliminate') {
          const playerRoom = `player:${intent.payload.playerId}`
          setTimeout(() => io.in(playerRoom).disconnectSockets(true), ELIMINATION_DISCONNECT_DELAY_MS).unref()
        }
        return { ok: true, revision }
      } catch (error) {
        if (isLobbyError(error)) return failure(error.code, currentRevision(data.gameId), error.message)
        log.error('host intent failed', { action, error })
        return failure('INTERNAL_ERROR', currentRevision(data.gameId))
      }
    })
    reply(result)
  }

  /** Host control-plane intents: same authorization, rate limit, validation, dedupe and revision pipeline. */
  const applyGameIntent = (gameId: string, sessionId: string, action: HostGameIntent, intent: { expectedRevision: number; payload: unknown }): number => {
    const { host } = lobby
    const revision = intent.expectedRevision
    switch (action) {
      case 'game:auto-start':
        return lobby.director.start(gameId, revision, intent.payload as import('../../../shared/game/intents.ts').AutoConfig)
      case 'player:move': {
        const { playerId, direction } = intent.payload as { playerId: string; direction: 'up' | 'down' }
        return service.movePlayer(gameId, revision, playerId, direction)
      }
      case 'game:save':
        return lobby.director.save(gameId, revision)
      case 'game:admissions':
        return lobby.controls.admissions(gameId, revision, (intent.payload as { open: boolean }).open)
      case 'game:pause':
      case 'game:resume':
        return lobby.director.active(gameId)
          ? lobby.director.pause(gameId, revision, action === 'game:pause')
          : lobby.controls.pause(gameId, revision, action === 'game:pause')
      case 'game:end':
        return service.endGame(gameId, revision)
      case 'game:next':
        return service.nextGame(gameId, revision, sessionId, (intent.payload as { rematch: boolean }).rematch)
      case 'game:start':
        return host.startGame(gameId, revision, intent.payload as never)
      case 'round:start':
        return host.startNextRound(gameId, revision, intent.payload as never)
      case 'round:end':
        return host.endRound(gameId, revision)
      case 'turn:advance':
        return host.advanceTurn(gameId, revision)
      case 'hint:toggle':
        return host.toggleHints(gameId, revision, (intent.payload as { enabled: boolean }).enabled)
      case 'hint:select': {
        const payload = intent.payload as { hintId: string | null; confirmReuse?: boolean }
        return host.selectHint(gameId, revision, payload.hintId, payload.confirmReuse === true)
      }
      case 'hint:next':
        return host.nextHint(gameId, revision)
      case 'hint:random':
        return host.randomHint(gameId, revision, (intent.payload as { allowReuse: boolean }).allowReuse)
      case 'vowel:set-cost':
        return host.setVowelCost(gameId, revision, (intent.payload as { cost: number }).cost)
      case 'score:adjust': {
        const payload = intent.payload as { playerId: string; score: number; roundScore: number }
        return host.adjustScore(gameId, revision, payload.playerId, payload.score, payload.roundScore)
      }
      case 'action:undo':
        return host.undo(gameId, revision)
      case 'solution:judge':
        return lobby.judge(gameId, revision, (intent.payload as { verdict: 'correct' | 'wrong' }).verdict)
      case 'joker:confirm':
        return lobby.engine.confirmJoker(gameId, revision, (intent.payload as { tile: number }).tile)
      case 'reveal:letter':
        return lobby.reveal.reveal(gameId, revision, intent.payload as RevealRequest)
      case 'reveal:cycle-start':
        return lobby.reveal.startCycle(gameId, revision, (intent.payload as { seconds: number }).seconds)
      case 'reveal:cycle-end':
        return lobby.reveal.endCycle(gameId, revision)
      case 'flash:show':
        return lobby.flash.show(gameId, revision)
      case 'timed:start':
        return lobby.timed.start(gameId, revision)
      case 'timed:skip':
        return lobby.timed.skip(gameId, revision)
    }
  }

  const handleGameIntent = (socket: LobbySocket, action: HostGameIntent) => (raw: unknown, ack: unknown) => {
    if (typeof ack !== 'function') return
    const reply = ack as (response: IntentAck) => void
    if (expired(socket)) return reply(failure('UNAUTHORIZED', 0))
    const data = dataOf(socket)
    if (data.role !== 'host') {
      return reply(failure('FORBIDDEN', currentRevision(data.role === 'anonymous' ? undefined : data.gameId)))
    }
    if (!limiter.consume('socket:host-intent', data.sessionId)) return reply(failure('RATE_LIMITED', currentRevision(data.gameId)))
    const parsed = HostGameIntentSchemas[action].safeParse(raw)
    if (!parsed.success) return reply(failure('INVALID_PAYLOAD', currentRevision(data.gameId)))
    const intent = parsed.data
    if (intent.gameId !== data.gameId) return reply(failure('FORBIDDEN', currentRevision(data.gameId)))

    const result = lobby.dedupe.run(`host:${data.sessionId}:${action}`, intent.requestId, (): IntentAck => {
      try {
        if (lobby.director.active(data.gameId) && !['game:pause','game:resume','game:save','game:end','round:end','turn:advance'].includes(action)) throw new LobbyError('FORBIDDEN')
        if (action !== 'game:resume' && action !== 'game:save' && lobby.controls.paused(data.gameId)) throw new LobbyError('INVALID_STATE', 'Partita in pausa.')
        const revision = applyGameIntent(data.gameId, data.sessionId, action, intent)
        broadcast(data.gameId)
        return { ok: true, revision }
      } catch (error) {
        if (isLobbyError(error)) return failure(error.code, currentRevision(data.gameId), error.message)
        log.error('host game intent failed', { action, error })
        return failure('INTERNAL_ERROR', currentRevision(data.gameId))
      }
    })
    reply(result)
  }

  /** Player game requests: Player sessions only, then the server-side action boundary. */
  const handlePlayerIntent = (socket: LobbySocket, action: PlayerAction) => (raw: unknown, ack: unknown) => {
    if (typeof ack !== 'function') return
    const reply = ack as (response: IntentAck) => void
    if (expired(socket)) return reply(failure('UNAUTHORIZED', 0))
    const data = dataOf(socket)
    if (data.role !== 'player') {
      return reply(failure('FORBIDDEN', currentRevision(data.role === 'anonymous' ? undefined : data.gameId)))
    }
    if (!limiter.consume('socket:player-intent', data.sessionId)) return reply(failure('RATE_LIMITED', currentRevision(data.gameId)))
    const parsed = PlayerIntentSchemas[action].safeParse(raw)
    if (!parsed.success) return reply(failure('INVALID_PAYLOAD', currentRevision(data.gameId)))
    const intent = parsed.data
    if (intent.gameId !== data.gameId) return reply(failure('FORBIDDEN', currentRevision(data.gameId)))

    const result = lobby.dedupe.run(`player:${data.sessionId}:${action}`, intent.requestId, (): IntentAck => {
      try {
        // The acting player is the socket's session player, never a payload field.
        if (lobby.controls.paused(data.gameId)) throw new LobbyError('INVALID_STATE', 'Partita in pausa.')
        const answer = (intent.payload as { answer?: string }).answer
        const typed = action === 'solution:attempt' && lobby.director.active(data.gameId)
        if (typed !== (answer !== undefined)) throw new LobbyError('INVALID_PAYLOAD')
        const revision = typed
          ? lobby.director.answer(data.gameId, data.playerId, intent.expectedRevision, answer!)
          : lobby.player.request(data.gameId, data.playerId, intent.expectedRevision, action, intent.payload as PlayerActionPayload)
        broadcast(data.gameId)
        return { ok: true, revision }
      } catch (error) {
        if (isLobbyError(error)) return failure(error.code, currentRevision(data.gameId), error.message)
        log.error('player intent failed', { action, error })
        return failure('INTERNAL_ERROR', currentRevision(data.gameId))
      }
    })
    reply(result)
  }

  io.on('connection', (socket) => {
    const data = dataOf(socket)

    // Event flood guard for every client event (per session; per socket for Board and transport-only clients).
    const eventKey = data.role === 'host' || data.role === 'player' ? `session:${data.sessionId}` : `socket:${socket.id}`
    socket.use((packet, next) => {
      if (limiter.consume('socket:event', eventKey)) return next()
      const ack = packet[packet.length - 1]
      const revision = data.role === 'anonymous' ? 0 : (knownRevision.get(data.gameId) ?? 0)
      if (typeof ack === 'function') (ack as (response: IntentAck) => void)(failure('RATE_LIMITED', revision))
    })

    // Every role (transport-only clients included) gets an explicit FORBIDDEN ack for Host intents.
    for (const action of HOST_PLAYER_INTENTS) socket.on(action, handleHostIntent(socket, action))
    for (const action of HOST_GAME_INTENTS) (socket as unknown as Socket).on(action, handleGameIntent(socket, action))
    for (const action of PLAYER_ACTIONS) (socket as unknown as Socket).on(action, handlePlayerIntent(socket, action))

    if (data.role === 'anonymous') return

    void socket.join(`game:${data.gameId}`)
    if (data.role === 'player') {
      void socket.join(`player:${data.playerId}`)
      if (presence.playerConnected(data.playerId)) service.setPlayerConnected(data.playerId, true)
      broadcast(data.gameId)
    } else if (data.role === 'host') {
      presence.hostConnected(data.gameId)
      broadcast(data.gameId)
    } else {
      const state = loadState(data.gameId)
      if (state) emitSnapshot(socket, state)
    }

    socket.on('disconnect', () => {
      // Shutdown can close SQLite before Socket.IO drops the last clients.
      if (closing) return
      try {
        if (data.role === 'player') {
          if (presence.playerDisconnected(data.playerId)) service.setPlayerConnected(data.playerId, false)
          broadcast(data.gameId)
        } else if (data.role === 'host') {
          presence.hostDisconnected(data.gameId)
          broadcast(data.gameId)
        }
      } catch (error) {
        // Shutdown closes sockets after the database: presence is reset at next startup anyway.
        log.debug('presence update skipped on disconnect', { error })
      }
    })
  })

  timers = createRevealTimers({ now: () => lobby.now(), scheduler: lobby.scheduler, reveal: lobby.reveal, onChange: broadcast, logger: log })
  modeTimers = [
    createDeadlineTimers({ name: 'automatic', now: () => lobby.now(), scheduler: lobby.scheduler, source: lobby.director, onChange: broadcast, logger: log }),
    createDeadlineTimers({ name: 'flash', now: () => lobby.now(), scheduler: lobby.scheduler, source: lobby.flash, onChange: broadcast, logger: log }),
    createDeadlineTimers({ name: 'timed', now: () => lobby.now(), scheduler: lobby.scheduler, source: lobby.timed, onChange: broadcast, logger: log })
  ]
  // Restart recovery: persisted deadlines are armed again (an already passed one applies now).
  timers.syncAll()
  for (const deadlines of modeTimers) deadlines.syncAll()

  return {
    broadcast,
    broadcastAll: () => {
      for (const room of [...io.sockets.adapter.rooms.keys()]) if (room.startsWith('game:')) broadcast(room.slice('game:'.length))
    },
    close: () => {
      closing = true
      timers?.stop()
      for (const deadlines of modeTimers) deadlines.stop()
    }
  }
}
