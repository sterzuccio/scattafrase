import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import type { RandomBytes } from '../../shared/lobby/code'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { LobbyError } from '../../server/lib/lobby/errors'
import { createLobbyService, type LobbyService } from '../../server/lib/lobby/service'
import { hashSessionToken } from '../../server/lib/lobby/tokens'
import { useTempDirs } from '../support/temp-dir'

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const open: SqliteDatabase[] = []

afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

function openMigrated(path = join(temp.create(), 'lobby.sqlite')): { db: SqliteDatabase; path: string } {
  const db = openDatabase(path)
  open.push(db)
  applyMigrations(db, migrations)
  return { db, path }
}

function service(db: SqliteDatabase, randomBytes?: RandomBytes): LobbyService {
  return createLobbyService({ db, clock: createManualClock(Date.UTC(2026, 9, 7, 12)), ...(randomBytes ? { randomBytes } : {}) })
}

function lobbyErrorCode(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    if (error instanceof LobbyError) return error.code
    throw error
  }
  throw new Error('expected a LobbyError')
}

/** Every text value stored anywhere in the database. */
function allStoredText(db: SqliteDatabase): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  return tables.map(({ name }) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())).join('\n')
}

describe('migration 0002_lobby_sessions', () => {
  it('upgrades a 0001 database with existing rows', () => {
    const db = openDatabase(join(temp.create(), 'upgrade.sqlite'))
    open.push(db)
    applyMigrations(db, migrations.slice(0, 1))
    db.prepare("INSERT INTO games (id, status, created_at) VALUES ('legacy', 'lobby', '2026-01-01T00:00:00.000Z')").run()
    const result = applyMigrations(db, migrations)
    // Every later migration applies on top of 0001 (0002 first, then the following phases' ones).
    expect(result.applied.map((migration) => migration.fileName)).toEqual(migrations.slice(1).map((migration) => migration.fileName))
    expect(result.applied[0]?.fileName).toBe('0002_lobby_sessions.sql')
    expect(db.prepare("SELECT lobby_code FROM games WHERE id = 'legacy'").get()).toEqual({ lobby_code: null })
  })

  it('enforces the lobby code format and uniqueness among games not ended', () => {
    const { db } = openMigrated()
    const insert = db.prepare("INSERT INTO games (id, status, lobby_code, created_at, ended_at) VALUES (?, 'lobby', ?, '2026-01-01T00:00:00.000Z', ?)")
    insert.run('g1', 'ABCDEF', null)
    expect(() => insert.run('g2', 'ABCDEF', null)).toThrow(/UNIQUE/)
    insert.run('g3', 'ABCDEF', '2026-01-02T00:00:00.000Z') // an ended game may share the code
    for (const invalid of ['ABCDE', 'ABCDEFG', 'ABCDE0', 'ABCDEO', 'ABCDE1', 'ABCDEI', 'ABCDEL', 'abcdef']) {
      expect(() => insert.run(`bad-${invalid}`, invalid, null)).toThrow(/CHECK/)
    }
  })

  it('keeps sessions consistent with their game and player', () => {
    const { db } = openMigrated()
    db.prepare("INSERT INTO games (id, status, created_at) VALUES ('g1', 'lobby', 'now'), ('g2', 'lobby', 'now')").run()
    db.prepare("INSERT INTO players (id, game_id, username, username_norm, turn_order, joined_at) VALUES ('p1', 'g1', 'A', 'a', 1, 'now')").run()
    const hash = 'a'.repeat(64)
    const insertPlayerSession = db.prepare("INSERT INTO player_sessions (id, game_id, player_id, token_hash, created_at, last_seen_at) VALUES (?, ?, 'p1', ?, 'now', 'now')")
    expect(() => insertPlayerSession.run('s-wrong-game', 'g2', hash)).toThrow(/FOREIGN KEY/)
    insertPlayerSession.run('s1', 'g1', hash)
    expect(() => insertPlayerSession.run('s2', 'g1', hash)).toThrow(/UNIQUE/)
    expect(() => insertPlayerSession.run('s3', 'g1', 'short')).toThrow(/CHECK/)
    db.prepare("DELETE FROM games WHERE id = 'g1'").run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM player_sessions').get()).toEqual({ n: 0 })
  })
})

describe('lobby service: games and sessions', () => {
  it('creates a lobby game with code, revision 0 and a hashed Host session', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const created = lobby.createGame()
    expect(created.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/)
    expect(created.reused).toBe(false)
    expect(db.prepare('SELECT status, revision, lobby_code FROM games WHERE id = ?').get(created.gameId)).toEqual({
      status: 'lobby',
      revision: 0,
      lobby_code: created.code
    })
    const session = db.prepare('SELECT game_id, token_hash, revoked_at FROM host_sessions').get() as Record<string, unknown>
    expect(session).toEqual({ game_id: created.gameId, token_hash: hashSessionToken(created.hostToken as string), revoked_at: null })
    expect(allStoredText(db)).not.toContain(created.hostToken)
    expect(lobby.resolveHostSession(created.hostToken)).toMatchObject({ gameId: created.gameId })
    expect(lobby.resolveHostSession('x'.repeat(43))).toBeNull()
  })

  it('reuses the open game of an existing Host session instead of creating another', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const first = lobby.createGame()
    const again = lobby.createGame({ existingHostToken: first.hostToken })
    expect(again).toEqual({ gameId: first.gameId, code: first.code, hostToken: null, reused: true })
    expect(db.prepare('SELECT COUNT(*) AS n FROM games').get()).toEqual({ n: 1 })
  })

  it('retries code generation on collisions with open games', () => {
    const { db } = openMigrated()
    // First two codes are AAAAAA, then BBBBBB.
    const sequence = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    let index = 0
    const lobby = service(db, (size) => Uint8Array.from({ length: size }, () => sequence[index++] ?? 2))
    expect(lobby.createGame().code).toBe('AAAAAA')
    expect(lobby.createGame().code).toBe('BBBBBB')
  })

  it('fails safely when no free code can be found', () => {
    const { db } = openMigrated()
    const lobby = service(db, (size) => new Uint8Array(size))
    lobby.createGame()
    expect(lobbyErrorCode(() => lobby.createGame())).toBe('INTERNAL_ERROR')
  })
})

describe('lobby service: players', () => {
  it('joins once with a hashed Player session; the same browser rejoins the same player', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const game = lobby.createGame()
    const joined = lobby.joinGame({ code: game.code.toLowerCase(), username: '  Mario ' })
    expect(joined).toMatchObject({ gameId: game.gameId, code: game.code, rejoined: false })
    expect(allStoredText(db)).not.toContain(joined.playerToken)
    expect(db.prepare('SELECT username, username_norm, active, eliminated, connected, turn_order FROM players').get()).toEqual({
      username: 'Mario',
      username_norm: 'mario',
      active: 1,
      eliminated: 0,
      connected: 0,
      turn_order: 1
    })
    expect(lobby.loadLobby(game.gameId).game.revision).toBe(1)

    const rejoin = lobby.joinGame({ code: game.code, username: 'Other name', existingPlayerToken: joined.playerToken })
    expect(rejoin).toEqual({ gameId: game.gameId, code: game.code, playerId: joined.playerId, playerToken: null, rejoined: true })
    expect(db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 1 })
    expect(lobby.resolvePlayerSession(joined.playerToken)).toMatchObject({ playerId: joined.playerId, status: 'active' })
  })

  it('rejects case-insensitive duplicates, invalid names and unknown codes', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const game = lobby.createGame()
    lobby.joinGame({ code: game.code, username: 'Mario' })
    expect(lobbyErrorCode(() => lobby.joinGame({ code: game.code, username: 'mario' }))).toBe('USERNAME_TAKEN')
    expect(lobbyErrorCode(() => lobby.joinGame({ code: game.code, username: 'MARIO ' }))).toBe('USERNAME_TAKEN')
    expect(lobbyErrorCode(() => lobby.joinGame({ code: game.code, username: 'M' }))).toBe('USERNAME_INVALID')
    expect(lobbyErrorCode(() => lobby.joinGame({ code: 'ABC', username: 'Luigi' }))).toBe('INVALID_CODE')
    expect(lobbyErrorCode(() => lobby.joinGame({ code: 'ZZZZZZ', username: 'Luigi' }))).toBe('GAME_NOT_FOUND')
    expect(db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 1 })
  })

  it('the same username can exist in different games', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const a = lobby.createGame()
    const b = lobby.createGame()
    lobby.joinGame({ code: a.code, username: 'Mario' })
    expect(() => lobby.joinGame({ code: b.code, username: 'Mario' })).not.toThrow()
  })

  it('applies Host actions with revision guard and keeps eliminated rows for history', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const game = lobby.createGame()
    const mario = lobby.joinGame({ code: game.code, username: 'Mario' })
    const luigi = lobby.joinGame({ code: game.code, username: 'Luigi' })
    let revision = lobby.loadLobby(game.gameId).game.revision

    revision = lobby.applyHostAction(game.gameId, revision, 'player:rename', { playerId: mario.playerId, username: 'Super Mario' })
    revision = lobby.applyHostAction(game.gameId, revision, 'player:disable', { playerId: mario.playerId })
    expect(lobby.resolvePlayerSession(mario.playerToken)?.status).toBe('disabled')
    revision = lobby.applyHostAction(game.gameId, revision, 'player:reactivate', { playerId: mario.playerId })
    revision = lobby.applyHostAction(game.gameId, revision, 'player:eliminate', { playerId: luigi.playerId })
    expect(revision).toBe(6)

    const state = lobby.loadLobby(game.gameId)
    expect(state.players.map((player) => [player.username, player.status])).toEqual([
      ['Super Mario', 'active'],
      ['Luigi', 'eliminated']
    ])
    // Eliminated: row and session kept, never active again through rejoin.
    expect(db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 2 })
    expect(lobby.resolvePlayerSession(luigi.playerToken)?.status).toBe('eliminated')
    expect(lobbyErrorCode(() => lobby.joinGame({ code: game.code, username: 'Luigi 2', existingPlayerToken: luigi.playerToken }))).toBe('PLAYER_ELIMINATED')
    expect(lobbyErrorCode(() => lobby.applyHostAction(game.gameId, revision, 'player:reactivate', { playerId: luigi.playerId }))).toBe('PLAYER_ELIMINATED')

    // Stale revision: nothing changes.
    expect(lobbyErrorCode(() => lobby.applyHostAction(game.gameId, revision - 1, 'player:disable', { playerId: mario.playerId }))).toBe('STALE_REVISION')
    expect(lobby.loadLobby(game.gameId).game.revision).toBe(revision)
    expect(lobby.loadLobby(game.gameId).players[0]?.status).toBe('active')

    const audit = db.prepare('SELECT action_type FROM actions ORDER BY rowid').all() as Array<{ action_type: string }>
    expect(audit.map((row) => row.action_type)).toEqual([
      'game:create',
      'lobby:join',
      'lobby:join',
      'player:rename',
      'player:disable',
      'player:reactivate',
      'player:eliminate'
    ])
    expect(allStoredText(db)).not.toContain(mario.playerToken)
  })

  it('refuses players of another game and invalid transitions', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const a = lobby.createGame()
    const b = lobby.createGame()
    const mario = lobby.joinGame({ code: a.code, username: 'Mario' })
    const revisionB = lobby.loadLobby(b.gameId).game.revision
    expect(lobbyErrorCode(() => lobby.applyHostAction(b.gameId, revisionB, 'player:disable', { playerId: mario.playerId }))).toBe('PLAYER_NOT_FOUND')
    const revisionA = lobby.loadLobby(a.gameId).game.revision
    expect(lobbyErrorCode(() => lobby.applyHostAction(a.gameId, revisionA, 'player:reactivate', { playerId: mario.playerId }))).toBe('INVALID_STATE')
    expect(lobbyErrorCode(() => lobby.loadLobby('missing'))).toBe('GAME_NOT_FOUND')
  })
})

describe('lobby service: presence and restart', () => {
  it('presence never changes the revision', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const game = lobby.createGame()
    const mario = lobby.joinGame({ code: game.code, username: 'Mario' })
    const before = lobby.loadLobby(game.gameId).game.revision
    expect(lobby.setPlayerConnected(mario.playerId, true)).toBe(true)
    expect(lobby.setPlayerConnected(mario.playerId, true)).toBe(false)
    expect(lobby.loadLobby(game.gameId)).toMatchObject({ game: { revision: before }, players: [{ connected: true }] })
  })

  it('sessions survive a restart; stale presence is reset at startup', () => {
    const first = openMigrated()
    const lobby = service(first.db)
    const game = lobby.createGame()
    const mario = lobby.joinGame({ code: game.code, username: 'Mario' })
    lobby.setPlayerConnected(mario.playerId, true)
    // Simulated crash: the database still says "connected".
    closeDatabase(first.db)

    const reopened = openDatabase(first.path)
    open.push(reopened)
    applyMigrations(reopened, migrations)
    const restarted = service(reopened)
    expect(restarted.resetPresence()).toBe(1)
    expect(restarted.loadLobby(game.gameId).players[0]?.connected).toBe(false)
    expect(restarted.resolveHostSession(game.hostToken)).toMatchObject({ gameId: game.gameId })
    expect(restarted.resolvePlayerSession(mario.playerToken)).toMatchObject({ playerId: mario.playerId, status: 'active' })
    expect(restarted.joinGame({ code: game.code, username: 'Mario', existingPlayerToken: mario.playerToken })).toMatchObject({
      playerId: mario.playerId,
      rejoined: true
    })
    expect(reopened.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 1 })
  })

  it('sessions of an ended game are no longer valid', () => {
    const { db } = openMigrated()
    const lobby = service(db)
    const game = lobby.createGame()
    const mario = lobby.joinGame({ code: game.code, username: 'Mario' })
    db.prepare("UPDATE games SET ended_at = '2026-10-08T00:00:00.000Z' WHERE id = ?").run(game.gameId)
    expect(lobby.resolveHostSession(game.hostToken)).toBeNull()
    expect(lobby.resolvePlayerSession(mario.playerToken)).toBeNull()
    expect(lobbyErrorCode(() => lobby.findOpenGameByCode(game.code))).toBe('GAME_NOT_FOUND')
  })
})
