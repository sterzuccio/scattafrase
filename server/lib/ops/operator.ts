import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { CONFIG_FILE_NAME, DataRootError, defaultDataRoot, validateDataRoot } from './data-root.ts'
import { lanIPv4Candidates, type NetworkInterfaces } from '../lobby/public-url.ts'

/**
 * Operator tooling core: data directory resolution, the
 * installation configuration file, the server environment, build freshness,
 * LAN addresses and the optional systemd unit. Used by
 * `bootstrap/scripts/scattafrase.mjs` (install, start, check, backup, restore,
 * service).
 *
 * A release installation is recognised by `RELEASE.json` (written only into
 * release archives). There the data directory is external:
 * `--data-dir`, else `SCATTAFRASE_DATA_DIR`, else the per-OS default, always
 * validated outside the application folder. A development checkout keeps
 * `./data` as its default.
 */

export const RELEASE_FILE = 'RELEASE.json'
export const DEFAULT_PORT = 3000

export type OperatorPlatform = { platform: NodeJS.Platform; env: Record<string, string | undefined>; home: string; cwd: string }

export type ResolvedDataDir = { dataDir: string; release: boolean; source: 'argument' | 'environment' | 'default' }

export function isReleaseInstall(appDir: string): boolean {
  return existsSync(join(appDir, RELEASE_FILE))
}

/** The data directory an operator command works on. */
export function resolveDataDir(appDir: string, argument: string | undefined, host: OperatorPlatform): ResolvedDataDir {
  const release = isReleaseInstall(appDir)
  const fromEnv = host.env.SCATTAFRASE_DATA_DIR?.trim() ? host.env.SCATTAFRASE_DATA_DIR : undefined
  let candidate: string
  let source: ResolvedDataDir['source']
  if (argument !== undefined) {
    // A command-line path follows shell conventions: relative to the current directory.
    candidate = resolve(host.cwd, argument)
    source = 'argument'
  } else if (fromEnv !== undefined) {
    if (release && !isAbsolute(fromEnv)) throw new DataRootError('SCATTAFRASE_DATA_DIR deve essere un percorso assoluto.')
    candidate = resolve(appDir, fromEnv)
    source = 'environment'
  } else {
    candidate = release ? defaultDataRoot(host.platform, host.env, host.home) : join(appDir, 'data')
    source = 'default'
  }
  if (release) return { dataDir: validateDataRoot(candidate, appDir), release, source }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(candidate)) throw new DataRootError('Il percorso della directory dati contiene caratteri non ammessi.')
  if (existsSync(candidate) && !statSync(candidate).isDirectory()) throw new DataRootError('Il percorso della directory dati esiste ma non è una directory.')
  return { dataDir: candidate, release, source }
}

/** Keys that only the tooling decides: the data directory is the folder holding `config.env`. */
const RESERVED_KEYS = ['SCATTAFRASE_DATA_DIR', 'SCATTAFRASE_DB'] as const

export class OperatorConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OperatorConfigError'
  }
}

export function configTemplate(secret: string): string {
  return [
    '# ScattaFrase: configurazione di questa installazione.',
    '# Creato dagli script di installazione/avvio e mai sovrascritto dagli aggiornamenti.',
    '# Contiene un segreto: non condividerlo. I backup dei dati non lo includono.',
    '# La directory dati è la cartella che contiene questo file: non impostare',
    '# SCATTAFRASE_DATA_DIR né SCATTAFRASE_DB qui.',
    '',
    '# Segreto di firma delle sessioni (generato localmente).',
    `NUXT_SESSION_SECRET=${secret}`,
    '',
    '# Password dell\'editor contenuti (/contenuti), almeno 10 caratteri. Senza password',
    '# l\'editor si apre solo da questo computer (http://localhost:<porta>/contenuti).',
    '# SCATTAFRASE_EDITOR_PASSWORD=',
    '',
    '# Porta e interfaccia del server. Senza HOST ascolta su tutte le interfacce (gioco in LAN).',
    '# PORT=3000',
    '# HOST=0.0.0.0',
    '',
    '# Indirizzo pubblico per link e QR di accesso (http o https, senza percorso).',
    '# SCATTAFRASE_PUBLIC_URL=http://192.168.1.50:3000',
    '',
    '# Livello dei log: debug | info | warn | error',
    '# SCATTAFRASE_LOG_LEVEL=info',
    ''
  ].join('\n')
}

/** Creates `config.env` with a generated secret when missing; an existing file is never touched. */
export function ensureConfigFile(dataDir: string, secret: () => string = () => randomBytes(32).toString('base64url')): { path: string; created: boolean } {
  const path = join(dataDir, CONFIG_FILE_NAME)
  let fd: number
  try {
    fd = openSync(path, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { path, created: false }
    throw error
  }
  try {
    writeSync(fd, configTemplate(secret()))
  } finally {
    closeSync(fd)
  }
  return { path, created: true }
}

const CONFIG_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/
/** Characters read the same way by Node.js and by systemd `EnvironmentFile=`: no quotes, escapes, comments or spaces. */
const CONFIG_VALUE = /^[^\s#"'`\\]*$/

/**
 * Parses `config.env`: `NAME=value` lines and `#` comment lines only, with
 * values that systemd and the foreground start read identically. Anything
 * else is refused with the line and the variable name, never the value.
 */
export function parseConfigText(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = CONFIG_LINE.exec(rawLine)
    if (!match) throw new OperatorConfigError(`${CONFIG_FILE_NAME}: riga ${index + 1} non valida (formato NOME=valore).`)
    const [, key, value] = match as unknown as [string, string, string]
    if (!CONFIG_VALUE.test(value)) throw new OperatorConfigError(`${CONFIG_FILE_NAME}: valore non ammesso per ${key} (riga ${index + 1}): niente virgolette, spazi, # o \\.`)
    values[key] = value
  }
  return values
}

export function readConfigFile(dataDir: string): Record<string, string> {
  const path = join(dataDir, CONFIG_FILE_NAME)
  if (!existsSync(path)) return {}
  if (!statSync(path).isFile()) throw new OperatorConfigError(`${CONFIG_FILE_NAME} non è un file.`)
  const values = parseConfigText(readFileSync(path, 'utf8'))
  for (const key of RESERVED_KEYS) {
    if (key in values) throw new OperatorConfigError(`${CONFIG_FILE_NAME} non deve impostare ${key}: la directory dati è la cartella che contiene ${CONFIG_FILE_NAME}.`)
  }
  return values
}

/**
 * Server startup in a release installation: the data directory must come
 * from the tooling (bootstrap/start, the systemd unit), be valid and hold the
 * installation's `config.env`; `SCATTAFRASE_DB` is not allowed.
 */
export function checkReleaseEnvironment(env: Record<string, string | undefined>, appDir: string): void {
  const dataDir = env.SCATTAFRASE_DATA_DIR
  if (!dataDir) throw new OperatorConfigError('Installazione di release: avviare il server con bootstrap/start (o con l\'unità systemd), che imposta SCATTAFRASE_DATA_DIR.')
  if (env.SCATTAFRASE_DB !== undefined) throw new OperatorConfigError('Installazione di release: SCATTAFRASE_DB non è ammesso, il database sta nella directory dati.')
  const root = validateDataRoot(dataDir, appDir)
  if (!existsSync(join(root, CONFIG_FILE_NAME))) throw new OperatorConfigError(`Installazione di release: ${CONFIG_FILE_NAME} manca nella directory dati (eseguire bootstrap/install).`)
  readConfigFile(root)
}

/** Group/other access on the data directory or on config.env (POSIX only). */
export function permissionWarnings(dataDir: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') return []
  const warnings: string[] = []
  const open = (path: string) => existsSync(path) && (statSync(path).mode & 0o077) !== 0
  if (open(dataDir)) warnings.push(`La directory dati è accessibile ad altri utenti: chmod 700 "${dataDir}"`)
  const config = join(dataDir, CONFIG_FILE_NAME)
  if (open(config)) warnings.push(`${CONFIG_FILE_NAME} è leggibile da altri utenti: chmod 600 "${config}"`)
  return warnings
}

/**
 * Environment of the production server: the configuration file, overridden
 * by variables explicitly set for this run, and the data directory decided by
 * the tooling.
 */
export function serverEnvironment(processEnv: Record<string, string | undefined>, dataDir: string, release: boolean): Record<string, string> {
  if (release && processEnv.SCATTAFRASE_DB !== undefined) throw new OperatorConfigError('SCATTAFRASE_DB non è ammesso in un\'installazione di release: il database sta nella directory dati.')
  const env: Record<string, string> = { ...readConfigFile(dataDir) }
  for (const [key, value] of Object.entries(processEnv)) if (value !== undefined) env[key] = value
  env.SCATTAFRASE_DATA_DIR = dataDir
  env.NODE_ENV = 'production'
  return env
}

export function serverPort(env: Record<string, string | undefined>): number {
  const raw = env.NITRO_PORT ?? env.PORT
  const port = raw === undefined ? DEFAULT_PORT : Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new OperatorConfigError(`Porta non valida: ${raw}`)
  return port
}

/** Where players and the Host reach this server (LAN IPv4 first, then this machine). */
export function lanAddresses(interfaces: NetworkInterfaces, port: number): { host: string; board: string; join: string; editor: string; lan: boolean } {
  const ip = lanIPv4Candidates(interfaces)[0]
  const base = `http://${ip ?? 'localhost'}:${port}`
  return { host: `${base}/host`, board: `${base}/board`, join: `${base}/join`, editor: `http://localhost:${port}/contenuti`, lan: ip !== undefined }
}

/** Sources a production build depends on (T01: rebuild when `.output` is older). */
const BUILD_INPUTS = ['app', 'server', 'shared', 'modules', 'database', 'nuxt.config.ts', 'package.json', 'package-lock.json']

function newestMtime(path: string): number {
  if (!existsSync(path)) return 0
  const stat = statSync(path)
  if (!stat.isDirectory()) return stat.mtimeMs
  let newest = stat.mtimeMs
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    newest = Math.max(newest, newestMtime(join(path, entry.name)))
  }
  return newest
}

export const BUILD_STAMP = join('.output', 'scattafrase-build.json')

function releaseIdentity(appDir: string): string | null {
  try {
    const info = JSON.parse(readFileSync(join(appDir, RELEASE_FILE), 'utf8')) as { appVersion?: unknown; commit?: unknown }
    return `${String(info.appVersion)}@${String(info.commit)}`
  } catch {
    return null
  }
}

/** Records which release the build in `.output` belongs to (release installations). */
export function writeBuildStamp(appDir: string): void {
  const release = releaseIdentity(appDir)
  if (release) writeFileSync(join(appDir, BUILD_STAMP), `${JSON.stringify({ release })}\n`)
}

/**
 * Release installation: the build must carry the stamp of this release (a new
 * release extracted over an old folder keeps file times, so they prove
 * nothing). Development checkout: `.output` older than the sources is stale.
 */
export function buildState(appDir: string): 'missing' | 'stale' | 'current' {
  const marker = join(appDir, '.output', 'nitro.json')
  if (!existsSync(marker) || !existsSync(join(appDir, '.output', 'server', 'index.mjs'))) return 'missing'
  if (isReleaseInstall(appDir)) {
    try {
      return (JSON.parse(readFileSync(join(appDir, BUILD_STAMP), 'utf8')) as { release?: unknown }).release === releaseIdentity(appDir) ? 'current' : 'stale'
    } catch {
      return 'stale'
    }
  }
  const built = statSync(marker).mtimeMs
  return BUILD_INPUTS.some((input) => newestMtime(join(appDir, input)) > built) ? 'stale' : 'current'
}

/** Characters systemd and the shell both take literally in a path (no quoting games). */
const UNIT_PATH = /^\/[A-Za-z0-9._@+/-]*$/
const UNIT_USER = /^[a-z_][a-z0-9_-]{0,31}$/

/**
 * The optional systemd service. Printed for the operator, never
 * installed, enabled or started by the tooling. No secrets: they stay in
 * `config.env`, loaded through `EnvironmentFile=`.
 */
export function renderSystemdUnit(input: { user: string; appDir: string; dataDir: string; nodePath: string; version: string }): string {
  if (!UNIT_USER.test(input.user) || input.user === 'root') throw new OperatorConfigError('Utente del servizio non valido: serve un utente non privilegiato (non root).')
  for (const [label, path] of [['applicazione', input.appDir], ['directory dati', input.dataDir], ['node', input.nodePath]] as const) {
    if (!UNIT_PATH.test(path) || path.split('/').includes('..')) throw new OperatorConfigError(`Percorso ${label} non adatto a un'unità systemd (solo lettere, cifre e . _ - @ + /): ${path}`)
  }
  return [
    '# ScattaFrase: servizio systemd opzionale.',
    `# Generato per la versione ${input.version}. Non contiene segreti: sono in ${input.dataDir}/${CONFIG_FILE_NAME}.`,
    '[Unit]',
    'Description=ScattaFrase (server di gioco in LAN)',
    'After=network-online.target',
    'Wants=network-online.target',
    // A server that keeps failing (for example a migration error) stops after 5 attempts instead of looping.
    'StartLimitIntervalSec=600',
    'StartLimitBurst=5',
    '',
    '[Service]',
    'Type=simple',
    `User=${input.user}`,
    `WorkingDirectory=${input.appDir}`,
    `EnvironmentFile=${input.dataDir}/${CONFIG_FILE_NAME}`,
    `Environment=SCATTAFRASE_DATA_DIR=${input.dataDir}`,
    'Environment=NODE_ENV=production',
    `ExecStart=${input.nodePath} ${input.appDir}/.output/server/index.mjs`,
    'Restart=on-failure',
    'RestartSec=5',
    'KillSignal=SIGTERM',
    'TimeoutStopSec=20',
    'NoNewPrivileges=yes',
    'PrivateTmp=yes',
    'ProtectSystem=strict',
    'ProtectHome=read-only',
    `ReadWritePaths=${input.dataDir}`,
    'ProtectKernelTunables=yes',
    'ProtectKernelModules=yes',
    'ProtectControlGroups=yes',
    'RestrictSUIDSGID=yes',
    'LockPersonality=yes',
    'UMask=0077',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    ''
  ].join('\n')
}
