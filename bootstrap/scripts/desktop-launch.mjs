// Pure decision logic of the desktop supervisor (desktop-cli.mjs): data directory,
// port choice, error classification, sanitised diagnostics. Node.js builtins only
// and no side effects, so it is unit tested (tests/unit/desktop-launch.test.ts).
//
// Desktop runtime contract (shared by the macOS launcher and the future Windows
// and Linux launchers; see docs/DESKTOP.md). The supervisor is started by the
// launcher with the embedded Node.js, speaks JSON lines on stdout and stops the
// server in order when it gets SIGTERM or its stdin closes:
//
//   desktop-cli.mjs serve [--data-dir DIR] [--port N]
//     {"event":"phase","phase":"prepare|migrate|start"}
//     {"event":"ready","adopted":false,"pid":…,"port":…,"urls":{…},"localNet":{…},"dataDir":"…","version":"…"}
//     {"event":"game","resumable":bool,"playing":bool}
//     {"event":"network","localNet":{"available":bool,"ip":"…"},"urls":{…}}
//     {"event":"warning","code":"port-moved","from":3000,"to":3001}
//     {"event":"error","code":"data-newer|…","detail":"…"}
//     {"event":"stopped","code":0}
//   desktop-cli.mjs detect-source | import-source --from DIR | status | diagnostics
import { createHash } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'

/** Folder name of the desktop data directory under the user's application data. It is deliberately not the folder of the source distribution. */
export const DESKTOP_DATA_FOLDER = 'ScattaFrase Desktop'
/** Linux follows the XDG naming habit (lower case, no space); still distinct from the source distribution's `scattafrase`. */
export const DESKTOP_DATA_FOLDER_LINUX = 'scattafrase-desktop'
export const DESKTOP_PORT_FIRST = 3000
export const DESKTOP_PORT_ATTEMPTS = 100

const absoluteEnv = (value, platform) => {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  return platform === 'win32' ? (/^[A-Za-z]:[\\/]/.test(text) ? text : null) : text.startsWith('/') ? text : null
}

/**
 * Where the desktop application keeps its data when the user has not chosen a folder. SCATTAFRASE_DATA_DIR (absolute) wins.
 * macOS: ~/Library/Application Support/ScattaFrase Desktop. Windows: %LOCALAPPDATA%\ScattaFrase Desktop (this machine only:
 * a SQLite database does not belong in a roaming profile). Linux: $XDG_DATA_HOME/scattafrase-desktop (~/.local/share).
 */
export function desktopDataDir({ platform, env, home }) {
  const fromEnv = env.SCATTAFRASE_DATA_DIR?.trim()
  if (fromEnv) return fromEnv
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', DESKTOP_DATA_FOLDER)
  if (platform === 'win32') return join(absoluteEnv(env.LOCALAPPDATA, platform) ?? join(home, 'AppData', 'Local'), DESKTOP_DATA_FOLDER)
  return join(absoluteEnv(env.XDG_DATA_HOME, platform) ?? join(home, '.local', 'share'), DESKTOP_DATA_FOLDER_LINUX)
}

/** Data folder of the source distribution (read only, never written by the desktop application). */
export function sourceDataDir({ platform, env, home }) {
  const root =
    platform === 'darwin' ? join(home, 'Library', 'Application Support') : platform === 'win32' ? env.APPDATA || join(home, 'AppData', 'Roaming') : env.XDG_DATA_HOME || join(home, '.local', 'share')
  return join(root, 'scattafrase')
}

export const sourceDataDirs = (host) => [sourceDataDir(host)]

/**
 * @param {number} preferred
 * @param {(port: number) => Promise<boolean>} isFree
 * @param {number} [attempts]
 * @returns {Promise<number | null>}
 */
export async function choosePort(preferred, isFree, attempts = DESKTOP_PORT_ATTEMPTS) {
  for (let offset = 0; offset < attempts; offset += 1) {
    const port = preferred + offset
    if (port > 65_535) return null
    if (await isFree(port)) return port
  }
  return null
}

/** True when a running server answering on a data directory's lock is this application's own kind of server (same version, healthy). */
/**
 * @param {{ lock?: { state: string, info?: object | null } | null, health?: { status: number, body?: any } | null, version: string, schemaVersion?: number }} input
 */
export function compatibleInstance({ lock, health, version, schemaVersion }) {
  if (lock?.state !== 'active' || !lock.info) return false
  if (health?.status !== 200 || health.body?.ok !== true) return false
  if (health.body.version !== version) return false
  return schemaVersion === undefined || health.body.schemaVersion === schemaVersion
}

const SECRET_ASSIGNMENT = /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|KEY)[A-Z0-9_]*)\s*[=:]\s*\S+/gi
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g

/** Text that is safe to show or copy: personal paths shortened, secrets and long tokens hidden, stack frames dropped. */
/**
 * @param {unknown} text
 * @param {{ home?: string, max?: number }} [options]
 */
export function sanitizeDetail(text, { home, max = 600 } = {}) {
  let value = String(text ?? '')
  value = value
    .split('\n')
    .filter((line) => !/^\s+at\s/.test(line))
    .join('\n')
  if (home) value = value.split(home).join('~')
  value = value.replace(/\/Users\/[^/\s"']+/g, '~').replace(/\/home\/[^/\s"']+/g, '~').replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, '~')
  value = value.replace(SECRET_ASSIGNMENT, '$1=***').replace(LONG_TOKEN, '***')
  value = value.replace(/\s+\n/g, '\n').trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/**
 * Stable error codes the launcher localises. `error` is whatever was thrown: only its name, code and message are read.
 */
/** @param {unknown} error */
export function classifyError(error) {
  const name = error?.name ?? ''
  const code = error?.code ?? ''
  // The original reason is often in the cause (a DatabaseError wraps the SQLite message).
  const causes = []
  for (let cause = error?.cause, depth = 0; cause && depth < 4; cause = cause.cause, depth += 1) causes.push(String(cause.message ?? cause))
  const message = [String(error?.message ?? error ?? ''), ...causes].join(' | ')
  if (name === 'RestoreInProgressError') return 'restore-in-progress'
  if (name === 'ServerLockError') return 'in-use'
  if (name === 'DataRootError') return /non è una directory|assoluto|non ammessi|fuori dalla cartella/.test(message) ? 'data-dir-invalid' : 'data-dir-not-dedicated'
  if (name === 'OperatorConfigError') return 'config-invalid'
  if (name === 'DataBackupError') {
    if (/sta usando questa directory|è occupata/.test(message)) return 'in-use'
    if (/più recente/.test(message)) return 'backup-newer'
    if (/could not be fully rolled back/.test(message)) return 'restore-incomplete'
    if (/rolled back/.test(message)) return 'restore-rolled-back'
    if (/non sono contenuti di ScattaFrase/.test(message)) return 'restore-unmanaged'
    if (/ENOSPC|No space/.test(message)) return 'disk-full'
    if (/non trovato|File di controllo|Checksum|danneggiato|non sicuro|Manifest|non corrisponde|non valido|Percorso inatteso|troppo grande|integrità|non è compatibile/i.test(message)) return 'backup-invalid'
    return 'backup-failed'
  }
  if (name === 'PreMigrationBackupError') return /ENOSPC/.test(message) ? 'disk-full' : 'backup-failed'
  if (code === 'ENOSPC' || /ENOSPC|No space left/i.test(message)) return 'disk-full'
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || /EACCES|EPERM|EROFS/.test(message)) return 'data-dir-unwritable'
  if (name === 'MigrationError') {
    if (/newer database|does not know/.test(message)) return 'data-newer'
    if (/modified after being applied|history has a gap/.test(message)) return 'data-incompatible'
    return 'migration-failed'
  }
  if (/not a database|malformed|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(message)) return 'db-corrupt'
  if (name === 'DatabaseError' || /SQLITE_/.test(message)) return 'db-unavailable'
  if (code === 'ENOENT') return 'missing-files'
  return 'unknown'
}

/** Whether games exist that the Host can still open (in the lobby or being played) and whether one is being played. */
/** @param {Array<{ status: string, ended_at?: string | null }>} rows */
export function gameState(rows) {
  let resumable = false
  let playing = false
  for (const row of rows) {
    if (row.ended_at) continue
    if (row.status === 'playing') {
      playing = true
      resumable = true
    } else if (row.status === 'lobby') resumable = true
  }
  return { resumable, playing }
}

/** One line per fact the user can read to a helper: no secrets, no personal paths. */
/**
 * @param {{ version: string, platform: string, arch: string, node: string, dataDir: string, state: string, port?: number, schema?: number, localNet: boolean, lastError?: string, log?: string[] }} snapshot
 * @param {{ home?: string }} [options]
 */
export function diagnosticsText(snapshot, { home } = {}) {
  const lines = [
    `ScattaFrase ${snapshot.version}`,
    `Sistema: ${snapshot.platform} ${snapshot.arch}, Node.js ${snapshot.node}`,
    `Cartella dati: ${snapshot.dataDir}`,
    `Server: ${snapshot.state}`,
    snapshot.port ? `Porta: ${snapshot.port}` : null,
    snapshot.schema !== undefined ? `Schema del database: ${snapshot.schema}` : null,
    `Rete locale: ${snapshot.localNet ? 'disponibile' : 'non rilevata'}`,
    snapshot.lastError ? `Ultimo errore: ${snapshot.lastError}` : null,
    snapshot.log?.length ? `Ultime righe del registro:\n${snapshot.log.join('\n')}` : null
  ].filter(Boolean)
  return sanitizeDetail(lines.join('\n'), { home, max: 8000 }) + '\n'
}

// ---------------------------------------------------------------------------------------------------------------
// Local network selection (what addresses the launcher and its QR codes advertise). Pure: interfaces, the macOS
// hardware-port table and the default route are injected, so every case is tested with fixtures.

// Names (macOS, Linux and Windows connection names) that are never a household network a phone can reach.
const VPN_NAME = /^(utun|ipsec|ppp|tun|tap|wg|zt|tailscale|nordlynx|proton|mullvad|openvpn|wireguard|zerotier|nordvpn|expressvpn|cisco anyconnect|forticlient|globalprotect|pangp|surfshark)/i
const VPN_LABEL = /\b(vpn|tap-windows|wintun|wireguard|tailscale|zerotier|openvpn)\b/i
const VIRTUAL_NAME = /^(bridge|vmenet|vnic|vmnet|docker|veth|vboxnet|anpi|awdl|llw|gif|stf|ap\d|p2p|XHC|lo\d*$|br-|virbr|lxcbr|lxdbr|cni|flannel|podman|vethernet|virtualbox|vmware|hyper-v|loopback|bluetooth|local area connection\*|connessione alla rete locale\*|teredo|isatap|6to4|npcap|wsl)/i
const AUTO_KINDS = new Set(['wifi', 'ethernet', 'generic', 'other'])

/**
 * `networksetup -listallhardwareports` → { en0: 'Wi-Fi', … }.
 * @param {unknown} text
 * @returns {Record<string, string>}
 */
export function parseHardwarePorts(text) {
  /** @type {Record<string, string>} */
  const result = {}
  for (const block of String(text ?? '').split(/\n\s*\n/)) {
    const port = /Hardware Port:\s*(.+)/.exec(block)?.[1]?.trim()
    const device = /Device:\s*(\S+)/.exec(block)?.[1]
    if (port && device) result[device] = port
  }
  return result
}

/** `route -n get default` → 'en0' (or null). */
export function parseDefaultInterface(text) {
  return /interface:\s*(\S+)/.exec(String(text ?? ''))?.[1] ?? null
}

function kindOf(name, address, port) {
  const label = String(port ?? '')
  if (VPN_NAME.test(name) || VPN_LABEL.test(label)) return 'vpn'
  if (VIRTUAL_NAME.test(name) || /^virtual$/i.test(label)) return 'virtual'
  if (/thunderbolt bridge|bluetooth pan|iphone|ipad/i.test(label)) return /bluetooth|bridge/i.test(label) ? 'virtual' : 'other'
  if (/wi-?fi|airport|wlan|wireless/i.test(label)) return 'wifi'
  if (/ethernet|lan\b/i.test(label)) return 'ethernet'
  // A carrier-grade NAT address (100.64/10) on an unknown adapter is almost always an overlay network.
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address)) return 'vpn'
  // Linux predictable names (wlp2s0, enp3s0, eno1, eth0) and Windows connection names ("Wi-Fi", "Ethernet 2").
  if (/^(wl|wlan|ath\d|ra\d)/i.test(name) || /^(wi-?fi|wlan|wireless)/i.test(name)) return 'wifi'
  if (/^(eth\d|eno|ens|enp|enx)/i.test(name) || /^ethernet/i.test(name)) return 'ethernet'
  return /^en\d/i.test(name) ? 'generic' : 'other'
}

/**
 * Linux: /sys/class/net/<name> facts → the same label table macOS gets from networksetup. `wireless` (or `phy80211`)
 * means Wi-Fi; a `device` link means a physical adapter (Ethernet); neither means a virtual one (bridge, veth, tun).
 * @param {Record<string, { wireless?: boolean, device?: boolean, tun?: boolean }>} facts
 * @returns {Record<string, string>}
 */
export function linuxHardwareLabels(facts) {
  /** @type {Record<string, string>} */
  const result = {}
  for (const [name, fact] of Object.entries(facts ?? {})) {
    if (fact?.tun) result[name] = 'VPN'
    else if (fact?.wireless) result[name] = 'Wi-Fi'
    else if (fact?.device) result[name] = 'Ethernet'
    else result[name] = 'Virtual'
  }
  return result
}

/** Linux /proc/net/route → the interface of the default route with the lowest metric (or null). */
export function parseLinuxDefaultRoute(text) {
  let best = null
  for (const line of String(text ?? '').split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 8) continue
    const [iface, destination, , flags, , , metric, mask] = fields
    if (destination !== '00000000' || mask !== '00000000' || (Number.parseInt(flags, 16) & 1) !== 1) continue
    const value = Number(metric)
    if (!best || value < best.metric) best = { iface, metric: value }
  }
  return best?.iface ?? null
}

/**
 * Windows `route print -4 0.0.0.0` → the local address of the default route with the lowest metric (Windows names the
 * interface by its address there). The caller maps the address back to the connection name.
 */
export function parseWindowsDefaultRoute(text) {
  let best = null
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d+)\s*$/.exec(line)
    if (!match) continue
    const metric = Number(match[3])
    if (!best || metric < best.metric) best = { address: match[2], metric }
  }
  return best?.address ?? null
}

/** @typedef {{ name: string, address: string, kind: string, port: string | null, isDefault: boolean, autoEligible: boolean, score: number }} Candidate */

const privateRank = (address) => (/^192\.168\./.test(address) ? 30 : /^10\./.test(address) ? 25 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 20 : 0)

/**
 * IPv4 addresses a phone could use, with a kind and a score. Loopback and link-local addresses are dropped.
 * @param {{ interfaces: Record<string, Array<{ family: string, internal?: boolean, address: string }> | undefined>, hardwarePorts?: Record<string, string>, defaultInterface?: string | null }} input
 * @returns {Candidate[]}
 */
export function classifyInterfaces({ interfaces, hardwarePorts = {}, defaultInterface = null }) {
  /** @type {Candidate[]} */
  const found = []
  for (const [name, entries] of Object.entries(interfaces ?? {})) {
    for (const entry of entries ?? []) {
      const { family, internal } = entry
      if (family !== 'IPv4' || internal) continue
      if (entry.address.startsWith('169.254.') || entry.address.startsWith('127.')) continue
      const kind = kindOf(name, entry.address, hardwarePorts[name])
      const isDefault = name === defaultInterface
      const base = { wifi: 100, ethernet: 100, generic: 90, other: 40, virtual: 10, vpn: 5 }[kind]
      found.push({ name, address: entry.address, kind, port: hardwarePorts[name] ?? null, isDefault, autoEligible: AUTO_KINDS.has(kind), score: base + (isDefault ? 20 : 0) + privateRank(entry.address) })
    }
  }
  return found.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.address.localeCompare(b.address))
}

/**
 * Picks the advertised address. `preference` is an interface name or 'auto'. A manual choice that has vanished falls back
 * to automatic and says so. Virtual and VPN adapters are never chosen automatically (a phone cannot reach them).
 * @param {Candidate[]} candidates
 * @param {string} [preference]
 * @returns {{ selected: Candidate | null, mode: 'auto' | 'manual' | 'none', preferenceMissing: boolean }}
 */
export function chooseInterface(candidates, preference = 'auto') {
  if (preference && preference !== 'auto') {
    const manual = candidates.find((candidate) => candidate.name === preference)
    if (manual) return { selected: manual, mode: 'manual', preferenceMissing: false }
  }
  const best = candidates.find((candidate) => candidate.autoEligible) ?? null
  return { selected: best, mode: best ? 'auto' : 'none', preferenceMissing: Boolean(preference && preference !== 'auto') }
}

/**
 * Only a valid interface name or 'auto' is ever stored (the file is read by the server on every request). Unix names are
 * short identifiers; Windows connection names are localised words with spaces, digits and parentheses ("Ethernet 2",
 * "Connessione alla rete locale (LAN)"). Control characters, path separators, quotes and shell metacharacters are refused.
 */
export function sanitizePreference(value) {
  if (typeof value !== 'string' || value !== value.trim()) return 'auto'
  return /^(auto|[\p{L}\p{N}][\p{L}\p{N} ._()#*+-]{0,63})$/u.test(value) ? value : 'auto'
}

/** Public entry points for the launcher: the join and host pages on the chosen address; the editor stays on this Mac. */
export function networkUrls({ address, port }) {
  const base = `http://${address}:${port}`
  return { join: `${base}/join`, board: `${base}/board`, host: `${base}/host`, editor: `http://localhost:${port}/contenuti` }
}

/** Environment names that only test and QA runs may set: they never reach the server of a packaged (release) install. */
export const QA_ONLY_ENV = /^(SCATTAFRASE_RATE_LIMIT_SCALE|SCATTAFRASE_TEST_[A-Z0-9_]+|SCATTAFRASE_QA_[A-Z0-9_]+|SCATTAFRASE_SCRIPT[A-Z0-9_]*|SCATTAFRASE_SELFTEST[A-Z0-9_]*|SCATTAFRASE_ALERT_[A-Z0-9_]+|SCATTAFRASE_OPEN_LOG|SCATTAFRASE_CHOOSE_FILE|E2E_[A-Z0-9_]+)$/

/**
 * The environment of the server child. A packaged install drops every QA-only name, so a variable left in a user's
 * session (or copied from a test recipe) can never loosen the production rate limits or inject fake interfaces.
 * @param {Record<string, string>} env
 * @param {{ release: boolean }} options
 */
export function serverChildEnvironment(env, { release }) {
  if (!release) return { ...env }
  return Object.fromEntries(Object.entries(env).filter(([name]) => !QA_ONLY_ENV.test(name)))
}

// ---------------------------------------------------------------------------------------------------------------
// Windows/Linux app host (desktop-app.mjs): pure helpers.

/** Per-user folder for the instance file: never a shared /tmp on Linux. */
export function runtimeFolder({ platform, env, home: userHome, temp }) {
  if (platform === 'linux') {
    const run = env.XDG_RUNTIME_DIR
    if (run && isAbsolute(run)) return join(run, 'scattafrase-desktop')
    return join(env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(userHome, '.cache'), 'scattafrase-desktop')
  }
  // Windows %TEMP% and macOS $TMPDIR are per user.
  return join(temp, 'scattafrase-desktop')
}

export const instanceId = (dataDir) => createHash('sha256').update(resolve(dataDir)).digest('hex').slice(0, 16)

/** Request checks of the control panel. Returns null when allowed, otherwise the HTTP status to answer. */
export const PANEL_MARKER = 'x-scattafrase-panel'

export function panelGuard({ method, host, origin, contentType, path, port, hasSession, marker = '1' }) {
  if (host !== `127.0.0.1:${port}`) return 421
  // Every API call carries a custom header: a page on another local port (the cookie ignores ports) cannot add it
  // without a CORS preflight, which this server never grants.
  if (path.startsWith('/api/') && marker !== '1') return 403
  const statePath = !['GET', 'HEAD'].includes(method)
  if (statePath) {
    if (origin !== `http://127.0.0.1:${port}`) return 403
    const type = String(contentType ?? '').split(';')[0].trim().toLowerCase()
    if (path === '/api/backups/upload' ? type !== 'application/octet-stream' : type !== 'application/json') return 415
  }
  const open = (method === 'GET' && ['/', '/panel.js', '/panel.css', '/icon.svg'].includes(path)) || (method === 'POST' && path === '/api/session')
  if (!open && !hasSession) return 401
  return null
}

/** The `.desktop` entry that puts ScattaFrase in the applications menu (Linux, optional, no root). */
export function desktopEntry({ launcher, icon, name = 'ScattaFrase' }) {
  // Desktop Entry spec: no control characters in a value; an Exec argument in double quotes escapes " ` $ \ with a
  // backslash, then the whole value is a string (\ doubled again) in which a literal % is written %%.
  for (const value of [launcher, icon, name]) if (/[\u0000-\u001f\u007f]/.test(String(value))) throw new Error('control character in a desktop entry value')
  const quoted = `"${String(launcher).replace(/(["`$\\])/g, '\\$1')}"`
  const exec = quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
  const plain = (value) => String(value).replace(/\\/g, '\\\\')
  return ['[Desktop Entry]', 'Type=Application', `Name=${plain(name)}`, 'Comment=Gioco di parole per la famiglia (rete locale)', `Exec=${exec}`, `Icon=${plain(icon)}`, 'Terminal=false', 'Categories=Game;', 'StartupNotify=true', ''].join('\n')
}

