import type { PlanLibrary, PlanChange } from '../../../shared/game/plans.ts'
import type { Clock } from '../../../shared/clock.ts'
import type { FinalResult, GameStatus, HostPlayerIntent, PlayerStatus } from '../../../shared/lobby/contract.ts'
import { generateLobbyCode, normalizeLobbyCode, type RandomBytes } from '../../../shared/lobby/code.ts'
import { usernameIssueMessage, validateUsername } from '../../../shared/lobby/username.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from './errors.ts'
import { assertExpectedRevision, assertHostActionAllowed, playerStatusOf } from './rules.ts'
import { createSessionToken, cryptoRandomBytes, hashSessionToken, isWellFormedSessionToken, newId } from './tokens.ts'

/**
 * Lobby persistence and domain transactions (scope: games in
 * `lobby`, players, Host/Player sessions, presence). Every mutation runs in an
 * IMMEDIATE transaction; revision-guarded mutations increment `games.revision`.
 * Presence is volatile and never changes the revision.
 *
 * A game may also be `playing` (in-game snapshots, read by
 * `server/lib/game/`); reads accept both states. Host player
 * management also applies while playing (disabling or eliminating the current
 * player passes the turn, via `onPlayerDeactivated`); joining a new player is
 * possible in the lobby and in explicitly opened intermissions.
 */

export const GAME_STATUS_LOBBY = 'lobby'
export const GAME_STATUS_PLAYING = 'playing'
const MAX_CODE_ATTEMPTS = 20

export type LobbyGame = { id: string; code: string; status: GameStatus; revision: number }

export type LobbyPlayer = {
  id: string
  username: string
  status: PlayerStatus
  connected: boolean
  joinedAt: string
  turnOrder: number
}

export type LobbyState = { game: LobbyGame; players: LobbyPlayer[] }

export type HostSession = { sessionId: string; gameId: string }
export type PlayerSession = { sessionId: string; gameId: string; playerId: string; status: PlayerStatus }

export type CreateGameResult = { gameId: string; code: string; hostToken: string | null; reused: boolean }
export type JoinResult = { gameId: string; code: string; playerId: string; playerToken: string | null; rejoined: boolean }

type GameRow = { id: string; status: string; revision: number; lobby_code: string | null; ended_at: string | null }
type PlayerRow = {
  id: string
  game_id: string
  username: string
  username_norm: string
  active: number
  eliminated: number
  connected: number
  turn_order: number
  joined_at: string
}

export type LobbyService = ReturnType<typeof createLobbyService>

export function createLobbyService(options: {
  db: SqliteDatabase
  clock: Clock
  randomBytes?: RandomBytes
  /** Called inside the transaction after a player is disabled or eliminated (turn integration). */
  onPlayerDeactivated?: (gameId: string, playerId: string) => void
}) {
  const { db, clock } = options
  const randomBytes = options.randomBytes ?? cryptoRandomBytes
  const now = () => new Date(clock.now()).toISOString()

  const sql = {
    gameById: db.prepare('SELECT id, status, revision, lobby_code, ended_at FROM games WHERE id = ?'),
    openGameByCode: db.prepare("SELECT id, status, revision, lobby_code, ended_at FROM games WHERE lobby_code = ? AND (ended_at IS NULL OR status = 'finished')"),
    insertGame: db.prepare("INSERT INTO games (id, status, revision, lobby_code, created_at) VALUES (?, 'lobby', 0, ?, ?)"),
    bumpRevision: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    playersOfGame: db.prepare('SELECT * FROM players WHERE game_id = ? ORDER BY turn_order, joined_at'),
    playerById: db.prepare('SELECT * FROM players WHERE id = ? AND game_id = ?'),
    playerByKey: db.prepare('SELECT id FROM players WHERE game_id = ? AND username_norm = ?'),
    nextTurnOrder: db.prepare('SELECT COALESCE(MAX(turn_order), 0) + 1 AS next FROM players WHERE game_id = ?'),
    insertPlayer: db.prepare(
      'INSERT INTO players (id, game_id, username, username_norm, active, eliminated, connected, turn_order, joined_at) VALUES (?, ?, ?, ?, 1, 0, 0, ?, ?)'
    ),
    renamePlayer: db.prepare('UPDATE players SET username = ?, username_norm = ? WHERE id = ?'),
    setActive: db.prepare('UPDATE players SET active = ? WHERE id = ?'),
    eliminate: db.prepare('UPDATE players SET eliminated = 1 WHERE id = ?'),
    setConnected: db.prepare('UPDATE players SET connected = ? WHERE id = ? AND connected <> ?'),
    resetPresence: db.prepare('UPDATE players SET connected = 0 WHERE connected = 1'),
    insertHostSession: db.prepare('INSERT INTO host_sessions (id, game_id, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'),
    hostSession: db.prepare(
      `SELECT s.id AS sessionId, s.game_id AS gameId FROM host_sessions s JOIN games g ON g.id = s.game_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND (g.ended_at IS NULL OR g.status = 'finished')`
    ),
    liveHost: db.prepare('SELECT 1 FROM host_sessions WHERE id = ? AND revoked_at IS NULL'),
    livePlayer: db.prepare('SELECT 1 FROM player_sessions WHERE id = ? AND revoked_at IS NULL'),
    touchHostSession: db.prepare('UPDATE host_sessions SET last_seen_at = ? WHERE id = ?'),
    insertPlayerSession: db.prepare(
      'INSERT INTO player_sessions (id, game_id, player_id, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    playerSession: db.prepare(
      `SELECT s.id AS sessionId, s.game_id AS gameId, s.player_id AS playerId, p.active, p.eliminated
       FROM player_sessions s JOIN players p ON p.id = s.player_id JOIN games g ON g.id = s.game_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND (g.ended_at IS NULL OR g.status = 'finished')`
    ),
    touchPlayerSession: db.prepare('UPDATE player_sessions SET last_seen_at = ? WHERE id = ?'),
    insertAction: db.prepare(
      'INSERT INTO actions (id, game_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    )
  }

  /** Minimal audit trail (debug/history); payloads never contain tokens. */
  const audit = (gameId: string, playerId: string | null, type: string, payload: Record<string, unknown> = {}) => {
    sql.insertAction.run(newId(), gameId, playerId, type, JSON.stringify(payload), now())
  }

  /** Finished games remain readable for the scoreboard. */
  const readGame = (gameId: string): GameRow & { status: GameStatus } => {
    const game = sql.gameById.get(gameId) as GameRow | undefined
    if (!game || (game.ended_at !== null && game.status !== 'finished')) throw new LobbyError('GAME_NOT_FOUND')
    if (!isKnownStatus(game.status)) throw new LobbyError('INVALID_STATE')
    return game as GameRow & { status: GameStatus }
  }

  const bump = (game: GameRow): number => {
    // Compare-and-set on the revision read inside the same transaction.
    if (sql.bumpRevision.run(game.id, game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return game.revision + 1
  }

  const resolveHostSession = (token: unknown): HostSession | null => {
    if (!isWellFormedSessionToken(token)) return null
    const row = sql.hostSession.get(hashSessionToken(token)) as HostSession | undefined
    if (!row) return null
    sql.touchHostSession.run(now(), row.sessionId)
    return row
  }

  const resolvePlayerSession = (token: unknown): PlayerSession | null => {
    if (!isWellFormedSessionToken(token)) return null
    const row = sql.playerSession.get(hashSessionToken(token)) as
      | { sessionId: string; gameId: string; playerId: string; active: number; eliminated: number }
      | undefined
    if (!row) return null
    sql.touchPlayerSession.run(now(), row.sessionId)
    return { sessionId: row.sessionId, gameId: row.gameId, playerId: row.playerId, status: playerStatusOf(row) }
  }

  const toPlayer = (row: PlayerRow): LobbyPlayer => ({
    id: row.id,
    username: row.username,
    status: playerStatusOf(row),
    connected: row.connected === 1,
    joinedAt: row.joined_at,
    turnOrder: row.turn_order
  })

  const targetPlayer = (gameId: string, playerId: string): PlayerRow => {
    const player = sql.playerById.get(playerId, gameId) as PlayerRow | undefined
    if (!player) throw new LobbyError('PLAYER_NOT_FOUND')
    return player
  }

  const checkedUsername = (raw: unknown) => {
    const result = validateUsername(raw)
    if (!result.ok) throw new LobbyError('USERNAME_INVALID', usernameIssueMessage(result.issue))
    return result
  }

  const allocateCode = () => {
    let code: string | null = null
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS && code === null; attempt++) {
      const candidate = generateLobbyCode(randomBytes)
      if (!sql.openGameByCode.get(candidate)) code = candidate
    }
    if (code === null) throw new LobbyError('INTERNAL_ERROR')
    return code
  }

  // The two immutable lifecycle events link games without copying credentials.
  const source = db.prepare(`SELECT json_extract(payload_json, '$.rematchOf') AS previous
    FROM actions WHERE game_id = ? AND action_type = 'game:create'`)
  const successor = db.prepare(`SELECT g.lobby_code AS code, json_extract(a.payload_json,'$.rematch') AS rematch
    FROM actions a JOIN games g ON g.id = json_extract(a.payload_json,'$.nextGameId')
    WHERE a.game_id = ? AND a.action_type = 'game:next'`)

  function ranking(gameId: string) {
    const rows = db.prepare('SELECT username, score, eliminated FROM players WHERE game_id = ? ORDER BY score DESC, turn_order, id')
      .all(gameId) as { username: string; score: number; eliminated: number }[]
    const standings: FinalResult['standings'] = []
    const eliminated: FinalResult['eliminated'] = []
    for (const { username, score, eliminated: out } of rows) {
      const prev = standings.at(-1)
      if (out) eliminated.push({ username, score })
      else standings.push({ username, score, rank: prev?.score === score ? prev.rank : standings.length + 1 })
    }
    return { standings, eliminated }
  }

  // Follow only links created by nextGame. No caller-supplied lobby codes.
  const history = db.prepare(`
    WITH RECURSIVE chain(id, depth) AS (
      SELECT ?, 0
      UNION ALL
      SELECT a.game_id, c.depth + 1 FROM chain c JOIN actions a
        ON a.action_type = 'game:next' AND json_extract(a.payload_json,'$.nextGameId') = c.id
      WHERE c.depth < 50
    )
    SELECT g.id, g.ended_at AS endedAt,
      (SELECT count(*) FROM rounds r WHERE r.game_id = g.id AND r.status = 'ended') AS rounds
    FROM chain c JOIN games g ON g.id = c.id
    WHERE g.status = 'finished' AND g.ended_at IS NOT NULL
    ORDER BY c.depth LIMIT 50`)

  function plans(gameId: string): PlanLibrary {
    const row = db.prepare('SELECT revision, plans_json FROM host_plans WHERE game_id=?')
      .get(gameId) as { revision: number; plans_json: string } | undefined
    return row ? { revision: row.revision, plans: JSON.parse(row.plans_json) } : { revision: 0, plans: [] }
  }

  return {
    plans,
    changePlan(gameId: string, change: PlanChange): PlanLibrary {
      return withTransaction(db, () => {
        const current = plans(gameId)
        assertExpectedRevision(current.revision, change.revision)
        const name = change.action === 'save' ? change.plan.name : change.name
        const next = current.plans.filter(item => item.name !== name)
        if (change.action === 'save') next.push(change.plan)
        else if (next.length === current.plans.length) throw new LobbyError('INVALID_STATE')
        const json = JSON.stringify(next)
        if (Buffer.byteLength(json) > 2 * 1024 * 1024) throw new LobbyError('INVALID_PAYLOAD')
        db.prepare(`INSERT INTO host_plans(game_id, revision, plans_json) VALUES (?, ?, ?)
          ON CONFLICT(game_id) DO UPDATE SET revision=excluded.revision, plans_json=excluded.plans_json`)
          .run(gameId, current.revision + 1, json)
        audit(gameId, null, 'plan:' + change.action, { revision: current.revision + 1, count: next.length })
        return { revision: current.revision + 1, plans: next }
      })
    },
    reserved: (gameId: string) => !!(source.get(gameId) as { previous: string | null } | undefined)?.previous,
    resolveHostSession,
    resolvePlayerSession,
    // A Host can move to a rematch while the old socket receives its final invitation.
    // The session id persists across that move, but never across revocation.
    sessionLive(role: 'host' | 'player', sessionId: string): boolean {
      return !!(role === 'host' ? sql.liveHost : sql.livePlayer).get(sessionId)
    },

    /** Called only by the explicit "CREA PARTITA" action. Reuses the caller's open game. */
    createGame(input: { existingHostToken?: unknown } = {}): CreateGameResult {
      return withTransaction(db, () => {
        const existing = resolveHostSession(input.existingHostToken)
        if (existing) {
          const game = readGame(existing.gameId)
          return { gameId: game.id, code: game.lobby_code as string, hostToken: null, reused: true }
        }
        const code = allocateCode()
        const gameId = newId()
        const hostToken = createSessionToken()
        const createdAt = now()
        sql.insertGame.run(gameId, code, createdAt)
        sql.insertHostSession.run(newId(), gameId, hashSessionToken(hostToken), createdAt, createdAt)
        audit(gameId, null, 'game:create')
        return { gameId, code, hostToken, reused: false }
      })
    },

    findOpenGameByCode(rawCode: unknown): LobbyGame {
      const code = normalizeLobbyCode(rawCode)
      if (!code) throw new LobbyError('INVALID_CODE')
      const game = sql.openGameByCode.get(code) as GameRow | undefined
      if (!game) throw new LobbyError('GAME_NOT_FOUND')
      if (!isKnownStatus(game.status)) throw new LobbyError('INVALID_STATE')
      return { id: game.id, code, status: game.status, revision: game.revision }
    },

    /**
     * Join bootstrap (`lobby:join` over HTTP). Not revision-guarded: it only
     * appends a player, and uniqueness is enforced in the transaction and by
     * the UNIQUE(game_id, username_norm) constraint. A browser that already
     * holds a valid session for this game gets the same player back.
     */
    joinGame(input: { code: unknown; username: unknown; existingPlayerToken?: unknown }): JoinResult {
      const code = normalizeLobbyCode(input.code)
      if (!code) throw new LobbyError('INVALID_CODE')
      return withTransaction(db, () => {
        const game = sql.openGameByCode.get(code) as GameRow | undefined
        if (!game) throw new LobbyError('GAME_NOT_FOUND')
        const existing = resolvePlayerSession(input.existingPlayerToken)
        if (existing && existing.gameId === game.id) {
          if (existing.status === 'eliminated') throw new LobbyError('PLAYER_ELIMINATED')
          return { gameId: game.id, code, playerId: existing.playerId, playerToken: null, rejoined: true }
        }
        const origin = source.get(game.id) as { previous: string | null } | undefined
        let name = input.username
        if (origin?.previous) {
          if (!existing || existing.gameId !== origin.previous || existing.status === 'eliminated') throw new LobbyError('FORBIDDEN')
          name = targetPlayer(origin.previous, existing.playerId).username
        }
        const username = checkedUsername(name)
        // Read inside the same IMMEDIATE transaction as insertion. Starting the
        // next round switches current_round_id, closing the window in that commit.
        if (readGame(game.id).status !== GAME_STATUS_LOBBY && !db.prepare(`
          SELECT 1 FROM games g JOIN rounds r ON g.current_round_id=r.id AND r.game_id=g.id
          JOIN round_controls c ON c.round_id=r.id WHERE g.id=? AND g.status='playing'
          AND r.status='ended' AND c.admissions=1`).get(game.id)) throw new LobbyError('GAME_STARTED')
        if (sql.playerByKey.get(game.id, username.key)) throw new LobbyError('USERNAME_TAKEN')
        const playerId = newId()
        const playerToken = createSessionToken()
        const joinedAt = now()
        const { next } = sql.nextTurnOrder.get(game.id) as { next: number }
        try {
          sql.insertPlayer.run(playerId, game.id, username.username, username.key, next, joinedAt)
        } catch (error) {
          if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') throw new LobbyError('USERNAME_TAKEN')
          throw error
        }
        if (origin?.previous && existing) {
          db.prepare('UPDATE player_sessions SET revoked_at = ? WHERE id = ?').run(joinedAt, existing.sessionId)
        }
        sql.insertPlayerSession.run(newId(), game.id, playerId, hashSessionToken(playerToken), joinedAt, joinedAt)
        bump(game)
        audit(game.id, playerId, 'lobby:join', { username: username.username })
        return { gameId: game.id, code, playerId, playerToken, rejoined: false }
      })
    },

    /** Roster and game header of an open game, in `lobby` or `playing`. */
    loadLobby(gameId: string): LobbyState {
      const game = readGame(gameId)
      const players = (sql.playersOfGame.all(gameId) as PlayerRow[]).map(toPlayer)
      return { game: { id: game.id, code: game.lobby_code as string, status: game.status, revision: game.revision }, players }
    },

    history(gameId: string) {
      const rows = history.all(gameId) as { id: string; endedAt: string; rounds: number }[]
      return rows.map(({ id, endedAt, rounds }) => ({ endedAt, rounds, ...ranking(id) }))
    },

    movePlayer(gameId: string, revision: number, playerId: string, direction: 'up' | 'down') {
      return withTransaction(db, () => {
        const game = readGame(gameId)
        assertExpectedRevision(game.revision, revision)
        if (game.status !== GAME_STATUS_LOBBY) throw new LobbyError('INVALID_STATE')
        const rows = (sql.playersOfGame.all(gameId) as PlayerRow[]).filter(row => !row.eliminated)
        const index = rows.findIndex(row => row.id === playerId)
        const current = rows[index]
        const adjacent = rows[index + (direction === 'up' ? -1 : 1)]
        if (!current || !adjacent) throw new LobbyError('INVALID_STATE')
        db.prepare('UPDATE players SET turn_order = CASE id WHEN ? THEN ? ELSE ? END WHERE game_id = ? AND id IN (?, ?)')
          .run(current.id, adjacent.turn_order, current.turn_order, gameId, current.id, adjacent.id)
        audit(gameId, playerId, 'player:move', { direction, adjacent: adjacent.id })
        return bump(game)
      })
    },

    endGame(gameId: string, revision: number): number {
      return withTransaction(db, () => {
        const game = readGame(gameId)
        assertExpectedRevision(game.revision, revision)
        const closed = db.prepare(`UPDATE games SET status = 'finished', ended_at = ?
          WHERE id = ? AND status = 'playing' AND ended_at IS NULL AND EXISTS (
            SELECT 1 FROM rounds WHERE id = games.current_round_id AND game_id = games.id AND status = 'ended'
          )`).run(now(), gameId)
        if (!closed.changes) throw new LobbyError('INVALID_STATE')
        audit(gameId, null, 'game:end')
        return bump(game)
      })
    },

    finalResult(game: LobbyGame, view: FinalResult['view'], myName: string | null): FinalResult {
      if (game.status !== 'finished') throw new LobbyError('INVALID_STATE')
      const { standings, eliminated } = ranking(game.id)
      const next = successor.get(game.id) as { code: string; rematch: number } | undefined
      const nextCode = next && (next.rematch || view === 'host') ? next.code : null
      return { view, ...(view === 'board' ? {} : { gameId: game.id }), revision: game.revision, standings, eliminated, nextCode, myName }
    },

    nextGame(gameId: string, revision: number, sessionId: string, rematch: boolean): number {
      return withTransaction(db, () => {
        const game = readGame(gameId)
        assertExpectedRevision(game.revision, revision)
        if (game.status !== 'finished' || successor.get(gameId)) throw new LobbyError('INVALID_STATE')
        if (rematch && !db.prepare('SELECT 1 FROM players WHERE game_id = ? AND eliminated = 0').get(gameId)) throw new LobbyError('INVALID_STATE')
        const nextGameId = newId()
        sql.insertGame.run(nextGameId, allocateCode(), now())
        db.prepare('UPDATE host_plans SET game_id=? WHERE game_id=?').run(nextGameId, gameId)
        const moved = db.prepare('UPDATE host_sessions SET game_id = ? WHERE id = ? AND game_id = ? AND revoked_at IS NULL')
          .run(nextGameId, sessionId, gameId)
        if (!moved.changes) throw new LobbyError('FORBIDDEN')
        audit(gameId, null, 'game:next', { nextGameId, rematch })
        audit(nextGameId, null, 'game:create', rematch ? { rematchOf: gameId } : {})
        return bump(game)
      })
    },

    /** Host lifecycle intents; returns the new revision. */
    applyHostAction(
      gameId: string,
      expectedRevision: number,
      action: HostPlayerIntent,
      payload: { playerId: string; username?: string }
    ): number {
      return withTransaction(db, () => {
        const game = readGame(gameId)
        assertExpectedRevision(game.revision, expectedRevision)
        if (game.status === 'finished') throw new LobbyError('INVALID_STATE')
        const player = targetPlayer(gameId, payload.playerId)
        assertHostActionAllowed(action, playerStatusOf(player))
        switch (action) {
          case 'player:rename': {
            const username = checkedUsername(payload.username)
            const owner = sql.playerByKey.get(gameId, username.key) as { id: string } | undefined
            if (owner && owner.id !== player.id) throw new LobbyError('USERNAME_TAKEN')
            sql.renamePlayer.run(username.username, username.key, player.id)
            audit(gameId, player.id, action, { from: player.username, to: username.username })
            break
          }
          case 'player:disable':
          case 'player:reactivate':
            sql.setActive.run(action === 'player:reactivate' ? 1 : 0, player.id)
            audit(gameId, player.id, action)
            if (action === 'player:disable') options.onPlayerDeactivated?.(gameId, player.id)
            break
          case 'player:eliminate':
            // Logical removal: the row and its session stay for history/audit.
            sql.eliminate.run(player.id)
            audit(gameId, player.id, action)
            options.onPlayerDeactivated?.(gameId, player.id)
            break
        }
        return bump(game)
      })
    },

    /** Presence only (volatile): true when the change was persisted. */
    setPlayerConnected(playerId: string, connected: boolean): boolean {
      const value = connected ? 1 : 0
      return sql.setConnected.run(value, playerId, value).changes === 1
    },

    /** Startup: no socket survives a restart, so stored presence is cleared. */
    resetPresence(): number {
      return sql.resetPresence.run().changes
    }
  }
}

function isKnownStatus(status: string): status is GameStatus {
  return status === GAME_STATUS_LOBBY || status === GAME_STATUS_PLAYING || status === 'finished'
}
