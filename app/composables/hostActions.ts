import type { DuplicateRule } from '#shared/game/classic'
import type { HostGameIntent } from '#shared/game/intents'
import type { GameMode } from '#shared/schemas/content'
import type { HostPlayerIntent } from '#shared/lobby/contract'
import type { IntentAck } from '#shared/realtime/contract'
import type { TimeModeSetup } from './timeModes'
import type { AgeBand, PlayAudience } from '#shared/content/catalog'

/**
 * Host intent sender passed from `/host` to its panels: it sends the intent on
 * the latest snapshot and shows the outcome in the page feedback region. The
 * server validates every intent; panels never change state locally.
 */
export type HostSend = (event: HostPlayerIntent | HostGameIntent, payload: object, success?: string) => Promise<IntentAck>

/**
 * Parses an integer typed by the Host: spaces and Italian thousand separators
 * (`1.000`) are ignored; empty or non-integer input gives null (callers revert).
 */
export function parseAmount(raw: string, options: { allowNegative?: boolean } = {}): number | null {
  const compact = raw.replace(/[\s.]/g, '')
  const pattern = options.allowNegative ? /^-?\d+$/ : /^\d+$/
  if (!pattern.test(compact)) return null
  const value = Number(compact)
  return Number.isSafeInteger(value) ? value : null
}

/**
 * Round configuration kept by `/host` between rounds (the setup panel edits
 * it): wheel, active bonus types (`null` = the wheel's default set)
 * and the Hidden Used Letters duplicate rule.
 */
export type SetupConfig = {
  mode: GameMode
  sourceKey: string
  additionalSources?: Array<{ language: string; difficulty: string }> | undefined
  tag: string
  planned: string
  wheelId: string
  activeBonuses: string[] | null
  duplicateRule: DuplicateRule
  /** Reveal Rounds: fixed prize of the manche as typed by the Host. */
  revealPrize: string
  /** Flash, Flash Progressive and Timed settings as typed by the Host. */
  timeModes: TimeModeSetup
  /** Audience of the round (absent = Classic: configurations saved before audiences existed keep working). */
  audience?: PlayAudience | undefined
  /** Junior/Family reading band; absent or null = all bands. */
  ageBand?: AgeBand | null | undefined
  /** Union of categories; absent or empty = all. Takes precedence over the legacy single `tag`. */
  tags?: string[] | undefined
}
