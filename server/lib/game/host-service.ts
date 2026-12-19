import { sourcesOf } from '../../../shared/game/languages.ts'
import type { Clock } from '../../../shared/clock.ts'
import type { HostCatalog, UndoView } from '../../../shared/game/contract.ts'
import type { RoundConfig } from '../../../shared/game/intents.ts'
import { categoryLabel, firstTurnPlayer, isValidVowelCost, nextTurnPlayer, selectRandomHint } from '../../../shared/game/rules.ts'
import type { GameStatus } from '../../../shared/lobby/contract.ts'
import { formatPoints } from '../../../shared/game/contract.ts'
import type { RandomSource } from '../../../shared/random.ts'
import type { PhraseCatalog } from '../content/phrases.ts'
import type { WheelCatalog } from '../content/wheels.ts'
import { BONUS_REGISTRY } from '../../../shared/game/bonuses.ts'
import { DEFAULT_DUPLICATE_RULE, IDLE_TURN } from '../../../shared/game/classic.ts'
import { modeHasWheel } from '../../../shared/game/player.ts'
import { defaultActiveBonusTypes, wheelBonusTypes, type WheelSnapshot } from '../../../shared/game/wheel.ts'
import { createEngineStore } from './engine-store.ts'
import { createRevealStore } from './reveal-store.ts'
import { DEFAULT_REVEAL_PRIZE } from '../../../shared/game/reveal.ts'
import { isFlashMode, resolveFlashConfig, selectFlashTiles } from '../../../shared/game/flash.ts'
import { resolveTimedRules, type TimedStoredConfig } from '../../../shared/game/timed.ts'
import { createFlashStore } from './flash-store.ts'
import { createPhraseDraw } from './phrase-draw.ts'
import { createTimedStore } from './timed-store.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'
import { createTurnStore } from './turns.ts'

/**
 * Host control plane: game/round start and end, turn passing, hint
 * toggle and selection (manual/random with anti-repetition), vowel cost, score
 * correction and the undo shell. Every mutation is an IMMEDIATE transaction
 * guarded by `games.revision` (compare-and-set) and audited in `actions`.
 *
 * A round of a wheel mode snapshots its wheel, the Host's active
 * bonus set (locked until the round ends) and the Hidden Used Letters
 * duplicate rule. Turn changes and the end of a round discard the engine turn
 * state (`engine-store.ts`); gameplay itself is the Classic engine's
 * (`classic-engine.ts`). A round of Reveal Rounds, Flash, Flash
 * Progressive or Timed also starts its mode state (cycle, flash tiles and
 * settings, Timed rules and runner); `Termina manche` and `Passa turno` act
 * on it as the mode's rules say.
 *
 * Undo shell: settings and corrections (`vowel:set-cost`, `hint:toggle`,
 * `hint:select`, `turn:advance`, `score:adjust`) are reversible. `action:undo`
 * reverts the most recent one not yet undone, only if no game/round start or
 * end happened after it and the state is still the one that action produced
 * (otherwise nothing is offered: only the latest action is ever undone);
 * undoing is not itself undoable (no redo).
 */

/** A round start or end (also by a correct answer) closes every earlier undo; so does a Timed phrase change (correct answer or skip). */
const BARRIER_ACTIONS = ['game:start', 'round:start', 'round:end', 'solution:correct', 'timed:skip'] as const
/** Engine actions: a turn change is no longer the latest turn state after any of them. */
const ENGINE_ACTIONS = [
  'wheel:spin-request',
  'letter:call',
  'vowel:purchase',
  'solution:attempt',
  'solution:wrong',
  'joker:activate',
  'joker:cancel',
  'joker:select',
  'joker:confirm',
  'double:arm'
] as const

type GameRow = { id: string; status: string; revision: number; vowel_cost: number; show_hints: number; planned_rounds: number | null; current_round_id: string | null; ended_at: string | null }
type RoundRow = {
  id: string
  status: string
  reveal_phase: string | null
  reveal_queue_pos: number
  flash_phase: string | null
  timed_phase: string | null
  phrase_id: string | null
  hints_json: string
  selected_hint_id: string | null
  current_player_id: string | null
  turn_phase: string
  double_armed: number
}
type ActionRow = { rowid: number; id: string; action_type: string; payload_json: string; round_id: string | null; player_id: string | null }

type Reversible =
  | { type: 'vowel:set-cost'; before: { cost: number }; after: { cost: number } }
  | { type: 'hint:toggle'; before: { enabled: boolean }; after: { enabled: boolean } }
  | { type: 'hint:select'; before: { hintId: string | null }; after: { hintId: string | null }; mode: 'manual' | 'random' | 'ordered' }
  | { type: 'turn:advance'; before: { playerId: string | null }; after: { playerId: string | null } }
  | { type: 'score:adjust'; before: { score: number; roundScore: number }; after: { score: number; roundScore: number }; username: string }

export type HostService = ReturnType<typeof createHostService>

export function createHostService(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; catalog: PhraseCatalog; wheels: WheelCatalog }) {
  const { db, clock, random, catalog, wheels } = options
  const now = () => new Date(clock.now()).toISOString()
  const turns = createTurnStore(db, clock)
  const engine = createEngineStore(db, clock)
  const revealStore = createRevealStore(db, clock)
  const flashStore = createFlashStore(db, clock)
  const timedStore = createTimedStore(db, clock)
  const phrases = createPhraseDraw({ db, clock, random, catalog })

  const sql = {
    game: db.prepare('SELECT id, status, revision, vowel_cost, show_hints, planned_rounds, current_round_id, ended_at FROM games WHERE id = ?'),
    bump: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    round: db.prepare(
      `SELECT id, status, phrase_id, hints_json, selected_hint_id, current_player_id, turn_phase, double_armed, reveal_phase, reveal_queue_pos, flash_phase,
         timed_phase FROM rounds WHERE id = ? AND game_id = ?`
    ),
    previousRevealSeconds: db.prepare('SELECT reveal_turn_seconds AS seconds FROM rounds WHERE game_id = ? AND reveal_turn_seconds IS NOT NULL ORDER BY ordinal DESC LIMIT 1'),
    nextOrdinal: db.prepare('SELECT COALESCE(MAX(ordinal), 0) + 1 AS next FROM rounds WHERE game_id = ?'),
    insertRound: db.prepare(
      `INSERT INTO rounds (id, game_id, ordinal, mode_id, phrase_id, wheel_id, status, started_at, phrase_text, category, hints_json,
         selected_hint_id, current_player_id, revealed_json, used_letters, wheel_json, duplicate_rule, reveal_phase, reveal_turn_seconds, reveal_prize,
         flash_phase, flash_tiles_json, flash_seconds, flash_prize, flash_steps_json, timed_phase, timed_config_json, timed_phrase_index, timer_duration_ms)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, ?, '[]', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    insertActiveBonus: db.prepare('INSERT INTO round_active_bonuses (round_id, bonus_type) VALUES (?, ?)'),
    startGame: db.prepare("UPDATE games SET status = 'playing', current_round_id = ?, planned_rounds = ? WHERE id = ?"),
    setCurrentRound: db.prepare('UPDATE games SET current_round_id = ?, planned_rounds = ? WHERE id = ?'),
    endRound: db.prepare("UPDATE rounds SET status = 'ended', ended_at = ? WHERE id = ?"),
    engineAfter: db.prepare(
      `SELECT 1 FROM actions WHERE game_id = ? AND rowid > ? AND action_type IN (${ENGINE_ACTIONS.map(() => '?').join(', ')}) LIMIT 1`
    ),
    resetRoundScores: db.prepare('UPDATE players SET round_score = 0 WHERE game_id = ?'),
    gameUsage: db.prepare('SELECT phrase_id AS phraseId FROM phrase_usage WHERE game_id = ? AND use_count > 0'),
    hintUsage: db.prepare('SELECT hint_id AS hintId, use_count AS count FROM hint_usage WHERE game_id = ? AND phrase_id = ?'),
    useHint: db.prepare(
      `INSERT INTO hint_usage (game_id, phrase_id, hint_id, use_count, first_used_at, last_used_at) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(game_id, phrase_id, hint_id) DO UPDATE SET use_count = use_count + 1, last_used_at = excluded.last_used_at`
    ),
    selectHint: db.prepare('UPDATE rounds SET selected_hint_id = ? WHERE id = ?'),
    setShowHints: db.prepare('UPDATE games SET show_hints = ? WHERE id = ?'),
    setVowelCost: db.prepare('UPDATE games SET vowel_cost = ? WHERE id = ?'),
    player: db.prepare('SELECT id, username, active, eliminated, score, round_score FROM players WHERE id = ? AND game_id = ?'),
    setScores: db.prepare('UPDATE players SET score = ?, round_score = ? WHERE id = ?'),
    insertAction: db.prepare(
      'INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    lastReversible: db.prepare(
      `SELECT rowid, id, action_type, payload_json, round_id, player_id FROM actions
       WHERE game_id = ? AND reversible = 1 AND undone_by_action_id IS NULL ORDER BY rowid DESC LIMIT 1`
    ),
    barrierAfter: db.prepare(
      `SELECT 1 FROM actions WHERE game_id = ? AND rowid > ? AND action_type IN (${BARRIER_ACTIONS.map(() => '?').join(', ')}) LIMIT 1`
    ),
    markUndone: db.prepare('UPDATE actions SET undone_by_action_id = ? WHERE id = ?')
  }

  const readGame = (gameId: string): GameRow & { status: GameStatus } => {
    const game = sql.game.get(gameId) as GameRow | undefined
    if (!game || game.ended_at !== null) throw new LobbyError('GAME_NOT_FOUND')
    if (game.status !== 'lobby' && game.status !== 'playing') throw new LobbyError('INVALID_STATE')
    return game as GameRow & { status: GameStatus }
  }

  /** Revision-guarded game read at the start of every mutation. */
  const guard = (gameId: string, expectedRevision: number) => {
    const game = readGame(gameId)
    assertExpectedRevision(game.revision, expectedRevision)
    return game
  }

  const bump = (game: GameRow): number => {
    if (sql.bump.run(game.id, game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return game.revision + 1
  }

  const audit = (gameId: string, type: string, payload: object, extra: { roundId?: string | null; playerId?: string | null; reversible?: boolean } = {}) => {
    const id = newId()
    sql.insertAction.run(id, gameId, extra.roundId ?? null, extra.playerId ?? null, type, JSON.stringify(payload), extra.reversible ? 1 : 0, now())
    return id
  }

  const reversible = (gameId: string, action: Reversible, extra: { roundId?: string | null; playerId?: string | null } = {}) =>
    audit(gameId, action.type, action, { ...extra, reversible: true })

  const activeRound = (game: GameRow): RoundRow => {
    if (game.status !== 'playing' || !game.current_round_id) throw new LobbyError('NO_ACTIVE_ROUND')
    const round = sql.round.get(game.current_round_id, game.id) as RoundRow | undefined
    if (!round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
    return round
  }

  const hintsOf = (round: RoundRow) => JSON.parse(round.hints_json) as Array<{ id: string; text: string; enabled: boolean }>

  const hintUsage = (gameId: string, phraseId: string | null): Map<string, number> =>
    new Map(phraseId ? (sql.hintUsage.all(gameId, phraseId) as Array<{ hintId: string; count: number }>).map((row) => [row.hintId, row.count]) : [])

  /**
   * The only writer of `hint_usage`: every increment is audited as
   * `hint:select` with `after.hintId` in the same transaction. A Timed run
   * ended before AVVIA TEMPO gives back its choices from that audit
   * (`timed-store.ts`): keep the two in step.
   */
  const applyHint = (game: GameRow, round: RoundRow, hintId: string | null, mode: 'manual' | 'random' | 'ordered'): number => {
    if (round.selected_hint_id === hintId) return game.revision
    if (hintId !== null && round.phrase_id) sql.useHint.run(game.id, round.phrase_id, hintId, now(), now())
    sql.selectHint.run(hintId, round.id)
    reversible(game.id, { type: 'hint:select', before: { hintId: round.selected_hint_id }, after: { hintId }, mode }, { roundId: round.id })
    return bump(game)
  }

  /**
   * Wheel modes: the round's wheel snapshot (Host choice or the
   * catalog default), the active bonus set (Host choice or the wheel default,
   * only enabled bonus types present on the wheel) and the duplicate rule.
   */
  const roundWheel = (config: RoundConfig): { wheel: WheelSnapshot; activeBonusTypes: string[]; duplicateRule: NonNullable<RoundConfig['duplicateRule']> } | null => {
    if (!modeHasWheel(config.mode)) return null
    const wheel = config.wheelId ? wheels.byId(config.wheelId) : wheels.wheels[0]
    if (!wheel) throw new LobbyError('WHEEL_NOT_FOUND')
    const onWheel = wheelBonusTypes(wheel)
    const chosen = config.activeBonusTypes ? [...new Set(config.activeBonusTypes)] : defaultActiveBonusTypes(wheel)
    if (chosen.some((type) => !onWheel.includes(type) || !BONUS_REGISTRY.isActiveType(type))) throw new LobbyError('BONUS_NOT_ON_WHEEL')
    // Wheel order keeps the stored set stable for the projections.
    return { wheel, activeBonusTypes: onWheel.filter((type) => chosen.includes(type)), duplicateRule: config.duplicateRule ?? DEFAULT_DUPLICATE_RULE }
  }

  const startRound = (gameId: string, expectedRevision: number, config: RoundConfig, startGame: boolean): number =>
    withTransaction(db, () => {
      const game = guard(gameId, expectedRevision)
      if (startGame && game.status !== 'lobby') throw new LobbyError('GAME_STARTED')
      if (!startGame) {
        if (game.status !== 'playing') throw new LobbyError('INVALID_STATE', 'Avvia prima la partita.')
        const current = game.current_round_id ? (sql.round.get(game.current_round_id, gameId) as RoundRow | undefined) : undefined
        if (current?.status === 'active') throw new LobbyError('ROUND_ACTIVE')
      }
      const players = turns.turnPlayers(gameId)
      const { next: ordinal } = sql.nextOrdinal.get(gameId) as { next: number }
      const first = firstTurnPlayer(players, ordinal)
      if (first === null) throw new LobbyError('NO_ACTIVE_PLAYERS')

      const filter = { additionalSources: config.additionalSources, language: config.language, difficulty: config.difficulty, tag: config.tag, allowRepeat: config.allowRepeat }
      phrases.validateSources(filter)
      const timedRules = config.mode === 'timed' ? resolveTimedRules(config.timed) : null
      // Timed: a whole run needs enough new phrases; otherwise the Host widens the filters or allows repeats (anti-repetition).
      if (timedRules && !config.allowRepeat && phrases.unusedCount(gameId, filter) < timedRules.phraseLimit) throw new LobbyError('PHRASES_EXHAUSTED')
      const phrase = phrases.draw(gameId, filter)
      const wheelSetup = roundWheel(config)
      const reveal = config.mode === 'reveal_rounds'
      // Flash modes: the server draws the flashed tiles now (Flash replays them, Flash Progressive reveals them step by step).
      const flash = isFlashMode(config.mode) ? resolveFlashConfig(config.mode, config.flash) : null
      const timedConfig: TimedStoredConfig | null = timedRules ? { ...timedRules, ...filter } : null

      const roundId = newId()
      const startedAt = now()
      const category = categoryLabel(config.tag ?? phrase.tags[0] ?? '')
      sql.insertRound.run(
        roundId,
        gameId,
        ordinal,
        config.mode,
        phrase.id,
        wheelSetup?.wheel.id ?? null,
        startedAt,
        phrase.text,
        category || null,
        JSON.stringify(phrase.hints),
        // Reveal Rounds: nobody plays before the Host starts the first cycle; Flash modes have no turn (buzz-in); Timed: the runner.
        reveal || flash ? null : first,
        wheelSetup ? JSON.stringify(wheelSetup.wheel) : null,
        wheelSetup?.duplicateRule ?? DEFAULT_DUPLICATE_RULE,
        reveal ? 'between_cycles' : null,
        // The previous cycle's seconds are proposed again ("valore precedente proposto come default").
        reveal ? ((sql.previousRevealSeconds.get(gameId) as { seconds: number } | undefined)?.seconds ?? null) : null,
        reveal ? (config.revealPrize ?? DEFAULT_REVEAL_PRIZE) : null,
        flash ? 'open' : null,
        flash ? JSON.stringify(selectFlashTiles(phrase.text, flash.tiles, random)) : '[]',
        flash?.seconds ?? null,
        flash?.prize ?? null,
        flash?.steps ? JSON.stringify(flash.steps) : null,
        timedConfig ? 'ready' : null,
        timedConfig ? JSON.stringify(timedConfig) : null,
        timedConfig ? 1 : 0,
        // Timed: the clock shows the full duration until AVVIA TEMPO.
        timedConfig ? timedConfig.durationSeconds * 1000 : null
      )
      db.prepare('UPDATE rounds SET phrase_language=?, sources_json=? WHERE id=?')
        .run(phrase.language, JSON.stringify(sourcesOf(filter)), roundId)
      // The active bonus set is fixed at round start; every instance of an active type starts available.
      for (const type of wheelSetup?.activeBonusTypes ?? []) sql.insertActiveBonus.run(roundId, type)
      // A new manche starts every round balance from zero; game totals are kept.
      sql.resetRoundScores.run(gameId)
      const plannedRounds = config.plannedRounds ?? game.planned_rounds
      if (startGame) sql.startGame.run(roundId, plannedRounds, gameId)
      else sql.setCurrentRound.run(roundId, plannedRounds, gameId)
      audit(
        gameId,
        startGame ? 'game:start' : 'round:start',
        {
          ordinal,
          mode: config.mode,
          phraseId: phrase.id,
          language: phrase.language,
          difficulty: phrase.difficulty,
          tag: config.tag,
          allowRepeat: config.allowRepeat,
          wheelId: wheelSetup?.wheel.id ?? null,
          revealPrize: reveal ? (config.revealPrize ?? DEFAULT_REVEAL_PRIZE) : null,
          flash: flash ? { seconds: flash.seconds, tiles: flash.tiles, prize: flash.prize, steps: flash.steps } : null,
          timed: timedRules,
          activeBonusTypes: wheelSetup?.activeBonusTypes ?? [],
          duplicateRule: wheelSetup?.duplicateRule ?? null
        },
        { roundId }
      )
      return bump(game)
    })

  const undoLabel = (action: ActionRow): string => {
    const payload = JSON.parse(action.payload_json) as Reversible
    switch (payload.type) {
      case 'vowel:set-cost':
        return `Costo vocale ${formatPoints(payload.after.cost)} € → ${formatPoints(payload.before.cost)} €`
      case 'hint:toggle':
        return payload.before.enabled ? 'Riattiva i suggerimenti' : 'Disattiva i suggerimenti'
      case 'hint:select':
        return 'Scelta del suggerimento'
      case 'turn:advance':
        return 'Cambio turno'
      case 'score:adjust':
        return `Punteggio di ${payload.username}`
    }
  }

  type UndoPlan = { action: ActionRow; apply(): void }

  /**
   * The reversible action `action:undo` would revert and how, or why there is
   * none. Shared by the Host view and the undo itself, so an action whose
   * result is no longer current is never offered.
   */
  const undoPlan = (game: GameRow): UndoPlan | { error: 'NOTHING_TO_UNDO' | 'UNDO_NOT_APPLICABLE' } => {
    const action = sql.lastReversible.get(game.id) as ActionRow | undefined
    if (!action) return { error: 'NOTHING_TO_UNDO' }
    if (sql.barrierAfter.get(game.id, action.rowid, ...BARRIER_ACTIONS)) return { error: 'NOTHING_TO_UNDO' }
    const payload = JSON.parse(action.payload_json) as Reversible
    const stale = { error: 'UNDO_NOT_APPLICABLE' as const }
    switch (payload.type) {
      case 'vowel:set-cost':
        if (game.vowel_cost !== payload.after.cost) return stale
        return { action, apply: () => void sql.setVowelCost.run(payload.before.cost, game.id) }
      case 'hint:toggle':
        if ((game.show_hints === 1) !== payload.after.enabled) return stale
        return { action, apply: () => void sql.setShowHints.run(payload.before.enabled ? 1 : 0, game.id) }
      case 'hint:select':
      case 'turn:advance': {
        const round = game.current_round_id ? (sql.round.get(game.current_round_id, game.id) as RoundRow | undefined) : undefined
        if (!round || round.id !== action.round_id || round.status !== 'active') return stale
        if (payload.type === 'hint:select') {
          if (round.selected_hint_id !== payload.after.hintId) return stale
          return { action, apply: () => void sql.selectHint.run(payload.before.hintId, round.id) }
        }
        if (round.current_player_id !== payload.after.playerId) return stale
        // The turn state must still be the one the turn change produced: no engine action since, nothing pending.
        if (round.turn_phase !== 'awaiting_action' || round.double_armed === 1) return stale
        if (sql.engineAfter.get(game.id, action.rowid, ...ENGINE_ACTIONS)) return stale
        const target = payload.before.playerId
        if (target !== null && !turns.turnPlayers(game.id).some((player) => player.id === target && player.active)) return stale
        return { action, apply: () => void turns.passTo(game.id, round.id, target, 'host_pass') }
      }
      case 'score:adjust': {
        const player = action.player_id
          ? (sql.player.get(action.player_id, game.id) as { score: number; round_score: number; eliminated: number } | undefined)
          : undefined
        if (!player || player.eliminated === 1 || player.score !== payload.after.score || player.round_score !== payload.after.roundScore) return stale
        return { action, apply: () => void sql.setScores.run(payload.before.score, payload.before.roundScore, action.player_id) }
      }
    }
  }

  return {
    validateSequence(gameId: string, rows: RoundConfig[]) {
      const needs = new Map<string, number>()
      for (const row of rows) {
        roundWheel(row)
        const filter = { additionalSources: row.additionalSources, language: row.language, difficulty: row.difficulty, tag: row.tag, allowRepeat: row.allowRepeat }
        phrases.validateSources(filter)
        const count = phrases.unusedCount(gameId, filter)
        if (!count) throw new LobbyError('NO_PHRASES')
        const amount = row.mode === 'timed' ? resolveTimedRules(row.timed).phraseLimit : 1
        // Check the whole source as well as each selected category. Actual draws
        // still run through the live catalog (different tags may overlap).
        for (const tag of row.tag === null ? [null] : [null, row.tag]) {
          const key = JSON.stringify([sourcesOf(filter).map(s => s.language + '/' + s.difficulty).sort(), tag])
          const total = (needs.get(key) ?? 0) + amount
          needs.set(key, total)
          if (!row.allowRepeat && total > phrases.unusedCount(gameId, { ...filter, tag })) throw new LobbyError('PHRASES_EXHAUSTED')
        }
        if (amount > count) throw new LobbyError('PHRASES_EXHAUSTED')
      }
    },
    startGame: (gameId: string, expectedRevision: number, config: RoundConfig) => startRound(gameId, expectedRevision, config, true),
    startNextRound: (gameId: string, expectedRevision: number, config: RoundConfig) => startRound(gameId, expectedRevision, config, false),

    endRound(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const round = activeRound(game)
        if (round.reveal_phase !== null) {
          // Reveal Rounds: no winner, no prize, the running cycle and timer stop.
          revealStore.stop(round.id, 'round_ended', round.reveal_queue_pos)
          sql.endRound.run(now(), round.id)
          audit(gameId, 'round:end', { reveal: round.reveal_phase }, { roundId: round.id })
          return bump(game)
        }
        if (round.flash_phase !== null) {
          // Flash modes: no winner, no prize; a running flash or a pending answer ends.
          flashStore.stop(round.id)
          sql.endRound.run(now(), round.id)
          audit(gameId, 'round:end', { flash: round.flash_phase }, { roundId: round.id })
          return bump(game)
        }
        if (round.timed_phase !== null) {
          // Timed: the run ends, the current phrase stays undisclosed, the points already earned are kept.
          // Before AVVIA TEMPO the run's phrase/hint usage is given back in this same transaction.
          const ended = timedStore.endRun(round.id, 'host_end')
          if (!ended) throw new LobbyError('NO_ACTIVE_ROUND')
          audit(gameId, 'round:end', { timed: round.timed_phase, usageReleased: ended.usageReleased }, { roundId: round.id })
          return bump(game)
        }
        // No winner, no credit; pending engine state discarded (a committed Double is consumed).
        const discarded = engine.discard({ roundId: round.id, gameId }, 'round_end', { ...IDLE_TURN, phase: 'round_ended' })
        sql.endRound.run(now(), round.id)
        audit(gameId, 'round:end', { discarded: discarded.discarded, doubleConsumed: discarded.doubleConsumed }, { roundId: round.id })
        return bump(game)
      })
    },

    advanceTurn(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const round = activeRound(game)
        if (round.reveal_phase !== null) {
          // Reveal Rounds "PASSA AL PROSSIMO": the current attempt ends, next player of the cycle (or cycle complete).
          if (round.reveal_phase !== 'player_turn' && round.reveal_phase !== 'awaiting_judgement') throw new LobbyError('NO_ACTIVE_CYCLE')
          const result = revealStore.advance(round.id, 'host_pass')
          audit(gameId, 'turn:advance', { reveal: true, from: round.current_player_id, to: result.next, cycleComplete: result.cycleComplete }, { roundId: round.id, playerId: round.current_player_id })
          return bump(game)
        }
        if (round.flash_phase !== null) throw new LobbyError('ACTION_NOT_IN_MODE', 'Nelle modalità Flash non c\'è un turno: i giocatori si prenotano per rispondere.')
        if (round.timed_phase !== null) {
          // Timed: the runner changes only before AVVIA TEMPO (not undoable, like the other mode-owned turns).
          if (round.timed_phase !== 'ready') throw new LobbyError('RUN_ACTIVE')
          const runner = nextTurnPlayer(turns.turnPlayers(gameId), round.current_player_id)
          if (runner === null) throw new LobbyError('NO_ACTIVE_PLAYERS')
          if (runner === round.current_player_id) throw new LobbyError('NO_ACTIVE_PLAYERS', 'Nessun altro giocatore attivo a cui passare la corsa.')
          timedStore.setRunner(round.id, runner, 'host_pass')
          audit(gameId, 'turn:advance', { timed: true, from: round.current_player_id, to: runner }, { roundId: round.id, playerId: runner })
          return bump(game)
        }
        const next = nextTurnPlayer(turns.turnPlayers(gameId), round.current_player_id)
        if (next === null) throw new LobbyError('NO_ACTIVE_PLAYERS')
        if (next === round.current_player_id) throw new LobbyError('NO_ACTIVE_PLAYERS', 'Nessun altro giocatore attivo a cui passare il turno.')
        // Discards what was pending for the previous player (a committed Double is consumed, an armed one disarmed).
        turns.passTo(gameId, round.id, next, 'host_pass')
        reversible(gameId, { type: 'turn:advance', before: { playerId: round.current_player_id }, after: { playerId: next } }, { roundId: round.id, playerId: next })
        return bump(game)
      })
    },

    /** Persistent for the game (lobby and playing): OFF stays OFF until the Host turns it ON again. */
    toggleHints(gameId: string, expectedRevision: number, enabled: boolean): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        if ((game.show_hints === 1) === enabled) return game.revision
        sql.setShowHints.run(enabled ? 1 : 0, gameId)
        reversible(gameId, { type: 'hint:toggle', before: { enabled: !enabled }, after: { enabled } })
        return bump(game)
      })
    },

    /** Manual choice (or `null` to hide the hint); an already used hint needs `confirmReuse`. */
    selectHint(gameId: string, expectedRevision: number, hintId: string | null, confirmReuse: boolean): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const round = activeRound(game)
        if (game.show_hints !== 1) throw new LobbyError('HINTS_DISABLED')
        if (hintId !== null) {
          const hint = hintsOf(round).find((item) => item.id === hintId && item.enabled)
          if (!hint) throw new LobbyError('HINT_NOT_FOUND')
          const used = hintUsage(gameId, round.phrase_id).get(hintId) ?? 0
          if (used > 0 && round.selected_hint_id !== hintId && !confirmReuse) throw new LobbyError('HINT_ALREADY_USED')
        }
        return applyHint(game, round, hintId, 'manual')
      })
    },

    nextHint(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const round = activeRound(game)
        if (game.show_hints !== 1) throw new LobbyError('HINTS_DISABLED')
        const enabled = hintsOf(round).filter((hint) => hint.enabled)
        if (!enabled.length) throw new LobbyError('HINT_NOT_FOUND')
        const usage = hintUsage(gameId, round.phrase_id)
        const next = enabled.find((hint) => hint.id !== round.selected_hint_id && !usage.get(hint.id))
        if (!next) throw new LobbyError('HINTS_EXHAUSTED')
        return applyHint(game, round, next.id, 'ordered')
      })
    },

    /** Server-side random choice: unused hints first; after exhaustion only with the Host's `allowReuse`. */
    randomHint(gameId: string, expectedRevision: number, allowReuse: boolean): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const round = activeRound(game)
        if (game.show_hints !== 1) throw new LobbyError('HINTS_DISABLED')
        const usage = hintUsage(gameId, round.phrase_id)
        const selection = selectRandomHint(hintsOf(round), (id) => usage.get(id) ?? 0, { allowReuse, exclude: round.selected_hint_id }, random)
        if (!selection.ok) throw new LobbyError(selection.reason)
        return applyHint(game, round, selection.hint.id, 'random')
      })
    },

    /** Default 500, editable by the Host in lobby and in game; applies to the following purchases. */
    setVowelCost(gameId: string, expectedRevision: number, cost: number): number {
      return withTransaction(db, () => {
        if (!isValidVowelCost(cost)) throw new LobbyError('INVALID_PAYLOAD')
        const game = guard(gameId, expectedRevision)
        if (game.vowel_cost === cost) return game.revision
        sql.setVowelCost.run(cost, gameId)
        reversible(gameId, { type: 'vowel:set-cost', before: { cost: game.vowel_cost }, after: { cost } })
        return bump(game)
      })
    },

    /** Host score correction ("correggere punteggi"), only once the game is in progress. */
    adjustScore(gameId: string, expectedRevision: number, playerId: string, score: number, roundScore: number): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        if (game.status !== 'playing') throw new LobbyError('INVALID_STATE', 'I punteggi si correggono a partita avviata.')
        const player = sql.player.get(playerId, gameId) as { id: string; username: string; eliminated: number; score: number; round_score: number } | undefined
        if (!player) throw new LobbyError('PLAYER_NOT_FOUND')
        if (player.eliminated === 1) throw new LobbyError('PLAYER_ELIMINATED')
        if (player.score === score && player.round_score === roundScore) return game.revision
        sql.setScores.run(score, roundScore, playerId)
        reversible(
          gameId,
          { type: 'score:adjust', before: { score: player.score, roundScore: player.round_score }, after: { score, roundScore }, username: player.username },
          { playerId, roundId: game.current_round_id }
        )
        return bump(game)
      })
    },

    undo(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const game = guard(gameId, expectedRevision)
        const plan = undoPlan(game)
        if ('error' in plan) throw new LobbyError(plan.error)
        plan.apply()
        const { action } = plan
        const type = (JSON.parse(action.payload_json) as Reversible).type
        const undoId = audit(gameId, 'action:undo', { undone: action.id, type }, { roundId: action.round_id, playerId: action.player_id })
        sql.markUndone.run(undoId, action.id)
        return bump(game)
      })
    },

    /** Undo availability for the Host view: only an action that can still be reverted is offered. */
    undoView(gameId: string): UndoView {
      const plan = undoPlan(readGame(gameId))
      return 'error' in plan ? { available: false, label: null } : { available: true, label: undoLabel(plan.action) }
    },

    hintUsage,

    catalogView(gameId: string): HostCatalog {
      const used = new Set((sql.gameUsage.all(gameId) as Array<{ phraseId: string }>).map((row) => row.phraseId))
      const sources = new Map<string, HostCatalog['sources'][number]>()
      for (const phrase of catalog.phrases) {
        const key = `${phrase.language}/${phrase.difficulty}`
        const source = sources.get(key) ?? { language: phrase.language, difficulty: phrase.difficulty, total: 0, unusedInGame: 0, tags: [], countsByTag: Object.create(null) }
        source.total += 1
        if (!used.has(phrase.id)) source.unusedInGame += 1
        for (const tag of new Set(phrase.tags)) {
          const counts = source.countsByTag[tag] ??= { total: 0, unusedInGame: 0 }
          counts.total += 1
          if (!used.has(phrase.id)) counts.unusedInGame += 1
        }
        sources.set(key, source)
      }
      return {
        origin: catalog.origin,
        wheels: wheels.wheels.map((wheel) => ({
          id: wheel.id,
          name: wheel.name,
          sectors: wheel.sectors.length,
          bonusTypes: wheelBonusTypes(wheel),
          defaultActiveBonusTypes: defaultActiveBonusTypes(wheel)
        })),
        sources: [...sources.values()]
          .map((source) => ({ ...source, tags: Object.keys(source.countsByTag).sort((a, b) => a.localeCompare(b, 'it')) }))
          .sort((a, b) => a.language.localeCompare(b.language) || a.difficulty.localeCompare(b.difficulty))
      }
    }
  }
}
