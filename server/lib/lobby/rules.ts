import type { HostPlayerIntent, PlayerStatus } from '../../../shared/lobby/contract.ts'
import { onlyTicksSince, type AutonomousTicks } from '../../../shared/game/timer.ts'
import { LobbyError } from './errors.ts'

/**
 * Pure lobby rules: revision guard and player lifecycle.
 *
 * Disabled = temporary, stays in the game, can be reactivated.
 * Eliminated = logically removed: the row is kept for history/audit, it is
 * never treated as an active player, it cannot be reactivated, renamed or
 * restored by reconnecting.
 */

export type PlayerFlags = { active: number | boolean; eliminated: number | boolean }

export function playerStatusOf(flags: PlayerFlags): PlayerStatus {
  if (Boolean(flags.eliminated)) return 'eliminated'
  return Boolean(flags.active) ? 'active' : 'disabled'
}

/** Players that take part in the game (shown on Board, counted as participants). */
export function isParticipant(status: PlayerStatus): boolean {
  return status !== 'eliminated'
}

/** Stale-command model: a mutation applies only to the revision the client saw. */
export function assertExpectedRevision(current: number, expected: number): void {
  if (current !== expected) throw new LobbyError('STALE_REVISION')
}

/**
 * Player buzz / answer / skip: a revision
 * older than the current one is still accepted when only autonomous server
 * ticks (flash window end, automatic reveal) happened since, so they never
 * refuse a valid tap; any other mutation keeps it stale. The action is then
 * checked against the current state inside the same transaction.
 */
export function assertRevisionOrTicks(current: number, expected: number, ticks: AutonomousTicks): void {
  if (!onlyTicksSince(ticks, current, expected)) throw new LobbyError('STALE_REVISION')
}

/** Which Host lifecycle action is allowed from which state. */
export function assertHostActionAllowed(action: HostPlayerIntent, status: PlayerStatus): void {
  if (status === 'eliminated') throw new LobbyError('PLAYER_ELIMINATED')
  if (action === 'player:disable' && status !== 'active') throw new LobbyError('INVALID_STATE', 'Il giocatore è già disabilitato.')
  if (action === 'player:reactivate' && status !== 'disabled') throw new LobbyError('INVALID_STATE', 'Il giocatore è già attivo.')
}
