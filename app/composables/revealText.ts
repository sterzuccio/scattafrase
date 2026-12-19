import type { RevealView } from '#shared/game/contract'

/** Reveal Rounds text for Board, Player and Host, using only the server projection. */
export function useRevealText() {
  const { t } = useI18n()
  const { formatPoints } = useGameLocale()

  function revealStatusText(reveal: RevealView, currentTurn: string | null, winner: string | null, automatic = false): string {
    switch (reveal.phase) {
      case 'player_turn':
        return t('boardView.cycle', { cycle: reveal.cycle, who: currentTurn ?? '—' })
      case 'awaiting_judgement':
        return t('boardView.answering', { who: currentTurn ?? t('boardView.player') })
      case 'between_cycles':
        if (automatic) return t('boardView.preparing')
        return reveal.cycle === 0 ? t('boardView.firstCycle') : t('boardView.nextCycle', { cycle: reveal.cycle })
      case 'round_ended':
        return winner ? t('boardView.winner', { who: winner, points: formatPoints(reveal.prize) }) : t('boardView.ended')
    }
  }

  function revealEventText(reveal: RevealView): string {
    const record = reveal.lastEvent
    if (!record) return ''
    const who = record.username ?? t('boardView.player')
    const event = record.event
    switch (event.kind) {
      case 'reveal_letters': {
        if (event.method === 'tile') return t('boardView.tile')
        const type = t(event.method === 'random' ? 'boardView.random' : 'boardView.letter')
        const tiles = t(event.count === 1 ? 'boardView.tileOne' : 'boardView.tileMany', { n: event.count })
        return `${type} ${event.letter ?? ''}: ${tiles}`
      }
      case 'cycle_start':
        return t('boardView.cycleStart', { cycle: event.cycle, s: event.seconds })
      case 'cycle_end':
        return t('boardView.cycleEnd', { cycle: event.cycle })
      case 'turn_end': {
        const reason = t('boardView.' + event.reason, { who })
        return event.cycleComplete ? t('boardView.endCycle', { reason }) : reason
      }
      case 'reveal_attempt':
        return t('boardView.attempt', { who })
      case 'reveal_judgement':
        return t(event.verdict === 'correct' ? 'boardView.right' : 'boardView.wrong', { who })
    }
  }

  return { revealStatusText, revealEventText }
}
