import { randomInt, type RandomSource } from '../random.ts'

/**
 * Pure Host control-plane rules: phrase and hint selection with
 * anti-repetition, turn order, settings bounds. No I/O, injected randomness.
 */

export const DEFAULT_VOWEL_COST = 500
export const MAX_VOWEL_COST = 100_000
export const VOWEL_COST_STEP = 100
export const MAX_SCORE = 10_000_000
export const MAX_PLANNED_ROUNDS = 50

export function isValidVowelCost(cost: number): boolean {
  return Number.isInteger(cost) && cost >= 0 && cost <= MAX_VOWEL_COST
}

/** Random pick among the items with the lowest weight (ties broken by the injected source). */
function pickLowest<T>(items: readonly T[], weight: (item: T) => number, random: RandomSource): T | null {
  if (items.length === 0) return null
  const lowest = Math.min(...items.map(weight))
  const tied = items.filter((item) => weight(item) === lowest)
  return tied[randomInt(random, tied.length)] ?? null
}

export type PhraseCandidate = { id: string }
export type UsageCounts = { game: number; global: number }

export type PhraseSelection<T> = { ok: true; phrase: T } | { ok: false; reason: 'NO_PHRASES' | 'PHRASES_EXHAUSTED' }

/**
 * "Anti-ripetizione / Frasi": the random choice first excludes phrases
 * already used in the current game; among the rest it prefers the lowest
 * global usage. When every candidate was used in this game it never recycles
 * silently: it reports `PHRASES_EXHAUSTED` unless the Host allowed repeats
 * (then the least used in the game, then globally, is preferred).
 */
export function selectPhrase<T extends PhraseCandidate>(
  candidates: readonly T[],
  usage: (id: string) => UsageCounts,
  options: { allowRepeat: boolean },
  random: RandomSource
): PhraseSelection<T> {
  if (candidates.length === 0) return { ok: false, reason: 'NO_PHRASES' }
  const unused = candidates.filter((phrase) => usage(phrase.id).game === 0)
  if (unused.length > 0) {
    const phrase = pickLowest(unused, (item) => usage(item.id).global, random)
    if (phrase) return { ok: true, phrase }
  }
  if (!options.allowRepeat) return { ok: false, reason: 'PHRASES_EXHAUSTED' }
  const leastInGame = Math.min(...candidates.map((phrase) => usage(phrase.id).game))
  const phrase = pickLowest(
    candidates.filter((item) => usage(item.id).game === leastInGame),
    (item) => usage(item.id).global,
    random
  )
  return phrase ? { ok: true, phrase } : { ok: false, reason: 'NO_PHRASES' }
}

export type HintCandidate = { id: string; enabled: boolean }

export type HintSelection<T> = { ok: true; hint: T } | { ok: false; reason: 'HINT_NOT_FOUND' | 'HINTS_EXHAUSTED' }

/**
 * "Suggerimenti": the random hint is chosen among enabled hints not yet
 * used in this game for this phrase; once they are all used there is no
 * silent reuse (`HINTS_EXHAUSTED`) until the Host authorizes it, then the
 * least used one is preferred.
 */
export function selectRandomHint<T extends HintCandidate>(
  hints: readonly T[],
  usedInGame: (id: string) => number,
  options: { allowReuse: boolean; exclude?: string | null },
  random: RandomSource
): HintSelection<T> {
  const enabled = hints.filter((hint) => hint.enabled)
  if (enabled.length === 0) return { ok: false, reason: 'HINT_NOT_FOUND' }
  // A new random choice never lands on the hint already on screen when another one exists.
  const pool = enabled.length > 1 && options.exclude ? enabled.filter((hint) => hint.id !== options.exclude) : enabled
  const unused = pool.filter((hint) => usedInGame(hint.id) === 0)
  if (unused.length > 0) {
    const hint = unused[randomInt(random, unused.length)]
    if (hint) return { ok: true, hint }
  }
  if (!options.allowReuse) return { ok: false, reason: 'HINTS_EXHAUSTED' }
  const hint = pickLowest(pool, (item) => usedInGame(item.id), random)
  return hint ? { ok: true, hint } : { ok: false, reason: 'HINT_NOT_FOUND' }
}

/** Hint state shown to the Host: selected now, already used in this game, or new. */
export function hintState(hintId: string, selectedHintId: string | null, useCount: number): 'selected' | 'used' | 'new' {
  if (hintId === selectedHintId) return 'selected'
  return useCount > 0 ? 'used' : 'new'
}

export type TurnPlayer = { id: string; active: boolean }

/**
 * Next active player after `currentId` in turn order, wrapping around;
 * disabled and eliminated players are skipped. `null` when nobody is active.
 * With an unknown or missing current player, the first active one.
 */
export function nextTurnPlayer(players: readonly TurnPlayer[], currentId: string | null): string | null {
  const start = currentId === null ? -1 : players.findIndex((player) => player.id === currentId)
  for (let step = 1; step <= players.length; step++) {
    const candidate = players[(start + step + players.length) % players.length]
    if (candidate?.active) return candidate.id
  }
  return null
}

/**
 * First player of a round (manche): the active players take turns opening
 * rounds in turn order (round 1 → first active, round 2 → second, ...).
 * Rotation is the confirmed behaviour; the rules otherwise fix only the
 * Reveal Rounds cycle rotation.
 */
export function firstTurnPlayer(players: readonly TurnPlayer[], ordinal: number): string | null {
  const active = players.filter((player) => player.active)
  if (active.length === 0) return null
  return active[(Math.max(1, ordinal) - 1) % active.length]?.id ?? null
}

/** Category label from a content tag: `modi-di-dire` → `Modi di dire`. */
export function categoryLabel(tag: string): string {
  const words = tag.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return words.charAt(0).toLocaleUpperCase('it-IT') + words.slice(1)
}
