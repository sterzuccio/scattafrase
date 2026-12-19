import { computed, type Ref } from 'vue'
import { formatPoints, type BoardRoundView, type FlashView, type TimedView } from '#shared/game/contract'
import {
  DEFAULT_FLASH_PRIZE,
  DEFAULT_FLASH_SECONDS,
  DEFAULT_FLASH_TILES,
  DEFAULT_PROGRESSIVE_STEPS,
  MAX_FLASH_PRIZE,
  MAX_FLASH_SECONDS,
  MAX_FLASH_TILES,
  MAX_PROGRESSIVE_STEPS,
  MIN_FLASH_SECONDS,
  MIN_FLASH_TILES,
  flashWindowOpen,
  hideFlashLetters,
  stepsAreNonIncreasing,
  type FlashConfig
} from '#shared/game/flash'
import { DEFAULT_TIMED_SKIP_ALLOWED, TIMED_LIMITS, type TimedConfig } from '#shared/game/timed'
import type { MaskedPhrase } from '#shared/game/phrase'
import type { GameMode } from '#shared/schemas/content'
import boardMessages from '../i18n/boardView.json'
import { parseAmount } from './hostActions'

/**
 * Time modes on the client: the Host setup fields of Flash, Flash
 * Progressive and Timed (as typed, validated before the intent; the server
 * validates again), the localized texts shared by Board, Player and Host, and
 * the local hiding of a flash at its server deadline. Pure formatting of the
 * server projections: no game rule is decided here.
 */

export type FlashStepInput = { tiles: string; prize: string }

/** Setup fields as typed by the Host (kept by `/host` between rounds). */
export type TimeModeSetup = {
  flashTiles: string
  flashSeconds: string
  flashPrize: string
  flashSteps: FlashStepInput[]
  timedDuration: string
  timedPhraseLimit: string
  timedRevealSeconds: string
  timedPoints: string
  timedBonus: string
  timedWrongPenalty: string
  timedSkipAllowed: boolean
  timedSkipPenalty: string
}

/** Default values. */
export function defaultTimeModeSetup(): TimeModeSetup {
  const timed = TIMED_LIMITS
  return {
    flashTiles: String(DEFAULT_FLASH_TILES),
    flashSeconds: String(DEFAULT_FLASH_SECONDS),
    flashPrize: String(DEFAULT_FLASH_PRIZE),
    flashSteps: DEFAULT_PROGRESSIVE_STEPS.map((step) => ({ tiles: String(step.tiles), prize: String(step.prize) })),
    timedDuration: String(timed.durationSeconds.default),
    timedPhraseLimit: String(timed.phraseLimit.default),
    timedRevealSeconds: String(timed.revealSeconds.default),
    timedPoints: String(timed.points.default),
    timedBonus: String(timed.bonusSeconds.default),
    timedWrongPenalty: String(timed.wrongPenaltySeconds.default),
    timedSkipAllowed: DEFAULT_TIMED_SKIP_ALLOWED,
    timedSkipPenalty: String(timed.skipPenaltySeconds.default)
  }
}

export type TimeModePayload = { ok: true; payload: { flash?: FlashConfig; timed?: TimedConfig } } | { ok: false; error: string }

const inRange = (raw: string, min: number, max: number): number | null => {
  const value = parseAmount(raw)
  return value !== null && value >= min && value <= max ? value : null
}

/** Round-config fields of the time modes, or the first input error (localized, shown next to the fields). */
export function buildTimeModePayload(mode: GameMode, setup: TimeModeSetup, tr?: (key: string, args?: Record<string, unknown>) => string, format = formatPoints): TimeModePayload {
  if (mode === 'flash' || mode === 'flash_progressive') {
    const seconds = inRange(setup.flashSeconds, MIN_FLASH_SECONDS, MAX_FLASH_SECONDS)
    if (seconds === null) return { ok: false, error: tr?.('setup.limit0', { a: MIN_FLASH_SECONDS, b: MAX_FLASH_SECONDS }) ?? `Durata del flash: da ${MIN_FLASH_SECONDS} a ${MAX_FLASH_SECONDS} secondi.` }
    if (mode === 'flash') {
      const tiles = inRange(setup.flashTiles, MIN_FLASH_TILES, MAX_FLASH_TILES)
      if (tiles === null) return { ok: false, error: tr?.('setup.limit1', { a: MIN_FLASH_TILES, b: MAX_FLASH_TILES }) ?? `Caselle per flash: da ${MIN_FLASH_TILES} a ${MAX_FLASH_TILES}.` }
      const prize = inRange(setup.flashPrize, 0, MAX_FLASH_PRIZE)
      if (prize === null) return { ok: false, error: tr?.('setup.limit2', { a: format(MAX_FLASH_PRIZE) }) ?? `Premio: da 0 a ${formatPoints(MAX_FLASH_PRIZE)} €.` }
      return { ok: true, payload: { flash: { tiles, seconds, prize } } }
    }
    if (setup.flashSteps.length < 1 || setup.flashSteps.length > MAX_PROGRESSIVE_STEPS) return { ok: false, error: tr?.('setup.limit3', { a: MAX_PROGRESSIVE_STEPS }) ?? `Da 1 a ${MAX_PROGRESSIVE_STEPS} passi.` }
    const steps: Array<{ tiles: number; prize: number }> = []
    for (const [index, step] of setup.flashSteps.entries()) {
      const tiles = inRange(step.tiles, MIN_FLASH_TILES, MAX_FLASH_TILES)
      const prize = inRange(step.prize, 0, MAX_FLASH_PRIZE)
      if (tiles === null) return { ok: false, error: tr?.('setup.limit4', { a: index + 1, b: MIN_FLASH_TILES, c: MAX_FLASH_TILES }) ?? `Passo ${index + 1}: caselle in più da ${MIN_FLASH_TILES} a ${MAX_FLASH_TILES}.` }
      if (prize === null) return { ok: false, error: tr?.('setup.limit5', { a: index + 1, b: format(MAX_FLASH_PRIZE) }) ?? `Passo ${index + 1}: premio da 0 a ${formatPoints(MAX_FLASH_PRIZE)} €.` }
      steps.push({ tiles, prize })
    }
    if (!stepsAreNonIncreasing(steps)) return { ok: false, error: (tr?.('setup.ascending') ?? 'I premi dei passi non possono crescere da un passo al successivo.') }
    return { ok: true, payload: { flash: { seconds, steps } } }
  }
  if (mode === 'timed') {
    const limits = TIMED_LIMITS
    const fields = [
      ['durationSeconds', setup.timedDuration, limits.durationSeconds, (tr?.('setup.field0') ?? 'Durata')],
      ['phraseLimit', setup.timedPhraseLimit, limits.phraseLimit, (tr?.('setup.field1') ?? 'Frasi')],
      ['revealSeconds', setup.timedRevealSeconds, limits.revealSeconds, (tr?.('setup.field2') ?? 'Indizio ogni')],
      ['points', setup.timedPoints, limits.points, (tr?.('setup.field3') ?? 'Punti per frase')],
      ['bonusSeconds', setup.timedBonus, limits.bonusSeconds, (tr?.('setup.field4') ?? 'Tempo bonus')],
      ['wrongPenaltySeconds', setup.timedWrongPenalty, limits.wrongPenaltySeconds, (tr?.('setup.field5') ?? 'Penalità risposta errata')],
      ['skipPenaltySeconds', setup.timedSkipPenalty, limits.skipPenaltySeconds, (tr?.('setup.field6') ?? 'Penalità passa frase')]
    ] as const
    const timed: Record<string, number | boolean> = { skipAllowed: setup.timedSkipAllowed }
    for (const [key, raw, range, label] of fields) {
      // Without skipping the skip penalty is hidden and irrelevant: the server keeps its default.
      if (key === 'skipPenaltySeconds' && !setup.timedSkipAllowed) continue
      const value = inRange(raw, range.min, range.max)
      if (value === null) return { ok: false, error: tr?.('setup.limit6', { a: label, b: format(range.min), c: format(range.max) }) ?? `${label}: da ${formatPoints(range.min)} a ${formatPoints(range.max)}.` }
      timed[key] = value
    }
    return { ok: true, payload: { timed: timed as TimedConfig } }
  }
  return { ok: true, payload: {} }
}

/**
 * Phrase to draw: while the flash window is open locally the server's masked
 * phrase (with the flashed letters); once the server deadline passed on the
 * estimated server clock, every letter is hidden again even if the snapshot
 * that hides it has not arrived yet. The window is the same with or without
 * reduced motion: only the animation changes (P07, "prefers-reduced-motion").
 */
export function flashDisplayPhrase(round: Pick<BoardRoundView, 'phrase' | 'flash' | 'status'>, nowMs: number): MaskedPhrase {
  const flash = round.flash
  if (!flash || round.status !== 'active' || flash.phase !== 'flashing') return round.phrase
  return flashWindowOpen(flash, nowMs) ? round.phrase : hideFlashLetters(round.phrase)
}

/** Reactive helper for components: the displayed phrase follows the estimated server clock. */
export function useFlashPhrase(round: () => Pick<BoardRoundView, 'phrase' | 'flash' | 'status'> | null, now: Ref<number>) {
  return computed(() => {
    const current = round()
    return current ? flashDisplayPhrase(current, now.value) : null
  })
}

export function isFinalFlash(flash: FlashView): boolean {
  return flash.steps !== null && flash.count >= flash.steps.length
}

type MessageParams = Record<string, string | number>
type BoardTranslate = (key: keyof typeof boardMessages, params?: MessageParams) => string

export function makeTimeText(tr: BoardTranslate, points: (value: number) => string) {
  function flashStatusText(flash: FlashView, winner: string | null, status: 'active' | 'ended', nowMs: number, automatic = false): string {
    if (status === 'ended') return winner ? tr('winner', { who: winner, points: points(flash.prize) }) : tr('ended')
    if (flash.phase === 'awaiting_judgement') return tr('answering', { who: flash.answering ?? tr('someone') })
    if (automatic) {
      if (!flash.count) return tr('flashPreparing')
      const last = flash.count >= (flash.steps?.length ?? 3)
      if (flash.allLockedOut) return tr(last ? 'flashAutoEnd' : 'flashWait')
      return tr(last ? 'flashPhoneLast' : 'flashPhone')
    }
    if (flash.allLockedOut) return tr(isFinalFlash(flash) ? 'flashLocked' : 'flashNext')
    if (flashWindowOpen(flash, nowMs)) return tr('flashVisible')
    if (flash.steps) {
      if (!flash.count) return tr('flashSoon')
      return flash.count < flash.steps.length ? tr('flashProgress', { n: flash.count, max: flash.steps.length }) : tr('flashLast')
    }
    return tr(flash.count === 0 ? 'flashHost' : 'buzz')
  }

  function flashEventText(flash: FlashView): string {
    const record = flash.lastEvent
    if (!record) return ''
    const who = record.username ?? tr('someone')
    const event = record.event
    switch (event.kind) {
      case 'flash_show': {
        const step = flash.steps ? tr('flashCount', { n: event.count, max: flash.steps.length }) : tr('flashNumber', { n: event.count })
        return step + ': ' + tr(event.tiles === 1 ? 'tileOne' : 'tileMany', { n: event.tiles })
      }
      case 'flash_end':
        return tr('flashEnd')
      case 'flash_attempt':
        return tr('buzzed', { who })
      case 'flash_judgement':
        return tr(event.verdict === 'correct' ? 'right' : isFinalFlash(flash) ? 'wrong' : 'flashWrong', { who })
      case 'flash_answer_discarded':
        return tr('discarded', { who })
    }
  }

  function timedSummaryText(timed: TimedView): string {
    return tr(timed.solved === 1 ? 'solvedOne' : 'solvedMany', {
      who: timed.runner ?? tr('run'), n: timed.solved, max: timed.history.length, points: points(timed.points)
    })
  }

  function timedStatusText(timed: TimedView, status: 'active' | 'ended', automatic = false): string {
    if (status === 'ended') return (timed.endReason ? tr(timed.endReason) + '. ' : '') + timedSummaryText(timed)
    const who = timed.runner ?? '—'
    switch (timed.phase) {
      case 'ready':
        return tr(automatic ? 'readyAuto' : 'readyHost', { who })
      case 'running':
        return tr('phraseNumber', { n: timed.phraseIndex, max: timed.rules.phraseLimit }) + ' · ' + who + ' · +' + points(timed.points) + ' €'
      case 'awaiting_judgement':
        return tr('frozen', { who: timed.runner ?? tr('runner') })
      case 'round_ended':
        return timedSummaryText(timed)
    }
  }

  function timedEventText(timed: TimedView): string {
    const record = timed.lastEvent
    if (!record) return ''
    const who = record.username ?? tr('runner')
    const event = record.event
    const penalty = (seconds: number) => seconds > 0 ? ': −' + seconds + ' s' : ''
    switch (event.kind) {
      case 'timed_start':
        return tr('start', { s: event.durationSeconds })
      case 'timed_reveal':
        return tr('newLetter')
      case 'timed_attempt':
        return tr('answers', { who })
      case 'timed_judgement':
        if (event.verdict === 'correct') return tr('bonus', { points: points(event.points) }) + (event.bonusSeconds > 0 ? ', +' + event.bonusSeconds + ' s' : '')
        return tr('incorrect') + penalty(event.penaltySeconds)
      case 'timed_skip':
        return tr(event.by === 'host' ? 'hostSkip' : 'skip') + penalty(event.penaltySeconds)
      case 'timed_end':
        return tr(event.reason)
      case 'timed_runner':
        return tr('running', { who })
    }
  }

  return { flashStatusText, flashEventText, timedSummaryText, timedStatusText, timedEventText }
}

// Keep the pure Italian formatting API usable outside Vue. UI components bind
// their own current locale in setup, never a shared global composer.
const italianText = makeTimeText((key, params) =>
  boardMessages[key][0]!.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name])), formatPoints)
export const flashStatusText = italianText.flashStatusText
export const flashEventText = italianText.flashEventText
export const timedSummaryText = italianText.timedSummaryText
export const timedStatusText = italianText.timedStatusText
export const timedEventText = italianText.timedEventText

/** Last solved phrase of the run (shown as solved; unsolved ones are never sent by the server). */
export function lastSolvedText(timed: TimedView): string | null {
  for (let index = timed.history.length - 1; index >= 0; index--) {
    const entry = timed.history[index]
    if (entry?.text) return entry.text
  }
  return null
}
