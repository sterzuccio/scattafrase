import { readInterfaces, type NetworkInterfaces } from './lobby/public-url.ts'
import { accessSync, constants, existsSync, mkdirSync, statSync } from 'node:fs'
import { networkInterfaces as osNetworkInterfaces } from 'node:os'
import { networkPreferenceReader } from './lobby/network-preference.ts'
import { scaledRateLimits } from './lobby/rate-limit.ts'
import { join } from 'node:path'
import { systemClock, type Clock } from '../../shared/clock.ts'
import { loadServerConfig, type AppMode, type LoadedConfig, type ServerConfig } from './config.ts'
import { closeDatabase, openDatabase, type SqliteDatabase } from './db/connection.ts'
import { parseMigrations, type MigrationSource } from './db/migrations.ts'
import { RESTORE_MARKER_FILE, RestoreInProgressError, type createDataBackup } from './ops/data-backup.ts'
import { migrateWithBackup } from './ops/migrate.ts'
import { checkReleaseEnvironment, isReleaseInstall } from './ops/operator.ts'
import { acquireServerLock, ServerLockError } from './ops/server-lock.ts'
import { recoverPendingCommit } from './content/atomic.ts'
import { createUpgradeNotices, hasPreviousInstallation, type UpgradeNotices } from './content/upgrade-notice.ts'
import { createLobbyRuntime, type LobbyRuntime, type LobbyRuntimeOptions } from './lobby/runtime.ts'
import type { EditorTestHooks } from './content/editor-service.ts'
import type { EditorRuntime } from './editor/http.ts'
import { createEditorRuntime } from './editor/runtime.ts'
import { createLogger, type LogSink, type Logger } from './logger.ts'


/**
 * Addresses this server may advertise in join links and QR codes. `SCATTAFRASE_ADVERTISE_LAN=0` (container images) turns
 * the autodetection off: inside a container the interfaces are the container's own, which no phone can reach, so links
 * come only from SCATTAFRASE_PUBLIC_URL or the address the Host page was opened with.
 */
function advertisedLan(env: Record<string, string | undefined>, read?: () => NetworkInterfaces): () => NetworkInterfaces {
  if (env.SCATTAFRASE_ADVERTISE_LAN === '0') return () => ({})
  return networkPreferenceReader(env.SCATTAFRASE_NETWORK_PREFERENCE_FILE, read)
}

export type StartupStage = 'config' | 'data-dir' | 'database' | 'migrations'

export class StartupError extends Error {
  readonly stage: StartupStage
  constructor(stage: StartupStage, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'StartupError'
    this.stage = stage
  }
}

export type StartupOptions = {
  env: Record<string, string | undefined>
  mode: AppMode
  cwd: string
  migrations: MigrationSource[]
  clock?: Clock
  logSink?: LogSink
  /** Test hooks for the lobby runtime (network interfaces, rate limits, code randomness). */
  lobby?: Pick<LobbyRuntimeOptions, 'interfaces' | 'hostname' | 'randomBytes' | 'rateLimits' | 'random' | 'contentRoots' | 'scheduler'>
  /** Failure injection for the content editor (tests only). */
  editorHooks?: EditorTestHooks
  /** Application version (package.json), recorded in the data-directory lock and in data backups. */
  appVersion?: string
  /** Failure injection for the pre-migration backup (tests only). */
  preMigrationBackup?: typeof createDataBackup
}

export type ServerRuntime = {
  config: ServerConfig
  logger: Logger
  db: SqliteDatabase
  schemaVersion: number
  lobby: LobbyRuntime
  /** Content editor. */
  editor: EditorRuntime
  /** One-time information notices for the Host (upgrade). */
  notices: UpgradeNotices
  close(): void
}

/**
 * Brings the server to a ready state: valid config, usable data directory,
 * open database with every migration applied. Throws StartupError with the
 * failing stage; never includes secret values in messages.
 */
export function startServerRuntime(options: StartupOptions): ServerRuntime {
  const clock = options.clock ?? systemClock
  const sink = options.logSink

  // Release installation: only the validated external data
  // directory prepared by the tooling (bootstrap/start, systemd unit), never ./data.
  // Checked first, so an operator starting the server by hand sees this message.
  if (isReleaseInstall(options.cwd)) {
    try {
      checkReleaseEnvironment(options.env, options.cwd)
    } catch (error) {
      throw new StartupError('config', errorMessage(error), { cause: error })
    }
  }

  let loaded: LoadedConfig
  try {
    loaded = loadServerConfig(options.env, { mode: options.mode, cwd: options.cwd })
  } catch (error) {
    throw new StartupError('config', errorMessage(error), { cause: error })
  }
  const { config, warnings } = loaded

  const logger = createLogger({ level: config.logLevel, clock, ...(sink ? { sink } : {}) })
  const log = logger.child('startup')
  for (const warning of warnings) log.warn(warning)

  try {
    mkdirSync(config.dataDir, { recursive: true })
    if (!statSync(config.dataDir).isDirectory()) throw new Error('not a directory')
    accessSync(config.dataDir, constants.R_OK | constants.W_OK)
  } catch (error) {
    throw new StartupError('data-dir', `Directory dati ${config.dataDir} non utilizzabile: ${errorMessage(error)}`, { cause: error })
  }

  // One server per data directory: restore and a second server refuse while this one runs.
  const appVersion = options.appVersion ?? 'unknown'
  let releaseLock: () => void
  try {
    const port = Number(options.env.NITRO_PORT ?? options.env.PORT ?? 3000)
    const host = options.env.NITRO_HOST ?? options.env.HOST
    releaseLock = acquireServerLock(config.dataDir, appVersion, {
      takeOverSameProcess: config.mode === 'development',
      ...(Number.isInteger(port) && port > 0 && port < 65_536 ? { port } : {}),
      ...(host ? { host } : {})
    })
  } catch (error) {
    throw new StartupError('data-dir', error instanceof ServerLockError ? error.message : `Blocco della directory dati non riuscito: ${errorMessage(error)}`, { cause: error })
  }
  if (existsSync(join(config.dataDir, RESTORE_MARKER_FILE))) {
    releaseLock()
    throw new StartupError('data-dir', new RestoreInProgressError(config.dataDir).message)
  }

  // Content editor: complete an editor write interrupted by a stop
  // (journal) before the catalogs read the files. A failure keeps the journal:
  // the catalogs load what is on disk and the editor refuses writes until fixed.
  try {
    const recovery = recoverPendingCommit(config.dataDir)
    if (recovery.recovered) log.warn('content write completed after an interruption', { operations: recovery.operations })
    if (recovery.strayTemps > 0) log.info('stray content temporary files removed', { files: recovery.strayTemps })
  } catch (error) {
    log.error('pending content write could not be completed', { error: errorMessage(error) })
  }

  const databaseExisted = config.databasePath !== ':memory:' && existsSync(config.databasePath)
  // New installation or upgrade, judged before this start creates anything (database, backups).
  const previousInstallation = hasPreviousInstallation(config.dataDir, databaseExisted)
  let db: SqliteDatabase
  try {
    db = openDatabase(config.databasePath)
  } catch (error) {
    releaseLock()
    throw new StartupError('database', errorMessage(error), { cause: error })
  }

  let schemaVersion: number
  try {
    // Upgrade safety: an existing database with pending migrations is backed up
    // in full first; if that backup fails the server does not start and nothing is migrated.
    const result = migrateWithBackup(db, {
      dataDir: config.dataDir,
      databasePath: config.databasePath,
      databaseExisted,
      migrations: parseMigrations(options.migrations),
      appVersion,
      clock,
      ...(options.preMigrationBackup ? { backup: options.preMigrationBackup } : {})
    })
    if (result.backup) log.warn('pre-migration data backup created', { backup: result.backup.id, pending: result.pending.map((migration) => migration.fileName).join(', ') })
    schemaVersion = result.currentVersion
    for (const migration of result.applied) log.info('migration applied', { migration: migration.fileName })
  } catch (error) {
    closeDatabase(db)
    releaseLock()
    throw new StartupError('migrations', errorMessage(error), { cause: error })
  }

  // The lobby runtime prepares its statements against the migrated schema, so
  // a failure here is a schema problem and is reported at the migrations stage.
  let lobby: LobbyRuntime
  try {
    // Phrases and wheels: the data directory first, then the bundled examples.
    const contentRoots = [
      { origin: 'data' as const, dir: config.dataDir },
      { origin: 'examples' as const, dir: join(options.cwd, 'examples') }
    ]
    // QA only: a packaged install (release marker) always runs the ordinary limits, whatever its environment says.
    const packaged = isReleaseInstall(options.cwd)
    const rateLimitScale = scaledRateLimits(packaged ? undefined : options.env.SCATTAFRASE_RATE_LIMIT_SCALE)
    if (packaged && options.env.SCATTAFRASE_RATE_LIMIT_SCALE !== undefined) log.warn('SCATTAFRASE_RATE_LIMIT_SCALE ignored: packaged installs keep the ordinary rate limits')
    if (rateLimitScale.scale !== 1) log.warn('rate limits scaled (development checkout, load and QA runs only)', { scale: rateLimitScale.scale })
    lobby = createLobbyRuntime({ db, clock, publicUrl: config.publicUrl, advertisedInterfaces: advertisedLan(options.env, options.lobby?.interfaces), rateLimits: rateLimitScale.rules, contentRoots, bindHost: options.env.NITRO_HOST ?? options.env.HOST, ...options.lobby })
    for (const issue of lobby.catalog.issues) log.warn('content issue', { file: issue.file, path: issue.path, issue: issue.message })
    log.info('phrase catalog loaded', { origin: lobby.catalog.origin, phrases: lobby.catalog.phrases.length })
    for (const issue of lobby.wheels.issues) log.warn('content issue', { file: issue.file, path: issue.path, issue: issue.message })
    log.info('wheel catalog loaded', { origin: lobby.wheels.origin, wheels: lobby.wheels.wheels.length })
    // No socket survives a restart: clear persisted presence, sessions are kept.
    const stalePresence = lobby.service.resetPresence()
    if (stalePresence > 0) log.debug('presence reset', { players: stalePresence })
  } catch (error) {
    closeDatabase(db)
    releaseLock()
    throw new StartupError('migrations', `Inizializzazione della lobby non riuscita: ${errorMessage(error)}`, { cause: error })
  }

  let editor: EditorRuntime
  try {
    editor = createEditorRuntime({
      db,
      clock,
      logger,
      lobby,
      passwordDigest: config.editorPasswordDigest,
      interfaces: options.lobby?.interfaces ?? (() => readInterfaces(osNetworkInterfaces)),
      ...(options.editorHooks ? { hooks: options.editorHooks } : {})
    })
  } catch (error) {
    closeDatabase(db)
    releaseLock()
    throw new StartupError('migrations', `Inizializzazione dell'editor dei contenuti non riuscita: ${errorMessage(error)}`, { cause: error })
  }
  log.info('content editor ready', { access: config.editorPasswordDigest ? 'password' : 'server machine only' })
  const notices = createUpgradeNotices({ dataDir: config.dataDir, previousInstallation, clock, logger })

  log.info('server ready', { mode: config.mode, schemaVersion, database: config.databasePath })

  return {
    config,
    logger,
    db,
    schemaVersion,
    lobby,
    editor,
    notices,
    close: () => {
      closeDatabase(db)
      releaseLock()
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
