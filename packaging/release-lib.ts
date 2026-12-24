import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createTarGz, readTarGz, TarError, type TarEntry } from '../server/lib/ops/tar.ts'

/**
 * Source release package.
 *
 * The package is built from the tracked files of a clean commit (`git
 * archive`, so `.gitattributes` line endings apply), restricted to the
 * deliberate allowlist in `packaging/release-manifest.json`, re-emitted as a
 * deterministic `.tar.gz` (sorted paths, commit timestamp, normalised modes,
 * no owner names) under `scattafrase-<version>/`, with a generated
 * `RELEASE.json` (version, commit, SHA-256 of every file). A safety scan fails
 * closed on secrets, databases, user data, backups, private/local tooling files,
 * absolute local paths, OS metadata, build output and caches.
 */

export const RELEASE_INFO_FILE = 'RELEASE.json'

const ManifestSchema = z.strictObject({
  format: z.literal('scattafrase-release-manifest'),
  version: z.literal(1),
  description: z.string(),
  include: z.array(z.string().min(1)).min(1),
  exclude: z.array(z.string().min(1)),
  required: z.array(z.string().min(1))
})

export type ReleaseManifest = z.infer<typeof ManifestSchema>

export class ReleaseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReleaseError'
  }
}

export function parseReleaseManifest(value: unknown): ReleaseManifest {
  const parsed = ManifestSchema.safeParse(value)
  if (!parsed.success) throw new ReleaseError(`Invalid release manifest: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  return parsed.data
}

const matches = (path: string, rule: string) => (rule.endsWith('/') ? path.startsWith(rule) : path === rule)

/** Tracked paths selected by the manifest (include, then exclude); every required path must be selected. */
export function selectReleasePaths(paths: readonly string[], manifest: ReleaseManifest): string[] {
  const selected = paths.filter((path) => manifest.include.some((rule) => matches(path, rule)) && !manifest.exclude.some((rule) => matches(path, rule))).sort()
  const missing = manifest.required.filter((path) => !selected.includes(path))
  if (missing.length > 0) throw new ReleaseError(`Required release files missing: ${missing.join(', ')}`)
  for (const rule of manifest.include) {
    if (!paths.some((path) => matches(path, rule))) throw new ReleaseError(`Manifest entry matches no tracked file: ${rule}`)
  }
  return selected
}

export type ScriptVerdict = { name: string; reason: string }

type LockFile = { packages?: Record<string, { dev?: boolean; bin?: string | Record<string, string> }> }
type PackageJson = { scripts?: Record<string, string>; devDependencies?: Record<string, string>; [key: string]: unknown }

const SCRIPT_SEPARATOR = /&&|\|\||;|\|/
const FILE_LIKE = /\.(?:mjs|cjs|js|ts|json)$/

/** Executables that exist only through devDependencies: bin names of lockfile packages flagged `dev` and not also provided by a production package. */
export function devOnlyBinaries(lock: LockFile): Set<string> {
  const dev = new Set<string>()
  const prod = new Set<string>()
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === '' || !entry.bin) continue
    const names = typeof entry.bin === 'string' ? [path.split('node_modules/').at(-1) as string] : Object.keys(entry.bin)
    for (const name of names) (entry.dev ? dev : prod).add(name)
  }
  for (const name of prod) dev.delete(name)
  return dev
}

/**
 * Which package.json scripts work in the shipped tree. A script is dropped
 * when it names a file that is not shipped (build output under `.output/`
 * excepted), runs an executable that only a devDependency provides, runs
 * `nuxt typecheck` while vue-tsc is a devDependency, or runs an `npm run`
 * script that was itself dropped. Computed from the package list and the
 * lockfile, never from a hard-coded list of names.
 */
export function analyzeShippedScripts(pkg: PackageJson, shipped: ReadonlySet<string>, lock: LockFile): { keep: string[]; dropped: ScriptVerdict[] } {
  const devBins = devOnlyBinaries(lock)
  const exists = (path: string) => {
    const clean = path.replace(/^\.\//, '').replace(/\/$/, '')
    return clean.startsWith('.output/') || shipped.has(clean) || [...shipped].some((file) => file.startsWith(`${clean}/`))
  }
  const scripts = pkg.scripts ?? {}
  const dropped = new Map<string, string>()
  const reasonFor = (command: string): string | null => {
    for (const segment of command.split(SCRIPT_SEPARATOR)) {
      const tokens = segment.trim().split(/\s+/).filter(Boolean)
      while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift()
      const [bin, ...args] = tokens
      if (!bin) continue
      if (devBins.has(bin)) return `runs ${bin}, provided only by a devDependency`
      if (bin === 'nuxt' && args[0] === 'typecheck' && pkg.devDependencies?.['vue-tsc']) return 'nuxt typecheck needs vue-tsc (devDependency)'
      if (bin === 'npm' && args[0] === 'run' && args[1] && dropped.has(args[1])) return `runs dropped script ${args[1]}`
      for (const token of args) {
        if (token.startsWith('-') || token.startsWith('$')) continue
        if ((token.includes('/') || FILE_LIKE.test(token)) && !exists(token)) return `references ${token}, which is not shipped`
      }
    }
    return null
  }
  for (let changed = true; changed; ) {
    changed = false
    for (const [name, command] of Object.entries(scripts)) {
      if (dropped.has(name)) continue
      const reason = reasonFor(command)
      if (reason) {
        dropped.set(name, reason)
        changed = true
      }
    }
  }
  return { keep: Object.keys(scripts).filter((name) => !dropped.has(name)), dropped: [...dropped].map(([name, reason]) => ({ name, reason })) }
}

/**
 * package.json for the release archive: same file with the scripts that cannot
 * work in the shipped tree removed. Name, version and every dependency field
 * are untouched, so `npm ci`, the lockfile root check and the SBOM (which
 * lists dependencies, not scripts) stay consistent. RELEASE.json hashes the
 * shipped bytes.
 */
export function shipPackageJson(content: Buffer, shipped: ReadonlySet<string>, lock: LockFile): { content: Buffer; dropped: ScriptVerdict[] } {
  const pkg = JSON.parse(content.toString('utf8')) as PackageJson
  const { keep, dropped } = analyzeShippedScripts(pkg, shipped, lock)
  if (dropped.length === 0) return { content, dropped }
  const scripts = pkg.scripts as Record<string, string>
  pkg.scripts = Object.fromEntries(keep.map((name) => [name, scripts[name] as string]))
  return { content: Buffer.from(`${JSON.stringify(pkg, null, 2)}\n`), dropped }
}

export type GitArchiveFile = { path: string; content: Buffer; executable: boolean }

const octal = (field: Buffer) => Number.parseInt(field.toString('ascii').replace(/\0.*$/s, '').trim() || '0', 8)
const text = (field: Buffer) => field.toString('utf8').replace(/\0.*$/s, '')

/**
 * Reads the uncompressed tar produced by `git archive --format=tar`: regular
 * files and directories, the global commit header and pax path records.
 * Anything else (links, submodules, devices) fails closed.
 */
export function parseGitArchiveTar(tar: Buffer): GitArchiveFile[] {
  const files: GitArchiveFile[] = []
  let offset = 0
  let paxPath: string | null = null
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const size = octal(header.subarray(124, 136))
    const type = String.fromCharCode(header[156] ?? 0x30)
    const body = tar.subarray(offset + 512, offset + 512 + size)
    offset += 512 + Math.ceil(size / 512) * 512
    if (type === 'g') continue
    if (type === 'x') {
      for (const record of body.toString('utf8').split('\n')) {
        const match = /^\d+ path=(.*)$/s.exec(record)
        if (match) paxPath = match[1] as string
      }
      continue
    }
    const prefix = text(header.subarray(345, 500))
    const name = text(header.subarray(0, 100))
    const path = paxPath ?? (prefix ? `${prefix}/${name}` : name)
    paxPath = null
    if (type === '5') continue
    if (type !== '0' && type !== '\0') throw new ReleaseError(`Unsupported entry in git archive (type ${type}): ${path} (symbolic links and submodules are not packaged)`)
    files.push({ path, content: Buffer.from(body), executable: (octal(header.subarray(100, 108)) & 0o100) !== 0 })
  }
  return files
}

export type ScanFinding = { path: string; reason: string }

/**
 * Generic rules, compared in lower case: local/private instruction files
 * (`*.local`, `*.local.*`, `*_full.md`, a `private` or `local` name part) and
 * any hidden directory other than the explicitly allowed ones never ship.
 */
const ALLOWED_HIDDEN_DIRECTORIES = new Set(['.github'])
const PRIVATE_NAME_PATTERNS = [/\.local(\.|$)/, /_full\.md$/, /(^|[._-])private([._-]|$)/]
const PRIVATE_DIRECTORY_PATTERN = /(^|[._-])(private|workspace|source-sync)([._-]|$)/
const FORBIDDEN_SEGMENTS: Record<string, string> = {
  '.editor': 'editor metadata (user data)',
  backups: 'backups (user data)',
  '.data': 'user data directory',
  node_modules: 'dependencies',
  '.output': 'build output',
  '.nuxt': 'build output',
  '.git': 'Git metadata',
  dist: 'build output',
  tmp: 'temporary files',
  temp: 'temporary files',
  'test-results': 'test output',
  'playwright-report': 'test output',
  'blob-report': 'test output',
  coverage: 'test output',
  '.cache': 'cache',
  '.vite': 'cache',
  __macosx: 'OS metadata'
}

function nameFinding(path: string): string | null {
  const segments = path.split('/')
  const name = segments.at(-1) as string
  const lower = name.toLowerCase()
  if (lower === '.env' || (lower.startsWith('.env') && name !== '.env.example') || lower.endsWith('.env')) return 'environment file'
  if (/\.(sqlite|sqlite3|db)(-wal|-shm|-journal)?$/i.test(name)) return 'database file'
  if (segments[0]?.toLowerCase() === 'data') return 'user data directory'
  if (PRIVATE_NAME_PATTERNS.some((pattern) => pattern.test(lower))) return 'private or local file'
  if (lower === '.ds_store' || lower === 'thumbs.db' || name.startsWith('._')) return 'OS metadata'
  if (name === '.server.lock' || name === '.server.sock' || name === '.server.lock.reclaim' || name === '.restore-in-progress') return 'runtime state'
  if (/\.(log|tmp|tsbuildinfo)$/i.test(name)) return 'log, temporary or build cache file'
  for (const segment of segments.slice(0, -1)) {
    const lowerSegment = segment.toLowerCase()
    const reason = FORBIDDEN_SEGMENTS[lowerSegment]
    if (reason) return reason
    if (lowerSegment.startsWith('.') && !ALLOWED_HIDDEN_DIRECTORIES.has(lowerSegment)) return 'hidden directory'
    if (PRIVATE_DIRECTORY_PATTERN.test(lowerSegment)) return 'private or local directory'
  }
  return null
}

/** Binary formats that never belong in the source package (databases, archives such as data backups). */
function magicFinding(content: Buffer): string | null {
  if (content.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') return 'SQLite database (by content)'
  if (content[0] === 0x1f && content[1] === 0x8b) return 'gzip archive (by content)'
  if (content.subarray(0, 4).toString('latin1') === 'PK\x03\x04') return 'zip archive (by content)'
  return null
}

const SECRET_NAME = '(?:secret|password|passwd|token|api_?key|private_?key|auth)'
const CONTENT_RULES: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\/Users\/[A-Za-z]/, reason: 'absolute local path (/Users/)' },
  { pattern: /\/home\/[A-Za-z]/, reason: 'absolute local path (/home/)' },
  { pattern: /\/root\/[A-Za-z.]/, reason: 'absolute local path (/root/)' },
  { pattern: /\/private\/(?:var|tmp)\/|\/var\/folders\/|\/Volumes\/[A-Za-z]/, reason: 'absolute local path (macOS temporary or volume)' },
  { pattern: /[A-Za-z]:(?:\\|\\\\)Users(?:\\|\\\\)/i, reason: 'absolute local path (C:\\Users\\)' },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: 'private key' },
  { pattern: /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/, reason: 'GitHub token' },
  { pattern: /\bnpm_[A-Za-z0-9]{30,}|_authToken\s*=|(?:^|[\s:/])_auth\s*=|_password\s*=/m, reason: 'npm credential' },
  { pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, reason: 'AI provider API key' },
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}/, reason: 'Google API key' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, reason: 'cloud access key' },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/, reason: 'chat token' },
  // dotenv-style assignment (upper-case variable) of a real-looking value to a secret-named variable.
  { pattern: /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY)[A-Z0-9_]*[ \t]*=[ \t]*['"]?(?![$<{])[^\s'"#]{8,}/m, reason: 'secret-like assignment' },
  // A random-looking literal (letters and digits, 16+) assigned to a secret-named key in JSON, YAML or code.
  { pattern: new RegExp(`["']?[A-Za-z0-9_]*${SECRET_NAME}[A-Za-z0-9_]*["']?\\s*[:=]\\s*["'](?=[^"']*\\d)(?=[^"']*[A-Za-z])[A-Za-z0-9+/=_.~-]{16,}["']`, 'i'), reason: 'secret-like literal' }
]

/** Fails closed: every finding blocks the release. */
export function scanReleaseEntries(entries: ReadonlyArray<{ path: string; content: Buffer }>): ScanFinding[] {
  const findings: ScanFinding[] = []
  for (const entry of entries) {
    const byName = nameFinding(entry.path)
    if (byName) findings.push({ path: entry.path, reason: byName })
    const byContent = magicFinding(entry.content)
    if (byContent) findings.push({ path: entry.path, reason: byContent })
    const content = entry.content.toString('utf8')
    for (const rule of CONTENT_RULES) if (rule.pattern.test(content)) findings.push({ path: entry.path, reason: rule.reason })
  }
  return findings
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

const ReleaseInfoSchema = z.strictObject({
  format: z.literal('scattafrase-release'),
  formatVersion: z.literal(1),
  name: z.literal('scattafrase'),
  appVersion: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  sourceDate: z.string(),
  files: z.array(z.strictObject({ path: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().nonnegative(), mode: z.enum(['0644', '0755']) }))
})

export type ReleaseInfo = z.infer<typeof ReleaseInfoSchema>

export const releaseRoot = (appVersion: string) => `scattafrase-${appVersion}`
export const releaseArchiveName = (appVersion: string) => `${releaseRoot(appVersion)}.tar.gz`

/** Deterministic archive bytes and the release information for the selected files. */
export function buildReleaseArchive(input: { files: GitArchiveFile[]; appVersion: string; commit: string; sourceDateSeconds: number }): { archive: Buffer; info: ReleaseInfo } {
  const files = [...input.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const info: ReleaseInfo = {
    format: 'scattafrase-release',
    formatVersion: 1,
    name: 'scattafrase',
    appVersion: input.appVersion,
    commit: input.commit,
    sourceDate: new Date(input.sourceDateSeconds * 1000).toISOString(),
    files: files.map((file) => ({ path: file.path, sha256: sha256(file.content), bytes: file.content.length, mode: file.executable ? '0755' : '0644' }))
  }
  ReleaseInfoSchema.parse(info)
  const root = releaseRoot(input.appVersion)
  const entries: TarEntry[] = [
    ...files.map((file) => ({ path: `${root}/${file.path}`, content: file.content, mode: file.executable ? 0o755 : 0o644 })),
    { path: `${root}/${RELEASE_INFO_FILE}`, content: Buffer.from(`${JSON.stringify(info, null, 2)}\n`), mode: 0o644 }
  ]
  const findings = scanReleaseEntries(entries.map((entry) => ({ path: entry.path.slice(root.length + 1), content: entry.content })))
  if (findings.length > 0) throw new ReleaseError(`Release safety scan failed:\n${findings.map((finding) => `  ${finding.path}: ${finding.reason}`).join('\n')}`)
  return { archive: createTarGz(entries, input.sourceDateSeconds), info }
}

export const checksumLine = (archive: Buffer, name: string) => `${sha256(archive)}  ${name}\n`

/**
 * Independent verification of a release archive: SHA256SUMS line, safe tar
 * parsing (no links, traversal or special files), one root folder,
 * RELEASE.json consistent with every file, required files, version, safety
 * scan.
 */
export function verifyReleaseArchive(archive: Buffer, input: { name: string; sums: string; manifest: ReleaseManifest }): ReleaseInfo {
  const line = input.sums.split('\n').find((candidate) => candidate.trim().endsWith(`  ${input.name}`))
  if (!line) throw new ReleaseError(`SHA256SUMS has no entry for ${input.name}.`)
  if (line.split(/\s+/)[0] !== sha256(archive)) throw new ReleaseError('Release archive checksum mismatch.')
  let entries: TarEntry[]
  try {
    entries = readTarGz(archive, { maxEntries: 5_000, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 512 * 1024 * 1024 })
  } catch (error) {
    throw new ReleaseError(`Unsafe or damaged release archive: ${error instanceof TarError ? error.message : 'unreadable'}`)
  }
  const roots = new Set(entries.map((entry) => entry.path.split('/')[0]))
  if (roots.size !== 1) throw new ReleaseError('Release archive must contain exactly one root folder.')
  const root = [...roots][0] as string
  const relative = entries.map((entry) => ({ ...entry, path: entry.path.slice(root.length + 1) }))
  const infoEntry = relative.find((entry) => entry.path === RELEASE_INFO_FILE)
  if (!infoEntry) throw new ReleaseError(`${RELEASE_INFO_FILE} missing.`)
  let info: ReleaseInfo
  try {
    info = ReleaseInfoSchema.parse(JSON.parse(infoEntry.content.toString('utf8')))
  } catch {
    throw new ReleaseError(`${RELEASE_INFO_FILE} invalid.`)
  }
  if (root !== releaseRoot(info.appVersion) || input.name !== releaseArchiveName(info.appVersion)) throw new ReleaseError('Archive name, root folder and version disagree.')
  const files = relative.filter((entry) => entry.path !== RELEASE_INFO_FILE)
  if (files.length !== info.files.length) throw new ReleaseError(`${RELEASE_INFO_FILE} does not list exactly the archive files.`)
  const byPath = new Map(files.map((entry) => [entry.path, entry]))
  for (const file of info.files) {
    const entry = byPath.get(file.path)
    if (!entry || entry.content.length !== file.bytes || sha256(entry.content) !== file.sha256) throw new ReleaseError(`File missing or altered: ${file.path}`)
    if ((entry.mode === 0o755 ? '0755' : '0644') !== file.mode) throw new ReleaseError(`File mode altered: ${file.path}`)
  }
  const pkg = byPath.get('package.json')
  if (!pkg || (JSON.parse(pkg.content.toString('utf8')) as { version?: string }).version !== info.appVersion) throw new ReleaseError('package.json version does not match the release.')
  const lockEntry = byPath.get('package-lock.json')
  const dangling = analyzeShippedScripts(JSON.parse(pkg.content.toString('utf8')) as PackageJson, new Set(byPath.keys()), lockEntry ? (JSON.parse(lockEntry.content.toString('utf8')) as LockFile) : {}).dropped
  if (dangling.length > 0) throw new ReleaseError(`package.json scripts that cannot work in the shipped tree: ${dangling.map((item) => `${item.name} (${item.reason})`).join('; ')}`)
  const missing = input.manifest.required.filter((path) => !byPath.has(path))
  if (missing.length > 0) throw new ReleaseError(`Required release files missing: ${missing.join(', ')}`)
  const outside = files.filter((entry) => !input.manifest.include.some((rule) => matches(entry.path, rule)) || input.manifest.exclude.some((rule) => matches(entry.path, rule)))
  if (outside.length > 0) throw new ReleaseError(`Files outside the release manifest: ${outside.map((entry) => entry.path).join(', ')}`)
  const findings = scanReleaseEntries(relative)
  if (findings.length > 0) throw new ReleaseError(`Release safety scan failed:\n${findings.map((finding) => `  ${finding.path}: ${finding.reason}`).join('\n')}`)
  return info
}
