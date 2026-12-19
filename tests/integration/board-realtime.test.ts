import { afterEach, describe, expect, it } from 'vitest'
import type { BoardGameSnapshot } from '../../shared/game/contract'
import type { BoardLobbySnapshot, PlayerLobbySnapshot } from '../../shared/lobby/contract'
import { seedRound, updateRound, type SeedRoundInput } from '../support/game-fixtures'
import { useTempDirs } from '../support/temp-dir'
import {
  connectClient,
  createGame,
  http,
  joinGame,
  lastSnapshot,
  startLobbyTestServer,
  waitFor,
  type LobbyTestServer
} from '../support/lobby-server'

/**
 * Board in-game snapshot over the real server stack (SQLite file,
 * migrations, Socket.IO middlewares). Round state is seeded with SQL because
 * the engines that write it are not driven here.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const PHRASE = 'RITORNO AL FUTURO'
const HINTS = [
  { id: 'h1', text: 'Un viaggio nel tempo cambia il destino dei protagonisti.' },
  { id: 'h2', text: 'Una macchina del tempo molto famosa.' }
]
const ROUND: SeedRoundInput = {
  phrase: PHRASE,
  category: 'Cinema e film',
  plannedRounds: 3,
  hints: HINTS,
  selectedHintId: 'h1',
  showHints: true,
  revealLetters: 'OR',
  missedLetters: 'S',
  currentPlayer: 'Luigi',
  scores: { Mario: { score: 3450, roundScore: 2450 }, Luigi: { score: 1200, roundScore: 1200 } }
}

async function playingGame(input: SeedRoundInput = ROUND) {
  const server = await startLobbyTestServer({ dataDir: temp.create() })
  servers.push(server)
  const game = await createGame(server)
  const p1 = await joinGame(server, game.code, 'Mario')
  const p2 = await joinGame(server, game.code, 'Luigi')
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const player = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  expect(board.first.status).toBe('lobby')
  seedRound(server.runtime.db, game.gameId, input)
  server.realtime.broadcast(game.gameId)
  await waitFor(() => lastSnapshot(board.snapshots).status === 'playing')
  return { server, game, host, player, board, p1, p2 }
}

function boardHasNoSecrets(snapshot: BoardGameSnapshot, gameId: string): void {
  const json = JSON.stringify(snapshot)
  expect(json).not.toContain(PHRASE)
  for (const word of ['RITORNO', 'FUTURO']) expect(json).not.toContain(word)
  for (const hidden of ['I', 'T', 'N', 'A', 'L', 'F', 'U']) expect(json).not.toContain(`"letter":"${hidden}"`)
  expect(json).not.toContain(HINTS[1]?.text)
  expect(json).not.toContain(gameId)
  expect(json).not.toMatch(/token|hash|phraseText|hints_json|fixture-phrase/i)
}

describe('Board game snapshot over realtime', () => {
  it('switches the Board from lobby:snapshot to a masked game:snapshot', async () => {
    const { board, game } = await playingGame()
    const snapshot = lastSnapshot<BoardGameSnapshot>(board.snapshots)
    expect(snapshot).toMatchObject({ view: 'board', status: 'playing', code: game.code, hostConnected: true })
    expect(snapshot.round).toMatchObject({
      ordinal: 1,
      plannedRounds: 3,
      mode: 'classic',
      status: 'active',
      category: 'Cinema e film',
      usedLetters: ['O', 'R', 'S'],
      currentTurn: 'Luigi',
      hint: { enabled: true, text: HINTS[0]?.text },
      vowelCost: 500,
      timer: null
    })
    expect(snapshot.round?.phrase).toMatchObject({ letterCount: 15, revealedCount: 6 })
    expect(snapshot.players.map((player) => [player.username, player.roundScore, player.score, player.isCurrentTurn])).toEqual([
      ['Mario', 2450, 3450, false],
      ['Luigi', 1200, 1200, true]
    ])
    expect(Math.abs(snapshot.serverNow - Date.now())).toBeLessThan(5000)
    boardHasNoSecrets(snapshot, game.gameId)
  })

  it('never sends the solution to a Board connecting while the game is playing', async () => {
    const { server, game } = await playingGame()
    const late = await connectClient(server, { auth: { view: 'board', code: game.code }, transport: 'polling' })
    expect(late.first.status).toBe('playing')
    for (const snapshot of late.snapshots) boardHasNoSecrets(snapshot as BoardGameSnapshot, game.gameId)
  })

  it('follows the persistent hint toggle and the selected hint', async () => {
    const { server, game, board } = await playingGame()
    updateRound(server.runtime.db, game.gameId, { showHints: false })
    server.realtime.broadcast(game.gameId)
    await waitFor(() => lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.hint.enabled === false)
    expect(lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.hint).toEqual({ enabled: false, text: null })
    expect(JSON.stringify(lastSnapshot(board.snapshots))).not.toContain('Un viaggio')

    updateRound(server.runtime.db, game.gameId, { showHints: true, selectedHintId: null })
    server.realtime.broadcast(game.gameId)
    await waitFor(() => lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.hint.enabled === true)
    expect(lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.hint).toEqual({ enabled: true, text: null })

    updateRound(server.runtime.db, game.gameId, { selectedHintId: 'h2', revealLetters: 'U' })
    server.realtime.broadcast(game.gameId)
    await waitFor(() => lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.hint.text === HINTS[1]?.text)
    expect(lastSnapshot<BoardGameSnapshot>(board.snapshots).round?.phrase.revealedCount).toBe(8)
  })

  it('represents the time between rounds', async () => {
    const { server, game, board } = await playingGame()
    updateRound(server.runtime.db, game.gameId, { clearRound: true })
    server.realtime.broadcast(game.gameId)
    await waitFor(() => lastSnapshot<BoardGameSnapshot>(board.snapshots).round === null)
    expect(lastSnapshot<BoardGameSnapshot>(board.snapshots).players).toHaveLength(2)
  })

  it('hides used letters in Hidden Used Letters and shows a running timer', async () => {
    const endsAt = Date.now() + 20_000
    const { board } = await playingGame({ ...ROUND, mode: 'hidden_used_letters', timer: { durationMs: 30_000, endsAtMs: endsAt } })
    const round = lastSnapshot<BoardGameSnapshot>(board.snapshots).round
    expect(round?.usedLetters).toBeNull()
    expect(round?.timer).toMatchObject({ status: 'running', durationMs: 30_000, endsAt })
    expect(round?.timer?.remainingMs).toBeGreaterThan(15_000)
  })

  it('sends Host and Player their in-game views; new joins are refused', async () => {
    const { host, player, server, game } = await playingGame()
    await waitFor(() => lastSnapshot(host.snapshots).status === 'playing')
    await waitFor(() => lastSnapshot(player.snapshots).status === 'playing')
    expect(lastSnapshot(player.snapshots)).toMatchObject({ view: 'player', status: 'playing', me: { username: 'Mario' } })
    expect(host.snapshots.every((snapshot) => snapshot.view === 'host')).toBe(true)
    // The Host sees the solution by design; the Player never does.
    expect(JSON.stringify(lastSnapshot(host.snapshots))).toContain(PHRASE)
    for (const snapshot of player.snapshots) expect(JSON.stringify(snapshot)).not.toContain('RITORNO')
    const join = await http(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'Peach' } })
    expect(join).toMatchObject({ status: 409, body: { error: { code: 'GAME_STARTED' } } })
  })

  it('lets an existing Player and the Host reconnect while playing', async () => {
    const { server, game, p2 } = await playingGame()
    const again = await connectClient(server, { auth: { view: 'player' }, cookie: p2.playerCookie })
    expect(lastSnapshot<PlayerLobbySnapshot>(again.snapshots).me.username).toBe('Luigi')
    const rejoin = await http<{ rejoined: boolean }>(server, 'POST', '/api/lobby/join', { body: { code: game.code, username: 'x' }, cookie: p2.playerCookie })
    expect(rejoin.body.rejoined).toBe(true)
    const reused = await http<{ gameId: string }>(server, 'POST', '/api/games', { cookie: game.hostCookie })
    expect(reused.status).toBe(200)
    expect(reused.body.gameId).toBe(game.gameId)
  })

  it('shows an ended round fully revealed without a current turn', async () => {
    const { board } = await playingGame({ ...ROUND, status: 'ended', revealAll: true })
    const snapshot = lastSnapshot<BoardGameSnapshot>(board.snapshots)
    expect(snapshot.round).toMatchObject({ status: 'ended', currentTurn: null, phrase: { letterCount: 15, revealedCount: 15 } })
    expect(snapshot.players.some((player) => player.isCurrentTurn)).toBe(false)
  })

  it('contains a corrupted round row (server bug): logged, no Board snapshot, degraded Host view, the Player unaffected', async () => {
    const corruptions = [
      "UPDATE rounds SET mode_id = 'direct_solve' WHERE game_id = ?",
      "UPDATE rounds SET phrase_text = 'ritorno  al futuro' WHERE game_id = ?",
      "UPDATE rounds SET revealed_json = '[7]' WHERE game_id = ?"
    ]
    for (const corruption of corruptions) {
      const { server, game, p1 } = await playingGame()
      server.runtime.db.prepare(corruption).run(game.gameId)
      const fresh = await connectClient(server, { auth: { view: 'board', code: game.code } }).catch((error: unknown) => error)
      expect(fresh).toBeInstanceOf(Error)
      expect(server.logs.some((record) => record.level === 'error' && record.message === 'cannot load game state')).toBe(true)
      // The Host gets a degraded view to recover; the Player gets its game view without a round.
      const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
      expect(lastSnapshot(host.snapshots)).toMatchObject({ view: 'host', status: 'playing', round: null, roundUnavailable: true })
      const player = await connectClient(server, { auth: { view: 'player' }, cookie: p1.playerCookie })
      expect(lastSnapshot(player.snapshots)).toMatchObject({ view: 'player', status: 'playing', round: null, me: { username: 'Mario', state: 'between_rounds' } })
    }
  }, 20_000)
})

describe('migration 0003_round_presentation', () => {
  it('rejects malformed JSON, invalid timers and dangling references', async () => {
    const { server, game } = await playingGame()
    const db = server.runtime.db
    const roundId = (db.prepare('SELECT current_round_id AS id FROM games WHERE id = ?').get(game.gameId) as { id: string }).id
    expect(() => db.prepare("UPDATE rounds SET revealed_json = 'not json' WHERE id = ?").run(roundId)).toThrow(/CHECK/)
    expect(() => db.prepare("UPDATE rounds SET hints_json = '{' WHERE id = ?").run(roundId)).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE rounds SET timer_duration_ms = 0 WHERE id = ?').run(roundId)).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE rounds SET current_player_id = ? WHERE id = ?').run('nobody', roundId)).toThrow(/FOREIGN KEY/)
    expect(() => db.prepare('UPDATE games SET planned_rounds = 0 WHERE id = ?').run(game.gameId)).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE games SET current_round_id = ? WHERE id = ?').run('missing', game.gameId)).toThrow(/FOREIGN KEY/)
    db.prepare('DELETE FROM rounds WHERE id = ?').run(roundId)
    expect((db.prepare('SELECT current_round_id AS id FROM games WHERE id = ?').get(game.gameId) as { id: string | null }).id).toBeNull()
  })

  it('keeps Board lobby snapshots unchanged while the game is in the lobby', async () => {
    const server = await startLobbyTestServer({ dataDir: temp.create() })
    servers.push(server)
    const game = await createGame(server)
    const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
    expect(Object.keys(board.first).sort()).toEqual(['code', 'hostConnected', 'joinUrl', 'players', 'revision', 'status', 'view'])
    expect((board.first as BoardLobbySnapshot).status).toBe('lobby')
  })
})
