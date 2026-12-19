import type { Clock } from '../../../shared/clock.ts'
import {
  DEFAULT_FLASH_TILES,
  currentFlashPrize,
  flashJudgeRefusal,
  flashShowRefusal,
  flashTilesOf,
  progressiveTileTotal,
  selectFlashTiles
} from '../../../shared/game/flash.ts'
import { authorizePlayerAction, type PlayerAction, type PlayerActionPayload } from '../../../shared/game/player.ts'
import type { RandomSource } from '../../../shared/random.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { isLobbyError, LobbyError } from '../lobby/errors.ts'
import { afterTick, NO_TICKS } from '../../../shared/game/timer.ts'
import { assertExpectedRevision, assertRevisionOrTicks } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'
import { createFlashStore } from './flash-store.ts'
import { playerActionContext } from './snapshots.ts'
import type { GameStateReader, GameStateRecord, RoundRecord } from './state.ts'

/**
 * Flash / Flash Progressive engine. Every operation is ONE
 * IMMEDIATE transaction: canonical state read, rule check, writes, last
 * event, audit (never letters nor the solution: tile counts only), revision
 * compare-and-set +1. Host: `flash:show` (MOSTRA FLASH / RIPETI FLASH, or
 * FLASH SUCCESSIVO in Flash Progressive) and `solution:judge`. Player:
 * `solution:attempt` (buzz-in). The end of a flash
 * window is applied by the server deadline timers through `expire`, guarded
 * by the persisted deadline so a stale timer never acts twice.
 */

export type FlashEngine = ReturnType<typeof createFlashEngine>

export type FlashDeadline = { gameId: string; roundId: string; at: number; key: string }

type ActiveFlash = { state: GameStateRecord; round: RoundRecord & { flash: NonNullable<RoundRecord['flash']> } }

export function createFlashEngine(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; game: GameStateReader }) {
  const { db, clock, random, game } = options
  const now = () => new Date(clock.now()).toISOString()
  const store = createFlashStore(db, clock)
  const sql = {
    bump: db.prepare('UPDATE games SET revision = revision + 1 WHERE id = ? AND revision = ?'),
    show: db.prepare('UPDATE rounds SET flash_count = ?, flash_tiles_json = ?, flash_lockouts_json = ? WHERE id = ?'),
    tick: db.prepare('UPDATE rounds SET tick_base_revision = ?, tick_revision = ? WHERE id = ?'),
    lockouts: db.prepare('UPDATE rounds SET flash_lockouts_json = ? WHERE id = ?'),
    credit: db.prepare('UPDATE players SET round_score = round_score + ?, score = score + ? WHERE id = ? AND game_id = ?'),
    endRound: db.prepare("UPDATE rounds SET status = 'ended', ended_at = ?, winner_player_id = ? WHERE id = ? AND status = 'active'"),
    audit: db.prepare('INSERT INTO actions (id, game_id, round_id, player_id, action_type, payload_json, reversible, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'),
    windows: db.prepare(
      `SELECT g.id AS gameId, r.id AS roundId, r.timer_ends_at_ms AS at FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.ended_at IS NULL AND r.status = 'active' AND r.flash_phase = 'flashing' AND r.timer_ends_at_ms IS NOT NULL`
    ),
    windowOf: db.prepare(
      `SELECT g.id AS gameId, r.id AS roundId, r.timer_ends_at_ms AS at FROM games g JOIN rounds r ON r.id = g.current_round_id
       WHERE g.id = ? AND g.ended_at IS NULL AND r.status = 'active' AND r.flash_phase = 'flashing' AND r.timer_ends_at_ms IS NOT NULL`
    )
  }

  /** Revision-guarded read of an active flash round, inside the transaction. */
  const activeFlash = (gameId: string, expectedRevision: number | null): ActiveFlash => {
    const state = game.load(gameId)
    if (expectedRevision !== null) assertExpectedRevision(state.game.revision, expectedRevision)
    const round = state.round
    if (state.game.status !== 'playing' || !round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
    if (!round.flash) throw new LobbyError('ACTION_NOT_IN_MODE')
    return { state, round: round as ActiveFlash['round'] }
  }

  const finish = (state: GameStateRecord, roundId: string, playerId: string | null, type: string, payload: object): number => {
    sql.audit.run(newId(), state.game.id, roundId, playerId, type, JSON.stringify(payload), now())
    if (sql.bump.run(state.game.id, state.game.revision).changes !== 1) throw new LobbyError('STALE_REVISION')
    return state.game.revision + 1
  }

  const deadline = (row: { gameId: string; roundId: string; at: number }): FlashDeadline => ({ ...row, key: `flash:${row.roundId}:${row.at}` })

  const engine = {
    /**
     * Host: start a flash. Flash replays the SAME tiles every time;
     * Flash Progressive starts the next step with the cumulative tiles of
     * steps 1…K. Either way the lockouts reset and the
     * window closes at the server deadline.
     */
    show(gameId: string, expectedRevision: number): number {
      return withTransaction(db, () => {
        const { state, round } = activeFlash(gameId, expectedRevision)
        const flash = round.flash
        const refusal = flashShowRefusal(flash)
        if (refusal) throw new LobbyError(refusal)
        // Tiles are drawn at manche start; a manche created before the Flash modes existed draws them at its first flash.
        const tiles = flash.tiles.length > 0 ? flash.tiles : selectFlashTiles(round.phraseText, flash.steps ? progressiveTileTotal(flash.steps) : DEFAULT_FLASH_TILES, random)
        const count = flash.count + 1
        const shown = flashTilesOf({ tiles, count, steps: flash.steps }).length
        sql.show.run(count, JSON.stringify(tiles), '[]', round.id)
        store.setPhase(round.id, 'flashing', null, flash.seconds * 1000)
        const event = { kind: 'flash_show' as const, count, tiles: shown }
        store.writeEvent(round.id, null, event)
        return finish(state, round.id, null, 'flash:show', event)
      })
    },

    /**
     * Player: `VOGLIO RISPONDERE` (buzz-in): the first committed buzz wins and
     * hides a running flash at once. A buzz is not
     * refused as stale only because the flash window closed in between;
     * any other change keeps it stale.
     */
    player(gameId: string, playerId: string, expectedRevision: number, action: PlayerAction, payload: PlayerActionPayload): number {
      return withTransaction(db, () => {
        const state = game.load(gameId)
        // Someone else's buzz won meanwhile: say so instead of a generic "the game changed" (still a refusal).
        if (expectedRevision !== state.game.revision && state.round?.flash?.phase === 'awaiting_judgement') throw new LobbyError('AWAITING_JUDGEMENT')
        assertRevisionOrTicks(state.game.revision, expectedRevision, state.round?.flash?.ticks ?? NO_TICKS)
        const context = playerActionContext(state, playerId)
        if (!context) throw new LobbyError('PLAYER_NOT_FOUND')
        const refusal = authorizePlayerAction(context, action, payload)
        if (refusal) throw new LobbyError(refusal)
        const round = state.round
        if (!round?.flash) throw new LobbyError('ENGINE_PENDING')
        if (action !== 'solution:attempt') throw new LobbyError('ACTION_NOT_IN_MODE')
        store.setPhase(round.id, 'awaiting_judgement', playerId)
        const event = { kind: 'flash_attempt' as const, hidFlash: round.flash.phase === 'flashing' }
        store.writeEvent(round.id, playerId, { kind: 'flash_attempt' })
        return finish(state, round.id, playerId, 'solution:attempt', event)
      })
    },

    /**
     * Host: CORRETTA / ERRATA on the buzzing player's answer. CORRETTA: the
     * Flash prize or the current step's prize goes to the solver's round
     * balance and total only, winner recorded, manche ended (full phrase
     * shown). ERRATA: no prize; the player is locked out until the next
     * flash/step and buzzing is open again.
     */
    judge(gameId: string, expectedRevision: number, verdict: 'correct' | 'wrong'): number {
      return withTransaction(db, () => {
        const { state, round } = activeFlash(gameId, expectedRevision)
        const refusal = flashJudgeRefusal(round.flash)
        if (refusal) throw new LobbyError(refusal)
        const solver = round.currentPlayerId as string
        if (verdict === 'wrong') {
          sql.lockouts.run(JSON.stringify([...new Set([...round.flash.lockouts, solver])]), round.id)
          store.setPhase(round.id, 'open')
          const event = { kind: 'flash_judgement' as const, verdict, prize: 0 }
          store.writeEvent(round.id, solver, event)
          return finish(state, round.id, solver, 'solution:wrong', event)
        }
        const prize = currentFlashPrize(round.flash)
        sql.credit.run(prize, prize, solver, state.game.id)
        store.stop(round.id)
        if (sql.endRound.run(now(), solver, round.id).changes !== 1) throw new LobbyError('NO_ACTIVE_ROUND')
        const event = { kind: 'flash_judgement' as const, verdict, prize }
        store.writeEvent(round.id, solver, event)
        return finish(state, round.id, solver, 'solution:correct', event)
      })
    },

    /** Server deadline: the flash window reached its persisted end → tiles hidden again. Returns the new revision, or null if nothing to do. */
    expire(gameId: string, roundId: string, endsAtMs: number): number | null {
      return withTransaction(db, () => {
        let current: ActiveFlash
        try {
          current = activeFlash(gameId, null)
        } catch (error) {
          // No active flash round any more: nothing to expire. Anything else is a real error.
          if (isLobbyError(error)) return null
          throw error
        }
        const { state, round } = current
        // Only the exact window the timer was armed for, and only once its deadline passed.
        if (round.id !== roundId || round.flash.phase !== 'flashing' || round.timer.endsAtMs !== endsAtMs || clock.now() < endsAtMs) return null
        store.setPhase(round.id, 'open')
        // Autonomous presentation tick: a buzz seen just before it still stands.
        const ticks = afterTick(round.flash.ticks, state.game.revision)
        sql.tick.run(ticks.base, ticks.last, round.id)
        const event = { kind: 'flash_end' as const, count: round.flash.count }
        store.writeEvent(round.id, null, event)
        return finish(state, round.id, null, 'flash:end', event)
      })
    },

    /** Open flash windows (startup recovery of the server deadlines). */
    deadlines(): FlashDeadline[] {
      return (sql.windows.all() as Array<{ gameId: string; roundId: string; at: number }>).map(deadline)
    },

    /** The open flash window of a game, if any (re-armed after every mutation). */
    deadline(gameId: string): FlashDeadline | null {
      const row = sql.windowOf.get(gameId) as { gameId: string; roundId: string; at: number } | undefined
      return row ? deadline(row) : null
    },

    /** Applies a due deadline (deadline timers port). */
    apply(target: FlashDeadline): number | null {
      return engine.expire(target.gameId, target.roundId, target.at)
    }
  }
  return engine
}
