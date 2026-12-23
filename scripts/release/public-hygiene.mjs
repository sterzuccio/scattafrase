// Generic hygiene scan for a public source tree. Fails (exit 1) when it finds
// committed environment files, databases, backups, private keys, token-like
// strings or absolute local paths. It prints file paths and reasons only,
// never the matched text.
//
//   node scripts/release/public-hygiene.mjs            scan the files tracked by git
//   node scripts/release/public-hygiene.mjs --root DIR scan every file below DIR (for example an unpacked release)
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|mp3|ogg|wav|pdf)$/i
const FORBIDDEN_DIRS = new Map([
  ['backups', 'backup directory'], ['.data', 'runtime data directory'], ['node_modules', 'dependencies'],
  ['.output', 'build output'], ['.nuxt', 'build output'], ['dist', 'build output'], ['coverage', 'test output'],
  ['test-results', 'test output'], ['playwright-report', 'test output'], ['__macosx', 'OS metadata']
])

export function nameFinding(path) {
  const segments = path.split('/')
  const name = segments.at(-1)
  const lower = name.toLowerCase()
  if (lower === 'config.env' || lower.endsWith('.env')) return 'environment file'
  if (lower.startsWith('.env') && lower !== '.env.example') return 'environment file'
  if (/\.(sqlite|sqlite3|db)(-wal|-shm|-journal)?$/.test(lower)) return 'database file'
  if (/\.(bak|backup|old|orig|swp)$/.test(lower) || /(^|[-_.])(dump|backup)[-_.a-z0-9]*\.sql$/.test(lower) || lower.endsWith('.dump') || /^backup[-_.]/.test(lower)) return 'backup or dump file'
  if (/\.(tar|tgz|zip|gz|7z)$/.test(lower) || lower.endsWith('.tar.gz')) return 'archive file'
  if (/\.(pem|key|p12|pfx|jks|keystore)$/.test(lower) || /^id_(rsa|dsa|ecdsa|ed25519)$/.test(lower)) return 'key or certificate file'
  if (lower === '.ds_store' || lower === 'thumbs.db' || name.startsWith('._')) return 'OS metadata'
  if (/\.(log|tsbuildinfo)$/.test(lower)) return 'log or build cache file'
  for (const segment of segments.slice(0, -1)) {
    const reason = FORBIDDEN_DIRS.get(segment.toLowerCase())
    if (reason) return reason
  }
  return null
}

const SECRET_WORD = '(?:secret|password|passwd|token|api_?key|private_?key|auth)'
const CONTENT_RULES = [
  // Container and CI homes (node, runner) are not personal paths; URL path segments are not paths.
  { pattern: /(?<![\w.\-/])\/Users\/[A-Za-z]/, reason: 'absolute local path' },
  { pattern: /(?<![\w.\-/])\/home\/(?!node\b|runner\b)[A-Za-z]/, reason: 'absolute local path' },
  { pattern: /(?<![\w.\-/])\/(?:private\/(?:var|tmp)|var\/folders|Volumes)\/[A-Za-z]/, reason: 'absolute local path' },
  { pattern: /[A-Za-z]:\\+Users\\+/i, reason: 'absolute local path' },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: 'private key' },
  { pattern: /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/, reason: 'token' },
  { pattern: /\bnpm_[A-Za-z0-9]{30,}|_authToken\s*=/, reason: 'package registry credential' },
  { pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, reason: 'API key' },
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}/, reason: 'cloud or chat key' },
  { pattern: /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY)[A-Z0-9_]*[ \t]*=[ \t]*['"]?(?![$<{])[^\s'"#]{8,}/m, reason: 'secret-like assignment' },
  { pattern: new RegExp(`["']?[A-Za-z0-9_]*${SECRET_WORD}[A-Za-z0-9_]*["']?\\s*[:=]\\s*["'](?=[^"']*\\d)(?=[^"']*[A-Za-z])[A-Za-z0-9+/=_.~-]{16,}["']`, 'i'), reason: 'secret-like literal' }
]

// Files whose job is to describe or test the scanners themselves contain deliberate fake secrets and paths.
const FIXTURE_PATHS = [/^tests\//, /^scripts\/release\//, /^packaging\/release-lib\.ts$/]

export function contentFindings(path, content) {
  const findings = []
  if (content.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') findings.push({ path, reason: 'SQLite database (by content)' })
  if (BINARY_EXT.test(path) || FIXTURE_PATHS.some((rule) => rule.test(path))) return findings
  // A publicKeyToken in a Windows assembly manifest is a public identifier (the token of a public key), not a secret.
  const text = path.endsWith('.env.example') ? '' : content.toString('utf8').replace(/publicKeyToken="[0-9a-f]{16}"/gi, 'publicKeyToken=""')
  for (const rule of CONTENT_RULES) if (rule.pattern.test(text)) findings.push({ path, reason: rule.reason })
  return findings
}

/** `.env.example` is allowed, but only with empty or placeholder values. */
const PLACEHOLDER = /change-?me|example|placeholder|your[-_]|<[^>]+>|x{4,}/i

export function envExampleFindings(path, content) {
  if (!path.endsWith('.env.example')) return []
  const risky = content.toString('utf8').split('\n').some((line) => /^[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|KEY)[A-Z0-9_]*=\S{12,}$/.test(line.trim()) && !PLACEHOLDER.test(line))
  return risky ? [{ path, reason: 'example environment file with a real-looking value' }] : []
}

export function scanFiles(files) {
  const findings = []
  for (const { path, content } of files) {
    const byName = nameFinding(path)
    if (byName) findings.push({ path, reason: byName })
    findings.push(...contentFindings(path, content), ...envExampleFindings(path, content))
  }
  return findings
}

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full, base) : [relative(base, full).split('\\').join('/')]
  })
}

function main() {
  const rootIndex = process.argv.indexOf('--root')
  let base
  let paths
  if (rootIndex > -1) {
    base = resolve(process.argv[rootIndex + 1] ?? '.')
    paths = walk(base)
  } else {
    base = resolve(import.meta.dirname, '..', '..')
    paths = execFileSync('git', ['-C', base, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0').filter(Boolean)
  }
  const files = paths.map((path) => ({ path, content: readFileSync(join(base, path)) }))
  const findings = scanFiles(files)
  for (const finding of findings) console.error(`FINDING ${finding.path}: ${finding.reason}`)
  console.log(`PUBLIC_HYGIENE=${findings.length === 0 ? 'PASS' : 'FAIL'} (${files.length} files scanned)`)
  process.exitCode = findings.length === 0 ? 0 : 1
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('public-hygiene.mjs')) main()
