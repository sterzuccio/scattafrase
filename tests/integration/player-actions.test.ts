import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { io as connectSocket } from 'socket.io-client'
import { afterEach, describe, expect, it } from 'vitest'
import type { HostGameSnapshot, PlayerGameSnapshot } from '../../shared/game/contract'
import type { PlayerLobbySnapshot } from '../../shared/lobby/contract'
import { createSeededRandom } from '../../shared/random'
import { REALTIME_PATH } from '../../shared/realtime/contract'
import { setBonus, updateRound } from '../support/game-fixtures'
import { writeWheel } from '../support/engine-fixtures'
import { useTempDirs } from '../support/temp-dir'
import { connectClient, createGame, joinGame, lastSnapshot, sendIntent, startLobbyTestServer, waitFor, type AnySnapshot, type LobbyTestServer } from '../support/lobby-server'

/**
 * Player over the real stack: in-game Player snapshot, server-side
 * authorization of game requests (out of turn, disabled, mode, vowel credit),
 * reconnect, bonus inventory. Authorized requests in Classic reach the real engine
 * (covered in depth by classic-engine.test.ts); modes without an engine still
 * answer `ENGINE_PENDING`.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const PHRASE = 'RITORNO AL FUTURO'
const CONFIG = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }

function contentDir(): string {
  const dir = temp.create()
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(
    join(dir, 'phrases', 'it', 'facile.json'),
    JSON.stringify([{ id: 'it-easy-1', text: 'Ritorno al futuro', tags: ['cinema'], hints: [{ id: 'h1', text: 'Viaggio nel tempo.' }, { id: 'h2', text: 'Segreto.' }] }])
  )
  writeWheel(dir)
  return dir
}

async function playing(config: Record<string, unknown> = CONFIG, rateLimits?: Parameters<typeof startLobbyTestServer>[0]['rateLimits']) {
  const server = await startLobbyTestServer({
    dataDir: temp.create(),
    contentRoots: [{ origin: 'data', dir: contentDir() }],
    random: createSeededRandom(3),
    ...(rateLimits ? { rateLimits } : {})
  })
  servers.push(server)
  const game = await createGame(server)
  const mario = await joinGame(server, game.code, 'Mario')
  const luigi = await joinGame(server, game.code, 'Luigi')
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  const p1 = await connectClient(server, { auth: { view: 'player' }, cookie: mario.playerCookie })
  const p2 = await connectClient(server, { auth: { view: 'player' }, cookie: luigi.playerCookie })
  expect(await sendIntent(host, 'game:start', config)).toMatchObject({ ok: true })
  await waitFor(() => lastSnapshot(p1.snapshots).status === 'playing' && lastSnapshot(p2.snapshots).status === 'playing')
  return { server, game, host, board, p1, p2, mario, luigi }
}

const player = (snapshots: AnySnapshot[]) => lastSnapshot<PlayerGameSnapshot>(snapshots)
const revisionOf = (ctx: Awaited<ReturnType<typeof playing>>) => (ctx.server.runtime.db.prepare('SELECT revision FROM games WHERE id = ?').get(ctx.game.gameId) as { revision: number }).revision

describe('Player in-game snapshot', () => {
  it('switches the Player to game:snapshot with turn state, never the solution', async () => {
    const ctx = await playing()
    expect(player(ctx.p1.snapshots)).toMatchObject({ view: 'player', status: 'playing', me: { username: 'Mario', state: 'my_turn', roundScore: 0 } })
    expect(player(ctx.p2.snapshots)).toMatchObject({ me: { username: 'Luigi', state: 'waiting' }, round: { currentTurn: 'Mario', usedLetters: [] } })
    expect(player(ctx.p1.snapshots).actions).toMatchObject({ spin: { allowed: true }, consonant: { reason: 'SPIN_REQUIRED' }, vowel: { state: 'unaffordable', cost: 500 }, solve: { allowed: true } })
    // Player ids (known to the Host) never reach the Players.
    const hostIds = lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players.map((p) => p.id)
    for (const snapshot of [...ctx.p1.snapshots, ...ctx.p2.snapshots]) {
      const json = JSON.stringify(snapshot)
      for (const secret of [PHRASE, 'RITORNO', 'FUTURO', 'Segreto.', 'it-easy-1', ...hostIds]) expect(json).not.toContain(secret)
    }
    expect(player(ctx.p1.snapshots).me.inventory.every((bonus) => bonus.quantity === 0 && !bonus.available)).toBe(true)
  })

  it('mirrors the hint only when shown on the Board and hides used letters in Hidden Used Letters', async () => {
    const ctx = await playing({ ...CONFIG, mode: 'hidden_used_letters' })
    expect(player(ctx.p1.snapshots).round?.usedLetters).toBeNull()
    await sendIntent(ctx.host, 'hint:toggle', { enabled: true })
    await sendIntent(ctx.host, 'hint:select', { hintId: 'h1' })
    await waitFor(() => player(ctx.p2.snapshots).round?.hint.text === 'Viaggio nel tempo.')
    await sendIntent(ctx.host, 'hint:toggle', { enabled: false })
    await waitFor(() => player(ctx.p2.snapshots).round?.hint.enabled === false)
    expect(player(ctx.p2.snapshots).round?.hint.text).toBeNull()
  })
})

describe('Player action boundary (server-side)', () => {
  it('blocks every protected request out of turn, even from a manipulated client', async () => {
    const ctx = await playing()
    const before = revisionOf(ctx)
    for (const [event, payload] of [
      ['wheel:spin-request', {}],
      ['letter:call', { letter: 'R' }],
      ['vowel:purchase', { letter: 'O', useFreeVowel: false }],
      ['solution:attempt', {}]
    ] as Array<[string, unknown]>) {
      expect(await sendIntent(ctx.p2, event, payload)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN', message: 'Non è il tuo turno.' })
    }
    // A forged payload cannot pick the sector or act for someone else.
    expect(await sendIntent(ctx.p2, 'wheel:spin-request', { sector: 0 })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })
    expect(await sendIntent(ctx.p2, 'wheel:spin-request', {}, { gameId: 'another-game' })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(revisionOf(ctx)).toBe(before)
  })

  it('checks each precondition for the current player, then the request reaches the engine', async () => {
    const ctx = await playing()
    const before = revisionOf(ctx)
    expect(await sendIntent(ctx.p1, 'letter:call', { letter: 'R' })).toMatchObject({ ok: false, code: 'SPIN_REQUIRED' })
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: false, code: 'INSUFFICIENT_CREDIT' })
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'O', useFreeVowel: true })).toMatchObject({ ok: false, code: 'NO_FREE_VOWEL' })
    expect(await sendIntent(ctx.p1, 'wheel:spin-request', {}, { expectedRevision: 0 })).toMatchObject({ ok: false, code: 'STALE_REVISION' })
    expect(revisionOf(ctx)).toBe(before)
    // An allowed request is executed by the Classic engine: the answer waits for the Host's judgement.
    expect(await sendIntent(ctx.p1, 'solution:attempt', {})).toMatchObject({ ok: true, revision: before + 1 })
    await waitFor(() => player(ctx.p1.snapshots).actions.phase === 'awaiting_judgement')
  })

  it('refuses Player requests from the Host, the Board and transport-only clients', async () => {
    const ctx = await playing()
    const gameId = ctx.game.gameId
    expect(await sendIntent(ctx.host, 'wheel:spin-request', {})).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await sendIntent(ctx.board, 'solution:attempt', {}, { gameId })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    const anonymous = connectSocket(ctx.server.url, { path: REALTIME_PATH, transports: ['websocket'], reconnection: false })
    await new Promise<void>((resolve, reject) => {
      anonymous.once('connect', () => resolve())
      anonymous.once('connect_error', reject)
    })
    try {
      expect(await anonymous.timeout(3000).emitWithAck('wheel:spin-request', { gameId, requestId: 'anonymous-spin', expectedRevision: 0, payload: {} })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    } finally {
      anonymous.disconnect()
    }
  })

  it('follows the vowel credit states: unaffordable, affordable, free (bonus)', async () => {
    const ctx = await playing()
    const marioId = lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players.find((p) => p.username === 'Mario')?.id
    await sendIntent(ctx.host, 'score:adjust', { playerId: marioId, score: 0, roundScore: 500 })
    await waitFor(() => player(ctx.p1.snapshots).actions.vowel.state === 'affordable')
    // Scenario 2: 500 € buys the vowel and the balance becomes 0 (A is in the phrase: same player keeps the turn).
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toMatchObject({ ok: true })
    await waitFor(() => player(ctx.p1.snapshots).me.roundScore === 0 && player(ctx.p1.snapshots).actions.vowel.usedVowels.includes('A'))
    await sendIntent(ctx.host, 'score:adjust', { playerId: marioId, score: 0, roundScore: 500 })
    await waitFor(() => player(ctx.p1.snapshots).me.roundScore === 500)
    await sendIntent(ctx.host, 'vowel:set-cost', { cost: 600 })
    await waitFor(() => player(ctx.p1.snapshots).actions.vowel.state === 'unaffordable')
    expect(player(ctx.p1.snapshots).actions.vowel.cost).toBe(600)
    setBonus(ctx.server.runtime.db, ctx.game.gameId, 'Mario', 'free_vowel', 1)
    ctx.server.realtime.broadcast(ctx.game.gameId)
    await waitFor(() => player(ctx.p1.snapshots).actions.vowel.state === 'free')
    expect(player(ctx.p1.snapshots).me.inventory.find((bonus) => bonus.type === 'free_vowel')).toMatchObject({ quantity: 1, available: true })
    // Scenario 3: the free vowel costs nothing (E is absent: the bonus is still consumed and the turn passes).
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'E', useFreeVowel: true })).toMatchObject({ ok: true })
    await waitFor(() => player(ctx.p1.snapshots).me.state === 'waiting')
    expect(player(ctx.p1.snapshots).me.roundScore).toBe(500)
    expect(player(ctx.p1.snapshots).me.inventory.find((bonus) => bonus.type === 'free_vowel')).toMatchObject({ quantity: 0, available: false })
    // Other players never see someone else's inventory.
    expect(player(ctx.p2.snapshots).me.inventory.find((bonus) => bonus.type === 'free_vowel')?.quantity).toBe(0)
  })

  it('a disabled player is blocked and the turn passes; reconnecting keeps the same player', async () => {
    const ctx = await playing()
    const ids = Object.fromEntries(lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players.map((p) => [p.username, p.id]))
    await sendIntent(ctx.host, 'player:disable', { playerId: ids.Mario })
    await waitFor(() => player(ctx.p1.snapshots).me.state === 'disabled' && player(ctx.p2.snapshots).me.state === 'my_turn')
    expect(await sendIntent(ctx.p1, 'solution:attempt', {})).toMatchObject({ ok: false, code: 'PLAYER_DISABLED' })
    ctx.p2.socket.disconnect()
    const again = await connectClient(ctx.server, { auth: { view: 'player' }, cookie: ctx.luigi.playerCookie })
    expect(player(again.snapshots)).toMatchObject({ view: 'player', me: { username: 'Luigi', state: 'my_turn' } })
    expect((ctx.server.runtime.db.prepare('SELECT COUNT(*) AS n FROM players WHERE game_id = ?').get(ctx.game.gameId) as { n: number }).n).toBe(2)
    expect(await sendIntent(again, 'wheel:spin-request', {})).toMatchObject({ ok: true })
  })

  it('an eliminated player gets the final lobby snapshot and is disconnected', async () => {
    const ctx = await playing()
    const ids = Object.fromEntries(lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players.map((p) => [p.username, p.id]))
    await sendIntent(ctx.host, 'player:eliminate', { playerId: ids.Luigi })
    await waitFor(() => (lastSnapshot(ctx.p2.snapshots) as PlayerLobbySnapshot).me?.status === 'eliminated')
    await waitFor(() => !ctx.p2.socket.connected)
  })
})

describe('Player boundary details', () => {
  it('refuses a used vowel in Classic, forged ids, and wheel actions in modes without the wheel', async () => {
    const ctx = await playing()
    const marioId = lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players.find((p) => p.username === 'Mario')?.id
    await sendIntent(ctx.host, 'score:adjust', { playerId: marioId, score: 0, roundScore: 900 })
    updateRound(ctx.server.runtime.db, ctx.game.gameId, { revealLetters: 'O' })
    ctx.server.realtime.broadcast(ctx.game.gameId)
    await waitFor(() => player(ctx.p1.snapshots).actions.vowel.usedVowels.includes('O'))
    expect(player(ctx.p1.snapshots).round?.phrase.revealedCount).toBe(3)
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'O', useFreeVowel: false })).toMatchObject({ ok: false, code: 'LETTER_ALREADY_USED' })
    expect(await sendIntent(ctx.p1, 'vowel:purchase', { letter: 'A', useFreeVowel: false })).toMatchObject({ ok: true })
    // The acting player is never a payload field.
    expect(await sendIntent(ctx.p2, 'solution:attempt', { playerId: marioId })).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' })

    // Modes without the wheel: wheel actions refused. Flash is buzz-in: the answer reaches the flash engine.
    const flash = await playing({ ...CONFIG, mode: 'flash' })
    expect(player(flash.p1.snapshots).actions).toMatchObject({ spin: { reason: 'ACTION_NOT_IN_MODE' }, vowel: { state: 'unavailable', cost: null } })
    expect(await sendIntent(flash.p1, 'wheel:spin-request', {})).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await sendIntent(flash.p2, 'phrase:skip', {})).toMatchObject({ ok: false, code: 'ACTION_NOT_IN_MODE' })
    expect(await sendIntent(flash.p1, 'solution:attempt', {})).toMatchObject({ ok: true })
    // Reveal Rounds: nobody is in turn before the Host starts the first cycle.
    const reveal = await playing({ ...CONFIG, mode: 'reveal_rounds' })
    expect(player(reveal.p1.snapshots).me.state).toBe('waiting')
    expect(await sendIntent(reveal.p1, 'solution:attempt', {})).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
  })

  it('shows round-ended and between-rounds screens, where every request is refused', async () => {
    const ctx = await playing()
    await sendIntent(ctx.host, 'round:end', {})
    await waitFor(() => player(ctx.p1.snapshots).me.state === 'round_ended')
    expect(await sendIntent(ctx.p1, 'solution:attempt', {})).toMatchObject({ ok: false, code: 'NO_ACTIVE_ROUND' })
    updateRound(ctx.server.runtime.db, ctx.game.gameId, { clearRound: true })
    ctx.server.realtime.broadcast(ctx.game.gameId)
    await waitFor(() => player(ctx.p2.snapshots).me.state === 'between_rounds')
    expect(player(ctx.p2.snapshots).round).toBeNull()
  })

  it('rate-limits Player requests per session', async () => {
    const ctx = await playing(CONFIG, { 'socket:player-intent': { capacity: 2, refillPerSecond: 0.001 } })
    expect(await sendIntent(ctx.p2, 'solution:attempt', {})).toMatchObject({ code: 'NOT_YOUR_TURN' })
    expect(await sendIntent(ctx.p2, 'solution:attempt', {})).toMatchObject({ code: 'NOT_YOUR_TURN' })
    expect(await sendIntent(ctx.p2, 'solution:attempt', {})).toMatchObject({ ok: false, code: 'RATE_LIMITED' })
  })
})

describe('player_bonuses (0004, generic bonus ids since 0005)', () => {
  it('accepts any well-formed bonus id (registry checked by the app), non-negative quantities and players of the same game', async () => {
    const ctx = await playing()
    const db = ctx.server.runtime.db
    const marioId = lastSnapshot<HostGameSnapshot>(ctx.host.snapshots).players[0]?.id
    const insert = db.prepare('INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at) VALUES (?, ?, ?, ?, ?)')
    // A future registered bonus needs no schema change; malformed ids are still refused by the database.
    insert.run(ctx.game.gameId, marioId, 'second_chance', 1, 'now')
    for (const bad of ['', 'Second', 'second-chance', '1joker', 'x'.repeat(33)]) expect(() => insert.run(ctx.game.gameId, marioId, bad, 1, 'now')).toThrow(/CHECK/)
    expect(() => insert.run(ctx.game.gameId, marioId, 'joker', -1, 'now')).toThrow(/CHECK/)
    expect(() => insert.run('other-game', marioId, 'joker', 1, 'now')).toThrow(/FOREIGN KEY/)
    insert.run(ctx.game.gameId, marioId, 'joker', 2, 'now')
    expect(() => insert.run(ctx.game.gameId, marioId, 'joker', 1, 'now')).toThrow(/UNIQUE|PRIMARY/)
  })
})
