import {
  modeHasVowelPurchase,
  modeShowsUsedLetters,
  type BoardGameSnapshot,
  type BoardRoundView,
  type HostCatalog,
  type HostGameSnapshot,
  type HostRoundView,
  type RoundEngineView,
  type RoundEventView,
  type UndoView,
  type WheelView
} from '../../../shared/game/contract.ts'
import { BONUS_REGISTRY, bonusQuantity } from '../../../shared/game/bonuses.ts'
import type { ClassicState } from '../../../shared/game/classic.ts'
import { hintState } from '../../../shared/game/rules.ts'
import { modeHasWheel, playerAvailability, playerViewState, type PlayerActionContext } from '../../../shared/game/player.ts'
import type { PlayerGameSnapshot } from '../../../shared/game/contract.ts'
import { letterIndexes, maskPhrase } from '../../../shared/game/phrase.ts'
import { sectorKind, sectorLabel, sectorState } from '../../../shared/game/wheel.ts'
import { DEFAULT_REVEAL_SECONDS, revealPlayerState, type RevealEvent } from '../../../shared/game/reveal.ts'
import type { FlashView, RevealView, TimedView } from '../../../shared/game/contract.ts'
import { currentFlashPrize, flashStepState, flashTilesOf, flashWindowOpen, type FlashEvent } from '../../../shared/game/flash.ts'
import { timedRunPoints, type TimedEndReason, type TimedEvent } from '../../../shared/game/timed.ts'
import { resolveTimer } from '../../../shared/game/timer.ts'
import { isParticipant } from '../lobby/rules.ts'
import type { GameStateRecord, RoundRecord } from './state.ts'

/**
 * In-game role projections. Explicit field-by-field mapping, as for the lobby.
 * Board: the solution (`phraseText`), the hint list and server ids are never
 * copied; the phrase only reaches it through `maskPhrase`. Host: the
 * solution and hints are part of its view; sessions never are.
 */

function selectedHintText(round: RoundRecord, showHints: boolean): string | null {
  if (!showHints || round.selectedHintId === null) return null
  // A disabled hint is never shown, even if a writer selected it.
  return round.hints.find((hint) => hint.id === round.selectedHintId && hint.enabled)?.text ?? null
}

/** Wheel of the round with each concrete sector's state (inactive and consumed bonus sectors stay visible). */
function wheelView(round: RoundRecord): WheelView | null {
  const wheel = round.engine.wheel
  if (!wheel || !modeHasWheel(round.mode)) return null
  const availability = { activeBonusTypes: round.engine.activeBonusTypes, consumedSectorIds: round.engine.consumedSectorIds }
  return {
    name: wheel.name,
    sectors: wheel.sectors.map((sector) => {
      const kind = sectorKind(sector)
      const definition = kind === 'bonus' ? BONUS_REGISTRY.get(sector.type) : undefined
      return {
        index: sector.index,
        kind,
        type: sector.type,
        label: sectorLabel(sector),
        value: sector.value,
        state: sectorState(sector, availability),
        bonus: definition ? { icon: definition.visual.icon, tone: definition.visual.tone } : null
      }
    })
  }
}

const usernameOf = (state: GameStateRecord, playerId: string | null): string | null =>
  playerId === null ? null : (state.players.find((player) => player.id === playerId)?.username ?? null)

/**
 * Last engine event, field by field. Board and Player never get the letter of
 * a call in Hidden Used Letters (used letters are hidden there); the Host
 * always does. Sector ids never leave the Host view.
 */
function eventView(state: GameStateRecord, round: RoundRecord, withLetters: boolean): RoundEventView | null {
  const record = round.engine.lastEvent
  if (!record) return null
  const letters = withLetters || modeShowsUsedLetters(round.mode)
  const event = record.event
  const base = { seq: record.seq, username: usernameOf(state, record.playerId) }
  switch (event.kind) {
    case 'spin': {
      const sector = round.engine.wheel?.sectors[event.sectorIndex]
      return {
        ...base,
        event: {
          kind: 'spin',
          sectorIndex: event.sectorIndex,
          sectorType: event.sectorType,
          label: sector ? sectorLabel(sector) : event.sectorType,
          value: event.value,
          outcome: event.outcome,
          doubled: event.doubled,
          doubleDisarmed: event.doubleDisarmed
        }
      }
    }
    case 'consonant':
      return { ...base, event: { kind: 'consonant', letter: letters ? event.letter : null, count: event.count, gain: event.gain, doubled: event.doubled, outcome: event.outcome } }
    case 'vowel':
      return { ...base, event: { kind: 'vowel', letter: letters ? event.letter : null, count: event.count, cost: event.cost, free: event.free, outcome: event.outcome } }
    case 'judgement':
      return { ...base, event: { kind: 'judgement', verdict: event.verdict, credited: event.credited } }
    case 'joker_reveal':
      // The revealed tiles show the letter to everyone anyway.
      return { ...base, event: { kind: 'joker_reveal', letter: event.letter, count: event.count } }
    case 'turn_discarded':
      return { ...base, event: { kind: 'turn_discarded', reason: event.reason, discarded: event.discarded, doubleConsumed: event.doubleConsumed } }
    case 'solution_attempt':
    case 'joker_activate':
    case 'joker_cancel':
    case 'double_arm':
      return { ...base, event: { kind: event.kind } }
    default:
      // Events of other engines (Reveal Rounds) are projected by their own view.
      return null
  }
}

function engineView(state: GameStateRecord, round: RoundRecord, withLetters: boolean): RoundEngineView | null {
  if (!modeHasWheel(round.mode)) return null
  const { turn } = round.engine
  return {
    phase: turn.phase,
    pendingSpin: turn.pendingSpin
      ? { sectorIndex: turn.pendingSpin.sectorIndex, type: turn.pendingSpin.type, value: turn.pendingSpin.value, doubled: turn.pendingSpin.doubled }
      : null,
    doubleArmed: turn.doubleArmed,
    activeBonusTypes: [...round.engine.activeBonusTypes],
    lastEvent: eventView(state, round, withLetters)
  }
}

const REVEAL_EVENT_KINDS: ReadonlySet<string> = new Set(['reveal_letters', 'cycle_start', 'cycle_end', 'turn_end', 'reveal_attempt', 'reveal_judgement'])

/** Explicit copy of a stored reveal event (fields added to the stored record never reach Board/Player by accident). */
function revealEventView(event: RevealEvent): RevealEvent {
  switch (event.kind) {
    case 'reveal_letters':
      return { kind: event.kind, method: event.method, letter: event.letter, count: event.count }
    case 'cycle_start':
      return { kind: event.kind, cycle: event.cycle, seconds: event.seconds }
    case 'cycle_end':
      return { kind: event.kind, cycle: event.cycle, early: event.early }
    case 'turn_end':
      return { kind: event.kind, reason: event.reason, cycleComplete: event.cycleComplete }
    case 'reveal_attempt':
      return { kind: event.kind }
    case 'reveal_judgement':
      return { kind: event.kind, verdict: event.verdict, prize: event.prize }
  }
}

/** Reveal Rounds view: public data only (usernames, never ids, never the solution). */
function revealView(state: GameStateRecord, round: RoundRecord): RevealView | null {
  const reveal = round.reveal
  if (!reveal) return null
  const record = round.engine.lastEvent
  const event = record && REVEAL_EVENT_KINDS.has(record.event.kind) ? revealEventView(record.event as RevealEvent) : null
  return {
    phase: reveal.phase,
    cycle: reveal.cycle,
    seconds: reveal.turnSeconds,
    prize: reveal.prize,
    players: state.players
      .filter((player) => isParticipant(player.status) && reveal.queue.includes(player.id))
      .sort((a, b) => reveal.queue.indexOf(a.id) - reveal.queue.indexOf(b.id))
      .map((player) => {
        const state = revealPlayerState(reveal, player.id)
        // A disabled player still queued is skipped by the server: not shown as waiting.
        return { username: player.username, state: state === 'waiting' && player.status !== 'active' ? ('out' as const) : state }
      }),
    lastEvent: record && event ? { seq: record.seq, username: usernameOf(state, record.playerId), event } : null
  }
}

const FLASH_EVENT_KINDS: ReadonlySet<string> = new Set(['flash_show', 'flash_end', 'flash_attempt', 'flash_judgement', 'flash_answer_discarded'])

/** Explicit copy of a stored flash event (never letters nor tile positions). */
function flashEventView(event: FlashEvent): FlashEvent {
  switch (event.kind) {
    case 'flash_show':
      return { kind: event.kind, count: event.count, tiles: event.tiles }
    case 'flash_end':
      return { kind: event.kind, count: event.count }
    case 'flash_attempt':
      return { kind: event.kind }
    case 'flash_judgement':
      return { kind: event.kind, verdict: event.verdict, prize: event.prize }
    case 'flash_answer_discarded':
      return { kind: event.kind, reason: event.reason }
  }
}

/** Flash / Flash Progressive view: public data only (usernames, never ids, never tile positions). */
function flashView(state: GameStateRecord, round: RoundRecord): FlashView | null {
  const flash = round.flash
  if (!flash) return null
  const record = round.engine.lastEvent
  const event = record && FLASH_EVENT_KINDS.has(record.event.kind) ? flashEventView(record.event as FlashEvent) : null
  const answering = round.status === 'active' && flash.phase === 'awaiting_judgement' ? usernameOf(state, round.currentPlayerId) : null
  return {
    phase: flash.phase,
    count: flash.count,
    seconds: flash.seconds,
    prize: currentFlashPrize(flash),
    steps: flash.steps
      ? flash.steps.map((step, index) => ({
          tiles: step.tiles,
          prize: step.prize,
          state: flashStepState(index + 1, flash.count)
        }))
      : null,
    endsAt: flash.phase === 'flashing' ? round.timer.endsAtMs : null,
    answering,
    allLockedOut: round.status === 'active' && flash.phase === 'open' &&
      state.players.some((player) => player.status === 'active') &&
      state.players.every((player) => player.status !== 'active' || flash.lockouts.includes(player.id)),
    lockedOut: state.players.filter((player) => flash.lockouts.includes(player.id) && isParticipant(player.status)).map((player) => player.username),
    lastEvent: record && event ? { seq: record.seq, username: usernameOf(state, record.playerId), event } : null
  }
}

const TIMED_EVENT_KINDS: ReadonlySet<string> = new Set(['timed_start', 'timed_reveal', 'timed_attempt', 'timed_judgement', 'timed_skip', 'timed_end', 'timed_runner'])

/** Explicit copy of a stored Timed event (never phrase text). */
function timedEventView(event: TimedEvent): TimedEvent {
  switch (event.kind) {
    case 'timed_start':
      return { kind: event.kind, durationSeconds: event.durationSeconds }
    case 'timed_reveal':
      return { kind: event.kind, phraseIndex: event.phraseIndex }
    case 'timed_attempt':
      return { kind: event.kind }
    case 'timed_judgement':
      return { kind: event.kind, verdict: event.verdict, points: event.points, bonusSeconds: event.bonusSeconds, penaltySeconds: event.penaltySeconds }
    case 'timed_skip':
      return { kind: event.kind, by: event.by, penaltySeconds: event.penaltySeconds }
    case 'timed_end':
      return { kind: event.kind, reason: event.reason }
    case 'timed_runner':
      return { kind: event.kind, reason: event.reason }
  }
}

/**
 * Timed view: the text of a played phrase only when it was solved
 * (skipped, timed-out, terminated and unsolved phrases
 * are never disclosed to Board and Player).
 */
function timedView(state: GameStateRecord, round: RoundRecord): TimedView | null {
  const timed = round.timed
  if (!timed) return null
  const record = round.engine.lastEvent
  const event = record && TIMED_EVENT_KINDS.has(record.event.kind) ? timedEventView(record.event as TimedEvent) : null
  const config = timed.config
  // Field by field: the phrase filter of the run stays on the server.
  const rules = {
    durationSeconds: config.durationSeconds,
    phraseLimit: config.phraseLimit,
    revealSeconds: config.revealSeconds,
    points: config.points,
    bonusSeconds: config.bonusSeconds,
    wrongPenaltySeconds: config.wrongPenaltySeconds,
    skipAllowed: config.skipAllowed,
    skipPenaltySeconds: config.skipPenaltySeconds
  }
  const ended = record?.event.kind === 'timed_end' ? (record.event as { reason: TimedEndReason }).reason : null
  return {
    phase: timed.phase,
    started: timed.startedAtMs !== null,
    runner: usernameOf(state, round.currentPlayerId),
    phraseIndex: timed.phraseIndex,
    rules,
    points: timedRunPoints(timed.history),
    solved: timed.history.filter((entry) => entry.outcome === 'solved').length,
    skipped: timed.history.filter((entry) => entry.outcome === 'skipped').length,
    history: timed.history.map((entry) => ({ seq: entry.seq, outcome: entry.outcome, points: entry.points, text: entry.outcome === 'solved' ? entry.text : null })),
    nextRevealAt: timed.phase === 'running' ? timed.nextRevealAtMs : null,
    endReason: round.status === 'ended' ? ended : null,
    lastEvent: record && event ? { seq: record.seq, username: usernameOf(state, record.playerId), event } : null
  }
}

/**
 * Timed before AVVIA TEMPO: Board and
 * Player get no phrase, no masked structure, no category and no hint, so the
 * runner gets no study time before the clock; all of it arrives with the
 * run start. A run ended without starting stays concealed.
 */
function timedConcealed(round: RoundRecord): boolean {
  return round.timed !== null && round.timed.startedAtMs === null
}

/**
 * After a correct answer the concluded round shows the whole phrase;
 * never while the round is active. Flash: the flashed tiles only
 * while the server window is open. Timed: the whole current phrase only if
 * the run ended on it solved; an unsolved phrase is never disclosed.
 */
function boardPhrase(round: RoundRecord, nowMs: number) {
  if (timedConcealed(round)) return { words: [], letterCount: 0, revealedCount: 0 }
  if (round.timed) {
    const current = round.timed.history.find((entry) => entry.seq === round.timed?.phraseIndex)
    const solved = round.status === 'ended' && current?.outcome === 'solved'
    return maskPhrase(round.phraseText, solved ? letterIndexes(round.phraseText) : round.revealed)
  }
  const solved = round.status === 'ended' && round.engine.winnerPlayerId !== null
  if (solved) return maskPhrase(round.phraseText, letterIndexes(round.phraseText))
  if (round.flash && round.status === 'active' && flashWindowOpen({ phase: round.flash.phase, endsAt: round.timer.endsAtMs }, nowMs)) {
    return maskPhrase(round.phraseText, [...round.revealed, ...flashTilesOf(round.flash)])
  }
  return maskPhrase(round.phraseText, round.revealed)
}

function toBoardRound(state: GameStateRecord, round: RoundRecord, nowMs: number): BoardRoundView {
  const currentTurn =
    round.status === 'active' ? state.players.find((player) => player.id === round.currentPlayerId && isParticipant(player.status)) : undefined
  return {
    ordinal: round.ordinal,
    plannedRounds: state.game.plannedRounds,
    mode: round.mode,
    status: round.status,
    ...(!timedConcealed(round) ? { language: round.language } : {}),
    category: timedConcealed(round) ? null : round.category,
    phrase: boardPhrase(round, nowMs),
    usedLetters: modeShowsUsedLetters(round.mode) ? [...round.usedLetters] : null,
    currentTurn: currentTurn?.username ?? null,
    timer: resolveTimer(round.timer, nowMs),
    hint: { enabled: state.game.showHints, text: timedConcealed(round) ? null : selectedHintText(round, state.game.showHints) },
    vowelCost: modeHasVowelPurchase(round.mode) ? state.game.vowelCost : null,
    wheel: wheelView(round),
    engine: engineView(state, round, false),
    winner: round.status === 'ended' ? usernameOf(state, round.engine.winnerPlayerId) : null,
    reveal: revealView(state, round),
    flash: flashView(state, round),
    timed: timedView(state, round)
  }
}

export function toBoardGameSnapshot(state: GameStateRecord, context: { hostConnected: boolean; nowMs: number }): BoardGameSnapshot {
  const round = state.round
  return {
    view: 'board',
    status: 'playing',
    code: state.game.code,
    revision: state.game.revision,
    serverNow: context.nowMs,
    hostConnected: context.hostConnected,
    players: state.players
      .filter((player) => isParticipant(player.status))
      .map((player) => ({
        username: player.username,
        roundScore: player.roundScore,
        score: player.score,
        connected: player.connected,
        disabled: player.status === 'disabled',
        isCurrentTurn: round !== null && round.status === 'active' && player.id === round.currentPlayerId
      })),
    round: round ? toBoardRound(state, round, context.nowMs) : null
  }
}

function toHostRound(state: GameStateRecord, round: RoundRecord, hintUsage: ReadonlyMap<string, number>, nowMs: number): HostRoundView {
  const current = round.status === 'active' ? state.players.find((player) => player.id === round.currentPlayerId && isParticipant(player.status)) : undefined
  const enabledHints = round.hints.filter((hint) => hint.enabled)
  return {
    ordinal: round.ordinal,
    plannedRounds: state.game.plannedRounds,
    mode: round.mode,
    status: round.status,
    language: round.language,
    sources: round.sources ?? [],
    category: round.category,
    phraseId: round.phraseId,
    solution: round.phraseText,
    // Flash and Timed: the preview mirrors the Board exactly (flash window, solved phrase); other modes keep the basic preview.
    phrase: round.flash || round.timed ? boardPhrase(round, nowMs) : maskPhrase(round.phraseText, round.revealed),
    usedLetters: [...round.usedLetters],
    currentTurn: current ? { playerId: current.id, username: current.username } : null,
    timer: resolveTimer(round.timer, nowMs),
    hints: round.hints.map((hint) => {
      const useCount = hintUsage.get(hint.id) ?? 0
      return { id: hint.id, text: hint.text, enabled: hint.enabled, state: hintState(hint.id, round.selectedHintId, useCount), useCount }
    }),
    selectedHintId: round.selectedHintId,
    hintsExhausted: enabledHints.length > 0 && enabledHints.every((hint) => (hintUsage.get(hint.id) ?? 0) > 0),
    wheel: (() => {
      const view = wheelView(round)
      const wheel = round.engine.wheel
      return view && wheel ? { ...view, id: wheel.id, sectorIds: wheel.sectors.map((sector) => sector.id) } : null
    })(),
    engine: (() => {
      const view = engineView(state, round, true)
      return view ? { ...view, duplicateRule: round.engine.duplicateRule } : null
    })(),
    winner: (() => {
      const winner = round.status === 'ended' ? state.players.find((player) => player.id === round.engine.winnerPlayerId) : undefined
      return winner ? { playerId: winner.id, username: winner.username } : null
    })(),
    reveal: (() => {
      const view = revealView(state, round)
      // The previous value is proposed again; the first cycle of the game proposes the default.
      return view ? { ...view, proposedSeconds: round.reveal?.turnSeconds ?? DEFAULT_REVEAL_SECONDS } : null
    })(),
    flash: (() => {
      const view = flashView(state, round)
      const flash = round.flash
      return view && flash ? { ...view, tiles: [...flash.tiles], visibleTiles: flashTilesOf(flash) } : null
    })(),
    timed: (() => {
      const view = timedView(state, round)
      const timed = round.timed
      return view && timed
        ? { ...view, hostHistory: timed.history.map((entry) => ({ seq: entry.seq, outcome: entry.outcome, points: entry.points, text: entry.text })) }
        : null
    })()
  }
}

/** Host in-game projection: the Host sees the solution and the hint list, never session data. */
export function toHostGameSnapshot(
  state: GameStateRecord,
  context: {
    nowMs: number
    joinUrl: string
    joinUrlSource: HostGameSnapshot['joinUrlSource']
    boardUrl: string
    catalog: HostCatalog
    undo: UndoView
    hintUsage: ReadonlyMap<string, number>
    roundUnavailable?: boolean
  }
): HostGameSnapshot {
  const round = state.round
  return {
    view: 'host',
    status: 'playing',
    gameId: state.game.id,
    code: state.game.code,
    revision: state.game.revision,
    serverNow: context.nowMs,
    joinUrl: context.joinUrl,
    joinUrlSource: context.joinUrlSource,
    boardUrl: context.boardUrl,
    settings: { vowelCost: state.game.vowelCost, showHints: state.game.showHints },
    catalog: context.catalog,
    undo: { available: context.undo.available, label: context.undo.label },
    players: state.players.map((player) => ({
      id: player.id,
      username: player.username,
      connected: player.connected,
      status: player.status,
      joinedAt: player.joinedAt,
      score: player.score,
      roundScore: player.roundScore,
      isCurrentTurn: round !== null && round.status === 'active' && player.id === round.currentPlayerId && isParticipant(player.status)
    })),
    round: round ? toHostRound(state, round, context.hintUsage, context.nowMs) : null,
    roundsPlayed: state.game.roundsPlayed,
    roundUnavailable: context.roundUnavailable === true
  }
}

/** Engine view of the round for one player (wheel modes only). Server-internal: it contains the solution. */
export function classicStateFor(state: GameStateRecord, playerId: string): ClassicState | null {
  const round = state.round
  const player = state.players.find((item) => item.id === playerId)
  if (!round || !player || (round.mode !== 'classic' && round.mode !== 'hidden_used_letters')) return null
  return {
    mode: round.mode,
    duplicateRule: round.engine.duplicateRule,
    language: round.language,
    phrase: round.phraseText,
    revealed: round.revealed,
    usedLetters: round.usedLetters,
    vowelCost: state.game.vowelCost,
    turn: round.engine.turn,
    wheel: round.engine.wheel,
    availability: { activeBonusTypes: round.engine.activeBonusTypes, consumedSectorIds: round.engine.consumedSectorIds },
    player: { roundScore: player.roundScore, score: player.score, bonuses: player.bonuses }
  }
}

/** Server state → Player action context (shared with the intent boundary). */
export function playerActionContext(state: GameStateRecord, playerId: string): PlayerActionContext | null {
  const player = state.players.find((item) => item.id === playerId)
  if (!player) return null
  const round = state.round
  return {
    playerStatus: player.status,
    playerId,
    round: round ? { status: round.status, mode: round.mode, currentPlayerId: round.currentPlayerId } : null,
    classic: classicStateFor(state, playerId),
    reveal: round?.reveal ?? null,
    flash: round?.flash ?? null,
    timed: round?.timed ?? null
  }
}

/**
 * Player in-game projection: the round as the Board shows it
 * (masked phrase, never the solution, hint only when shown on the Board),
 * own state, inventory and the server-computed action availability. Null for
 * a player not in the game or eliminated (the lobby flow handles it).
 */
export function toPlayerGameSnapshot(state: GameStateRecord, playerId: string, context: { nowMs: number }): PlayerGameSnapshot | null {
  const me = state.players.find((player) => player.id === playerId)
  const action = playerActionContext(state, playerId)
  if (!me || !action || me.status === 'eliminated') return null
  const round = state.round
  return {
    view: 'player',
    status: 'playing',
    gameId: state.game.id,
    code: state.game.code,
    revision: state.game.revision,
    serverNow: context.nowMs,
    me: {
      username: me.username,
      status: me.status,
      score: me.score,
      roundScore: me.roundScore,
      state: playerViewState(action),
      // Built from the bonus registry (no fixed list); visible only to the owner.
      inventory: BONUS_REGISTRY.definitions
        .filter((definition) => definition.enabled)
        .map((definition) => {
          const quantity = bonusQuantity(me.bonuses, definition.id)
          return {
            type: definition.id,
            name: definition.displayName,
            description: definition.description,
            quantity,
            available: quantity > 0,
            icon: definition.visual.icon,
            tone: definition.visual.tone
          }
        })
    },
    actions: playerAvailability(action),
    roster: state.players
      .filter((player) => isParticipant(player.status))
      .map((player) => ({
        username: player.username,
        roundScore: player.roundScore,
        score: player.score,
        connected: player.connected,
        disabled: player.status === 'disabled',
        isCurrentTurn: round !== null && round.status === 'active' && player.id === round.currentPlayerId,
        isMe: player.id === playerId
      })),
    round: round ? toBoardRound(state, round, context.nowMs) : null
  }
}
