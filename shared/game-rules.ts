import { usernameKey } from './lobby/username.ts'

export function canBuyVowel(roundScore: number, vowelCost: number, hasFreeVowel = false): boolean {
  if (roundScore < 0 || vowelCost < 0) return false
  return hasFreeVowel || roundScore >= vowelCost
}

/** Starter helper kept for compatibility: the canonical rule lives in `shared/lobby/username.ts`. */
export function normalizeUsername(value: string): string {
  return usernameKey(value)
}

export function nextActiveIndex(
  currentIndex: number,
  active: boolean[]
): number | null {
  if (!active.some(Boolean)) return null
  for (let step = 1; step <= active.length; step++) {
    const idx = (currentIndex + step) % active.length
    if (active[idx]) return idx
  }
  return null
}
