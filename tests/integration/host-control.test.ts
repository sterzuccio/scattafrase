import { readyPlans } from '../../app/composables/eveningPlan'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { io as connectSocket } from 'socket.io-client'
import { afterEach, describe, expect, it } from 'vitest'
import { REALTIME_PATH } from '../../shared/realtime/contract'
import type { BoardGameSnapshot, HostGameSnapshot } from '../../shared/game/contract'
import type { HostLobbySnapshot, PlayerLobbySnapshot } from '../../shared/lobby/contract'
import { createSeededRandom } from '../../shared/random'
import { writeWheel } from '../support/engine-fixtures'
import { useTempDirs } from '../support/temp-dir'
import {
  connectClient,
  createGame,
  http,
  joinGame,
  lastSnapshot,
  sendIntent,
  startLobbyTestServer,
  waitFor,
  type AnySnapshot,
  type LobbyTestServer
} from '../support/lobby-server'

/**
 * Host control plane over the real stack: permissions, settings
 * persistence, game/round start with anti-repetition, hints (manual/random,
 * exhaustion, reuse authorization), turn, score correction, undo shell.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const PHRASES = {
  facile: [
    {
      id: 'it-easy-1',
      text: 'Ritorno al futuro',
      tags: ['cinema'],
      hints: [
        { id: 'h1', text: 'Viaggio nel tempo.' },
        { id: 'h2', text: 'Una DeLorean.' },
        { id: 'h3', text: 'Disattivato.', enabled: false }
      ]
    },
    { id: 'it-easy-2', text: 'Il tempo vola', tags: ['modi-di-dire'], hints: [{ id: 'h1', text: 'Le ore passano veloci.' }] },
    { id: 'it-easy-3', text: 'Frase disattivata', tags: ['cinema'], hints: [], enabled: false }
  ],
  media: [{ id: 'it-medium-1', text: 'Chi va piano va sano e va lontano', tags: ['proverbi'], hints: [] }]
}

function contentDir(): string {
  const dir = temp.create()
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  for (const [difficulty, phrases] of Object.entries(PHRASES)) writeFileSync(join(dir, 'phrases', 'it', `${difficulty}.json`), JSON.stringify(phrases))
  writeWheel(dir)
  return dir
}

const CONFIG = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: 3 }

async function setup(options: { players?: string[]; dataDir?: string; content?: string } = {}) {
  const dataDir = options.dataDir ?? temp.create()
  const server = await startLobbyTestServer({ dataDir, contentRoots: [{ origin: 'data', dir: options.content ?? contentDir() }], random: createSeededRandom(7) })
  servers.push(server)
  const game = await createGame(server)
  const joined = []
  for (const name of options.players ?? ['Mario', 'Luigi', 'Peach']) joined.push({ name, ...(await joinGame(server, game.code, name)) })
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  return { server, game, host, board, joined, dataDir }
}

const hostGame = (snapshots: AnySnapshot[]) => lastSnapshot<HostGameSnapshot>(snapshots)
const boardGame = (snapshots: AnySnapshot[]) => lastSnapshot<BoardGameSnapshot>(snapshots)

async function startGame(ctx: Awaited<ReturnType<typeof setup>>, config: Record<string, unknown> = CONFIG) {
  const ack = await sendIntent(ctx.host, 'game:start', config)
  expect(ack).toMatchObject({ ok: true })
  await waitFor(() => lastSnapshot(ctx.host.snapshots).status === 'playing' && lastSnapshot(ctx.board.snapshots).status === 'playing')
  return ack
}

describe('Host settings in the lobby', () => {
  it('exposes settings, catalog and undo availability to the Host only', async () => {
    const ctx = await setup()
    const lobby = lastSnapshot<HostLobbySnapshot>(ctx.host.snapshots)
    expect(lobby.settings).toEqual({ vowelCost: 500, showHints: false })
    expect(lobby.catalog).toEqual({
      origin: 'data',
      sources: [
        { language: 'it', difficulty: 'facile', total: 2, unusedInGame: 2, tags: ['cinema', 'modi-di-dire'], countsByTag: { cinema: { total: 1, unusedInGame: 1 }, 'modi-di-dire': { total: 1, unusedInGame: 1 } } },
        { language: 'it', difficulty: 'media', total: 1, unusedInGame: 1, tags: ['proverbi'], countsByTag: { proverbi: { total: 1, unusedInGame: 1 } } }
      ],
      audiences: expect.any(Object),
      wheels: [{ id: 'standard', name: 'Ruota standard', sectors: 8, bonusTypes: ['joker', 'free_vowel'], defaultActiveBonusTypes: ['joker', 'free_vowel'] }]
    })
    // Per-audience summary: the legacy fixtures are all Classic; the other audiences are empty and unavailable.
    expect(lobby.catalog.audiences.classic).toMatchObject({ available: true, total: 3, unusedInGame: 3, ageBands: [] })
    expect(lobby.catalog.audiences.classic.languages).toEqual([{ language: 'it', total: 3, difficulties: [{ difficulty: 'facile', total: 2, unusedInGame: 2 }, { difficulty: 'media', total: 1, unusedInGame: 1 }] }])
    for (const audience of ['junior', 'family'] as const) expect(lobby.catalog.audiences[audience]).toMatchObject({ available: false, total: 0 })
    expect(lobby.catalog.audiences.custom).toMatchObject({ available: true, total: 3 })
    expect(lobby.undo).toEqual({ available: false, label: null })
    expect(JSON.stringify(ctx.board.snapshots)).not.toMatch(/catalog|vowelCost|Ritorno/i)
  })

  it('edits the vowel cost server-side with revision guard, persistence and undo', async () => {
    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'vowel:set-cost', { cost: 600 })).toMatchObject({ ok: true })
    await waitFor(() => lastSnapshot<HostLobbySnapshot>(ctx.host.snapshots).settings.vowelCost === 600)
    expect(lastSnapshot<HostLobbySnapshot>(ctx.host.snapshots).undo).toEqual({ available: true, label: 'Costo vocale 600 € → 500 €' })
    // Stale revision and invalid values are refused without changes.
    expect(await sendIntent(ctx.host, 'vowel:set-cost', { cost: 700 }, { expectedRevision: 0 })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    for (const cost of [-1, 100_001, 1.5, '700']) expect(await sendIntent(ctx.host, 'vowel:set-cost', { cost })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(ctx.server.runtime.db.prepare('SELECT vowel_cost AS cost FROM games WHERE id = ?').get(ctx.game.gameId)).toEqual({ cost: 600 })
    // The new cost reaches the Board once a vowel mode is in play.
    await startGame(ctx)
    expect(boardGame(ctx.board.snapshots).round?.vowelCost).toBe(600)
    // A round start is a barrier: the earlier cost change is no longer undoable.
    expect(hostGame(ctx.host.snapshots).undo.available).toBe(false)
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
    expect(await sendIntent(ctx.host, 'vowel:set-cost', { cost: 1000 })).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).settings.vowelCost === 600)
    await waitFor(() => boardGame(ctx.board.snapshots).round?.vowelCost === 600)
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
  })
})

describe('Host permissions (server-side, never trusting the UI)', () => {
  it('refuses every control-plane intent from Players and the Board', async () => {
    const ctx = await setup()
    const player = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.joined[0]?.playerCookie ?? '' })
    const gameId = ctx.game.gameId
    const attempts: Array<[string, unknown]> = [
      ['game:start', CONFIG],
      ['vowel:set-cost', { cost: 0 }],
      ['hint:toggle', { enabled: true }],
      ['player:move', { playerId: 'any', direction: 'up' }],
      ['hint:next', {}],
      ['hint:random', { allowReuse: true }],
      ['score:adjust', { playerId: 'any-player', score: 1, roundScore: 1 }],
      ['turn:advance', {}],
      ['round:end', {}],
      ['action:undo', {}]
    ]
    for (const [event, payload] of attempts) {
      expect(await sendIntent(player, event, payload, { gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(await sendIntent(ctx.board, event, payload, { gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    expect(lastSnapshot<PlayerLobbySnapshot>(player.snapshots).status).toBe('lobby')
    expect(ctx.server.runtime.db.prepare('SELECT status, vowel_cost AS cost, show_hints AS hints FROM games WHERE id = ?').get(gameId)).toEqual({
      status: 'lobby',
      cost: 500,
      hints: 0
    })
  })

  it('keeps refusing Players, the Board and transport-only clients while playing; no cross-game access', async () => {
    const ctx = await setup()
    await startGame(ctx)
    const player = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.joined[0]?.playerCookie ?? '' })
    const gameId = ctx.game.gameId
    for (const [event, payload] of [
      ['round:start', CONFIG],
      ['hint:select', { hintId: 'h1', confirmReuse: true }],
      ['turn:advance', {}],
      ['player:disable', { playerId: ctx.joined[1]?.gameId ?? 'x' }]
    ] as Array<[string, unknown]>) {
      expect(await sendIntent(player, event, payload, { gameId, expectedRevision: hostGame(ctx.host.snapshots).revision })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(await sendIntent(ctx.board, event, payload, { gameId, expectedRevision: hostGame(ctx.host.snapshots).revision })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    // Transport-only client (no view): explicit FORBIDDEN ack, never a silent timeout.
    const anonymous = connectSocket(ctx.server.url, { path: REALTIME_PATH, transports: ['websocket'], reconnection: false })
    await new Promise<void>((resolve, reject) => {
      anonymous.once('connect', () => resolve())
      anonymous.once('connect_error', reject)
    })
    try {
      const ack = await anonymous.timeout(3000).emitWithAck('vowel:set-cost', { gameId, requestId: 'anonymous-1', expectedRevision: 0, payload: { cost: 0 } })
      expect(ack).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    } finally {
      anonymous.disconnect()
    }
    // A player id from another game is never reachable.
    const other = await setup({ players: ['Bowser'] })
    await startGame(other)
    const bowser = hostGame(other.host.snapshots).players[0]?.id
    expect(await sendIntent(ctx.host, 'score:adjust', { playerId: bowser, score: 5, roundScore: 5 })).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' })
    expect(await sendIntent(ctx.host, 'player:disable', { playerId: bowser })).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' })
    expect(hostGame(other.host.snapshots).players[0]).toMatchObject({ score: 0, roundScore: 0, status: 'active' })
  })

  it('refuses another game id, malformed envelopes and unknown modes', async () => {
    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'vowel:set-cost', { cost: 400 }, { gameId: 'other-game' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, mode: 'direct_solve' })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, extra: true })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: 'h1', playerId: 'x' })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
  })
})

describe('game and round lifecycle (control plane)', () => {
  it('starts the game: Host sees the solution, Board and Player only the mask', async () => {
    const ctx = await setup()
    const player = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.joined[1]?.playerCookie ?? '' })
    await startGame(ctx)
    const host = hostGame(ctx.host.snapshots)
    expect(host.round).toMatchObject({ ordinal: 1, plannedRounds: 3, mode: 'classic', status: 'active', currentTurn: { username: 'Mario' }, selectedHintId: null })
    expect(['RITORNO AL FUTURO', 'IL TEMPO VOLA']).toContain(host.round?.solution)
    expect(host.round?.phrase.revealedCount).toBe(0)
    expect(host.players.map((p) => [p.username, p.isCurrentTurn])).toEqual([['Mario', true], ['Luigi', false], ['Peach', false]])
    expect(host.catalog.sources[0]).toMatchObject({ total: 2, unusedInGame: 1 })
    const board = boardGame(ctx.board.snapshots)
    expect(board.round?.currentTurn).toBe('Mario')
    expect(JSON.stringify(ctx.board.snapshots)).not.toContain(host.round?.solution as string)
    await waitFor(() => lastSnapshot(player.snapshots).status === 'playing')
    expect(lastSnapshot(player.snapshots).view).toBe('player')
    expect(JSON.stringify(player.snapshots)).not.toContain(host.round?.solution as string)
    expect(ctx.server.runtime.db.prepare('SELECT use_count AS n FROM phrase_usage WHERE game_id = ?').all(ctx.game.gameId)).toEqual([{ n: 1 }])
  })

  it('needs an active player and refuses invalid lifecycle transitions', async () => {
    const empty = await setup({ players: [] })
    expect(await sendIntent(empty.host, 'game:start', CONFIG)).toMatchObject({ ok: false, code: 'NO_ACTIVE_PLAYERS' })
    expect(await sendIntent(empty.host, 'round:start', CONFIG)).toMatchObject({ ok: false, code: 'INVALID_STATE' })

    const ctx = await setup()
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, difficulty: 'difficile' })).toMatchObject({ ok: false, code: 'NO_PHRASES' })
    expect(await sendIntent(ctx.host, 'round:end', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    await startGame(ctx)
    expect(await sendIntent(ctx.host, 'game:start', CONFIG)).toMatchObject({ ok: false, code: 'GAME_STARTED' })
    expect(await sendIntent(ctx.host, 'round:start', CONFIG)).toMatchObject({ ok: false, code: 'ROUND_ACTIVE' })
    // Joining a new player during the game is refused; the existing ones keep their sessions.
    const late = await http(ctx.server, 'POST', '/api/lobby/join', { body: { code: ctx.game.code, username: 'Toad' } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'GAME_STARTED' } } })
  })

  it('never repeats a phrase silently: exhaustion asks to widen filters or allow repeats', async () => {
    const ctx = await setup()
    await startGame(ctx)
    const first = hostGame(ctx.host.snapshots).round?.phraseId
    expect(await sendIntent(ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    await waitFor(() => boardGame(ctx.board.snapshots).round?.status === 'ended')
    expect(await sendIntent(ctx.host, 'round:start', { ...CONFIG, plannedRounds: null })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.ordinal === 2)
    const second = hostGame(ctx.host.snapshots).round
    expect(second?.phraseId).not.toBe(first)
    expect(second?.plannedRounds).toBe(3)
    expect(second?.currentTurn?.username).toBe('Luigi') // round openers rotate
    await sendIntent(ctx.host, 'round:end', {})
    expect(await sendIntent(ctx.host, 'round:start', CONFIG)).toMatchObject({ ok: false, code: 'PHRASES_EXHAUSTED' })
    // Widening the filters (other difficulty) finds a new phrase...
    expect(await sendIntent(ctx.host, 'round:start', { ...CONFIG, difficulty: 'media' })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.phraseId === 'it-medium-1')
    expect(hostGame(ctx.host.snapshots).round?.category).toBe('Proverbi')
    await sendIntent(ctx.host, 'round:end', {})
    // ...or the Host explicitly allows repeats.
    expect(await sendIntent(ctx.host, 'round:start', { ...CONFIG, tag: 'cinema', allowRepeat: true })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.ordinal === 4)
    expect(hostGame(ctx.host.snapshots).round).toMatchObject({ phraseId: 'it-easy-1', category: 'Cinema' })
  })
})

describe('hints (persistent toggle, manual/random, no silent reuse)', () => {
  it('follows file order, skips disabled and used hints, and retains usage on undo', async () => {
    const ctx = await setup()
    await startGame(ctx, { ...CONFIG, tag: 'cinema' })
    const next = () => sendIntent(ctx.host, 'hint:next', {})
    expect(await next()).toMatchObject({ ok: false, code: 'HINTS_DISABLED' })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    expect(await sendIntent(ctx.host, 'hint:next', { allowReuse: true })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: 'h2' })).toMatchObject({ ok: true })
    expect(await next()).toMatchObject({ ok: true })
    await waitFor(() => boardGame(ctx.board.snapshots).round?.hint.text === 'Viaggio nel tempo.')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.selectedHintId === 'h2')
    expect(await next()).toMatchObject({ ok: false, code: 'HINTS_EXHAUSTED' })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: 'h1', confirmReuse: true })).toMatchObject({ ok: true })
  })

  it('does not silently repeat a solitary hint', async () => {
    const ctx = await setup()
    await startGame(ctx, { ...CONFIG, tag: 'modi-di-dire' })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    expect(await sendIntent(ctx.host, 'hint:next', {})).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'hint:next', {})).toMatchObject({ ok: false, code: 'HINTS_EXHAUSTED' })
  })

  it('requires the toggle ON, prefers unused hints and asks before reusing', async () => {
    const ctx = await setup()
    await startGame(ctx, { ...CONFIG, tag: 'cinema' })
    expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: false })).toMatchObject({ ok: false, code: 'HINTS_DISABLED' })
    expect(await sendIntent(ctx.host, 'hint:toggle', { enabled: true })).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: 'h3' })).toMatchObject({ ok: false, code: 'HINT_NOT_FOUND' })
    expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: false })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.selectedHintId !== null)
    const firstHint = hostGame(ctx.host.snapshots).round?.selectedHintId
    await waitFor(() => boardGame(ctx.board.snapshots).round?.hint.text !== null)
    expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: false })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.selectedHintId !== firstHint)
    const round = hostGame(ctx.host.snapshots).round
    expect(round?.hints.map((hint) => [hint.id, hint.state])).toEqual(
      firstHint === 'h1'
        ? [['h1', 'used'], ['h2', 'selected'], ['h3', 'new']]
        : [['h1', 'selected'], ['h2', 'used'], ['h3', 'new']]
    )
    expect(round?.hintsExhausted).toBe(true)
    expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: false })).toMatchObject({ ok: false, code: 'HINTS_EXHAUSTED' })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: firstHint })).toMatchObject({ ok: false, code: 'HINT_ALREADY_USED' })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: firstHint, confirmReuse: true })).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: true })).toMatchObject({ ok: true })
    // Usage is recorded per game, phrase and hint.
    const usage = ctx.server.runtime.db.prepare('SELECT hint_id AS id, use_count AS n FROM hint_usage WHERE game_id = ? ORDER BY hint_id').all(ctx.game.gameId) as Array<{ id: string; n: number }>
    expect(usage.reduce((sum, row) => sum + row.n, 0)).toBe(4)
  })

  it('OFF hides the hint on the Board and persists across rounds; a new phrase resets the selection', async () => {
    const ctx = await setup()
    await startGame(ctx, { ...CONFIG, tag: 'cinema' })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h1' })
    await waitFor(() => boardGame(ctx.board.snapshots).round?.hint.text === 'Viaggio nel tempo.')
    await sendIntent(ctx.host, 'hint:toggle', { enabled: false })
    await waitFor(() => boardGame(ctx.board.snapshots).round?.hint.enabled === false)
    expect(boardGame(ctx.board.snapshots).round?.hint.text).toBeNull()
    expect(hostGame(ctx.host.snapshots).round?.selectedHintId).toBe('h1')
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await sendIntent(ctx.host, 'round:end', {})
    await sendIntent(ctx.host, 'round:start', CONFIG)
    await waitFor(() => hostGame(ctx.host.snapshots).round?.ordinal === 2 && boardGame(ctx.board.snapshots).round?.ordinal === 2)
    expect(hostGame(ctx.host.snapshots).settings.showHints).toBe(true)
    expect(hostGame(ctx.host.snapshots).round?.selectedHintId).toBeNull()
    expect(boardGame(ctx.board.snapshots).round?.hint).toEqual({ enabled: true, text: null })
    // Hide the selected hint explicitly.
    const hint = hostGame(ctx.host.snapshots).round?.hints[0]?.id ?? null
    await sendIntent(ctx.host, 'hint:select', { hintId: hint })
    expect(await sendIntent(ctx.host, 'hint:select', { hintId: null })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.selectedHintId === null)
  })
})

describe('turns, player management in game, score correction, undo', () => {
  it('passes the turn to the next active player, also when the current one is disabled or eliminated', async () => {
    const ctx = await setup({ players: ['Mario', 'Luigi', 'Peach', 'Daisy'] })
    await startGame(ctx)
    const ids = Object.fromEntries(hostGame(ctx.host.snapshots).players.map((p) => [p.username, p.id]))
    const turn = () => hostGame(ctx.host.snapshots).round?.currentTurn?.username
    expect(await sendIntent(ctx.host, 'turn:advance', {})).toMatchObject({ ok: true })
    await waitFor(() => turn() === 'Luigi')
    expect(await sendIntent(ctx.host, 'player:disable', { playerId: ids.Peach })).toMatchObject({ ok: true })
    await sendIntent(ctx.host, 'turn:advance', {})
    await waitFor(() => turn() === 'Daisy') // Peach is skipped
    expect(await sendIntent(ctx.host, 'player:disable', { playerId: ids.Daisy })).toMatchObject({ ok: true })
    await waitFor(() => turn() === 'Mario') // scenario 10: the current player is disabled
    expect(await sendIntent(ctx.host, 'player:eliminate', { playerId: ids.Mario })).toMatchObject({ ok: true })
    await waitFor(() => turn() === 'Luigi')
    await waitFor(() => boardGame(ctx.board.snapshots).round?.currentTurn === 'Luigi')
    expect(await sendIntent(ctx.host, 'player:rename', { playerId: ids.Luigi, username: 'Luigi Verde' })).toMatchObject({ ok: true })
    await waitFor(() => turn() === 'Luigi Verde')
  })

  it('corrects scores only in game, shows them on the Board and undoes the correction', async () => {
    const ctx = await setup()
    const mario = () => hostGame(ctx.host.snapshots).players.find((p) => p.username === 'Mario')
    expect(await sendIntent(ctx.host, 'score:adjust', { playerId: 'x', score: 1, roundScore: 1 })).toMatchObject({ ok: false, code: 'INVALID_STATE' })
    await startGame(ctx)
    const id = mario()?.id
    expect(await sendIntent(ctx.host, 'score:adjust', { playerId: id, score: 1500, roundScore: 700 })).toMatchObject({ ok: true })
    await waitFor(() => mario()?.roundScore === 700)
    await waitFor(() => boardGame(ctx.board.snapshots).players[0]?.roundScore === 700)
    expect(boardGame(ctx.board.snapshots).players[0]).toMatchObject({ username: 'Mario', score: 1500, roundScore: 700 })
    expect(hostGame(ctx.host.snapshots).undo).toEqual({ available: true, label: 'Punteggio di Mario' })
    expect(await sendIntent(ctx.host, 'score:adjust', { playerId: 'missing', score: 1, roundScore: 1 })).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' })
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    await waitFor(() => mario()?.roundScore === 0)
    expect(mario()?.score).toBe(0)
  })

  it('undo reverts the latest reversible action only while its result is still current', async () => {
    const ctx = await setup()
    await startGame(ctx)
    const ids = Object.fromEntries(hostGame(ctx.host.snapshots).players.map((p) => [p.username, p.id]))
    await sendIntent(ctx.host, 'turn:advance', {})
    await waitFor(() => hostGame(ctx.host.snapshots).round?.currentTurn?.username === 'Luigi')
    // The turn changed again through a non-reversible action: the earlier pass cannot be reverted.
    await sendIntent(ctx.host, 'player:disable', { playerId: ids.Luigi })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.currentTurn?.username === 'Peach')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'UNDO_NOT_APPLICABLE' })
    await sendIntent(ctx.host, 'player:reactivate', { playerId: ids.Luigi })
    await sendIntent(ctx.host, 'turn:advance', {})
    await waitFor(() => hostGame(ctx.host.snapshots).round?.currentTurn?.username === 'Mario')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.currentTurn?.username === 'Peach')
    const actions = ctx.server.runtime.db
      .prepare("SELECT action_type AS type, undone_by_action_id IS NOT NULL AS undone FROM actions WHERE game_id = ? AND action_type IN ('turn:advance', 'action:undo') ORDER BY rowid")
      .all(ctx.game.gameId)
    expect(actions).toEqual([
      { type: 'turn:advance', undone: 0 },
      { type: 'turn:advance', undone: 1 },
      { type: 'action:undo', undone: 0 }
    ])
  })
})

describe('undo shell coverage', () => {
  it('undoes hint toggle and hint choice, several steps back, and stops at a round barrier', async () => {
    const ctx = await setup()
    await startGame(ctx, { ...CONFIG, tag: 'cinema' })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h1' })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h2' })
    expect(hostGame(ctx.host.snapshots).undo.label).toBe('Scelta del suggerimento')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    expect(hostGame(ctx.host.snapshots).round?.selectedHintId).toBe('h1')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    expect(hostGame(ctx.host.snapshots).round?.selectedHintId).toBeNull()
    expect(hostGame(ctx.host.snapshots).undo.label).toBe('Disattiva i suggerimenti')
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: true })
    expect(hostGame(ctx.host.snapshots).settings.showHints).toBe(false)
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
    // round:end is a barrier for the actions before it.
    await sendIntent(ctx.host, 'vowel:set-cost', { cost: 900 })
    await sendIntent(ctx.host, 'round:end', {})
    expect(hostGame(ctx.host.snapshots).undo).toEqual({ available: false, label: null })
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'NOTHING_TO_UNDO' })
  })

  it('never offers an action whose result changed, and never touches an eliminated player', async () => {
    const ctx = await setup()
    await startGame(ctx)
    const ids = Object.fromEntries(hostGame(ctx.host.snapshots).players.map((p) => [p.username, p.id]))
    await sendIntent(ctx.host, 'score:adjust', { playerId: ids.Peach, score: 100, roundScore: 50 })
    await sendIntent(ctx.host, 'player:eliminate', { playerId: ids.Peach })
    expect(hostGame(ctx.host.snapshots).undo).toEqual({ available: false, label: null })
    expect(await sendIntent(ctx.host, 'action:undo', {})).toMatchObject({ ok: false, code: 'UNDO_NOT_APPLICABLE' })
    expect(hostGame(ctx.host.snapshots).players.find((p) => p.id === ids.Peach)).toMatchObject({ score: 100, roundScore: 50 })
    await sendIntent(ctx.host, 'turn:advance', {})
    await sendIntent(ctx.host, 'player:disable', { playerId: ids.Luigi })
    expect(hostGame(ctx.host.snapshots).round?.currentTurn?.username).toBe('Mario')
    expect(hostGame(ctx.host.snapshots).undo.available).toBe(false)
  })

  it('a new random choice avoids the hint on screen; passing the turn needs another active player', async () => {
    const ctx = await setup({ players: ['Mario'] })
    await startGame(ctx, { ...CONFIG, tag: 'cinema' })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h1' })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h2' })
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = hostGame(ctx.host.snapshots).round?.selectedHintId
      expect(await sendIntent(ctx.host, 'hint:random', { allowReuse: true })).toMatchObject({ ok: true })
      expect(hostGame(ctx.host.snapshots).round?.selectedHintId).not.toBe(before)
    }
    expect(await sendIntent(ctx.host, 'turn:advance', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_PLAYERS', message: 'Nessun altro giocatore attivo a cui passare il turno.' })
  })

  it('gives the Host a degraded view of an unreadable round so it can end it and start another', async () => {
    const ctx = await setup()
    await startGame(ctx)
    ctx.server.runtime.db.prepare("UPDATE rounds SET mode_id = 'direct_solve' WHERE game_id = ?").run(ctx.game.gameId)
    const host = await connectClient(ctx.server, { auth: { view: 'host' }, cookie: ctx.game.hostCookie })
    expect(lastSnapshot<HostGameSnapshot>(host.snapshots)).toMatchObject({ status: 'playing', round: null, roundUnavailable: true })
    expect(await sendIntent(host, 'round:start', CONFIG)).toMatchObject({ ok: false, code: 'ROUND_ACTIVE' })
    expect(await sendIntent(host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await sendIntent(host, 'round:start', { ...CONFIG, allowRepeat: true })).toMatchObject({ ok: true })
    expect(lastSnapshot<HostGameSnapshot>(host.snapshots)).toMatchObject({ roundUnavailable: false, round: { ordinal: 2 } })
  })
})

describe('persistence and reconnect', () => {
  it('keeps settings and the round after a server restart; the Host gets the same view back', async () => {
    const content = contentDir()
    const ctx = await setup({ content })
    await sendIntent(ctx.host, 'vowel:set-cost', { cost: 800 })
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await startGame(ctx)
    const before = hostGame(ctx.host.snapshots)
    await ctx.server.close()
    servers.splice(servers.indexOf(ctx.server), 1)
    const restarted = await startLobbyTestServer({ dataDir: ctx.dataDir, contentRoots: [{ origin: 'data', dir: content }] })
    servers.push(restarted)
    const host = await connectClient(restarted, { auth: { view: 'host' }, cookie: ctx.game.hostCookie })
    const after = lastSnapshot<HostGameSnapshot>(host.snapshots)
    expect(after.settings).toEqual({ vowelCost: 800, showHints: true })
    expect(after.round?.solution).toBe(before.round?.solution)
    expect(after.round?.currentTurn).toEqual(before.round?.currentTurn)
    expect(after.revision).toBe(before.revision)
  })
})

describe('final standings and rematch', () => {
  it('moves an offline player at capacity, keeps the place on reactivation and freezes order after start', async () => {
    const ctx = await setup({ players: ['Ada','Bea','Leo','Max','Eva','Ian','Lia','Ana'] })
    const roster = () => lastSnapshot<HostLobbySnapshot>(ctx.host.snapshots).players
    const playerId = roster()[1]!.id
    const move = { playerId, direction: 'up' }
    expect(await sendIntent(ctx.host, 'player:disable', { playerId })).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'player:move', move)).toMatchObject({ ok: true })
    await waitFor(() => roster()[0]?.id === playerId)
    expect(await sendIntent(ctx.host, 'player:move', move)).toMatchObject({ code: 'INVALID_STATE' })
    expect(await sendIntent(ctx.host, 'player:reactivate', { playerId })).toMatchObject({ ok: true })
    await startGame(ctx)
    expect(hostGame(ctx.host.snapshots).players.find(p => p.isCurrentTurn)?.id).toBe(playerId)
    expect(await sendIntent(ctx.host, 'player:move', { playerId, direction: 'down' })).toMatchObject({ code: 'INVALID_STATE' })
  })

  it('only closes between rounds, freezes totals and reserves each invitation for its original player', async () => {
    const ctx = await setup({ players: ['Ada', 'Bea', 'Leo', 'Max'] })
    const { server, host, game, board } = ctx
    const db = server.runtime.db
    expect(await sendIntent(host, 'game:end', {})).toMatchObject({ ok: false })
    await startGame(ctx)
    expect(await sendIntent(host, 'game:end', {})).toMatchObject({ ok: false })
    expect(await sendIntent(board, 'game:end', {}, { gameId: game.gameId })).toMatchObject({ code: 'FORBIDDEN' })
    expect(await sendIntent(host, 'round:end', {})).toMatchObject({ ok: true })
    db.prepare(`UPDATE players SET score = CASE username WHEN 'Max' THEN 5000 WHEN 'Leo' THEN 20 ELSE 300 END,
      active = (username <> 'Bea'), eliminated = (username = 'Max') WHERE game_id = ?`).run(game.gameId)
    const finals: import('../../shared/lobby/contract').FinalResult[] = []
    board.socket.on('game:final', result => finals.push(result))
    expect(await sendIntent(host, 'game:end', {}, { expectedRevision: 0 })).toMatchObject({ code: 'STALE_REVISION' })
    const id = { requestId: 'finish-1234567' }
    const closed = await sendIntent(host, 'game:end', {}, id)
    expect(closed.ok).toBe(true)
    expect(await sendIntent(host, 'game:end', {}, id)).toEqual(closed)
    await waitFor(() => finals.length > 0)
    expect(finals[0]).not.toHaveProperty('gameId')
    expect(finals[0]?.standings).toEqual([
      { username: 'Ada', score: 300, rank: 1 }, { username: 'Bea', score: 300, rank: 1 }, { username: 'Leo', score: 20, rank: 3 }
    ])
    expect(finals[0]?.eliminated).toEqual([{ username: 'Max', score: 5000 }])
    expect(JSON.stringify(finals)).not.toMatch(/phrase|solution|session|token|hint|Ritorno|tempo vola/i)
    const rev = { expectedRevision: closed.revision }
    expect(await sendIntent(host, 'round:start', CONFIG, rev)).toMatchObject({ ok: false })
    expect(await sendIntent(host, 'player:rename', { playerId: hostGame(host.snapshots).players[0]!.id, username: 'Fake' }, rev)).toMatchObject({ code: 'INVALID_STATE' })
    const plan = readyPlans()[1]!
    server.runtime.lobby.service.changePlan(game.gameId, { action: 'save', revision: 0, plan })
    const next = await sendIntent(host, 'game:next', { rematch: true }, rev)
    expect(next.ok).toBe(true)
    expect(await sendIntent(host, 'game:next', { rematch: true }, rev)).toMatchObject({ code: 'STALE_REVISION' })
    await waitFor(() => !!finals.at(-1)?.nextCode)
    const code = finals.at(-1)!.nextCode!
    expect(code).not.toBe(game.code)
    const body = { code, username: 'Fake' }
    await server.close()
    servers.splice(servers.indexOf(server), 1)
    const restored = await startLobbyTestServer({ dataDir: ctx.dataDir, contentRoots: [{ origin: 'data', dir: contentDir() }] })
    servers.push(restored)
    const service = restored.runtime.lobby.service
    const history = (cookie: string) => http(restored, 'GET', '/api/session/history', { cookie })
    expect((await history(ctx.joined[0]!.playerCookie)).status).toBe(401)
    expect(service.plans(game.gameId).plans).toEqual([])
    expect((await http(restored, 'GET', '/api/session/plans', { cookie: game.hostCookie })).body)
      .toEqual({ revision: 1, plans: [plan] })
    const previous = await history(game.hostCookie)
    expect(previous.body).toEqual({ games: [{
      endedAt: expect.any(String), rounds: 1, standings: finals[0]!.standings, eliminated: finals[0]!.eliminated
    }] })
    const old = service.findOpenGameByCode(game.code)
    expect(service.finalResult(old, 'board', null)).toEqual(finals.at(-1))
    const enter = (cookie?: string) => http(restored, 'POST', '/api/lobby/join', { ...(cookie ? { cookie } : {}), body })
    expect((await enter()).status).toBe(403)
    expect((await enter(ctx.joined[3]!.playerCookie)).status).toBe(403)
    expect((await enter(ctx.joined[0]!.playerCookie)).status).toBe(200)
    expect((await enter(ctx.joined[0]!.playerCookie)).status).toBe(403)
    expect(restored.runtime.db.prepare('SELECT username,score,round_score FROM players WHERE game_id <> ?').all(game.gameId))
      .toEqual([{ username: 'Ada', score: 0, round_score: 0 }])
    expect(restored.runtime.db.prepare("SELECT count(*) AS n FROM games").get()).toEqual({ n: 2 })
    expect(restored.runtime.db.prepare("SELECT count(*) AS n FROM actions WHERE action_type = 'game:end'").get()).toEqual({ n: 1 })
    expect(restored.runtime.db.prepare('SELECT score FROM players WHERE game_id = ? AND username = ?').get(game.gameId, 'Ada')).toEqual({ score: 300 })
    expect((await history((await createGame(restored)).hostCookie)).body).toEqual({ games: [] })
  })
})
