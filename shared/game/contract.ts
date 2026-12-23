import type { AgeBand, PlayAudience } from '../content/catalog.ts'
import type { GameMode } from '../schemas/content.ts'
import type { BonusIcon, BonusTone } from './bonuses.ts'
import type { DuplicateRule, SpinOutcome, TurnPhase } from './classic.ts'
import type { MaskedPhrase } from './phrase.ts'
import type { RevealEvent, RevealPhase, RevealPlayerState } from './reveal.ts'
import type { FlashEvent, FlashPhase } from './flash.ts'
import type { TimedEndReason, TimedEvent, TimedOutcome, TimedPhase, TimedRules } from './timed.ts'
import type { PlayerAvailability, PlayerViewState } from './player.ts'
import type { TimerView } from './timer.ts'
import type { SectorKind, SectorState } from './wheel.ts'

/**
 * In-game snapshots (`game:snapshot`), sent instead of `lobby:snapshot` once a
 * game leaves the lobby Snapshots exist for the
 * Board, the Host (with the solution, Host only) and the Player.
 *
 * Every snapshot is an explicit projection: the full solution, the hint list
 * and server ids are never part of the Board snapshot.
 */

export type RoundStatus = 'active' | 'ended'

// Classic engine projections (wheel, turn phase, last event).

/** A concrete wheel sector as drawn on Board/Player/Host; inactive and consumed bonus sectors stay visible. */
export type WheelSectorView = {
  index: number
  kind: SectorKind
  /** Core type or registered bonus id. */
  type: string
  label: string
  value: number | null
  state: SectorState
  /** Registry visual metadata for bonus sectors. */
  bonus: { icon: BonusIcon; tone: BonusTone } | null
}

export type WheelView = { name: string; sectors: WheelSectorView[] }

/**
 * Last engine event of the round, for feedback and the wheel animation
 * (`seq` grows with every event; a `spin` animates to `sectorIndex`). Board
 * and Player never receive the letter of a call in Hidden Used Letters.
 */
export type RoundEventView = {
  seq: number
  username: string | null
  event:
    | { kind: 'spin'; sectorIndex: number; sectorType: string; label: string; value: number | null; outcome: SpinOutcome; doubled: boolean; doubleDisarmed: boolean }
    | { kind: 'consonant'; letter: string | null; count: number; gain: number; doubled: boolean; outcome: 'hit' | 'miss' | 'duplicate' }
    | { kind: 'vowel'; letter: string | null; count: number; cost: number; free: boolean; outcome: 'hit' | 'miss' | 'duplicate' }
    | { kind: 'solution_attempt' }
    | { kind: 'judgement'; verdict: 'correct' | 'wrong'; credited: number }
    | { kind: 'joker_activate' }
    | { kind: 'joker_cancel' }
    | { kind: 'joker_reveal'; letter: string; count: number }
    | { kind: 'double_arm' }
    | { kind: 'turn_discarded'; reason: 'host_pass' | 'player_inactive' | 'round_end'; discarded: TurnPhase; doubleConsumed: boolean }
}

/**
 * Reveal Rounds state of the round, public: phase, cycle, the
 * per-player seconds of the running/last cycle, the fixed prize,
 * each player's state in the cycle and the last reveal event.
 */
export type RevealView = {
  phase: RevealPhase
  cycle: number
  seconds: number | null
  prize: number
  players: Array<{ username: string; state: RevealPlayerState }>
  lastEvent: { seq: number; username: string | null; event: RevealEvent } | null
}

/**
 * Flash / Flash Progressive state of the round, public. While a
 * flash window is open the masked phrase carries the flashed letters and
 * `endsAt` is the server deadline: clients hide them again at `endsAt` even
 * before the next snapshot. Usernames only, never ids nor the tile positions
 * of a flash that is not on screen.
 */
export type FlashView = {
  phase: FlashPhase
  /** Flash: flashes shown so far; Flash Progressive: current step (0 before the first). */
  count: number
  seconds: number
  /** Prize CORRETTA pays now (Flash prize, or the activated step's: 0 before step 1). */
  prize: number
  /** Flash Progressive steps with their state (all `next` before step 1); null in Flash. */
  steps: Array<{ tiles: number; prize: number; state: 'done' | 'current' | 'next' }> | null
  /** Server deadline of the open flash window (null when no flash is on screen). */
  endsAt: number | null
  /** Who is answering aloud (awaiting the Host's judgement). */
  answering: string | null
  /** Players locked out by ERRATA until the next flash/step. */
  lockedOut: string[]
  /** Open round with every active player excluded, regardless of connectivity. */
  allLockedOut: boolean
  lastEvent: { seq: number; username: string | null; event: FlashEvent } | null
}

/**
 * Timed run of the round, public: phase, runner, current phrase
 * number, rules, earned points and the phrases already played. A phrase's
 * text is present only if it was solved (skipped,
 * timed-out and unsolved phrases are never disclosed to Board and Player).
 */
export type TimedView = {
  phase: TimedPhase
  /** AVVIA TEMPO happened: until then Board and Player get no phrase, structure, category or hint. */
  started: boolean
  runner: string | null
  phraseIndex: number
  rules: TimedRules
  points: number
  solved: number
  skipped: number
  history: Array<{ seq: number; outcome: TimedOutcome; points: number; text: string | null }>
  /** Server deadline of the next automatic reveal while the clock runs. */
  nextRevealAt: number | null
  endReason: TimedEndReason | null
  lastEvent: { seq: number; username: string | null; event: TimedEvent } | null
}

/** Public engine state of the round (Board, Player, Host). */
export type RoundEngineView = {
  phase: TurnPhase
  /** Money/jackpot spin waiting for its consonant. */
  pendingSpin: { sectorIndex: number; type: 'money' | 'jackpot'; value: number; doubled: boolean } | null
  doubleArmed: boolean
  /** Bonus types active in this round (locked from round start to round end). */
  activeBonusTypes: string[]
  lastEvent: RoundEventView | null
}

export type BoardScorePlayer = {
  username: string
  /** Balance of the current round (manche). */
  roundScore: number
  /** Game total. */
  score: number
  connected: boolean
  disabled: boolean
  isCurrentTurn: boolean
}

export type BoardRoundView = {
  ordinal: number
  plannedRounds: number | null
  mode: GameMode
  status: RoundStatus
  language?: string
  category: string | null
  phrase: MaskedPhrase
  /** Letters already called; null when the mode hides them (hidden_used_letters). */
  usedLetters: string[] | null
  /** Username of the player whose turn it is. */
  currentTurn: string | null
  timer: TimerView | null
  /** `enabled` mirrors the persistent Host toggle; `text` is set only when enabled and a hint is selected. */
  hint: { enabled: boolean; text: string | null }
  /** Current vowel cost, only for modes where vowels are bought. */
  vowelCost: number | null
  /** Wheel modes: the round's wheel; null otherwise. */
  wheel: WheelView | null
  /** Wheel modes: turn phase, pending spin, armed Double, last event; null otherwise. */
  engine: RoundEngineView | null
  /** Winner of a round concluded by a correct answer (the phrase is then fully revealed). */
  winner: string | null
  /** Reveal Rounds: cycle state; null for other modes. */
  reveal: RevealView | null
  /** Flash / Flash Progressive; null for other modes. */
  flash: FlashView | null
  /** Timed; null for other modes. */
  timed: TimedView | null
}

export type BoardGameSnapshot = {
  automatic?: true
  view: 'board'
  status: 'playing'
  code: string
  revision: number
  /** Server clock (epoch ms) when the snapshot was built, for timer display. */
  serverNow: number
  hostConnected: boolean
  /** Non-eliminated players in turn order. */
  players: BoardScorePlayer[]
  /** Null between rounds. */
  round: BoardRoundView | null
}

/** Display labels of the game modes. */
export const GAME_MODE_LABELS: Record<GameMode, string> = {
  classic: 'Classic',
  hidden_used_letters: 'Lettere nascoste',
  flash: 'Flash',
  flash_progressive: 'Flash Progressive',
  reveal_rounds: 'Scopri e indovina',
  timed: 'A tempo'
}

/** Modes where a vowel is bought at the configured cost (Classic and its Hidden Used Letters variant). */
export function modeHasVowelPurchase(mode: GameMode): boolean {
  return mode === 'classic' || mode === 'hidden_used_letters'
}

/** Hidden Used Letters: called letters are not shown to Players (nor on the Board they watch). */
export function modeShowsUsedLetters(mode: GameMode): boolean {
  return mode !== 'hidden_used_letters'
}

const pointsFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' })

/** Italian grouping on every amount (2.450, 12.000, -500). */
export function formatPoints(value: number): string {
  return pointsFormat.format(value)
}

// Host control plane

export type HostSettings = { vowelCost: number; showHints: boolean }

/** Wheel offered to the Host in the round setup (never sent to Board/Player). */
export type HostWheelOption = {
  id: string
  name: string
  sectors: number
  /** Registered bonus types present on the wheel, in wheel order. */
  bonusTypes: string[]
  /** Default active set for a round with this wheel. */
  defaultActiveBonusTypes: string[]
}

/**
 * Controls summary of one play audience: what the Host can pick, with
 * counts only (never a solution). `unusedInGame` counts distinct solutions
 * (same language and canonical answer = one) not yet played in this game.
 */
export type HostAudienceSummary = {
  /** Enabled records exist for this audience: otherwise the UI hides or disables it. */
  available: boolean
  total: number
  unusedInGame: number
  languages: Array<{
    language: string
    total: number
    difficulties: Array<{ difficulty: string; total: number; unusedInGame: number }>
  }>
  /** Junior and Family only; empty for Classic and Custom. */
  ageBands: Array<{ ageBand: AgeBand; total: number; unusedInGame: number }>
  tags: Array<{ tag: string; total: number; unusedInGame: number }>
}

/** Runtime phrase catalog summary for the Host (never sent to Board/Player). */
export type HostCatalog = {
  /** Where phrases were loaded from: the data directory, the bundled examples, or nothing. */
  origin: 'data' | 'examples' | 'none'
  /** Classic audience only (the pre-audience shape): Junior, Family and Custom are in `audiences`. */
  sources: Array<{ language: string; difficulty: string; total: number; unusedInGame: number; tags: string[]; countsByTag: Record<string, { total: number; unusedInGame: number }> }>
  /** Per play audience: the data the Host controls are built from. */
  audiences: Record<PlayAudience, HostAudienceSummary>
  /** Runtime wheel catalog: first entry is the default wheel. */
  wheels: HostWheelOption[]
}

/** What `action:undo` would revert, if anything. */
export type UndoView = { available: boolean; label: string | null }

export type HostHintView = { id: string; text: string; enabled: boolean; state: 'new' | 'selected' | 'used'; useCount: number }

export type HostRoundView = {
  sources?: Array<{ language: string; difficulty: string }>
  ordinal: number
  plannedRounds: number | null
  mode: GameMode
  status: RoundStatus
  language?: string
  category: string | null
  phraseId: string | null
  /** Full solution: Host only (the Host sees the complete phrase). */
  solution: string
  /** What the Board shows. */
  phrase: MaskedPhrase
  usedLetters: string[]
  currentTurn: { playerId: string; username: string } | null
  timer: TimerView | null
  hints: HostHintView[]
  selectedHintId: string | null
  /** Every enabled hint was already used in this game: random needs `allowReuse`. */
  hintsExhausted: boolean
  /** Wheel with each sector's state and the engine state (letters included for the Host). */
  wheel: (WheelView & { id: string; sectorIds: string[] }) | null
  engine: (RoundEngineView & { duplicateRule: DuplicateRule }) | null
  winner: { playerId: string; username: string } | null
  /** Reveal Rounds: same view as Board/Player plus the seconds proposed for the next cycle. */
  reveal: (RevealView & { proposedSeconds: number }) | null
  /** Flash modes: same view plus the server-selected tile positions (Host only, already includes the solution anyway). */
  flash: (FlashView & { tiles: number[]; visibleTiles: number[] }) | null
  /** Timed: same view, with the text of every phrase already played (the Host sees solutions). */
  timed: (TimedView & { hostHistory: Array<{ seq: number; outcome: TimedOutcome; points: number; text: string }> }) | null
}

export type HostGamePlayer = {
  id: string
  username: string
  connected: boolean
  status: 'active' | 'disabled' | 'eliminated'
  joinedAt: string
  score: number
  roundScore: number
  isCurrentTurn: boolean
}

export type HostGameSnapshot = {
  view: 'host'
  status: 'playing'
  gameId: string
  code: string
  revision: number
  serverNow: number
  joinUrl: string
  joinUrlSource: 'configured' | 'request' | 'lan' | 'loopback'
  boardUrl: string
  settings: HostSettings
  catalog: HostCatalog
  undo: UndoView
  /** Every player (eliminated included) in turn order. */
  players: HostGamePlayer[]
  /** Current round; null between rounds. */
  round: HostRoundView | null
  /** Ordinal of the latest round started (0 before the first). */
  admissions?: { open: boolean; reserved: boolean }
  roundsPlayed: number
  /** The current round cannot be read (server error, logged): the Host can still end it and start another. */
  roundUnavailable: boolean
}


// Player

/** Inventory entry built from the bonus registry (no fixed list of four). */
export type PlayerBonusView = { type: string; name: string; description: string; quantity: number; available: boolean; icon: BonusIcon; tone: BonusTone }

/** The Player sees the round as the Board does (masked phrase, hint mirrored only when shown on the Board). */
export type PlayerRoundView = BoardRoundView

export type PlayerGameSnapshot = {
  automatic?: true
  view: 'player'
  status: 'playing'
  gameId: string
  code: string
  revision: number
  serverNow: number
  me: {
    username: string
    status: 'active' | 'disabled'
    score: number
    roundScore: number
    /** Server-computed state of this player's screen. */
    state: PlayerViewState
    inventory: PlayerBonusView[]
  }
  /** What this player may request now (same rules as the server boundary). */
  actions: PlayerAvailability
  /** Public scores of the non-eliminated players, in turn order. */
  roster: Array<{ username: string; roundScore: number; score: number; connected: boolean; disabled: boolean; isCurrentTurn: boolean; isMe: boolean }>
  /** Same masked view as the Board (never the solution); null between rounds. */
  round: PlayerRoundView | null
}

export type GameSnapshot = BoardGameSnapshot | HostGameSnapshot | PlayerGameSnapshot
