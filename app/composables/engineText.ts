import type { RoundEngineView, RoundEventView } from '#shared/game/contract'

/**
 * Localized texts for the Classic engine state, shared by Board,
 * Player and Host. Pure formatting of what the server projected: Board and
 * Player receive no letter for calls in Hidden Used Letters (`letter: null`).
 */

export function useEngineText() {
  const { t, te } = useI18n()
  const { formatPoints } = useGameLocale()

  /** One-line description of the round's last engine event. */
  function engineEventText(view: RoundEventView): string {
    const who = view.username ?? t('boardView.player')
    const event = view.event
    switch (event.kind) {
      case 'spin':
        switch (event.outcome) {
          case 'consonant_pending':
            return t('boardView.choose', { who, prize: (event.sectorType === 'money' ? formatPoints(event.value ?? 0) + ' €' : event.label) + (event.doubled ? ' × 2' : '') })
          case 'bankrupt':
            return t(event.sectorType === 'bankrupt_total' ? 'boardView.bankruptcyAll' : 'boardView.bankruptcy', { who })
          case 'shielded':
            return t('boardView.shielded', { who, sector: t('boardView.' + event.sectorType) })
          case 'lose_turn':
            return t('boardView.loseTurn', { who })
          case 'bonus_awarded':
            return t('boardView.award', { who, bonus: event.sectorType !== 'double' && te('bonus.' + event.sectorType) ? t('bonus.' + event.sectorType) : event.label })
        }
        break
      case 'consonant': {
        const letter = event.letter ? `${event.letter}: ` : ''
        if (event.outcome === 'duplicate') return `${who}: ${letter}${t('boardView.dupLetter')}`
        if (event.outcome === 'miss') return `${who}: ${letter}${t('boardView.noLetter')}`
        return `${who}: ${letter}${t(event.count === 1 ? 'boardView.letterOne' : 'boardView.letterMany', { n: event.count })} · +${formatPoints(event.gain)} €${event.doubled ? ' (x2)' : ''}`
      }
      case 'vowel': {
        const letter = event.letter ? `${event.letter}: ` : ''
        const paid = event.free ? t('boardView.free') : `-${formatPoints(event.cost)} €`
        if (event.outcome === 'duplicate') return `${who}: ${letter}${t('boardView.dupVowel')} (${paid})`
        if (event.outcome === 'miss') return `${who}: ${letter}${t('boardView.noVowel')} (${paid})`
        return `${who}: ${letter}${t(event.count === 1 ? 'boardView.vowelOne' : 'boardView.vowelMany', { n: event.count })} (${paid})`
      }
      case 'solution_attempt':
        return t('boardView.attempt', { who })
      case 'judgement':
        return event.verdict === 'correct' ? t('boardView.won', { who, points: formatPoints(event.credited) }) : t('boardView.wrong', { who })
      case 'joker_activate':
        return t('boardView.jokerChoose', { who })
      case 'joker_cancel':
        return t('boardView.jokerCancel', { who })
      case 'joker_reveal':
        return t(event.count === 1 ? 'boardView.jokerOne' : 'boardView.jokerMany', { letter: event.letter, n: event.count })
      case 'double_arm':
        return t('boardView.double', { who })
      case 'turn_discarded':
        if (event.reason === 'round_end') return t('boardView.roundByHost')
        return event.reason === 'host_pass' ? t('boardView.hostPassed') : t('boardView.passed')
    }
    return ''
  }

  /** What the round is waiting for, for whoever watches (Board, other players, Host). */
  function enginePhaseText(engine: RoundEngineView, currentTurn: string | null): string {
    const who = currentTurn ?? t('boardView.player')
    switch (engine.phase) {
      case 'awaiting_consonant': {
        const pending = engine.pendingSpin
        const value = pending ? `${formatPoints(pending.value)} €${pending.doubled ? ' × 2' : ''}` : ''
        return t('boardView.choosing', { who, value })
      }
      case 'awaiting_judgement':
        return t('boardView.answering', { who })
      case 'joker_select_tile':
        return t('boardView.jokerSelecting', { who })
      case 'round_ended':
        return t('boardView.ended')
      case 'awaiting_action':
        return engine.doubleArmed ? t('boardView.doubleSpin', { who }) : ''
    }
  }

  return { engineEventText, enginePhaseText }
}
