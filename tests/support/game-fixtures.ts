import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { indexesOfLetters, normalizePhraseText } from '../../shared/game/phrase'
import type { GameMode } from '../../shared/schemas/content'

/**
 * Test fixture for in-game state. The read model only reads and projects
 * round state; the intents that write it live in the engines, so tests put
 * a game in `playing` with plain SQL on the real migrated schema. Used by the
 * integration suite (runtime database) and by E2E (the production server's
 * temporary database, opened from the test process).
 */

export type SeedRoundInput = {
  phrase: string
  mode?: GameMode
  ordinal?: number
  plannedRounds?: number | null
  category?: string | null
  status?: 'active' | 'ended'
  hints?: Array<{ id: string; text: string; enabled?: boolean }>
  selectedHintId?: string | null
  showHints?: boolean
  vowelCost?: number
  /** Letters whose every occurrence is revealed (and recorded as used). */
  revealLetters?: string
  /** Extra used letters that are not in the phrase. */
  missedLetters?: string
  /** Reveal every letter tile (solved round). */
  revealAll?: boolean
  /** Username of the current player. */
  currentPlayer?: string | null
  scores?: Record<string, { score?: number; roundScore?: number }>
  timer?: { durationMs: number; endsAtMs?: number; remainingMs?: number } | null
}

type Db = Database.Database

export function gameIdByCode(db: Db, code: string): string {
  const row = db.prepare('SELECT id FROM games WHERE lobby_code = ?').get(code) as { id: string } | undefined
  if (!row) throw new Error(`no game with code ${code}`)
  return row.id
}

/** Puts the game in `playing` with a current round; bumps the revision like a real mutation. */
export function seedRound(db: Db, gameId: string, input: SeedRoundInput): { roundId: string } {
  const text = normalizePhraseText(input.phrase)
  const reveal = input.revealLetters ?? ''
  const revealed = input.revealAll
    ? Array.from(text).flatMap((char, index) => (/^\p{L}$/u.test(char) ? [index] : []))
    : indexesOfLetters(text, Array.from(reveal))
  const used = Array.from(new Set(Array.from(`${reveal}${input.missedLetters ?? ''}`.toUpperCase()))).join('')
  const playerId = (username: string): string => {
    const row = db.prepare('SELECT id FROM players WHERE game_id = ? AND username = ?').get(gameId, username) as { id: string } | undefined
    if (!row) throw new Error(`no player ${username}`)
    return row.id
  }
  const roundId = randomUUID()
  const ordinal = input.ordinal ?? 1
  // BEGIN IMMEDIATE: a deferred transaction that reads and then writes fails at once (SQLITE_BUSY_SNAPSHOT, no waiting) when the
  // server commits in between; an immediate one takes the write lock first and waits for it within the busy timeout.
  db.transaction(() => {
    db.prepare('DELETE FROM rounds WHERE game_id = ? AND ordinal = ?').run(gameId, ordinal)
    db.prepare(
      `INSERT INTO rounds (id, game_id, ordinal, mode_id, phrase_id, status, started_at, phrase_text, category, hints_json,
         selected_hint_id, current_player_id, revealed_json, used_letters, timer_duration_ms, timer_ends_at_ms, timer_remaining_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      roundId,
      gameId,
      ordinal,
      input.mode ?? 'classic',
      'fixture-phrase',
      input.status ?? 'active',
      new Date().toISOString(),
      text,
      input.category ?? null,
      JSON.stringify((input.hints ?? []).map((hint) => ({ enabled: true, ...hint }))),
      input.selectedHintId ?? null,
      input.currentPlayer ? playerId(input.currentPlayer) : null,
      JSON.stringify(revealed),
      used,
      input.timer?.durationMs ?? null,
      input.timer?.endsAtMs ?? null,
      input.timer?.remainingMs ?? null
    )
    for (const [username, score] of Object.entries(input.scores ?? {})) {
      db.prepare('UPDATE players SET score = ?, round_score = ? WHERE id = ?').run(score.score ?? 0, score.roundScore ?? 0, playerId(username))
    }
    db.prepare(
      "UPDATE games SET status = 'playing', current_round_id = ?, planned_rounds = ?, show_hints = ?, vowel_cost = ?, revision = revision + 1 WHERE id = ?"
    ).run(roundId, input.plannedRounds ?? null, input.showHints ? 1 : 0, input.vowelCost ?? 500, gameId)
  }).immediate()
  return { roundId }
}

/** Partial updates of an already seeded game (hint toggle, selected hint, reveals). */
export function updateRound(
  db: Db,
  gameId: string,
  change: { showHints?: boolean; selectedHintId?: string | null; revealLetters?: string; clearRound?: boolean }
): void {
  // BEGIN IMMEDIATE: a deferred transaction that reads and then writes fails at once (SQLITE_BUSY_SNAPSHOT, no waiting) when the
  // server commits in between; an immediate one takes the write lock first and waits for it within the busy timeout.
  db.transaction(() => {
    const game = db.prepare('SELECT current_round_id FROM games WHERE id = ?').get(gameId) as { current_round_id: string | null }
    if (change.showHints !== undefined) db.prepare('UPDATE games SET show_hints = ? WHERE id = ?').run(change.showHints ? 1 : 0, gameId)
    if (game.current_round_id && change.selectedHintId !== undefined) {
      db.prepare('UPDATE rounds SET selected_hint_id = ? WHERE id = ?').run(change.selectedHintId, game.current_round_id)
    }
    if (game.current_round_id && change.revealLetters) {
      const round = db.prepare('SELECT phrase_text, revealed_json, used_letters FROM rounds WHERE id = ?').get(game.current_round_id) as {
        phrase_text: string
        revealed_json: string
        used_letters: string
      }
      const revealed = new Set<number>([...(JSON.parse(round.revealed_json) as number[]), ...indexesOfLetters(round.phrase_text, Array.from(change.revealLetters))])
      const used = Array.from(new Set(Array.from(round.used_letters + change.revealLetters.toUpperCase()))).join('')
      db.prepare('UPDATE rounds SET revealed_json = ?, used_letters = ? WHERE id = ?').run(JSON.stringify([...revealed].sort((a, b) => a - b)), used, game.current_round_id)
    }
    if (change.clearRound) db.prepare('UPDATE games SET current_round_id = NULL WHERE id = ?').run(gameId)
    db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ?').run(gameId)
  }).immediate()
}

/** Sets a player's bonus quantity by registry id (grants belong to the engine; tests seed inventories directly). */
export function setBonus(db: Db, gameId: string, username: string, type: string, quantity: number): void {
  const row = db.prepare('SELECT id FROM players WHERE game_id = ? AND username = ?').get(gameId, username) as { id: string } | undefined
  if (!row) throw new Error(`no player ${username}`)
  db.prepare(
    `INSERT INTO player_bonuses (game_id, player_id, bonus_type, quantity, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(player_id, bonus_type) DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at`
  ).run(gameId, row.id, type, quantity, new Date().toISOString())
}
