import { createLogger, type Logger } from './logger.ts'
import type { LobbyRealtime } from './realtime/lobby.ts'
import type { ServerRuntime, StartupStage } from './startup.ts'

export type Readiness =
  | { status: 'starting' }
  | { status: 'ready' }
  | { status: 'failed'; stage: StartupStage }

let runtime: ServerRuntime | undefined
let readiness: Readiness = { status: 'starting' }
let fallbackLogger: Logger | undefined
let lobbyRealtime: LobbyRealtime | undefined

/** Process-wide server state shared by Nitro plugins and handlers. */
export function setServerRuntime(value: ServerRuntime): void {
  runtime = value
  readiness = { status: 'ready' }
}

export function markStartupFailed(stage: StartupStage): void {
  runtime = undefined
  readiness = { status: 'failed', stage }
}

export function getServerRuntime(): ServerRuntime | undefined {
  return runtime
}

/** Lobby realtime fan-out, used by HTTP bootstrap routes (join) to notify connected clients. */
export function setLobbyRealtime(value: LobbyRealtime | undefined): void {
  lobbyRealtime = value
}

export function getLobbyRealtime(): LobbyRealtime | undefined {
  return lobbyRealtime
}

export function getReadiness(): Readiness {
  return readiness
}

/** Runtime logger once started; a default logger before/without startup. */
export function getServerLogger(): Logger {
  return runtime?.logger ?? (fallbackLogger ??= createLogger())
}

export function resetServerContext(): void {
  runtime?.close()
  runtime = undefined
  lobbyRealtime = undefined
  readiness = { status: 'starting' }
}
