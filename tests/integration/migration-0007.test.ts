import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createGameStateReader } from '../../server/lib/game/state'
import { useTempDirs } from '../support/temp-dir'

/**
 * Upgrade of a populated database (0001–0006) to 0007_time_modes:
 * Flash, Flash Progressive and Timed rounds started before the migration (they
 * answered ENGINE_PENDING) become playable with the default values: an
 * active flash round is open with nobody answering (tiles drawn at its first
 * flash), an active Timed round is ready with its runner and the phrase
 * filter of its audited start; ended rounds are marked ended; other modes
 * stay untouched.
 */

const temp = useTempDirs()
const open: SqliteDatabase[] = []
afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

const all = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))

describe('migration 0007_time_modes on a populated database', () => {
  it('backfills Flash, Flash Progressive and Timed rounds and leaves the other modes untouched', () => {
    const db = openDatabase(join(temp.create(), 'upgrade.sqlite'))
    open.push(db)
    applyMigrations(db, all.filter((migration) => migration.version <= 6))
    const now = '2026-10-09T00:00:00.000Z'
    const insertGame = db.prepare("INSERT INTO games (id, status, revision, lobby_code, created_at) VALUES (?, 'playing', 1, ?, ?)")
    const games = ['ABCDEF', 'GHJKMN', 'PQRSTU', 'VWXYZ2']
    games.forEach((code, index) => insertGame.run(`g${index + 1}`, code, now))
    const player = db.prepare('INSERT INTO players (id, game_id, username, username_norm, turn_order, joined_at) VALUES (?, ?, ?, ?, ?, ?)')
    games.forEach((_, index) => player.run(`p${index + 1}`, `g${index + 1}`, `Giocatore${index + 1}`, `giocatore${index + 1}`, 1, now))
    const round = db.prepare(
      `INSERT INTO rounds (id, game_id, ordinal, mode_id, status, started_at, phrase_text, current_player_id, revealed_json, used_letters)
       VALUES (?, ?, ?, ?, ?, ?, 'RITORNO AL FUTURO', ?, '[]', '')`
    )
    round.run('r-flash', 'g1', 1, 'flash', 'active', now, 'p1')
    round.run('r-progressive', 'g2', 1, 'flash_progressive', 'active', now, 'p2')
    round.run('r-timed', 'g3', 1, 'timed', 'active', now, 'p3')
    round.run('r-timed-old', 'g3', 2, 'timed', 'ended', now, 'p3')
    round.run('r-classic', 'g4', 1, 'classic', 'active', now, 'p4')
    db.prepare(
      `INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at)
       VALUES ('a1', 'g3', 'r-timed', NULL, 'game:start', '{"ordinal":1,"mode":"timed","language":"it","difficulty":"facile","tag":"cinema","allowRepeat":true}', 0, ?)`
    ).run(now)
    games.forEach((_, index) => db.prepare('UPDATE games SET current_round_id = ? WHERE id = ?').run(['r-flash', 'r-progressive', 'r-timed', 'r-classic'][index], `g${index + 1}`))

    expect(applyMigrations(db, all).applied.map((migration) => migration.fileName)).toEqual(['0007_time_modes.sql', '0008_content_changes.sql', '0009_round_controls.sql', '0010_automatic_games.sql', '0011_host_plans.sql', '0012_phrase_languages.sql'])

    const rows = db
      .prepare('SELECT id, flash_phase, flash_seconds, flash_prize, flash_steps_json, timed_phase, timed_phrase_index, current_player_id, timer_duration_ms FROM rounds ORDER BY id')
      .all()
    expect(rows).toEqual([
      { id: 'r-classic', flash_phase: null, flash_seconds: null, flash_prize: null, flash_steps_json: null, timed_phase: null, timed_phrase_index: 0, current_player_id: 'p4', timer_duration_ms: null },
      { id: 'r-flash', flash_phase: 'open', flash_seconds: 3, flash_prize: 1000, flash_steps_json: null, timed_phase: null, timed_phrase_index: 0, current_player_id: null, timer_duration_ms: null },
      {
        id: 'r-progressive',
        flash_phase: 'open',
        flash_seconds: 3,
        flash_prize: null,
        flash_steps_json: '[{"tiles":3,"prize":5000},{"tiles":2,"prize":3000},{"tiles":1,"prize":1500}]',
        timed_phase: null,
        timed_phrase_index: 0,
        current_player_id: null,
        timer_duration_ms: null
      },
      { id: 'r-timed', flash_phase: null, flash_seconds: null, flash_prize: null, flash_steps_json: null, timed_phase: 'ready', timed_phrase_index: 1, current_player_id: 'p3', timer_duration_ms: 90_000 },
      { id: 'r-timed-old', flash_phase: null, flash_seconds: null, flash_prize: null, flash_steps_json: null, timed_phase: 'round_ended', timed_phrase_index: 1, current_player_id: 'p3', timer_duration_ms: null }
    ])

    const reader = createGameStateReader(db)
    expect(reader.load('g1').round?.flash).toEqual({ phase: 'open', count: 0, tiles: [], seconds: 3, prize: 1000, steps: null, lockouts: [], ticks: { base: null, last: null } })
    expect(reader.load('g2').round?.flash).toMatchObject({ phase: 'open', prize: null, steps: [{ tiles: 3, prize: 5000 }, { tiles: 2, prize: 3000 }, { tiles: 1, prize: 1500 }] })
    expect(reader.load('g3').round?.timed).toEqual({
      phase: 'ready',
      config: {
        durationSeconds: 90,
        phraseLimit: 5,
        revealSeconds: 5,
        points: 1000,
        bonusSeconds: 0,
        wrongPenaltySeconds: 5,
        skipAllowed: true,
        skipPenaltySeconds: 5,
        language: 'it',
        difficulty: 'facile',
        tag: 'cinema',
        allowRepeat: true
      },
      phraseIndex: 1,
      nextRevealAtMs: null,
      revealRemainingMs: null,
      history: [],
      ticks: { base: null, last: null },
      startedAtMs: null
    })
    expect(reader.load('g4').round).toMatchObject({ flash: null, timed: null })
  })
})
