import type { RandomSource } from '../random.ts'
import type { FlashEvent } from './flash.ts'
import type { RevealEvent } from './reveal.ts'
import type { TimedEvent } from './timed.ts'
import { BONUS, BONUS_REGISTRY, bonusQuantity, type BonusInventory, type BonusRegistry } from './bonuses.ts'
import { baseAt, hiddenLetterIndexes, indexesOfBase, letterKind } from './phrase.ts'
import { drawSector, sectorKind, type SectorAvailability, type WheelSnapshot } from './wheel.ts'

/**
 * Classic engine state machine for `classic` and
 * `hidden_used_letters`: pure rules, no I/O, injected randomness. The server
 * (`server/lib/game/classic-engine.ts`) persists the outcome atomically.
 * Rules: "Continuità del turno" and the rules of the wheel modes.
 *
 * Persisted turn state of the active round:
 * - `awaiting_action`: the current player may spin, buy a vowel, ask to
 *   answer, use the Jolly or arm a Double (`doubleArmed`: only spinning);
 * - `awaiting_consonant`: a money/jackpot spin is pending (`pendingSpin`,
 *   with the committed Double if any): only a consonant resolves it;
 * - `awaiting_judgement`: the player answers aloud, only the Host judges;
 * - `joker_select_tile`: the Jolly selection is open (cancel or pick a tile);
 * - `round_ended`: no gameplay mutation.
 */

export const TURN_PHASES = ['awaiting_action', 'awaiting_consonant', 'awaiting_judgement', 'joker_select_tile', 'round_ended'] as const
export type TurnPhase = (typeof TURN_PHASES)[number]

/** Hidden Used Letters reaction to a repeated letter, Host setting per round. */
export const DUPLICATE_RULES = ['avviso', 'perdi_turno'] as const
export type DuplicateRule = (typeof DUPLICATE_RULES)[number]
export const DEFAULT_DUPLICATE_RULE: DuplicateRule = 'perdi_turno'

export type ClassicMode = 'classic' | 'hidden_used_letters'

/** Money/jackpot spin awaiting its consonant; `doubled` = a Double is committed to it. */
export type PendingSpin = { sectorId: string; sectorIndex: number; type: 'money' | 'jackpot'; value: number; doubled: boolean }

export type ClassicTurn = { phase: TurnPhase; doubleArmed: boolean; pendingSpin: PendingSpin | null }

/** Start of a player turn. */
export const IDLE_TURN: ClassicTurn = Object.freeze({ phase: 'awaiting_action', doubleArmed: false, pendingSpin: null })

export type ClassicAction =
  | { type: 'spin' }
  | { type: 'consonant'; letter: string }
  | { type: 'vowel'; letter: string; useFreeVowel: boolean }
  | { type: 'solve' }
  | { type: 'joker_activate' }
  | { type: 'joker_cancel' }
  | { type: 'joker_select'; tile: number }
  | { type: 'double_arm' }
  /** Host judgement of the spoken answer. */
  | { type: 'judge'; verdict: 'correct' | 'wrong' }

/** Everything the rules read, for the acting (current) player. */
export type ClassicState = {
  mode: ClassicMode
  duplicateRule: DuplicateRule
  language?: string
  /** Normalized phrase text (the solution: server side only). */
  phrase: string
  revealed: readonly number[]
  /** Base letters already called or revealed by the Jolly. */
  usedLetters: readonly string[]
  vowelCost: number
  turn: ClassicTurn
  /** Null for a round started before the engine existed (no wheel snapshot). */
  wheel: WheelSnapshot | null
  availability: SectorAvailability
  player: { roundScore: number; score: number; bonuses: BonusInventory }
}

export type ClassicRefusal =
  | 'NO_ACTIVE_ROUND'
  | 'SPIN_REQUIRED'
  | 'CONSONANT_REQUIRED'
  | 'AWAITING_JUDGEMENT'
  | 'JOKER_SELECTION_PENDING'
  | 'NO_JOKER_SELECTION'
  | 'DOUBLE_ARMED'
  | 'DOUBLE_ALREADY_ARMED'
  | 'NO_CONSONANTS_LEFT'
  | 'NO_HIDDEN_LETTERS'
  | 'LETTER_ALREADY_USED'
  | 'INSUFFICIENT_CREDIT'
  | 'NO_FREE_VOWEL'
  | 'NO_JOKER'
  | 'NO_DOUBLE'
  | 'INVALID_TILE'
  | 'NO_PENDING_SOLUTION'
  | 'WHEEL_UNAVAILABLE'
  | 'INVALID_PAYLOAD'

export type SpinOutcome = 'consonant_pending' | 'bankrupt' | 'shielded' | 'lose_turn' | 'bonus_awarded'

/** What happened (audit payload and last-event projection). Letters are filtered per role by the projections. */
export type ClassicEvent =
  | { kind: 'spin'; sectorId: string; sectorIndex: number; sectorType: string; value: number | null; outcome: SpinOutcome; doubled: boolean; doubleDisarmed: boolean }
  | { kind: 'consonant'; letter: string; count: number; gain: number; doubled: boolean; outcome: 'hit' | 'miss' | 'duplicate' }
  | { kind: 'vowel'; letter: string; count: number; cost: number; free: boolean; outcome: 'hit' | 'miss' | 'duplicate' }
  | { kind: 'solution_attempt' }
  | { kind: 'judgement'; verdict: 'correct' | 'wrong'; credited: number }
  | { kind: 'joker_activate' }
  | { kind: 'joker_cancel' }
  | { kind: 'joker_reveal'; tile: number; letter: string; count: number }
  | { kind: 'double_arm' }

/** Host intervention that ended the current player turn (pending spin, judgement or Jolly selection discarded). */
export type TurnDiscardedEvent = {
  kind: 'turn_discarded'
  reason: 'host_pass' | 'player_inactive' | 'round_end'
  discarded: TurnPhase
  doubleConsumed: boolean
}

/** Last event persisted on the round (`rounds.last_event_json`): presentation and feedback only (Classic, Reveal Rounds, Flash and Timed). */
export type RoundEventRecord = { seq: number; playerId: string | null; event: ClassicEvent | TurnDiscardedEvent | RevealEvent | FlashEvent | TimedEvent }

export type ClassicOutcome = {
  event: ClassicEvent
  /** Turn state after the action (for the same player, or the next one when `passTurn`). */
  turn: ClassicTurn
  passTurn: boolean
  /** Newly revealed tile indexes. */
  reveal: number[]
  /** Base letter to record as used. */
  useLetter: string | null
  /** New balances of the acting player. */
  roundScore: number
  score: number
  /** Inventory changes of the acting player (bonus id → delta). */
  bonusDelta: Record<string, number>
  /** Bonus sector instance consumed by this award (same transaction as the +1). */
  consumeSectorId: string | null
  /** Correct answer: the round ends with this player as the winner. */
  endRound: boolean
}


export function hiddenConsonantCount(state: Pick<ClassicState, 'phrase' | 'revealed' | 'language'>): number {
  return hiddenLetterIndexes(state.phrase, state.revealed).filter((index) => letterKind(baseAt(state.phrase, index, state.language) ?? '', state.language) === 'consonant').length
}

export function allLettersRevealed(state: Pick<ClassicState, 'phrase' | 'revealed' | 'language'>): boolean {
  return hiddenLetterIndexes(state.phrase, state.revealed).length === 0
}

/** Spin (and arming a Double) needs the wheel and at least one hidden consonant. */
function spinRefusal(state: ClassicState): ClassicRefusal | null {
  if (!state.wheel) return 'WHEEL_UNAVAILABLE'
  return hiddenConsonantCount(state) > 0 ? null : 'NO_CONSONANTS_LEFT'
}

/** Which actions the persisted phase admits (action order). */
function phaseRefusal(turn: ClassicTurn, action: ClassicAction['type']): ClassicRefusal | null {
  switch (turn.phase) {
    case 'round_ended':
      return 'NO_ACTIVE_ROUND'
    case 'awaiting_judgement':
      return action === 'judge' ? null : 'AWAITING_JUDGEMENT'
    case 'joker_select_tile':
      if (action === 'joker_cancel' || action === 'joker_select') return null
      return action === 'judge' ? 'NO_PENDING_SOLUTION' : 'JOKER_SELECTION_PENDING'
    case 'awaiting_consonant':
      if (action === 'consonant') return null
      return action === 'judge' ? 'NO_PENDING_SOLUTION' : 'CONSONANT_REQUIRED'
    case 'awaiting_action':
      if (action === 'consonant') return 'SPIN_REQUIRED'
      if (action === 'joker_cancel' || action === 'joker_select') return 'NO_JOKER_SELECTION'
      if (action === 'judge') return 'NO_PENDING_SOLUTION'
      // With a Double armed the only action is spinning (no stacking).
      if (turn.doubleArmed && action !== 'spin') return action === 'double_arm' ? 'DOUBLE_ALREADY_ARMED' : 'DOUBLE_ARMED'
      return null
  }
}

/** A repeated letter: Classic and Hidden Used Letters `avviso` refuse vowels; consonants follow the duplicate rule. */
function isUsed(state: ClassicState, letter: string): boolean {
  return state.usedLetters.includes(letter)
}

/**
 * Refusal of an action without performing it (no random draw): the same
 * checks the resolver runs, used for the availability shown to the Player.
 * Letter- and tile-specific checks apply only when the payload carries them.
 */
export function classicRefusal(state: ClassicState, action: ClassicAction, registry: BonusRegistry = BONUS_REGISTRY): ClassicRefusal | null {
  const byPhase = phaseRefusal(state.turn, action.type)
  if (byPhase) return byPhase
  const bonuses = state.player.bonuses
  switch (action.type) {
    case 'spin':
      return spinRefusal(state)
    case 'double_arm':
      if (!registry.get(BONUS.double) || bonusQuantity(bonuses, BONUS.double) < 1) return 'NO_DOUBLE'
      return spinRefusal(state)
    case 'consonant':
      // An empty letter only asks whether a consonant may be called now (availability): it never discloses used letters.
      if (action.letter === '') return null
      if (letterKind(action.letter, state.language) !== 'consonant') return 'INVALID_PAYLOAD'
      // Classic: a repeated consonant is a valid (losing) call; avviso refuses it.
      if (state.mode === 'hidden_used_letters' && state.duplicateRule === 'avviso' && isUsed(state, action.letter)) return 'LETTER_ALREADY_USED'
      return null
    case 'vowel': {
      if (action.letter !== '' && letterKind(action.letter, state.language) !== 'vowel') return 'INVALID_PAYLOAD'
      if (allLettersRevealed(state)) return 'NO_HIDDEN_LETTERS'
      if (action.letter !== '' && isUsed(state, action.letter)) {
        // Classic: a used vowel cannot be bought again; HUL avviso: refused without mutation.
        if (state.mode === 'classic' || state.duplicateRule === 'avviso') return 'LETTER_ALREADY_USED'
      }
      if (action.useFreeVowel) return bonusQuantity(bonuses, BONUS.freeVowel) > 0 ? null : 'NO_FREE_VOWEL'
      return state.player.roundScore >= state.vowelCost ? null : 'INSUFFICIENT_CREDIT'
    }
    case 'solve':
      return null
    case 'joker_activate':
      if (bonusQuantity(bonuses, BONUS.joker) < 1) return 'NO_JOKER'
      return allLettersRevealed(state) ? 'NO_HIDDEN_LETTERS' : null
    case 'joker_cancel':
      return null
    case 'joker_select': {
      if (bonusQuantity(bonuses, BONUS.joker) < 1) return 'NO_JOKER'
      const hidden = hiddenLetterIndexes(state.phrase, state.revealed)
      return Number.isInteger(action.tile) && action.tile >= 1 && action.tile <= hidden.length ? null : 'INVALID_TILE'
    }
    case 'judge':
      return null
  }
}

/** Base outcome: nothing changes, same player, same turn state. */
function unchanged(state: ClassicState, event: ClassicEvent, turn: ClassicTurn): ClassicOutcome {
  return {
    event,
    turn,
    passTurn: false,
    reveal: [],
    useLetter: null,
    roundScore: state.player.roundScore,
    score: state.player.score,
    bonusDelta: {},
    consumeSectorId: null,
    endRound: false
  }
}

/** Every outcome that passes the turn starts the next player turn from scratch (armed Double disarmed, never consumed). */
function passing(outcome: ClassicOutcome): ClassicOutcome {
  return { ...outcome, passTurn: true, turn: IDLE_TURN }
}

function hiddenOfBase(state: ClassicState, base: string): number[] {
  const shown = new Set(state.revealed)
  return indexesOfBase(state.phrase, base, state.language).filter((index) => !shown.has(index))
}

function resolveSpin(state: ClassicState, random: RandomSource, registry: BonusRegistry): ClassicOutcome | ClassicRefusal {
  const wheel = state.wheel
  if (!wheel) return 'WHEEL_UNAVAILABLE'
  const sector = drawSector(wheel, state.availability, random, registry)
  if (!sector) return 'WHEEL_UNAVAILABLE'
  const armed = state.turn.doubleArmed
  const base = { kind: 'spin' as const, sectorId: sector.id, sectorIndex: sector.index, sectorType: sector.type, value: sector.value, doubled: false, doubleDisarmed: false }
  const kind = sectorKind(sector)
  switch (kind) {
    case 'money':
    case 'jackpot': {
      // The armed Double is committed to this pending consonant; consumed when it resolves.
      const pendingSpin: PendingSpin = { sectorId: sector.id, sectorIndex: sector.index, type: kind, value: sector.value ?? 0, doubled: armed }
      return unchanged(state, { ...base, outcome: 'consonant_pending', doubled: armed }, { phase: 'awaiting_consonant', doubleArmed: false, pendingSpin })
    }
    case 'bankrupt_round':
    case 'bankrupt_total': {
      // The Shield is automatic against both bankruptcies: 1 Shield, no loss, the turn passes anyway.
      const shielded = bonusQuantity(state.player.bonuses, BONUS.shield) > 0 && registry.get(BONUS.shield) !== undefined
      const outcome = unchanged(state, { ...base, outcome: shielded ? 'shielded' : 'bankrupt', doubleDisarmed: armed }, IDLE_TURN)
      if (shielded) return passing({ ...outcome, bonusDelta: { [BONUS.shield]: -1 } })
      return passing({ ...outcome, roundScore: 0, score: kind === 'bankrupt_total' ? 0 : state.player.score })
    }
    case 'lose_turn':
      return passing(unchanged(state, { ...base, outcome: 'lose_turn', doubleDisarmed: armed }, IDLE_TURN))
    case 'bonus': {
      // Admitted bonus sector: +1 and this instance consumed for the round; no consonant; same player (Double still armed).
      const outcome = unchanged(state, { ...base, outcome: 'bonus_awarded' }, { phase: 'awaiting_action', doubleArmed: armed, pendingSpin: null })
      return { ...outcome, bonusDelta: { [sector.type]: 1 }, consumeSectorId: sector.id }
    }
  }
}

function resolveConsonant(state: ClassicState, letter: string): ClassicOutcome {
  const pending = state.turn.pendingSpin as PendingSpin
  const doubled = pending.doubled
  // A committed Double is consumed by the consonant resolution, whatever the result.
  const doubleDelta = doubled && bonusQuantity(state.player.bonuses, BONUS.double) > 0 ? { [BONUS.double]: -1 } : {}
  if (isUsed(state, letter)) {
    // Classic and Hidden Used Letters `perdi_turno`: 0 €, the spin is spent, the turn passes; no money debit.
    const event: ClassicEvent = { kind: 'consonant', letter, count: 0, gain: 0, doubled, outcome: 'duplicate' }
    return passing({ ...unchanged(state, event, IDLE_TURN), bonusDelta: doubleDelta })
  }
  const reveal = hiddenOfBase(state, letter)
  const count = reveal.length
  if (count === 0) {
    const event: ClassicEvent = { kind: 'consonant', letter, count: 0, gain: 0, doubled, outcome: 'miss' }
    return passing({ ...unchanged(state, event, IDLE_TURN), useLetter: letter, bonusDelta: doubleDelta })
  }
  const gain = pending.value * count * (doubled ? 2 : 1)
  const event: ClassicEvent = { kind: 'consonant', letter, count, gain, doubled, outcome: 'hit' }
  return { ...unchanged(state, event, IDLE_TURN), reveal, useLetter: letter, roundScore: state.player.roundScore + gain, bonusDelta: doubleDelta }
}

function resolveVowel(state: ClassicState, letter: string, useFreeVowel: boolean): ClassicOutcome {
  // The cost is charged (or the chosen free vowel consumed) even on a miss.
  const cost = useFreeVowel ? 0 : state.vowelCost
  const paid = { roundScore: state.player.roundScore - cost, bonusDelta: useFreeVowel ? { [BONUS.freeVowel]: -1 } : {} }
  if (isUsed(state, letter)) {
    // Only reachable in Hidden Used Letters with perdi_turno: paid, nothing revealed, the turn passes.
    const event: ClassicEvent = { kind: 'vowel', letter, count: 0, cost, free: useFreeVowel, outcome: 'duplicate' }
    return passing({ ...unchanged(state, event, IDLE_TURN), ...paid })
  }
  const reveal = hiddenOfBase(state, letter)
  const event: ClassicEvent = { kind: 'vowel', letter, count: reveal.length, cost, free: useFreeVowel, outcome: reveal.length > 0 ? 'hit' : 'miss' }
  const outcome = { ...unchanged(state, event, IDLE_TURN), ...paid, reveal, useLetter: letter }
  return reveal.length > 0 ? outcome : passing(outcome)
}

function resolveJokerSelect(state: ClassicState, tile: number): ClassicOutcome {
  const index = hiddenLetterIndexes(state.phrase, state.revealed)[tile - 1] as number
  const letter = baseAt(state.phrase, index, state.language) as string
  // The tile and every occurrence of its base letter; no money, no vowel cost, same player.
  const reveal = hiddenOfBase(state, letter)
  const event: ClassicEvent = { kind: 'joker_reveal', tile, letter, count: reveal.length }
  return { ...unchanged(state, event, IDLE_TURN), reveal, useLetter: letter, bonusDelta: { [BONUS.joker]: -1 } }
}

/**
 * Resolves one action of the current player (or the Host judgement). The
 * caller has already checked session, round and turn ownership. Revealing
 * the last hidden tile never ends the round: only a correct judgement
 * does.
 */
export function resolveClassicAction(
  state: ClassicState,
  action: ClassicAction,
  random: RandomSource,
  registry: BonusRegistry = BONUS_REGISTRY
): { ok: true; outcome: ClassicOutcome } | { ok: false; refusal: ClassicRefusal } {
  const refusal = classicRefusal(state, action, registry)
  if (refusal) return { ok: false, refusal }
  // Resolving a call always needs the actual letter (an empty one is only an availability probe).
  if ((action.type === 'consonant' || action.type === 'vowel') && action.letter === '') return { ok: false, refusal: 'INVALID_PAYLOAD' }
  let result: ClassicOutcome | ClassicRefusal
  switch (action.type) {
    case 'spin':
      result = resolveSpin(state, random, registry)
      break
    case 'consonant':
      result = resolveConsonant(state, action.letter)
      break
    case 'vowel':
      result = resolveVowel(state, action.letter, action.useFreeVowel)
      break
    case 'solve':
      result = unchanged(state, { kind: 'solution_attempt' }, { phase: 'awaiting_judgement', doubleArmed: false, pendingSpin: null })
      break
    case 'joker_activate':
      result = unchanged(state, { kind: 'joker_activate' }, { phase: 'joker_select_tile', doubleArmed: false, pendingSpin: null })
      break
    case 'joker_cancel':
      result = unchanged(state, { kind: 'joker_cancel' }, IDLE_TURN)
      break
    case 'joker_select':
      result = resolveJokerSelect(state, action.tile)
      break
    case 'double_arm':
      result = unchanged(state, { kind: 'double_arm' }, { phase: 'awaiting_action', doubleArmed: true, pendingSpin: null })
      break
    case 'judge': {
      if (action.verdict === 'wrong') {
        result = passing(unchanged(state, { kind: 'judgement', verdict: 'wrong', credited: 0 }, IDLE_TURN))
        break
      }
      // Only the solver's round balance is added to the solver's total.
      const credited = state.player.roundScore
      result = {
        ...unchanged(state, { kind: 'judgement', verdict: 'correct', credited }, { phase: 'round_ended', doubleArmed: false, pendingSpin: null }),
        score: state.player.score + credited,
        endRound: true
      }
      break
    }
  }
  return typeof result === 'string' ? { ok: false, refusal: result } : { ok: true, outcome: result }
}

/**
 * Host intervention that ends the current player turn (`Passa turno`,
 * disabling/eliminating the current player, `Termina manche`): the pending
 * spin, judgement or Jolly selection is discarded without effects; an armed
 * Double is disarmed without consumption; a Double already committed to a
 * pending consonant belongs to that resolution and is consumed without gain
 * (discarding a committed spin never gives the Double back).
 */
export function discardTurn(turn: ClassicTurn): { consumeDouble: boolean; discarded: TurnPhase; doubleDisarmed: boolean } {
  return { consumeDouble: turn.pendingSpin?.doubled === true, discarded: turn.phase, doubleDisarmed: turn.doubleArmed }
}
