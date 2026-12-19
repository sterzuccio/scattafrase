import type { Clock } from '../../../shared/clock.ts'
import type { TimedEndReason, TimedOutcome } from '../../../shared/game/timed.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'
import { createEngineStore } from './engine-store.ts'

/**
 * Persistence of the Timed run, shared by the timed engine, the
 * Host control plane (`Termina manche`, runner change before the start) and
 * player deactivation. Callers run inside their own IMMEDIATE transaction
 * (revision compare-and-set is theirs).
 *
 * The overall clock uses the timer columns: `ready` shows the full duration
 * (no deadline), `running` has `timer_ends_at_ms`, `awaiting_judgement` keeps
 * `timer_remaining_ms` (frozen); the run's next automatic reveal is
 * `timed_next_reveal_at_ms` (running) or `timed_reveal_remaining_ms` (frozen).
 */

export type TimedStore = ReturnType<typeof createTimedStore>

type RunRow = {
  id: string
  game_id: string
  status: string
  timed_phase: string | null
  timed_phrase_index: number
  timed_started_at_ms: number | null
  phrase_id: string | null
  phrase_text: string
  current_player_id: string | null
}

export function createTimedStore(db: SqliteDatabase, clock: Clock) {
  const events = createEngineStore(db, clock)
  const now = () => new Date(clock.now()).toISOString()
  const sql = {
    row: db.prepare(
      'SELECT id, game_id, status, timed_phase, timed_phrase_index, timed_started_at_ms, phrase_id, phrase_text, current_player_id FROM rounds WHERE id = ?'
    ),
    record: db.prepare('INSERT INTO round_phrases (round_id, seq, phrase_id, phrase_text, outcome, points, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    end: db.prepare(
      `UPDATE rounds SET status = 'ended', ended_at = ?, timed_phase = 'round_ended', timer_duration_ms = NULL, timer_ends_at_ms = NULL,
         timer_remaining_ms = NULL, timed_next_reveal_at_ms = NULL, timed_reveal_remaining_ms = NULL WHERE id = ? AND status = 'active'`
    ),
    runner: db.prepare('UPDATE rounds SET current_player_id = ? WHERE id = ?'),
    // Release of an unstarted run's usage: never below zero, a row left at zero is removed (as if never used).
    releasePhrase: db.prepare('UPDATE phrase_usage SET use_count = use_count - 1 WHERE game_id = ? AND phrase_id = ? AND use_count > 0'),
    dropPhrase: db.prepare('DELETE FROM phrase_usage WHERE game_id = ? AND phrase_id = ? AND use_count <= 0'),
    hintChoices: db.prepare("SELECT payload_json FROM actions WHERE game_id = ? AND round_id = ? AND action_type = 'hint:select'"),
    releaseHint: db.prepare('UPDATE hint_usage SET use_count = MAX(0, use_count - ?) WHERE game_id = ? AND phrase_id = ? AND hint_id = ?'),
    dropHint: db.prepare('DELETE FROM hint_usage WHERE game_id = ? AND phrase_id = ? AND hint_id = ? AND use_count <= 0')
  }

  /**
   * A run ended before AVVIA TEMPO leaves no anti-repetition footprint:
   * phrase 1 was drawn and counted at manche
   * start only so the Host could see it, and hints were chosen on it only
   * before the start. Exactly that usage is given back, in the caller's
   * transaction together with the end of the run: one use of phrase 1 (its
   * draw counted exactly one), and for each hint one use per Host choice
   * that counted it in this manche (every `hint:select` audited for this
   * round naming a hint; an undone choice keeps its count, so it is given
   * back too). Usage of other manches, games or runs stays as it is.
   *
   * The audit is the ledger of hint choices: `applyHint` (host-service.ts) is
   * the only writer of `hint_usage` and audits every increment as
   * `hint:select` with `after.hintId` in the same transaction; keep the two in
   * step. Only counts drive anti-repetition: `first_used_at`/`last_used_at`
   * are informational and a row that keeps other uses keeps its timestamps.
   */
  const releaseUnstartedUsage = (row: RunRow): void => {
    if (row.phrase_id === null) return
    sql.releasePhrase.run(row.game_id, row.phrase_id)
    sql.dropPhrase.run(row.game_id, row.phrase_id)
    const chosen = new Map<string, number>()
    for (const { payload_json } of sql.hintChoices.all(row.game_id, row.id) as Array<{ payload_json: string }>) {
      const hintId = (JSON.parse(payload_json) as { after?: { hintId?: string | null } }).after?.hintId
      if (hintId) chosen.set(hintId, (chosen.get(hintId) ?? 0) + 1)
    }
    for (const [hintId, uses] of chosen) {
      sql.releaseHint.run(uses, row.game_id, row.phrase_id, hintId)
      sql.dropHint.run(row.game_id, row.phrase_id, hintId)
    }
  }

  const store = {
    /** The current phrase of the run is over: kept in the run history (server only; its text is exposed only if solved). */
    recordPhrase(roundId: string, outcome: TimedOutcome, points: number): void {
      const row = sql.row.get(roundId) as RunRow
      sql.record.run(roundId, row.timed_phrase_index, row.phrase_id, row.phrase_text, outcome, points, now())
    },

    /**
     * Ends the run and the manche: the current phrase is recorded with its
     * outcome (unsolved unless given), clock and reveals stop, points already
     * credited are kept. No winner: a run has a summary, not a winner.
     * A run ended before AVVIA TEMPO played no phrase: nothing is recorded and
     * its phrase/hint usage is given back; once started, usage stays
     * consumed however the run ends. Only an active run ends, so a retried end
     * never releases twice. Returns null when no run ended, otherwise whether
     * the usage was given back (for the caller's audit).
     */
    endRun(roundId: string, reason: TimedEndReason, outcome: TimedOutcome = 'unsolved', points = 0): { usageReleased: boolean } | null {
      const row = sql.row.get(roundId) as RunRow | undefined
      if (!row || row.status !== 'active' || row.timed_phase === null || row.timed_phase === 'round_ended') return null
      const usageReleased = row.timed_started_at_ms === null
      if (usageReleased) releaseUnstartedUsage(row)
      else store.recordPhrase(roundId, outcome, points)
      // Same transaction as the release: if the run did not end, the caller's transaction rolls everything back.
      if (sql.end.run(now(), roundId).changes !== 1) throw new LobbyError('NO_ACTIVE_ROUND')
      events.writeEvent(roundId, row.current_player_id, { kind: 'timed_end', reason })
      return { usageReleased }
    },

    /** Before the clock starts the runner can change (Host `Passa turno`, or the runner was deactivated). */
    setRunner(roundId: string, playerId: string | null, reason: 'host_pass' | 'player_inactive'): void {
      sql.runner.run(playerId, roundId)
      events.writeEvent(roundId, playerId, { kind: 'timed_runner', reason })
    },

    writeEvent: events.writeEvent
  }
  return store
}
