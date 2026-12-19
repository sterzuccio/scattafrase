import { SourceSchema, type Source } from '../../../shared/game/languages.ts'
import { z } from 'zod'
import { GAME_MODES, type GameMode } from '../../../shared/schemas/content.ts'
import type { RoundStatus } from '../../../shared/game/contract.ts'
import { letterIndexes, normalizePhraseText } from '../../../shared/game/phrase.ts'
import { DUPLICATE_RULES, TURN_PHASES, type ClassicTurn, type DuplicateRule, type RoundEventRecord } from '../../../shared/game/classic.ts'
import type { WheelSnapshot } from '../../../shared/game/wheel.ts'
import { REVEAL_PHASES, type RevealPhase, type RevealState } from '../../../shared/game/reveal.ts'
import { FLASH_PHASES, FlashStepsSchema, isFlashMode, type FlashPhase, type FlashState } from '../../../shared/game/flash.ts'
import { TIMED_OUTCOMES, TIMED_PHASES, TimedStoredConfigSchema, type TimedHistoryEntry, type TimedOutcome, type TimedPhase, type TimedState } from '../../../shared/game/timed.ts'
import type { TimerRecord } from '../../../shared/game/timer.ts'
import type { GameStatus, PlayerStatus } from '../../../shared/lobby/contract.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'
import { playerStatusOf } from '../lobby/rules.ts'

/**
 * Canonical in-game state read model.
 *
 * Reads the game header, the roster with scores and the current round from
 * SQLite. It is server-internal: role projections (`snapshots.ts`) decide what
 * each view may see. The round's `phraseText` and `hints` are the solution and
 * the Host's hint list, so they never leave the server as such.
 *
 * Writes to these columns belong to the phases that own them; they must store
 * the normalized phrase text and letter-tile indexes only (checked here).
 */

export type RoundHint = { id: string; text: string; enabled: boolean }

export type RoundRecord = {
  id: string
  ordinal: number
  mode: GameMode
  status: RoundStatus
  phraseId: string | null
  sources?: Source[]
  language: string
  phraseText: string
  category: string | null
  hints: RoundHint[]
  selectedHintId: string | null
  currentPlayerId: string | null
  /** Revealed tile indexes into the normalized phrase text. */
  revealed: number[]
  usedLetters: string[]
  timer: TimerRecord
  /** Classic engine state; defaults for rounds of other modes. */
  engine: RoundEngineRecord
  /** Reveal Rounds state; null for rounds of other modes. */
  reveal: RevealState | null
  /** Flash / Flash Progressive state; null for rounds of other modes. */
  flash: FlashState | null
  /** Timed run state; null for rounds of other modes. */
  timed: TimedState | null
}

export type RoundEngineRecord = {
  /** Persisted turn state; `round_ended` whenever the round is ended. */
  turn: ClassicTurn
  duplicateRule: DuplicateRule
  winnerPlayerId: string | null
  lastEvent: RoundEventRecord | null
  /** Wheel snapshot of the round; null for modes without the wheel (or rounds started before the wheel modes existed). */
  wheel: WheelSnapshot | null
  /** Bonus types active in this round (locked for the whole round). */
  activeBonusTypes: string[]
  /** Bonus-sector instances that already awarded their bonus in this round. */
  consumedSectorIds: string[]
}

export type GamePlayerRecord = {
  id: string
  username: string
  status: PlayerStatus
  connected: boolean
  score: number
  roundScore: number
  turnOrder: number
  joinedAt: string
  /** Bonus inventory: quantity per bonus id (generic, registry-validated by the projections). */
  bonuses: Record<string, number>
}

export type GameStateRecord = {
  game: {
    id: string
    code: string
    status: GameStatus
    revision: number
    vowelCost: number
    showHints: boolean
    plannedRounds: number | null
    /** Ordinal of the latest round started (0 before the first). */
    roundsPlayed: number
  }
  /** Every player of the game (eliminated included), in turn order. */
  players: GamePlayerRecord[]
  /** The current round; null in the lobby or between rounds. */
  round: RoundRecord | null
}

type GameRow = {
  id: string
  status: string
  revision: number
  lobby_code: string | null
  vowel_cost: number
  show_hints: number
  planned_rounds: number | null
  current_round_id: string | null
  ended_at: string | null
}

type PlayerRow = {
  id: string
  username: string
  active: number
  eliminated: number
  connected: number
  score: number
  round_score: number
  turn_order: number
  joined_at: string
}

type RoundRow = {
  id: string
  game_id: string
  ordinal: number
  mode_id: string
  phrase_id: string | null
  status: string
  sources_json: string | null
  phrase_language: string | null
  phrase_text: string | null
  category: string | null
  hints_json: string
  selected_hint_id: string | null
  current_player_id: string | null
  revealed_json: string
  used_letters: string
  timer_duration_ms: number | null
  timer_ends_at_ms: number | null
  timer_remaining_ms: number | null
  wheel_json: string | null
  duplicate_rule: string
  turn_phase: string
  double_armed: number
  pending_sector_id: string | null
  pending_sector_index: number | null
  pending_sector_type: string | null
  pending_value: number | null
  pending_double: number
  winner_player_id: string | null
  last_event_json: string | null
  reveal_phase: string | null
  reveal_cycle: number
  reveal_turn_seconds: number | null
  reveal_queue_json: string
  reveal_queue_pos: number
  reveal_prize: number | null
  flash_phase: string | null
  flash_count: number
  flash_tiles_json: string
  flash_seconds: number | null
  flash_prize: number | null
  flash_steps_json: string | null
  flash_lockouts_json: string
  timed_phase: string | null
  timed_config_json: string | null
  timed_phrase_index: number
  timed_next_reveal_at_ms: number | null
  timed_reveal_remaining_ms: number | null
  tick_base_revision: number | null
  tick_revision: number | null
  timed_started_at_ms: number | null
}

const HintsSchema = z.array(z.object({ id: z.string().min(1), text: z.string().min(1), enabled: z.boolean().default(true) }))
const RevealedSchema = z.array(z.number().int().nonnegative())
const WheelSnapshotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sectors: z.array(z.object({ id: z.string().min(1), index: z.number().int().nonnegative(), type: z.string().min(1), value: z.number().int().nonnegative().nullable() })).min(1)
})
const QueueSchema = z.array(z.string().min(1))
const EventRecordSchema = z.object({ seq: z.number().int().nonnegative(), playerId: z.string().nullable(), event: z.object({ kind: z.string() }).passthrough() })

const KNOWN_GAME_STATUSES: readonly string[] = ['lobby', 'playing']
const ROUND_STATUSES: readonly string[] = ['active', 'ended']

export type GameStateReader = ReturnType<typeof createGameStateReader>

export function createGameStateReader(db: SqliteDatabase) {
  const sql = {
    game: db.prepare(
      'SELECT id, status, revision, lobby_code, vowel_cost, show_hints, planned_rounds, current_round_id, ended_at FROM games WHERE id = ?'
    ),
    players: db.prepare(
      'SELECT id, username, active, eliminated, connected, score, round_score, turn_order, joined_at FROM players WHERE game_id = ? ORDER BY turn_order, joined_at'
    ),
    round: db.prepare('SELECT * FROM rounds WHERE id = ? AND game_id = ?'),
    roundsPlayed: db.prepare('SELECT COALESCE(MAX(ordinal), 0) AS n FROM rounds WHERE game_id = ?'),
    bonuses: db.prepare('SELECT player_id AS playerId, bonus_type AS type, quantity FROM player_bonuses WHERE game_id = ?'),
    activeBonuses: db.prepare('SELECT bonus_type AS type FROM round_active_bonuses WHERE round_id = ? ORDER BY rowid'),
    awards: db.prepare('SELECT sector_id AS sectorId FROM round_bonus_awards WHERE round_id = ? ORDER BY rowid'),
    history: db.prepare('SELECT seq, phrase_id AS phraseId, phrase_text AS text, outcome, points FROM round_phrases WHERE round_id = ? ORDER BY seq')
  }

  const toEngine = (row: RoundRow): RoundEngineRecord => {
    if (!(TURN_PHASES as readonly string[]).includes(row.turn_phase) || !(DUPLICATE_RULES as readonly string[]).includes(row.duplicate_rule)) {
      throw new Error(`round ${row.id} has an unknown engine state`)
    }
    const phase = row.status === 'ended' ? 'round_ended' : (row.turn_phase as ClassicTurn['phase'])
    const pending = row.pending_sector_id !== null
    // A pending spin exists exactly while the consonant is awaited (written in one transaction by the engine).
    if (row.status === 'active' && pending !== (phase === 'awaiting_consonant')) throw new Error(`round ${row.id} has an inconsistent pending spin`)
    const wheel = row.wheel_json === null ? null : WheelSnapshotSchema.parse(JSON.parse(row.wheel_json))
    return {
      turn: {
        phase,
        doubleArmed: phase === 'awaiting_action' && row.double_armed === 1,
        pendingSpin:
          phase === 'awaiting_consonant' && pending
            ? {
                sectorId: row.pending_sector_id as string,
                sectorIndex: row.pending_sector_index ?? 0,
                type: row.pending_sector_type === 'jackpot' ? 'jackpot' : 'money',
                value: row.pending_value ?? 0,
                doubled: row.pending_double === 1
              }
            : null
      },
      duplicateRule: row.duplicate_rule as DuplicateRule,
      winnerPlayerId: row.winner_player_id,
      lastEvent: row.last_event_json === null ? null : (EventRecordSchema.parse(JSON.parse(row.last_event_json)) as unknown as RoundEventRecord),
      wheel,
      activeBonusTypes: (sql.activeBonuses.all(row.id) as Array<{ type: string }>).map((item) => item.type),
      consumedSectorIds: (sql.awards.all(row.id) as Array<{ sectorId: string }>).map((item) => item.sectorId)
    }
  }

  const toReveal = (row: RoundRow): RevealState | null => {
    if (row.reveal_phase === null) return null
    if (!(REVEAL_PHASES as readonly string[]).includes(row.reveal_phase)) throw new Error(`round ${row.id} has an unknown reveal phase`)
    const phase = row.status === 'ended' ? 'round_ended' : (row.reveal_phase as RevealPhase)
    const queue = QueueSchema.parse(JSON.parse(row.reveal_queue_json))
    // During a turn the current player is the queue entry at the persisted position (written in one transaction).
    if ((phase === 'player_turn' || phase === 'awaiting_judgement') && queue[row.reveal_queue_pos] !== row.current_player_id) {
      throw new Error(`round ${row.id} has an inconsistent reveal turn`)
    }
    return { phase, cycle: row.reveal_cycle, turnSeconds: row.reveal_turn_seconds, queue, queuePos: row.reveal_queue_pos, prize: row.reveal_prize ?? 0 }
  }

  /** Flash / Flash Progressive: phase, tiles (letter tiles only), config and lockouts, written in one transaction by the engine. */
  const toFlash = (row: RoundRow, letters: ReadonlySet<number>): FlashState | null => {
    if (row.flash_phase === null) return null
    if (!(FLASH_PHASES as readonly string[]).includes(row.flash_phase) || !isFlashMode(row.mode_id as GameMode)) throw new Error(`round ${row.id} has an unknown flash state`)
    const phase = row.status === 'ended' ? 'round_ended' : (row.flash_phase as FlashPhase)
    const tiles = RevealedSchema.parse(JSON.parse(row.flash_tiles_json))
    if (tiles.some((index) => !letters.has(index)) || new Set(tiles).size !== tiles.length) throw new Error(`round ${row.id} flashes a tile that is not a letter`)
    const steps = row.mode_id === 'flash_progressive' ? FlashStepsSchema.parse(JSON.parse(row.flash_steps_json ?? 'null')) : null
    if (row.flash_seconds === null || (steps === null && row.flash_prize === null)) throw new Error(`round ${row.id} has an incomplete flash configuration`)
    if (steps !== null && row.flash_count > steps.length) throw new Error(`round ${row.id} is past its last flash step`)
    // Somebody answers exactly while a judgement is awaited; a running flash has its deadline.
    if (row.status === 'active' && (phase === 'awaiting_judgement') !== (row.current_player_id !== null)) throw new Error(`round ${row.id} has an inconsistent flash answer`)
    if (row.status === 'active' && phase === 'flashing' && row.timer_ends_at_ms === null) throw new Error(`round ${row.id} flashes without a deadline`)
    return {
      phase,
      count: row.flash_count,
      tiles,
      seconds: row.flash_seconds,
      prize: steps === null ? row.flash_prize : null,
      steps,
      lockouts: QueueSchema.parse(JSON.parse(row.flash_lockouts_json)),
      ticks: { base: row.tick_base_revision, last: row.tick_revision }
    }
  }

  /** Timed run: phase, rules + phrase filter, current phrase and the phrases already played. */
  const toTimed = (row: RoundRow): TimedState | null => {
    if (row.timed_phase === null) return null
    if (!(TIMED_PHASES as readonly string[]).includes(row.timed_phase) || row.mode_id !== 'timed') throw new Error(`round ${row.id} has an unknown timed state`)
    const phase = row.status === 'ended' ? 'round_ended' : (row.timed_phase as TimedPhase)
    const config = TimedStoredConfigSchema.parse(JSON.parse(row.timed_config_json ?? 'null'))
    const history = (sql.history.all(row.id) as Array<{ seq: number; phraseId: string | null; text: string; outcome: string; points: number }>).map(
      (entry): TimedHistoryEntry => {
        if (!(TIMED_OUTCOMES as readonly string[]).includes(entry.outcome)) throw new Error(`round ${row.id} has an unknown phrase outcome`)
        return { seq: entry.seq, phraseId: entry.phraseId, text: entry.text, outcome: entry.outcome as TimedOutcome, points: entry.points }
      }
    )
    if (row.timed_phrase_index < 1 || row.timed_phrase_index > config.phraseLimit) throw new Error(`round ${row.id} has an invalid phrase index`)
    // While the run is active the current phrase is never in the history; the clock runs exactly in `running`.
    if (row.status === 'active' && history.some((entry) => entry.seq >= row.timed_phrase_index)) throw new Error(`round ${row.id} has an inconsistent timed history`)
    if (row.status === 'active' && (phase === 'running') !== (row.timer_ends_at_ms !== null)) throw new Error(`round ${row.id} has an inconsistent timed clock`)
    if (row.status === 'active' && phase !== 'ready' && row.current_player_id === null) throw new Error(`round ${row.id} has a run without runner`)
    // A running or answering run has started; a ready one has not.
    if (row.status === 'active' && (phase === 'ready') !== (row.timed_started_at_ms === null)) throw new Error(`round ${row.id} has an inconsistent run start`)
    return {
      phase,
      config,
      phraseIndex: row.timed_phrase_index,
      nextRevealAtMs: phase === 'running' ? row.timed_next_reveal_at_ms : null,
      revealRemainingMs: phase === 'awaiting_judgement' ? row.timed_reveal_remaining_ms : null,
      history,
      ticks: { base: row.tick_base_revision, last: row.tick_revision },
      startedAtMs: row.timed_started_at_ms
    }
  }

  const toRound = (row: RoundRow): RoundRecord => {
    // Stored by the server itself; a malformed row is a server bug, not client input.
    if (row.phrase_text === null || !ROUND_STATUSES.includes(row.status) || !(GAME_MODES as readonly string[]).includes(row.mode_id)) {
      throw new Error(`round ${row.id} is not presentable`)
    }
    // Tile indexes refer to the normalized text: a non-normalized text or an
    // index that is not a letter tile would shift reveals onto other letters.
    if (normalizePhraseText(row.phrase_text) !== row.phrase_text) throw new Error(`round ${row.id} phrase is not normalized`)
    const revealed = RevealedSchema.parse(JSON.parse(row.revealed_json))
    const letters = new Set(letterIndexes(row.phrase_text))
    if (revealed.some((index) => !letters.has(index))) throw new Error(`round ${row.id} reveals a tile that is not a letter`)
    return {
      id: row.id,
      ordinal: row.ordinal,
      mode: row.mode_id as GameMode,
      status: row.status as RoundStatus,
      phraseId: row.phrase_id,
      language: row.phrase_language ?? 'it',
      sources: SourceSchema.array().parse(JSON.parse(row.sources_json ?? '[]')),
      phraseText: row.phrase_text,
      category: row.category,
      hints: HintsSchema.parse(JSON.parse(row.hints_json)),
      selectedHintId: row.selected_hint_id,
      currentPlayerId: row.current_player_id,
      revealed,
      usedLetters: Array.from(row.used_letters),
      timer: { durationMs: row.timer_duration_ms, endsAtMs: row.timer_ends_at_ms, remainingMs: row.timer_remaining_ms },
      engine: toEngine(row),
      reveal: toReveal(row),
      flash: toFlash(row, letters),
      timed: toTimed(row)
    }
  }

  const read = (gameId: string, tolerant: boolean): { state: GameStateRecord; roundUnavailable: boolean } => {
    const game = sql.game.get(gameId) as GameRow | undefined
    if (!game || game.ended_at !== null) throw new LobbyError('GAME_NOT_FOUND')
    if (!KNOWN_GAME_STATUSES.includes(game.status)) throw new LobbyError('INVALID_STATE')
    const inventory = new Map<string, Record<string, number>>()
    for (const row of sql.bonuses.all(gameId) as Array<{ playerId: string; type: string; quantity: number }>) {
      const bonuses = inventory.get(row.playerId) ?? {}
      bonuses[row.type] = row.quantity
      inventory.set(row.playerId, bonuses)
    }
    const players = (sql.players.all(gameId) as PlayerRow[]).map(
      (row): GamePlayerRecord => ({
        id: row.id,
        username: row.username,
        status: playerStatusOf(row),
        connected: row.connected === 1,
        score: row.score,
        roundScore: row.round_score,
        turnOrder: row.turn_order,
        joinedAt: row.joined_at,
        bonuses: inventory.get(row.id) ?? {}
      })
    )
    const roundRow = game.current_round_id ? (sql.round.get(game.current_round_id, gameId) as RoundRow | undefined) : undefined
    let round: RoundRecord | null = null
    let roundUnavailable = false
    if (roundRow) {
      try {
        round = toRound(roundRow)
      } catch (error) {
        if (!tolerant) throw error
        roundUnavailable = true
      }
    }
    const state: GameStateRecord = {
      game: {
        id: game.id,
        code: game.lobby_code as string,
        status: game.status as GameStatus,
        revision: game.revision,
        vowelCost: game.vowel_cost,
        showHints: game.show_hints === 1,
        plannedRounds: game.planned_rounds,
        roundsPlayed: (sql.roundsPlayed.get(gameId) as { n: number }).n
      },
      players,
      round
    }
    return { state, roundUnavailable }
  }

  return {
    /** Strict read: a round row that is not presentable throws (server bug, logged by the caller). */
    load(gameId: string): GameStateRecord {
      return read(gameId, false).state
    },
    /** Host fallback: same read, but an unpresentable round becomes `null` + `roundUnavailable` so the Host can recover. */
    loadTolerant(gameId: string): { state: GameStateRecord; roundUnavailable: boolean } {
      return read(gameId, true)
    }
  }
}
