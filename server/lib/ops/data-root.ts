import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * Production data root: the directory that owns every
 * persistent artifact of an installation (SQLite database with WAL/SHM,
 * content JSON, editor metadata and backups, data backups, configuration
 * with the secrets). It lives outside the replaceable application folder, so
 * replacing or upgrading the application never touches user data.
 *
 * One mechanism: `SPINPHRASE_DATA_DIR` (set by the release scripts from
 * `--data-dir` or the per-OS default below). Development checkouts keep
 * `./data` (no release script involved).
 */

export const CONFIG_FILE_NAME = 'config.env'

/** Safe default per operating system (user-owned, outside any application folder). */
export function defaultDataRoot(platform: NodeJS.Platform = process.platform, env: Record<string, string | undefined> = process.env, home = homedir()): string {
  if (platform === 'win32') return join(env.APPDATA && isAbsolute(env.APPDATA) ? env.APPDATA : join(home, 'AppData', 'Roaming'), 'spinphrase')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'spinphrase')
  const xdg = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(home, '.local', 'share')
  return join(xdg, 'spinphrase')
}

export class DataRootError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DataRootError'
  }
}

function inside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** Real path of `path`, or of its deepest existing ancestor joined with the missing rest. */
function realOrPlanned(path: string): string {
  let existing = path
  const missing: string[] = []
  while (!existsSync(existing)) {
    const parent = dirname(existing)
    if (parent === existing) break
    missing.unshift(existing.slice(parent.length + 1))
    existing = parent
  }
  return join(realpathSync(existing), ...missing)
}

/**
 * Validates a production data root: absolute, without control characters,
 * not a file, never inside (nor equal to, nor a parent of) the application
 * folder, also after resolving symbolic links. Returns the absolute path.
 */
export function validateDataRoot(candidate: string, appDir: string): string {
  if (typeof candidate !== 'string' || candidate.trim() === '') throw new DataRootError('Directory dati non indicata.')
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(candidate)) throw new DataRootError('Il percorso della directory dati contiene caratteri non ammessi.')
  if (!isAbsolute(candidate)) throw new DataRootError('La directory dati deve essere un percorso assoluto.')
  const root = resolve(candidate)
  if (existsSync(root) && !statSync(root).isDirectory()) throw new DataRootError('Il percorso della directory dati esiste ma non è una directory.')
  const app = realpathSync(resolve(appDir))
  const real = realOrPlanned(root)
  if (inside(app, real) || inside(real, app)) {
    throw new DataRootError("La directory dati deve stare fuori dalla cartella dell'applicazione (un aggiornamento la sostituirebbe).")
  }
  return root
}

/** Creates the data root (and parents) with owner-only permissions; an existing directory keeps its own. */
export function ensureDataRoot(root: string): void {
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    try {
      chmodSync(root, 0o700)
    } catch {
      // Not supported on this platform (e.g. Windows ACLs): the default ACL applies.
    }
  } else if (lstatSync(root).isSymbolicLink() && !statSync(root).isDirectory()) {
    throw new DataRootError('Il percorso della directory dati non è una directory.')
  }
}

/** Entries only a Caccia alla Frase data directory has (including the file names of earlier versions; generic names such as `games/` or `backups/` alone are not enough). */
const SPINPHRASE_ENTRIES = ['config.env', 'spinphrase.sqlite', 'spinphrase.sqlite-wal', 'wheel-game.sqlite', 'wheel-game.sqlite-wal', '.editor', '.server.lock', '.restore-in-progress', join('backups', 'data')]
const OS_METADATA = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.localized'])

/**
 * A release installation adopts only an empty folder or one that already
 * holds Caccia alla Frase data: never a general-purpose folder (a restore replaces
 * whole `phrases/`, `wheels/`, `games/`, `presets/` folders).
 */
export function checkDedicatedDataRoot(root: string): void {
  if (!existsSync(root)) return
  const names = readdirSync(root).filter((name) => !OS_METADATA.has(name))
  if (names.length === 0 || SPINPHRASE_ENTRIES.some((entry) => existsSync(join(root, entry)))) return
  throw new DataRootError(`La cartella ${root} non è vuota e non contiene dati di Caccia alla Frase: scegliere una cartella vuota o dedicata (per esempio una sottocartella "spinphrase").`)
}
