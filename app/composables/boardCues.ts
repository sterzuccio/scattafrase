import type { BoardRoundView } from '#shared/game/contract'

export type BoardCue = 'opening' | 'tick' | 'land' | 'bonus' | 'shield' | 'bankrupt' | 'wipeout' | 'miss' | 'letter' | 'buzz' | 'clock' | 'win' | 'final' | 'end'

export function boardEvent(round: BoardRoundView) {
  return round.engine?.lastEvent ?? round.flash?.lastEvent ?? round.reveal?.lastEvent ?? round.timed?.lastEvent ?? null
}

type Event = NonNullable<ReturnType<typeof boardEvent>>['event']

export function boardCue(event: Event, atRest = false): BoardCue | null {
  switch (event.kind) {
    case 'spin':
      if (!atRest) return null
      switch (event.outcome) {
        case 'bonus_awarded': return 'bonus'
        case 'shielded': return 'shield'
        case 'bankrupt': return event.sectorType === 'bankrupt_total' ? 'wipeout' : 'bankrupt'
        case 'lose_turn': return 'miss'
        case 'consonant_pending': return event.sectorType === 'jackpot' ? 'bonus' : 'land'
      }
      break
    case 'consonant':
    case 'vowel': return event.outcome === 'hit' ? 'letter' : 'miss'
    case 'reveal_letters': return event.count ? 'letter' : 'miss'
    case 'joker_reveal':
    case 'flash_show':
    case 'timed_reveal': return 'letter'
    case 'solution_attempt':
    case 'timed_attempt':
    case 'reveal_attempt':
    case 'flash_attempt': return 'buzz'
    case 'judgement':
    case 'timed_judgement':
    case 'flash_judgement':
    case 'reveal_judgement': return event.verdict === 'correct' ? 'win' : 'miss'
    case 'timed_end': return 'end'
    case 'double_arm': return 'bonus'
  }
  return null
}
