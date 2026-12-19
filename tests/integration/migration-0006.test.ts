import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createGameStateReader } from '../../server/lib/game/state'
import { useTempDirs } from '../support/temp-dir'

/**
 * Upgrade of a populated database (0001–0005) to 0006_reveal_rounds:
 * reveal_rounds rounds started before the migration (they answered ENGINE_PENDING)
 * become playable (active → waiting for the first cycle, nobody in turn,
 * default prize; ended → round_ended); rounds of other modes stay untouched.
 */

const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

const all = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))

describe('migration 0006_reveal_rounds on a populated database', () => {
  it('backfills existing reveal rounds and leaves the other modes untouched', () => {
    const db = openDatabase(join(temp.create(), 'upgrade.sqlite'))
    open.push(db)
    applyMigrations(db, all.filter((migration) => migration.version <= 5))
    const now = '2026-10-08T00:00:00.000Z'
    const insertGame = db.prepare("INSERT INTO games (id, status, revision, lobby_code, created_at) VALUES (?, 'playing', 1, ?, ?)")
    insertGame.run('g1', 'ABCDEF', now)
    insertGame.run('g2', 'GHJKMN', now)
    const player = db.prepare('INSERT INTO players (id, game_id, username, username_norm, turn_order, joined_at) VALUES (?, ?, ?, ?, ?, ?)')
    player.run('p1', 'g1', 'Mario', 'mario', 1, now)
    player.run('p2', 'g2', 'Luigi', 'luigi', 1, now)
    const round = db.prepare(
      `INSERT INTO rounds (id, game_id, ordinal, mode_id, status, started_at, phrase_text, current_player_id, revealed_json, used_letters, timer_duration_ms, timer_ends_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, 'RITORNO AL FUTURO', ?, '[]', '', ?, ?)`
    )
    round.run('r-ended', 'g1', 1, 'reveal_rounds', 'ended', now, 'p1', null, null)
    round.run('r-active', 'g1', 2, 'reveal_rounds', 'active', now, 'p1', 20_000, 1_700_000_000_000)
    round.run('r-classic', 'g2', 1, 'classic', 'active', now, 'p2', null, null)
    db.prepare("UPDATE games SET current_round_id = 'r-active' WHERE id = 'g1'").run()
    db.prepare("UPDATE games SET current_round_id = 'r-classic' WHERE id = 'g2'").run()

    expect(applyMigrations(db, all).applied.map((migration) => migration.fileName)).toEqual(['0006_reveal_rounds.sql', '0007_time_modes.sql', '0008_content_changes.sql', '0009_round_controls.sql', '0010_automatic_games.sql', '0011_host_plans.sql', '0012_phrase_languages.sql'])

    const rows = db.prepare('SELECT id, reveal_phase, reveal_prize, current_player_id, timer_duration_ms FROM rounds ORDER BY id').all()
    expect(rows).toEqual([
      { id: 'r-active', reveal_phase: 'between_cycles', reveal_prize: 1000, current_player_id: null, timer_duration_ms: null },
      { id: 'r-classic', reveal_phase: null, reveal_prize: null, current_player_id: 'p2', timer_duration_ms: null },
      { id: 'r-ended', reveal_phase: 'round_ended', reveal_prize: 1000, current_player_id: 'p1', timer_duration_ms: null }
    ])
    const reader = createGameStateReader(db)
    expect(reader.load('g1').round?.reveal).toEqual({ phase: 'between_cycles', cycle: 0, turnSeconds: null, queue: [], queuePos: 0, prize: 1000 })
    expect(reader.load('g2').round?.reveal).toBeNull()
  })
})
