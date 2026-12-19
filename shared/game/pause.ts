import type { HostRoundView } from './contract.ts'

type Phase = { status: string; turn: string; flash: string | null; timed: string | null; reveal: string | null }
export function pauseAllowed(p: Phase): boolean {
  return p.status === 'active' && p.turn === 'awaiting_action' &&
    (!p.flash || p.flash === 'open') && (!p.timed || p.timed === 'ready' || p.timed === 'running') &&
    (!p.reveal || p.reveal === 'between_cycles' || p.reveal === 'player_turn')
}
export function canPauseRound(round: HostRoundView): boolean {
  return pauseAllowed({ status: round.status, turn: round.engine?.phase ?? 'awaiting_action',
    flash: round.flash?.phase ?? null, timed: round.timed?.phase ?? null, reveal: round.reveal?.phase ?? null })
}
