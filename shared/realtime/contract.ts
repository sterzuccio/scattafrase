import type { GameSnapshot } from '../game/contract.ts'
import type { HostGameIntent, HostGameIntentSchemas } from '../game/intents.ts'
import type { PlayerAction, PlayerIntentSchemas } from '../game/player.ts'
import type { z } from 'zod'
import type { FinalResult, LobbySnapshot, PlayerTargetIntent, RenamePlayerIntent } from '../lobby/contract.ts'

/**
 * Realtime envelope and event maps.
 *
 * Transport events (`system:*`), lobby snapshot and Host player-management
 * intents, in-game Board and Host snapshots, Host control-plane intents,
 * Player game requests and the Classic engine (Host judgement and Jolly
 * confirmation).
 */

export type ClientIntent<T> = {
  gameId: string
  requestId: string
  expectedRevision: number
  payload: T
}

export type IntentAck =
  | { ok: true; revision: number }
  | { ok: false; code: string; message: string; revision: number }

/** Socket.IO endpoint mounted by the Nitro realtime plugin. */
export const REALTIME_PATH = '/socket.io/'

/** Transport protocol version, bumped on incompatible envelope changes. */
export const REALTIME_PROTOCOL_VERSION = 1

/** Transport-level acknowledgement (not tied to a game revision). */
export type TransportAck =
  | { ok: true; protocol: number }
  | { ok: false; code: string; message: string }

export type PauseView = { status: 'paused' } & ({ view: 'board' | 'player'; revision: number } | { view: 'host'; revision: number; gameId: string; code: string; players: Array<{ id: string; username: string; status: string }> })
export type AutomaticView = {
  status: 'automatic'; view: 'host'; revision: number; gameId: string; code: string
  paused: boolean; canPause: boolean; canPass: boolean; ended: boolean
  ordinal: number; total: number; savedAt: number | null; serverNow: number; nextAt: number | null
}
export type ServerToClientEvents = {
  'game:automatic': (snapshot: AutomaticView) => void
  'game:paused': (snapshot: PauseView) => void
  'session:revoked': () => void
  'system:hello': (info: { protocol: number }) => void
  /** Role-specific lobby snapshot (Board/Host/Player), sent on connect and after every change. */
  'lobby:snapshot': (snapshot: LobbySnapshot) => void
  /** Role-specific in-game snapshot, sent instead of `lobby:snapshot` once the game is `playing` (Board). */
  'game:final': (snapshot: FinalResult) => void
  'game:snapshot': (snapshot: GameSnapshot) => void
}

export type ClientToServerEvents = {
  'system:ping': (ack: (response: TransportAck) => void) => void
  'player:rename': (intent: RenamePlayerIntent, ack: (response: IntentAck) => void) => void
  'player:disable': (intent: PlayerTargetIntent, ack: (response: IntentAck) => void) => void
  'player:reactivate': (intent: PlayerTargetIntent, ack: (response: IntentAck) => void) => void
  'player:eliminate': (intent: PlayerTargetIntent, ack: (response: IntentAck) => void) => void
} & {
  /** Host control-plane intents. */
  [K in HostGameIntent]: (intent: z.infer<(typeof HostGameIntentSchemas)[K]>, ack: (response: IntentAck) => void) => void
} & {
  /** Player game requests (boundary; Classic engine effects). */
  [K in PlayerAction]: (intent: z.infer<(typeof PlayerIntentSchemas)[K]>, ack: (response: IntentAck) => void) => void
}
