import { randomInt, type RandomSource } from '../random.ts'
import { baseAt, hiddenLetterIndexes, indexesOfBase } from './phrase.ts'
import { nextTurnPlayer, type TurnPlayer } from './rules.ts'

/**
 * Reveal Rounds "Scopri e indovina": pure rules, no I/O.
 * No wheel; the Host decides
 * which letters to reveal before each cycle; every active player in turn has
 * a per-player time to answer aloud; the Host judges CORRETTA / ERRATA;
 * expiry or a wrong answer passes to the next player; the cycle ends when
 * every player of the cycle had a turn; a new cycle never starts by itself;
 * the timer is chosen again before each cycle (previous value proposed,
 * presets 5/10/15/20/30 s + custom); the first player rotates between cycles.
 * The Host sets a fixed prize for the manche, credited to the solver only;
 * the timer freezes when the player asks to answer and never resumes.
 *
 * Persisted phases of a reveal round:
 * - `between_cycles`: before the first cycle and after each cycle (the Host
 *   reveals letters, chooses the seconds and starts the next cycle);
 * - `player_turn`: the current player's timer is running;
 * - `awaiting_judgement`: the current player is answering aloud (timer frozen);
 * - `round_ended`: concluded (by CORRETTA or by `Termina manche`).
 */

export const REVEAL_PHASES = ['between_cycles', 'player_turn', 'awaiting_judgement', 'round_ended'] as const
export type RevealPhase = (typeof REVEAL_PHASES)[number]

/** Timer presets (seconds); a custom value is accepted within the bounds below. */
export const REVEAL_TIMER_PRESETS = [5, 10, 15, 20, 30] as const
export const REVEAL_MIN_SECONDS = 3
export const REVEAL_MAX_SECONDS = 300
/** First proposal of a game (`examples/games/reveal_rounds.json` `initial_turn_seconds`). */
export const DEFAULT_REVEAL_SECONDS = 20

/** Fixed prize of the manche, set by the Host (UI step 100 €). */
export const DEFAULT_REVEAL_PRIZE = 1000
export const MAX_REVEAL_PRIZE = 100_000
export const REVEAL_PRIZE_STEP = 100

export function isValidRevealSeconds(seconds: number): boolean {
  return Number.isInteger(seconds) && seconds >= REVEAL_MIN_SECONDS && seconds <= REVEAL_MAX_SECONDS
}

export function isValidRevealPrize(prize: number): boolean {
  return Number.isInteger(prize) && prize >= 0 && prize <= MAX_REVEAL_PRIZE
}

export type RevealState = {
  phase: RevealPhase
  /** Number of cycles started in this round (0 before the first). */
  cycle: number
  /** Seconds of the current/last cycle; null before the first cycle of the game (the UI proposes the default). */
  turnSeconds: number | null
  /** Player ids of the current/last cycle, in turn order. */
  queue: string[]
  /** Index in `queue` of the current player (meaningful in player_turn/awaiting_judgement). */
  queuePos: number
  prize: number
}

/**
 * Turn order of a new cycle: the active players in join order, rotated so
 * that the first player changes fairly from one cycle to the next (cycle 1:
 * A B C, cycle 2: B C A, cycle 3: C A B). From the second cycle on the new
 * first player is the active player following the previous cycle's first one
 * in join order (`previousFirst`), so a roster change between cycles never
 * lets the same player open twice in a row; the first cycle of a manche is
 * offset by the manche ordinal, so manches do not always open with the same
 * player.
 */
export function revealCycleQueue(players: readonly TurnPlayer[], ordinal: number, cycle: number, previousFirst: string | null = null): string[] {
  const active = players.filter((player) => player.active).map((player) => player.id)
  if (active.length === 0) return []
  const start = previousFirst !== null && cycle > 1 ? nextTurnPlayer(players, previousFirst) : null
  const offset = start !== null ? active.indexOf(start) : (Math.max(1, ordinal) - 1 + Math.max(1, cycle) - 1) % active.length
  return [...active.slice(offset), ...active.slice(0, offset)]
}

/** Next queue position after `from` whose player is still active (disabled/eliminated are skipped); null = cycle complete. */
export function nextQueuePos(queue: readonly string[], from: number, isActive: (playerId: string) => boolean): number | null {
  for (let index = from + 1; index < queue.length; index++) {
    const id = queue[index]
    if (id !== undefined && isActive(id)) return index
  }
  return null
}

export type RevealPlayerState = 'current' | 'waiting' | 'done' | 'out'

/** Badge of a player in the current cycle (design: TURNO CORRENTE / IN ATTESA / TENTATIVO TERMINATO). */
export function revealPlayerState(state: Pick<RevealState, 'phase' | 'cycle' | 'queue' | 'queuePos'>, playerId: string): RevealPlayerState {
  const index = state.queue.indexOf(playerId)
  if (index < 0) return 'out'
  if (state.phase === 'player_turn' || state.phase === 'awaiting_judgement') {
    if (index === state.queuePos) return 'current'
    return index < state.queuePos ? 'done' : 'waiting'
  }
  // After the cycle: whoever had a turn is done; players after the last position never played (TERMINA GIRO or skipped).
  return state.phase === 'between_cycles' && state.cycle > 0 && index <= state.queuePos ? 'done' : 'out'
}

export type RevealRequest = { kind: 'letter'; letter: string } | { kind: 'tile'; tile: number } | { kind: 'random' }

export type RevealRefusal = 'CYCLE_ACTIVE' | 'NO_ACTIVE_ROUND' | 'REVEAL_NOTHING' | 'INVALID_TILE'

/**
 * Tiles revealed by a Host request (between cycles only): a letter reveals
 * every hidden tile of that base letter (accented variants included, as in
 * Classic); a tile reveals that single hidden tile (number 1…N of the
 * hidden letter tiles, left to right, never a letter from the client); a
 * random letter is drawn by the server among the base letters still hidden.
 */
export function resolveReveal(
  input: { phase: RevealPhase; language?: string; phrase: string; revealed: readonly number[] },
  request: RevealRequest,
  random: RandomSource
): { ok: true; indexes: number[]; letter: string | null } | { ok: false; refusal: RevealRefusal } {
  if (input.phase === 'round_ended') return { ok: false, refusal: 'NO_ACTIVE_ROUND' }
  if (input.phase !== 'between_cycles') return { ok: false, refusal: 'CYCLE_ACTIVE' }
  const hidden = hiddenLetterIndexes(input.phrase, input.revealed)
  const shown = new Set(input.revealed)
  const hiddenOf = (base: string) => indexesOfBase(input.phrase, base, input.language).filter((index) => !shown.has(index))
  switch (request.kind) {
    case 'letter': {
      const indexes = hiddenOf(request.letter)
      return indexes.length > 0 ? { ok: true, indexes, letter: request.letter } : { ok: false, refusal: 'REVEAL_NOTHING' }
    }
    case 'tile': {
      const index = hidden[request.tile - 1]
      if (!Number.isInteger(request.tile) || index === undefined) return { ok: false, refusal: 'INVALID_TILE' }
      return { ok: true, indexes: [index], letter: null }
    }
    case 'random': {
      const bases = [...new Set(hidden.map((index) => baseAt(input.phrase, index, input.language) as string))].sort()
      if (bases.length === 0) return { ok: false, refusal: 'REVEAL_NOTHING' }
      const letter = bases[randomInt(random, bases.length)] as string
      return { ok: true, indexes: hiddenOf(letter), letter }
    }
  }
}

/** Why a turn ended (feedback and audit). */
export type RevealTurnEndReason = 'wrong' | 'timeout' | 'host_pass' | 'player_inactive'

/** Reveal events stored as the round's last event (presentation only). */
export type RevealEvent =
  | { kind: 'reveal_letters'; method: RevealRequest['kind']; letter: string | null; count: number }
  | { kind: 'cycle_start'; cycle: number; seconds: number }
  | { kind: 'cycle_end'; cycle: number; early: boolean }
  | { kind: 'turn_end'; reason: RevealTurnEndReason; cycleComplete: boolean }
  | { kind: 'reveal_attempt' }
  | { kind: 'reveal_judgement'; verdict: 'correct' | 'wrong'; prize: number }
