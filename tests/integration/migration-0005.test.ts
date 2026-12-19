import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { classicRefusal } from '../../shared/game/classic'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { classicStateFor } from '../../server/lib/game/snapshots'
import { createGameStateReader } from '../../server/lib/game/state'
import { useTempDirs } from '../support/temp-dir'

/**
 * Upgrade of a populated database (migrations 0001–0004) to
 * 0005_classic_engine: the rebuilt player_bonuses keeps every row, its index
 * and its foreign key; a round started before the engine reads back with the
 * engine defaults and no wheel (the spin is refused, the Host can end it).
 */

const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

const all = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))

describe('migration 0005_classic_engine on a populated database', () => {
  it('keeps inventories and rounds, recreates the index and reads legacy rounds with engine defaults', () => {
    const db = openDatabase(join(temp.create(), 'upgrade.sqlite'))
    open.push(db)
    applyMigrations(db, all.filter((migration) => migration.version <= 4))
    const now = '2026-10-08T00:00:00.000Z'
    db.prepare("INSERT INTO games (id, status, revision, lobby_code, created_at) VALUES ('g1', 'playing', 3, 'ABCDEF', ?)").run(now)
    const player = db.prepare('INSERT INTO players (id, game_id, username, username_norm, turn_order, joined_at, round_score) VALUES (?, ?, ?, ?, ?, ?, ?)')
    player.run('p1', 'g1', 'Mario', 'mario', 1, now, 700)
    player.run('p2', 'g1', 'Luigi', 'luigi', 2, now, 0)
    db.prepare(
      "INSERT INTO rounds (id, game_id, ordinal, mode_id, status, started_at, phrase_text, current_player_id, revealed_json, used_letters) VALUES ('r1', 'g1', 1, 'classic', 'active', ?, 'RITORNO AL FUTURO', 'p1', '[]', '')"
    ).run(now)
    db.prepare("UPDATE games SET current_round_id = 'r1' WHERE id = 'g1'").run()
    const bonus = db.prepare('INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at) VALUES (?, ?, ?, ?, ?)')
    bonus.run('g1', 'p1', 'shield', 2, now)
    bonus.run('g1', 'p1', 'joker', 1, now)
    bonus.run('g1', 'p2', 'free_vowel', 3, now)

    // The runtime always applies the whole chain (0006 adds the Reveal Rounds columns, NULL/defaults for this round).
    expect(applyMigrations(db, all).applied.map((migration) => migration.fileName)).toEqual(['0005_classic_engine.sql', '0006_reveal_rounds.sql', '0007_time_modes.sql', '0008_content_changes.sql', '0009_round_controls.sql', '0010_automatic_games.sql', '0011_host_plans.sql', '0012_phrase_languages.sql'])

    expect(db.prepare('SELECT player_id, bonus_type, quantity FROM player_bonuses ORDER BY player_id, bonus_type').all()).toEqual([
      { player_id: 'p1', bonus_type: 'joker', quantity: 1 },
      { player_id: 'p1', bonus_type: 'shield', quantity: 2 },
      { player_id: 'p2', bonus_type: 'free_vowel', quantity: 3 }
    ])
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'player_bonuses' AND name = 'idx_player_bonuses_game'").get()).toBeTruthy()
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'player_bonuses_0004'").get()).toBeUndefined()
    expect(db.pragma('foreign_key_check')).toEqual([])
    // The rebuilt table still enforces the composite foreign key.
    expect(() => bonus.run('other-game', 'p1', 'double', 1, now)).toThrow(/FOREIGN KEY/)

    const state = createGameStateReader(db).load('g1')
    expect(state.round?.engine).toMatchObject({ turn: { phase: 'awaiting_action', doubleArmed: false, pendingSpin: null }, duplicateRule: 'perdi_turno', wheel: null, activeBonusTypes: [], consumedSectorIds: [], winnerPlayerId: null, lastEvent: null })
    expect(state.players.find((item) => item.id === 'p1')?.bonuses).toEqual({ shield: 2, joker: 1 })
    // A pre-engine round has no wheel: the spin is refused, everything else keeps working.
    const classic = classicStateFor(state, 'p1')
    expect(classic && classicRefusal(classic, { type: 'spin' })).toBe('WHEEL_UNAVAILABLE')
    expect(classic && classicRefusal(classic, { type: 'vowel', letter: 'O', useFreeVowel: false })).toBeNull()
    expect(classic && classicRefusal(classic, { type: 'solve' })).toBeNull()
  })
})
