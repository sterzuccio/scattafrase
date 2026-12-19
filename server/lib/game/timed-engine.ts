import type { Clock } from '../../../shared/clock.ts'
import { authorizePlayerAction, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import { categoryLabel } from '../../../shared/game/rules.ts'
import {
  canAutoReveal,
  clockRemainingMs,
  pickRevealTile,
  resolveTimedJudgement,
  resolveTimedSkip,
  timedDue,
  timedNextDeadline,
  timedRefusal,
  type TimedResolution,
  type TimedStoredConfig
} from '../../../shared/game/timed.ts'
import type { RandomSource } from '../../../shared/random.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { isLobbyError, LobbyError } from '../lobby/errors.ts'
import { afterTick, NO_TICKS } from '../../../shared/game/timer.ts'
import { assertExpectedRevision, assertRevisionOrTicks } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'
import type { PhraseDraw } from './phrase-draw.ts'
import { playerActionContext } from './snapshots.ts'
import type { GameStateReader, GameStateRecord, RoundRecord } from './state.ts'
import { createTimedStore } from './timed-store.ts'

/**
 * Timed engine. Every operation is
 * ONE IMMEDIATE transaction: canonical state read, rule check, writes (clock,
 * reveals, phrase change, credit, history, end of run), last event, audit
 * (never phrase text), revision compare-and-set +1.
 *
 * Host: `timed:start` (AVVIA TEMPO), `timed:skip` (PASSA FRASE),
 * `solution:judge` (after the runner's VOGLIO RISPONDERE or directly while
 * the clock runs). Runner: `solution:attempt` (freezes the clock and the
 * automatic reveals) and `phrase:skip`. The server deadline timers apply the
 * end of the clock and the automatic reveals through `apply`, guarded by the
 * persisted state (a stale timer never acts twice).
 */

export type TimedEngine = ReturnType<typeof createTimedEngine>

export type TimedDeadline = { gameId: string; roundId: string; at: number; key: string }

type ActiveTimed = { state: GameStateRecord; round: RoundRecord & { timed: NonNullable<RoundRecord['timed']> } }

export function createTimedEngine(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; game: GameStateReader; phrases: PhraseDraw }) {
  const { db, clock, random, game, phrases } = options
  const now = () => new Date(clock.now()).toISOString()
  const store = createTimedStore(db, clock)
  const sql = {
    bump: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    run: db.prepare(
      `UPDATE rounds SET timed_phase = ?, timer_duration_ms = ?, timer_ends_at_ms = ?, timer_remaining_ms = ?, timed_next_reveal_at_ms = ?,
         timed_reveal_remaining_ms = ? WHERE id = ?`
    ),
    reveal: db.prepare('UPDATE rounds SET revealed_json = ?, timed_next_reveal_at_ms = ?, tick_base_revision = ?, tick_revision = ? WHERE id = ?'),
    phrase: db.prepare(
      `UPDATE rounds SET phrase_id = ?, phrase_language = ?, phrase_text = ?, category = ?, hints_json = ?, selected_hint_id = NULL, revealed_json = '[]', used_letters = '',
         timed_phrase_index = ? WHERE id = ?`
    ),
    start: db.prepare('UPDATE rounds SET timed_started_at_ms = ? WHERE id = ?'),
    credit: db.prepare('UPDATE players SET round_score = round_score + ?, score = score + ? WHERE id = ? AND game_id = ?'),
    audit: db.prepare('INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'),
    running: db.prepare(
      `SELECT g.id AS gameId FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM round_controls c WHERE c.round_id=r.id AND c.paused=1) AND r.status = 'active' AND r.timed_phase = 'running'`
    ),
    runningOf: db.prepare(
      `SELECT 1 FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.id = ? AND g.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM round_controls c WHERE c.round_id=r.id AND c.paused=1) AND r.status = 'active' AND r.timed_phase = 'running'`
    )
  }

  /** Revision-guarded read of an active Timed round, inside the transaction. */
  const activeTimed = (gameId: string, expectedRevision: number | null): ActiveTimed => {
    const state = game.load(gameId)
    if (expectedRevision !== null) assertExpectedRevision(state.game.revision, expectedRevision)
    const round = state.round
    if (state.game.status !== 'playing' || !round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
    if (!round.timed) throw new LobbyError('ACTION_NOT_IN_MODE')
    return { state, round: round as ActiveTimed['round'] }
  }

  const finish = (state: GameStateRecord, roundId: string, playerId: string | null, type: string, payload: object): number => {
    sql.audit.run(newId(), state.game.id, roundId, playerId, type, JSON.stringify(payload), now())
    if (sql.bump.run(state.game.id, state.game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return state.game.revision + 1
  }

  const clockOf = (round: ActiveTimed['round']) => ({ endsAtMs: round.timer.endsAtMs, remainingMs: round.timer.remainingMs })
  const expired = (round: ActiveTimed['round']): boolean => round.timed.phase === 'running' && round.timer.endsAtMs !== null && clock.now() >= round.timer.endsAtMs

  /** Runs the clock from now with `remainingMs` left (the displayed duration grows with a bonus beyond it). */
  const runClock = (round: ActiveTimed['round'], remainingMs: number, nextRevealInMs: number | null): void => {
    const at = clock.now()
    const durationMs = Math.max(round.timer.durationMs ?? remainingMs, remainingMs)
    sql.run.run('running', durationMs, at + remainingMs, null, nextRevealInMs === null ? null : at + nextRevealInMs, null, round.id)
  }

  /**
   * Next phrase of the run (server draw with anti-repetition, never a phrase
   * already played in this run): fresh reveals and hint, fresh
   * reveal interval. Null when no phrase is left (the caller ends
   * the run).
   */
  const drawNext = (state: GameStateRecord, round: ActiveTimed['round']) => {
    const config: TimedStoredConfig = round.timed.config
    const played = new Set([...round.timed.history.map((entry) => entry.phraseId), round.phraseId].filter((id): id is string => id !== null))
    return phrases.drawExcluding(state.game.id, { additionalSources: config.additionalSources, language: config.language, difficulty: config.difficulty, tag: config.tag, allowRepeat: config.allowRepeat }, played)
  }

  const showPhrase = (state: GameStateRecord, round: ActiveTimed['round'], phrase: NonNullable<ReturnType<typeof drawNext>>, remainingMs: number): void => {
    const config: TimedStoredConfig = round.timed.config
    const category = categoryLabel(config.tag ?? phrase.tags[0] ?? '')
    sql.phrase.run(phrase.id, phrase.language, phrase.text, category || null, JSON.stringify(phrase.hints), round.timed.phraseIndex + 1, round.id)
    runClock(round, remainingMs, canAutoReveal(phrase.text, []) ? config.revealSeconds * 1000 : null)
  }

  /**
   * Applies a judgement or skip resolution: credit (CORRETTA, immediate to
   * round balance and total), then end of run, next phrase or the
   * same phrase with the clock resumed.
   */
  const applyResolution = (state: GameStateRecord, round: ActiveTimed['round'], resolution: TimedResolution, revealLeftMs: number | null): TimedResolution['end'] => {
    const runner = round.currentPlayerId as string
    if (resolution.points > 0) sql.credit.run(resolution.points, resolution.points, runner, state.game.id)
    if (resolution.end) {
      store.endRun(round.id, resolution.end, resolution.outcome ?? 'unsolved', resolution.points)
      return resolution.end
    }
    if (resolution.next) {
      const phrase = drawNext(state, round)
      // No phrase left for the run (e.g. repeats allowed on a small catalog): the run ends, the outcome and credit stay.
      if (!phrase) {
        store.endRun(round.id, 'no_phrases', resolution.outcome ?? 'unsolved', resolution.points)
        return 'no_phrases'
      }
      store.recordPhrase(round.id, resolution.outcome ?? 'unsolved', resolution.points)
      showPhrase(state, round, phrase, resolution.remainingMs)
      return null
    }
    // Same phrase: the same clock resumes (minus the penalty); the reveal interval resumes where it froze.
    runClock(round, resolution.remainingMs, canAutoReveal(round.phraseText, round.revealed) ? (revealLeftMs ?? round.timed.config.revealSeconds * 1000) : null)
    return null
  }

  /** Clock time and reveal interval left now (frozen values while awaiting judgement). */
  const leftNow = (round: ActiveTimed['round']): { remainingMs: number; revealLeftMs: number | null } => {
    if (round.timed.phase === 'awaiting_judgement') return { remainingMs: round.timer.remainingMs ?? 0, revealLeftMs: round.timed.revealRemainingMs }
    const at = clock.now()
    return {
      remainingMs: clockRemainingMs(clockOf(round), at),
      revealLeftMs: round.timed.nextRevealAtMs === null ? null : Math.max(0, round.timed.nextRevealAtMs - at)
    }
  }

  const skip = (state: GameStateRecord, round: ActiveTimed['round'], by: 'runner' | 'host'): number => {
    const { remainingMs } = leftNow(round)
    const resolution = resolveTimedSkip(round.timed.config, round.timed.phraseIndex, remainingMs)
    const end = applyResolution(state, round, resolution, null)
    const event = { kind: 'timed_skip' as const, by, penaltySeconds: resolution.penaltyMs / 1000 }
    if (!end) store.writeEvent(round.id, round.currentPlayerId, event)
    return finish(state, round.id, round.currentPlayerId, 'timed:skip', { ...event, phraseIndex: round.timed.phraseIndex, end })
  }

  const key = (round: ActiveTimed['round']): string => `timed:${round.id}:${round.timed.phraseIndex}:${round.timer.endsAtMs}:${round.timed.nextRevealAtMs}:${round.revealed.length}`

  const deadlineOf = (gameId: string): TimedDeadline | null => {
    // Cheap check first: only a running run has deadlines (this runs after every mutation of every game).
    if (!sql.runningOf.get(gameId)) return null
    let round: ActiveTimed['round']
    try {
      round = activeTimed(gameId, null).round
    } catch (error) {
      if (isLobbyError(error)) return null
      throw error
    }
    const at = timedNextDeadline(round.timed, clockOf(round))
    return at === null ? null : { gameId, roundId: round.id, at, key: key(round) }
  }

  const engine = {
    /** Host: AVVIA TEMPO (never automatic): the overall clock and the automatic reveals start. */
    start(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const { state, round } = activeTimed(gameId, expectedRevision)
        const refusal = timedRefusal(round.timed, 'start', false)
        if (refusal) throw new LobbyError(refusal)
        const runner = state.players.find((player) => player.id === round.currentPlayerId && player.status === 'active')
        if (!runner) throw new LobbyError('NO_ACTIVE_PLAYERS')
        const { durationSeconds, revealSeconds } = round.timed.config
        const at = clock.now()
        const firstReveal = canAutoReveal(round.phraseText, round.revealed) ? at + revealSeconds * 1000 : null
        sql.run.run('running', durationSeconds * 1000, at + durationSeconds * 1000, null, firstReveal, null, round.id)
        // The phrase, its structure and its category reach Board and Player with this same commit.
        sql.start.run(at, round.id)
        const event = { kind: 'timed_start' as const, durationSeconds }
        store.writeEvent(round.id, runner.id, event)
        return finish(state, round.id, runner.id, 'timed:start', event)
      })
    },

    /**
     * Runner: VOGLIO RISPONDERE freezes the clock and the reveals;
     * PASSA FRASE skips. A tap is not refused as stale only
     * because automatic reveals happened in between; any other change keeps it stale.
     */
    player(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number {
      return withTransaction(db, () => {
        const state = game.load(gameId)
        if (expectedRevision !== state.game.revision && state.round?.timed?.phase === 'awaiting_judgement') throw new LobbyError('AWAITING_JUDGEMENT')
        assertRevisionOrTicks(state.game.revision, expectedRevision, state.round?.timed?.ticks ?? NO_TICKS)
        const context = playerActionContext(state, playerId)
        if (!context) throw new LobbyError('PLAYER_NOT_FOUND')
        const refusal = authorizePlayerAction(context, action, payload)
        if (refusal) throw new LobbyError(refusal)
        if (!state.round?.timed) throw new LobbyError('ENGINE_PENDING')
        const round = state.round as ActiveTimed['round']
        if (expired(round)) throw new LobbyError('TIME_EXPIRED')
        if (action === 'phrase:skip') return skip(state, round, 'runner')
        if (action !== 'solution:attempt') throw new LobbyError('ACTION_NOT_IN_MODE')
        const { remainingMs, revealLeftMs } = leftNow(round)
        sql.run.run('awaiting_judgement', round.timer.durationMs, null, remainingMs, null, revealLeftMs, round.id)
        const event = { kind: 'timed_attempt' as const }
        store.writeEvent(round.id, playerId, event)
        return finish(state, round.id, playerId, 'solution:attempt', { ...event, phraseIndex: round.timed.phraseIndex })
      })
    },

    /** Host: PASSA FRASE for the runner (only while the clock runs and skipping is allowed). */
    skip(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const { state, round } = activeTimed(gameId, expectedRevision)
        const refusal = timedRefusal(round.timed, 'skip', expired(round))
        if (refusal) throw new LobbyError(refusal)
        return skip(state, round, 'host')
      })
    },

    /**
     * Host: CORRETTA / ERRATA on the runner's answer (after VOGLIO RISPONDERE
     * or directly while the clock runs). CORRETTA: phrase points credited at
     * once, bonus time, next phrase (or end of run at the phrase limit).
     * ERRATA: time penalty, same phrase; a penalty that empties the clock ends
     * the run at once.
     */
    judge(gameId: string, expectedRevision: number, verdict: 'correct' | 'wrong'): number {
      return withTransaction(db, () => {
        const { state, round } = activeTimed(gameId, expectedRevision)
        const refusal = timedRefusal(round.timed, 'judge', expired(round))
        if (refusal) throw new LobbyError(refusal)
        const { remainingMs, revealLeftMs } = leftNow(round)
        const resolution = resolveTimedJudgement(round.timed.config, round.timed.phraseIndex, verdict, remainingMs)
        const end = applyResolution(state, round, resolution, revealLeftMs)
        const event = {
          kind: 'timed_judgement' as const,
          verdict,
          points: resolution.points,
          bonusSeconds: resolution.bonusMs / 1000,
          penaltySeconds: resolution.penaltyMs / 1000
        }
        if (!end) store.writeEvent(round.id, round.currentPlayerId, event)
        return finish(state, round.id, round.currentPlayerId, verdict === 'correct' ? 'solution:correct' : 'solution:wrong', {
          ...event,
          phraseIndex: round.timed.phraseIndex,
          end
        })
      })
    },

    /**
     * Server deadline: the clock reached zero (run over, current
     * phrase unsolved, points kept) or an automatic reveal is due (one random
     * hidden tile of the current phrase). Applied only if the persisted state
     * is still the one the timer was armed for. Returns the new revision, or
     * null if nothing to do.
     */
    apply(target: TimedDeadline): number | null {
      return withTransaction(db, () => {
        let current: ActiveTimed
        try {
          if (!sql.runningOf.get(target.gameId)) return null
          current = activeTimed(target.gameId, null)
        } catch (error) {
          if (isLobbyError(error)) return null
          throw error
        }
        const { state, round } = current
        if (round.id !== target.roundId || key(round) !== target.key) return null
        const due = timedDue(round.timed, clockOf(round), clock.now())
        if (due === 'clock_end') {
          store.endRun(round.id, 'time_up')
          return finish(state, round.id, round.currentPlayerId, 'timed:time-up', { phraseIndex: round.timed.phraseIndex })
        }
        if (due !== 'reveal') return null
        const tile = pickRevealTile(round.phraseText, round.revealed, random)
        const revealed = tile === null ? round.revealed : [...round.revealed, tile].sort((a, b) => a - b)
        // The next reveal follows the schedule (a catch-up after downtime applies one reveal per deadline); the last hidden tile is never revealed.
        const next = canAutoReveal(round.phraseText, revealed) ? (round.timed.nextRevealAtMs as number) + round.timed.config.revealSeconds * 1000 : null
        // Autonomous presentation tick: an answer or skip seen just before it still stands.
        const ticks = afterTick(round.timed.ticks, state.game.revision)
        sql.reveal.run(JSON.stringify(revealed), next, ticks.base, ticks.last, round.id)
        const event = { kind: 'timed_reveal' as const, phraseIndex: round.timed.phraseIndex }
        store.writeEvent(round.id, round.currentPlayerId, event)
        return finish(state, round.id, round.currentPlayerId, 'timed:reveal', { ...event, count: tile === null ? 0 : 1 })
      })
    },

    /** Running runs (startup recovery of the server deadlines); one unreadable game never blocks the others. */
    deadlines(): TimedDeadline[] {
      const deadlines: TimedDeadline[] = []
      for (const row of sql.running.all() as Array<{ gameId: string }>) {
        try {
          const deadline = deadlineOf(row.gameId)
          if (deadline) deadlines.push(deadline)
        } catch {
          // Unreadable round (server bug, logged when its game is synced): skipped here, the Host can still end it.
        }
      }
      return deadlines
    },

    /** The next deadline of a game's running run, if any (re-armed after every mutation). */
    deadline: deadlineOf
  }
  return engine
}
