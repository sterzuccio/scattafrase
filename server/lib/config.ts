import { createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { z } from 'zod'
import { PublicUrlError, parsePublicBaseUrl } from './lobby/public-url.ts'
import { LOG_LEVELS, type LogLevel } from './logger.ts'

export type AppMode = 'development' | 'production'

export type ServerConfig = {
  mode: AppMode
  sessionSecret: string
  sessionSecretSource: 'env' | 'ephemeral-development'
  /** Absolute path of the runtime data directory. */
  dataDir: string
  /** Absolute SQLite file path, or `:memory:` outside production. */
  databasePath: string
  logLevel: LogLevel
  /** Origin from SCATTAFRASE_PUBLIC_URL (join links/QR), or null for LAN autodetect. */
  publicUrl: string | null
  /**
   * SHA-256 (hex) of SCATTAFRASE_EDITOR_PASSWORD (content editor), or
   * null when unset: the editor then opens only from the server machine. The
   * password itself is never kept in the configuration.
   */
  editorPasswordDigest: string | null
}

export type LoadedConfig = { config: ServerConfig; warnings: string[] }

export const SESSION_SECRET_MIN_LENGTH = 32
export const DEFAULT_DATA_DIR = './data'
export const DEFAULT_DATABASE_FILE = 'scattafrase.sqlite'
export const MEMORY_DATABASE = ':memory:'
export const EDITOR_PASSWORD_MIN_LENGTH = 10

/** Distinct characters a real random secret always exceeds (rejects `aaaa...`, `1212...`). */
export const SESSION_SECRET_MIN_DISTINCT_CHARS = 8

/**
 * Documentation-style placeholders (English/Italian) are never accepted as
 * secrets. Only multi-letter phrases are matched, so a random secret cannot
 * realistically trigger a false rejection.
 */
const PLACEHOLDER_SECRET =
  /change[-_ ]?me|placeholder|example|replace[-_ ]?(me|with|this)|your[-_ ]?secret|secret[-_ ]?here|insert[-_ ]?(your|here)|cambia(mi)?[-_ ]|inserisci|sostituisci/i

export class ConfigError extends Error {
  readonly issues: string[]
  constructor(issues: string[]) {
    super(`Invalid server configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`)
    this.name = 'ConfigError'
    this.issues = issues
  }
}

const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().optional()
)

const envSchema = z.object({
  NUXT_SESSION_SECRET: optionalText,
  SCATTAFRASE_DATA_DIR: optionalText,
  SCATTAFRASE_DB: optionalText,
  SCATTAFRASE_PUBLIC_URL: optionalText,
  // Not trimmed: a password is used exactly as typed.
  SCATTAFRASE_EDITOR_PASSWORD: z.preprocess((value) => (typeof value === 'string' && value === '' ? undefined : value), z.string().optional()),
  SCATTAFRASE_LOG_LEVEL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(LOG_LEVELS, { error: `must be one of: ${LOG_LEVELS.join(', ')}` }).optional()
  )
})

export function isPlaceholderSecret(value: string): boolean {
  return PLACEHOLDER_SECRET.test(value)
}

/**
 * Validates the server environment. Never echoes secret values in errors or
 * warnings. Production fails closed; development falls back to safe defaults.
 */
export function loadServerConfig(
  env: Record<string, string | undefined>,
  options: { mode: AppMode; cwd: string }
): LoadedConfig {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`))
  }

  const issues: string[] = []
  const warnings: string[] = []
  const values = parsed.data
  const isProduction = options.mode === 'production'

  let sessionSecret = values.NUXT_SESSION_SECRET
  let sessionSecretSource: ServerConfig['sessionSecretSource'] = 'env'
  const secretProblem = describeSecretProblem(sessionSecret)
  if (secretProblem) {
    if (isProduction) {
      issues.push(`NUXT_SESSION_SECRET: ${secretProblem}; production requires a random value of at least ${SESSION_SECRET_MIN_LENGTH} characters`)
    } else {
      sessionSecret = randomBytes(32).toString('base64url')
      sessionSecretSource = 'ephemeral-development'
      warnings.push(`NUXT_SESSION_SECRET ${secretProblem}: using an ephemeral development secret (not valid for production)`)
    }
  }

  const dataDir = resolve(options.cwd, values.SCATTAFRASE_DATA_DIR ?? DEFAULT_DATA_DIR)
  let databasePath = resolve(dataDir, DEFAULT_DATABASE_FILE)
  if (values.SCATTAFRASE_DB === MEMORY_DATABASE) {
    if (isProduction) issues.push('SCATTAFRASE_DB: in-memory database is not allowed in production')
    else databasePath = MEMORY_DATABASE
  } else if (values.SCATTAFRASE_DB) {
    databasePath = resolve(options.cwd, values.SCATTAFRASE_DB)
  }

  let publicUrl: string | null = null
  if (values.SCATTAFRASE_PUBLIC_URL) {
    try {
      publicUrl = parsePublicBaseUrl(values.SCATTAFRASE_PUBLIC_URL)
    } catch (error) {
      const reason = error instanceof PublicUrlError ? error.message : 'is invalid'
      if (isProduction) issues.push(`SCATTAFRASE_PUBLIC_URL: ${reason}`)
      else warnings.push(`SCATTAFRASE_PUBLIC_URL ${reason}: ignored, using LAN autodetection`)
    }
  }

  let editorPasswordDigest: string | null = null
  const editorPassword = values.SCATTAFRASE_EDITOR_PASSWORD
  if (editorPassword !== undefined) {
    const problem = describeEditorPasswordProblem(editorPassword)
    if (!problem) editorPasswordDigest = createHash('sha256').update(editorPassword, 'utf8').digest('hex')
    else if (isProduction) issues.push(`SCATTAFRASE_EDITOR_PASSWORD: ${problem}`)
    else warnings.push(`SCATTAFRASE_EDITOR_PASSWORD ${problem}: ignored, the content editor opens only from this machine`)
  }

  if (issues.length > 0) throw new ConfigError(issues)

  return {
    config: {
      mode: options.mode,
      sessionSecret: sessionSecret as string,
      sessionSecretSource,
      dataDir,
      databasePath,
      logLevel: values.SCATTAFRASE_LOG_LEVEL ?? 'info',
      publicUrl,
      editorPasswordDigest
    },
    warnings
  }
}

function describeSecretProblem(value: string | undefined): string | null {
  if (!value) return 'is missing'
  if (isPlaceholderSecret(value)) return 'is a placeholder'
  if (value.length < SESSION_SECRET_MIN_LENGTH) return `is shorter than ${SESSION_SECRET_MIN_LENGTH} characters`
  if (new Set(value).size < SESSION_SECRET_MIN_DISTINCT_CHARS) return 'is not random enough (too few distinct characters)'
  return null
}

/** Never echoes the value. */
function describeEditorPasswordProblem(value: string): string | null {
  if (Array.from(value).length < EDITOR_PASSWORD_MIN_LENGTH) return `is shorter than ${EDITOR_PASSWORD_MIN_LENGTH} characters`
  if (value.trim() !== value) return 'starts or ends with spaces'
  if (isPlaceholderSecret(value)) return 'is a placeholder'
  return null
}
