import type { HostGamePlayer, HostRoundView } from '../../shared/game/contract'

import messages from '../i18n/host.json'

type Params = Record<string, number | string>
type Translate = (key: string, values?: Params) => string
const italian: Translate = (key, values) => {
  const id = key.slice('host.'.length) as keyof typeof messages
  return messages[id][0]!.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ''))
}

// Presence never determines turn order. This hint sends no intents.
export function hostGuidance(round: HostRoundView | null, players: HostGamePlayer[], t: Translate = italian) {
  if (!round || round.status !== 'active') return null
  const { currentTurn, engine, flash, reveal, timed } = round
  const active = players.filter(p => p.status === 'active')
  const current = active.find(p => p.id === currentTurn?.playerId)
  const canPass = reveal
    ? reveal.phase === 'player_turn' || reveal.phase === 'awaiting_judgement'
    : !flash && (!timed || timed.phase === 'ready') && active.some(p => p.id !== currentTurn?.playerId)
  const tip = (title: string, detail: string, roster = false) => ({ title, detail, roster, canPass })
  if (!active.length) return players.some(p => p.status === 'disabled')
    ? tip(t('host.noActive'), t('host.restorePlayer'), true)
    : tip(t('host.allOut'), t('host.finish'))
  if ([engine, reveal, timed, flash].some(mode => mode?.phase === 'awaiting_judgement')) {
    const name = flash?.answering ?? currentTurn?.username ?? t('host.buzzer')
    const offline = active.some(p => p.username === name && !p.connected)
    return tip(t('host.judgeName', { name }), (offline ? t('host.offline') : '') +
      (timed || reveal ? t('host.frozen') : '') + t('host.selectVerdict'))
  }
  if (flash) {
    const eligible = active.filter(p => !flash.lockedOut.includes(p.username))
    if (!eligible.length) return tip(t('host.locked'), flash.steps && flash.count >= flash.steps.length
      ? t('host.lastStep')
      : t('host.reopen'))
    const online = eligible.filter(p => p.connected).length
    return online ? tip(t('host.openBuzz'), t('host.onlineCount', { online, total: active.length }))
      : tip(t('host.offlineEligible'), t('host.waitBrowser'), true)
  }
  if (reveal?.phase === 'between_cycles') return active.some(p => p.connected)
    ? tip(t('host.prepare'), t('host.chooseTiles'))
    : tip(t('host.offlinePlayers'), t('host.check'), true)
  if (!current) return tip(t('host.assignNeeded'), t('host.assignHelp'))
  const discard = t('host.discard') + (engine?.pendingSpin?.doubled ? t('host.consume') : '.')
  if (!current.connected) return tip(t('host.disconnected') + current.username,
    (reveal || timed?.phase === 'running' ? t('host.runningTime') : '') +
    (canPass ? engine?.pendingSpin ? t('host.wait') + discard : t('host.waitPass') : t('host.browser')), true)
  if (timed) return timed.phase === 'ready' ? tip(t('host.ready') + current.username, t('host.readyStart'))
    : tip(t('host.live') + current.username, t('host.liveHelp'))
  if (reveal) return tip(t('host.responds') + current.username, t('host.waitAnswer'))
  if (engine?.phase === 'joker_select_tile') return tip(t('host.joker') + current.username, t('host.jokerHelp'))
  if (engine?.phase === 'awaiting_consonant') return tip(t('host.waitLetter') + current.username,
    canPass ? discard : t('host.playerChoice'))
  if (engine?.doubleArmed) return tip(t('host.armed'), current.username + t('host.mustSpin'))
  if (round.phrase.revealedCount === round.phrase.letterCount) return tip(t('host.visible'), t('host.ask', { name: current.username }))
  return tip(t('host.whoseTurn') + current.username, t('host.waitChoice'))
}
