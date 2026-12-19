import { io, type Socket } from 'socket.io-client'
import type { GameSnapshot } from '#shared/game/contract'
import type { HostGameIntent } from '#shared/game/intents'
import type { PlayerAction } from '#shared/game/player'
import type {
  FinalResult,
  HostPlayerIntent,
  LobbyConnectErrorData,
  LobbyErrorCode,
  LobbyHandshakeAuth,
  LobbySnapshot
} from '#shared/lobby/contract'
import { LOBBY_ERROR_MESSAGES } from '#shared/lobby/contract'
import { REALTIME_PATH, type ClientToServerEvents, type IntentAck, type ServerToClientEvents } from '#shared/realtime/contract'

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed'

/** Errors after which retrying the same handshake cannot succeed. */
const FATAL_CONNECT_ERRORS = new Set<LobbyErrorCode>([
  'UNAUTHORIZED',
  'PLAYER_ELIMINATED',
  'GAME_NOT_FOUND',
  'INVALID_CODE',
  'INVALID_PAYLOAD',
  'INVALID_STATE',
  'FORBIDDEN_ORIGIN'
])

const INTENT_TIMEOUT_MS = 5000
const RETRY_AFTER_REFUSAL_MS = 3000

/**
 * requestId for intents. Uses getRandomValues, available on plain-HTTP LAN
 * origins (crypto.randomUUID requires a secure context).
 */
export function newRequestId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Realtime lobby connection for one view. Identity is carried by the HttpOnly
 * session cookie (same origin); the client only states which view it opens.
 * Snapshots replace local state wholesale: the server is authoritative. The
 * server sends `lobby:snapshot` in the lobby and `game:snapshot` once the game
 * is in progress (Board); both land in the same `snapshot` ref.
 */
export function useLobbyConnection<T extends LobbySnapshot | GameSnapshot>(auth: () => LobbyHandshakeAuth) {
  const automatic = shallowRef<import('#shared/realtime/contract').AutomaticView | null>(null)
  const paused = shallowRef<import('#shared/realtime/contract').PauseView | null>(null)
  const final = shallowRef<FinalResult | null>(null)
  const snapshot = shallowRef<T | null>(null)
  const state = ref<ConnectionState>('connecting')
  const errorCode = ref<LobbyErrorCode | null>(null)
  let socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function close(): void {
    clearTimeout(retryTimer)
    socket?.removeAllListeners()
    socket?.disconnect()
    socket = null
  }

  function open(): void {
    close()
    errorCode.value = null
    state.value = 'connecting'
    const current: Socket<ServerToClientEvents, ClientToServerEvents> = io({ path: REALTIME_PATH, auth: auth(), withCredentials: true })
    socket = current

    current.on('connect', () => {
      state.value = 'connected'
      errorCode.value = null
    })
    current.on('game:automatic', value => {
      automatic.value = value
      snapshot.value = null
      paused.value = null
      final.value = null
    })
    current.on('game:paused', value => {
      automatic.value = null
      paused.value = value
      snapshot.value = null
      final.value = null
    })
    current.on('session:revoked', () => {
      if (current !== socket) return
      automatic.value = null
      paused.value = null
      snapshot.value = null
      final.value = null
      state.value = 'closed'
      errorCode.value = 'UNAUTHORIZED'
      current.disconnect()
    })
    current.on('game:final', (next) => {
      snapshot.value = null
      automatic.value = null
      paused.value = null
      final.value = next
    })
    current.on('lobby:snapshot', (next) => {
      final.value = null
      automatic.value = null
      paused.value = null
      snapshot.value = next as T
      if (next.view === 'player' && next.me.status === 'eliminated') {
        // Final state: the server closes the session's sockets.
        state.value = 'closed'
        current.disconnect()
      }
    })
    current.on('game:snapshot', (next) => {
      final.value = null
      automatic.value = null
      paused.value = null
      snapshot.value = next as T
    })
    current.on('disconnect', (reason) => {
      if (state.value === 'closed') return
      // A server-side disconnect is not retried automatically by Socket.IO.
      state.value = reason === 'io server disconnect' ? 'closed' : 'reconnecting'
    })
    current.on('connect_error', (error) => {
      const code = (error as Error & { data?: LobbyConnectErrorData }).data?.code
      if (code && FATAL_CONNECT_ERRORS.has(code)) {
        if (code === 'UNAUTHORIZED') {
          automatic.value = null
          paused.value = null
          snapshot.value = null
          final.value = null
        }
        errorCode.value = code
        state.value = 'closed'
        current.disconnect()
        return
      }
      state.value = 'reconnecting'
      // Middleware refusals (e.g. RATE_LIMITED) are not retried by Socket.IO itself.
      if (code && !current.active) retryTimer = setTimeout(() => current.connect(), RETRY_AFTER_REFUSAL_MS)
    })
  }

  /** Sends a Host intent built on the latest snapshot; resolves with the server ack. */
  function sendHostIntent(event: HostPlayerIntent | HostGameIntent, payload: object): Promise<IntentAck> {
    return sendIntent('host', event, payload)
  }

  /** Sends a Player game request; the server decides whether it is allowed. */
  function sendPlayerIntent(event: PlayerAction, payload: object): Promise<IntentAck> {
    return sendIntent('player', event, payload)
  }

  async function sendIntent(view: 'host' | 'player', event: HostPlayerIntent | HostGameIntent | PlayerAction, payload: object): Promise<IntentAck> {
    const current = automatic.value ?? paused.value ?? final.value ?? snapshot.value
    if (!socket || !current || current.view !== view || !('gameId' in current)) {
      return { ok: false, code: 'NOT_READY', message: lobbyErrorMessage('NOT_READY'), revision: current?.revision ?? 0 }
    }
    const intent = { gameId: current.gameId, requestId: newRequestId(), expectedRevision: current.revision, payload }
    try {
      const emitter = socket.timeout(INTENT_TIMEOUT_MS) as unknown as {
        emitWithAck(name: HostPlayerIntent | HostGameIntent | PlayerAction, value: typeof intent): Promise<IntentAck>
      }
      const ack = await emitter.emitWithAck(event, intent)
      return ack.ok ? ack : { ...ack, message: lobbyErrorMessage(ack.code) }
    } catch {
      return { ok: false, code: 'NOT_READY', message: lobbyErrorMessage('NOT_READY'), revision: current.revision }
    }
  }

  onBeforeUnmount(close)

  return { automatic, paused, final, snapshot, state, errorCode, open, close, sendHostIntent, sendPlayerIntent }
}

export function lobbyErrorMessage(code: string | null | undefined): string {
  if (!code) return ''
  const safe = Object.hasOwn(LOBBY_ERROR_MESSAGES, code) ? code : 'INTERNAL_ERROR'
  return useNuxtApp().$i18n.t('errors.' + safe)
}
