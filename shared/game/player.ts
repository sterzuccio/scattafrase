import { extraVowels } from './languages.ts'
import { z } from 'zod'
import { intentEnvelope } from '../lobby/contract.ts'
import type { PlayerStatus } from '../lobby/contract.ts'
import type { GameMode } from '../schemas/content.ts'
import { BONUS, bonusQuantity } from './bonuses.ts'
import { classicRefusal, type ClassicAction, type ClassicRefusal, type ClassicState, type TurnPhase } from './classic.ts'
import { modeHasVowelPurchase, modeShowsUsedLetters, type RoundStatus } from './contract.ts'
import type { RevealState } from './reveal.ts'
import { flashBuzzRefusal, isFlashMode, type FlashRefusal, type FlashState } from './flash.ts'
import { timedRefusal, type TimedRefusal, type TimedState } from './timed.ts'

/**
 * Player action boundary (engine-aware): which game
 * action a player may request, decided only from server state (player,
 * round, turn, mode, persisted engine phase, credit, inventory). Shared by the
 * server intent handlers and the availability shown to the Player, so the UI
 * never decides on its own. In `classic` and `hidden_used_letters` the
 * Classic state machine (`classic.ts`) owns the rules; Reveal Rounds
 * its own cycle; Flash / Flash Progressive are buzz-in
 * without a turn and Timed belongs to the
 * runner of the run.
 */

export const PLAYER_ACTIONS = [
  'wheel:spin-request',
  'letter:call',
  'vowel:purchase',
  'solution:attempt',
  'joker:activate',
  'joker:cancel',
  'joker:select',
  'double:arm',
  // Timed: PASSA FRASE by the runner
  'phrase:skip'
] as const
export type PlayerAction = (typeof PLAYER_ACTIONS)[number]
/** Actions the Classic state machine understands (every one but the Timed skip). */
export type ClassicPlayerAction = Exclude<PlayerAction, 'phrase:skip'>

export const VOWELS = ['A', 'E', 'I', 'O', 'U'] as const
export const CONSONANTS = ['B', 'C', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R', 'S', 'T', 'V', 'W', 'X', 'Y', 'Z'] as const
const CONSONANT = /^[B-DF-HJ-NP-TV-ZÑẞ]$/
const VOWEL = /^[AEIOUÄÖÜŒÆ]$/
/** Jolly tile numbers are bounded by the phrase length (the server re-checks the actual count). */
const MAX_TILE = 500

export const PlayerIntentSchemas = {
  'wheel:spin-request': intentEnvelope(z.strictObject({})),
  'letter:call': intentEnvelope(z.strictObject({ letter: z.string().regex(CONSONANT) })),
  'vowel:purchase': intentEnvelope(z.strictObject({ letter: z.string().regex(VOWEL), useFreeVowel: z.boolean() })),
  'solution:attempt': intentEnvelope(z.strictObject({ answer: z.string().trim().min(1).max(500).optional() })),
  'joker:activate': intentEnvelope(z.strictObject({})),
  'joker:cancel': intentEnvelope(z.strictObject({})),
  /** Only a tile number of the temporary 1…N numbering, never a letter. */
  'joker:select': intentEnvelope(z.strictObject({ tile: z.number().int().min(1).max(MAX_TILE) })),
  'double:arm': intentEnvelope(z.strictObject({})),
  'phrase:skip': intentEnvelope(z.strictObject({}))
} as const

export type PlayerActionPayload = { letter?: string; useFreeVowel?: boolean; tile?: number }

export type PlayerActionRefusal =
  | 'PLAYER_ELIMINATED'
  | 'PLAYER_DISABLED'
  | 'NOT_YOUR_TURN'
  | 'ACTION_NOT_IN_MODE'
  | 'NO_ACTIVE_CYCLE'
  | ClassicRefusal
  | FlashRefusal
  | TimedRefusal

/** Everything the boundary needs, read from the server state. */
export type PlayerActionContext = {
  playerStatus: PlayerStatus
  playerId: string
  round: { status: RoundStatus; mode: GameMode; currentPlayerId: string | null } | null
  /** Engine view of the round for this player (wheel modes, active round); null otherwise. */
  classic: ClassicState | null
  /** Reveal Rounds state; null for other modes. */
  reveal?: RevealState | null
  /** Flash / Flash Progressive state; null for other modes. */
  flash?: FlashState | null
  /** Timed run state; null for other modes. */
  timed?: TimedState | null
}

/** Modes with the wheel (and therefore consonant calls and vowel purchase): Classic and Hidden Used Letters. */
export function modeHasWheel(mode: GameMode): boolean {
  return modeHasVowelPurchase(mode)
}

/** Player request → engine action (payload already validated by the intent schema). */
export function toClassicAction(action: ClassicPlayerAction, payload: PlayerActionPayload): ClassicAction {
  switch (action) {
    case 'wheel:spin-request':
      return { type: 'spin' }
    case 'letter:call':
      return { type: 'consonant', letter: payload.letter ?? '' }
    case 'vowel:purchase':
      return { type: 'vowel', letter: payload.letter ?? '', useFreeVowel: payload.useFreeVowel === true }
    case 'solution:attempt':
      return { type: 'solve' }
    case 'joker:activate':
      return { type: 'joker_activate' }
    case 'joker:cancel':
      return { type: 'joker_cancel' }
    case 'joker:select':
      return { type: 'joker_select', tile: payload.tile ?? 0 }
    case 'double:arm':
      return { type: 'double_arm' }
  }
}

/**
 * Authorization of a Player game action. `null` = the request may reach the
 * engine; otherwise the refusal code. Order: player state, round, turn, mode,
 * then the engine phase and the action's own preconditions.
 */
export function authorizePlayerAction(context: PlayerActionContext, action: PlayerAction, payload: PlayerActionPayload = {}): PlayerActionRefusal | null {
  if (context.playerStatus === 'eliminated') return 'PLAYER_ELIMINATED'
  if (context.playerStatus === 'disabled') return 'PLAYER_DISABLED'
  const round = context.round
  if (!round || round.status !== 'active') return 'NO_ACTIVE_ROUND'
  // Flash / Flash Progressive: no turn; any active player may buzz unless somebody is answering or they are locked out.
  if (isFlashMode(round.mode)) {
    if (action !== 'solution:attempt') return 'ACTION_NOT_IN_MODE'
    return context.flash ? flashBuzzRefusal(context.flash, context.playerId) : null
  }
  if (round.currentPlayerId !== context.playerId) return 'NOT_YOUR_TURN'
  // Timed: only the runner, while the clock runs.
  if (round.mode === 'timed') {
    if (action !== 'solution:attempt' && action !== 'phrase:skip') return 'ACTION_NOT_IN_MODE'
    return context.timed ? timedRefusal(context.timed, action === 'phrase:skip' ? 'skip' : 'attempt', false) : null
  }
  if (action === 'phrase:skip') return 'ACTION_NOT_IN_MODE'
  if (!modeHasWheel(round.mode)) {
    if (action !== 'solution:attempt') return 'ACTION_NOT_IN_MODE'
    // Reveal Rounds: only during the own running turn (the timer then freezes).
    if (round.mode === 'reveal_rounds' && context.reveal) {
      if (context.reveal.phase === 'awaiting_judgement') return 'AWAITING_JUDGEMENT'
      if (context.reveal.phase !== 'player_turn') return 'NO_ACTIVE_CYCLE'
    }
    return null
  }
  if (!context.classic) return 'NO_ACTIVE_ROUND'
  return classicRefusal(context.classic, toClassicAction(action, payload))
}

export type ActionAvailability = { allowed: boolean; reason: PlayerActionRefusal | null }

export type VowelState = 'affordable' | 'unaffordable' | 'free' | 'unavailable'

export type PlayerAvailability = {
  /** Persisted engine phase of the round (wheel modes), shown to every player. */
  phase: TurnPhase | null
  spin: ActionAvailability
  consonant: ActionAvailability & { usedConsonants: string[] }
  vowel: ActionAvailability & { state: VowelState; cost: number | null; freeVowels: number; usedVowels: string[] }
  solve: ActionAvailability
  /** Timed: PASSA FRASE (runner only, when the Host allowed skipping). */
  skip: ActionAvailability & { allowedInRun: boolean }
  joker: { activate: ActionAvailability; cancel: ActionAvailability; select: ActionAvailability; quantity: number }
  double: { arm: ActionAvailability; quantity: number; armed: boolean }
}

const availability = (reason: PlayerActionRefusal | null): ActionAvailability => ({ allowed: reason === null, reason })

/**
 * What the Player may request now (same rules as the server boundary). Vowel
 * state per the design: affordable / unaffordable (neutral, not an error) /
 * free (bonus) / unavailable (not your turn, no round, mode without vowels,
 * engine phase, nothing left to reveal).
 */
export function playerAvailability(context: PlayerActionContext): PlayerAvailability {
  const round = context.round
  const classic = context.classic
  const vowelMode = round ? modeHasVowelPurchase(round.mode) : false
  const shownUsed = round && classic && modeShowsUsedLetters(round.mode) ? classic.usedLetters : []
  const vowels = [...VOWELS, ...extraVowels(classic?.language)]
  const usedVowels = vowels.filter((vowel) => shownUsed.includes(vowel))
  const bonuses = classic?.player.bonuses ?? {}
  const can = (action: PlayerAction, payload: PlayerActionPayload = {}) => authorizePlayerAction(context, action, payload)
  const paid = can('vowel:purchase', { useFreeVowel: false })
  const free = can('vowel:purchase', { useFreeVowel: true })
  const noVowelLeft = usedVowels.length === vowels.length
  let state: VowelState
  if (!vowelMode || noVowelLeft) state = 'unavailable'
  else if (free === null) state = 'free'
  else if (paid === null) state = 'affordable'
  else if (paid === 'INSUFFICIENT_CREDIT') state = 'unaffordable'
  else state = 'unavailable'
  const vowelReason = state === 'free' || state === 'affordable' ? null : noVowelLeft && paid === null ? 'LETTER_ALREADY_USED' : paid
  return {
    phase: classic && round?.status === 'active' ? classic.turn.phase : null,
    spin: availability(can('wheel:spin-request')),
    // No probe letter: the availability never depends on (nor discloses) which consonants were called.
    consonant: { ...availability(can('letter:call')), usedConsonants: shownUsed.filter((letter) => CONSONANT.test(letter)) },
    vowel: {
      ...availability(vowelReason),
      state,
      cost: vowelMode && classic ? classic.vowelCost : null,
      freeVowels: bonusQuantity(bonuses, BONUS.freeVowel),
      usedVowels
    },
    solve: availability(can('solution:attempt')),
    skip: { ...availability(can('phrase:skip')), allowedInRun: context.timed?.config.skipAllowed === true },
    joker: {
      activate: availability(can('joker:activate')),
      cancel: availability(can('joker:cancel')),
      select: availability(can('joker:select', { tile: 1 })),
      quantity: bonusQuantity(bonuses, BONUS.joker)
    },
    double: { arm: availability(can('double:arm')), quantity: bonusQuantity(bonuses, BONUS.double), armed: classic?.turn.doubleArmed === true }
  }
}

/**
 * `buzz_open` / `locked_out` (Flash modes): nobody is in turn; the
 * player may buzz, or must wait for the next flash/step after an ERRATA. In
 * Flash modes `my_turn` means "you are answering".
 */
export type PlayerViewState = 'disabled' | 'between_rounds' | 'round_ended' | 'my_turn' | 'waiting' | 'buzz_open' | 'locked_out'

export function playerViewState(context: Pick<PlayerActionContext, 'playerStatus' | 'playerId' | 'round' | 'flash'>): PlayerViewState {
  if (context.playerStatus === 'disabled') return 'disabled'
  if (!context.round) return 'between_rounds'
  if (context.round.status === 'ended') return 'round_ended'
  if (context.round.currentPlayerId === context.playerId) return 'my_turn'
  if (isFlashMode(context.round.mode) && context.flash) {
    if (context.flash.phase === 'awaiting_judgement') return 'waiting'
    return context.flash.lockouts.includes(context.playerId) ? 'locked_out' : 'buzz_open'
  }
  return 'waiting'
}
