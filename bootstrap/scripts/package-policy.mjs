// Package-manager policy checks shared by verify-env.mjs and unit tests.
// Pure functions over parsed package.json / package-lock.json / .npmrc text:
// no dependencies, safe to run before `npm ci`.

const ROOT_FIELDS = ['name', 'version', 'engines', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall']

/** Stable JSON for comparisons (sorted keys). */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/**
 * Differences between package.json and the lockfile root entry
 * (`packages[""]`), e.g. toolchain `engines` changed without regenerating the lock.
 * @returns {string[]}
 */
export function findLockfileRootDrift(pkg, lock) {
  const root = lock?.packages?.['']
  if (!root) return ['package-lock.json has no root package entry (packages[""])']
  const drift = []
  for (const field of ROOT_FIELDS) {
    const expected = pkg[field]
    const actual = root[field]
    const empty = (value) => value === undefined || (typeof value === 'object' && value !== null && Object.keys(value).length === 0)
    if (empty(expected) && empty(actual)) continue
    if (canonical(expected) !== canonical(actual)) drift.push(`${field}: package.json ${canonical(expected)} != package-lock.json ${canonical(actual)}`)
  }
  const expectsInstallScript = INSTALL_SCRIPTS.some((name) => typeof pkg.scripts?.[name] === 'string')
  if (expectsInstallScript !== Boolean(root.hasInstallScript)) {
    drift.push(`hasInstallScript: package.json implies ${expectsInstallScript} != package-lock.json ${Boolean(root.hasInstallScript)}`)
  }
  return drift
}

/**
 * Reads `key=value` lines from .npmrc text (comments ignored).
 * @param {string | undefined} text
 * @returns {Record<string, string>}
 */
export function parseNpmrc(text) {
  /** @type {Record<string, string>} */
  const values = {}
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const index = line.indexOf('=')
    if (index > 0) values[line.slice(0, index).trim()] = line.slice(index + 1).trim()
  }
  return values
}

/**
 * Install-script policy gaps: strict mode must be enabled for the repository
 * and every locked package that declares install scripts must have an explicit
 * allowScripts decision (name or name@version). Entries must refer to locked packages.
 * @returns {string[]}
 */
export function findInstallScriptPolicyGaps(pkg, lock, npmrcText) {
  const gaps = []
  if (parseNpmrc(npmrcText)['strict-allow-scripts'] !== 'true') {
    gaps.push('.npmrc must set strict-allow-scripts=true (unreviewed dependency install scripts must fail the install)')
  }
  const policy = pkg.allowScripts ?? {}
  const decided = (name, version) => Object.hasOwn(policy, name) || Object.hasOwn(policy, `${name}@${version}`)
  const locked = new Map()
  for (const [path, entry] of Object.entries(lock?.packages ?? {})) {
    if (path === '') continue
    const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (!locked.has(name)) locked.set(name, new Set())
    locked.get(name).add(entry.version)
    if (entry.hasInstallScript && !decided(name, entry.version)) {
      gaps.push(`${name}@${entry.version} declares install scripts but has no allowScripts decision`)
    }
  }
  for (const [key, value] of Object.entries(policy)) {
    if (typeof value !== 'boolean') gaps.push(`allowScripts["${key}"] must be true or false`)
    const match = /^(@?[^@]+)(?:@(.+))?$/.exec(key)
    const name = match?.[1]
    const version = match?.[2]
    if (!name || !locked.has(name) || (version && !locked.get(name).has(version))) {
      gaps.push(`allowScripts["${key}"] does not match any package in package-lock.json`)
    }
  }
  return gaps
}

/** Operating systems and CPU architectures with a prebuilt better-sqlite3 binary. */
export const SUPPORTED_PLATFORMS = { darwin: ['x64', 'arm64'], linux: ['x64', 'arm64'], win32: ['x64', 'arm64'] }

/**
 * Why this machine cannot run Caccia alla Frase, or null. 32-bit systems (Raspberry
 * Pi OS 32 bit, armv7) are refused up front: install scripts stay denied, so
 * the native module is never compiled from source as a fallback.
 * @returns {string | null}
 */
export function unsupportedPlatform(platform, arch) {
  const arches = SUPPORTED_PLATFORMS[platform]
  if (!arches) return `sistema operativo non supportato (${platform}): servono macOS, Linux o Windows`
  if (!arches.includes(arch)) {
    return `architettura non supportata (${platform} ${arch}): servono sistemi a 64 bit x64 o arm64; Raspberry Pi OS 32 bit e armv7 non sono supportati`
  }
  return null
}

/** Node.js line required by Nuxt 4.6 and the package engines. */
export const REQUIRED_NODE = { major: 24, minMinor: 15 }

/**
 * Why this Node.js cannot run Caccia alla Frase, or null. Plain JavaScript on
 * purpose: the CLI entry calls it before loading any TypeScript module, so
 * older Node.js versions get this message instead of a stack trace.
 * @returns {string | null}
 */
export function unsupportedNode(version) {
  const [major, minor] = String(version).replace(/^v/, '').split('.').map(Number)
  if (major !== REQUIRED_NODE.major || minor < REQUIRED_NODE.minMinor) {
    return `Node.js ${REQUIRED_NODE.major} LTS (>= ${REQUIRED_NODE.major}.${REQUIRED_NODE.minMinor}.0) richiesto. Rilevato: v${String(version).replace(/^v/, '')}`
  }
  return null
}

/**
 * The dependency install-script policy works only if this npm knows and
 * applies `strict-allow-scripts` (output of `npm config ls -l --json` in the
 * project): an npm that ignored it would run install scripts, including a
 * source build of better-sqlite3.
 * @returns {string | null}
 */
export function npmPolicyProblem(config) {
  if (!config || typeof config !== 'object' || !Object.hasOwn(config, 'strict-allow-scripts')) {
    return 'questa versione di npm non supporta strict-allow-scripts: aggiornare npm (npm install -g npm@11)'
  }
  if (config['strict-allow-scripts'] !== true) return 'strict-allow-scripts non attivo per il progetto (.npmrc)'
  return null
}
