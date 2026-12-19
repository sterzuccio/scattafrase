import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock, type Clock } from '../../../shared/clock.ts'
import { withTransaction, type SqliteDatabase } from './connection.ts'

export type MigrationSource = { fileName: string; sql: string }

export type Migration = {
  version: number
  name: string
  fileName: string
  sql: string
  checksum: string
}

export type AppliedMigration = {
  version: number
  name: string
  checksum: string
  appliedAt: string
}

export type MigrationResult = {
  applied: Migration[]
  currentVersion: number
}

export class MigrationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'MigrationError'
  }
}

/** `NNNN_snake_case_name.sql`, versions contiguous from 0001. */
const MIGRATION_FILE = /^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/
/** Connection/transaction control belongs to the runner, never to migration files. */
const FORBIDDEN_STATEMENT =
  /^(PRAGMA|VACUUM|ATTACH|DETACH|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|END\s+TRANSACTION|BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?)\b/i

/** Statements of a migration without comments (check only; never executed). */
function statementsOf(sql: string): string[] {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
}

const MIGRATIONS_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
)`

/** Checksum over LF-normalized SQL so Windows CRLF checkouts stay stable. */
export function checksumSql(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex')
}

/**
 * Migrations 0002-0008 had their explanatory comments reworded after databases had already
 * recorded the checksum of the original files. For those versions only, a database that
 * recorded the original checksum (`original`) is still accepted, but only while the SQL code
 * of the file (comments and blank lines removed, `codeChecksum`) is exactly the code that
 * checksum was computed from. Any change to a statement therefore still fails; every other
 * version, and every new migration, is checked against the checksum of the current file.
 */
export const FROZEN_ORIGINAL_CHECKSUMS: Readonly<Record<number, { original: string; codeChecksum: string }>> = {
  2: { original: 'dc3c0372ed8b3a7ad54e28dc71d2c1158fa667646a943f4f10f8702e7f824397', codeChecksum: '69360080b0a227f81e6c52b7f5e6c2dc4b4753de83e5ac25eb7eb73f9458e9ca' },
  3: { original: '7ec8732968345eb296132928b9198d1f281a56c8d7b6ae100ba115e11fa949d0', codeChecksum: '40f2670d4c67b31004e7409d41b6016e9c736ba033043d43021190914bc2f2e6' },
  4: { original: 'c5e021bdf60d8c2b858a388e1c67856358cafd5ff9eea8553a8177016d57e60b', codeChecksum: '6d348192648c2e951c58a307bf8e09f26f8c18b16935e7032fac71c5f5feda1c' },
  5: { original: '4b6670caf52c6a5b0afce9113953a5198d6d04c1b0235ac17a757e399296c7af', codeChecksum: '7429898c697ca4b8fcb79ec6259b6224afa66ed06256a69b1390938c79fafffd' },
  6: { original: '110954c06562bb841fc4a78c1ef06809e484c94a4165102d07e356f032df42d7', codeChecksum: '4b3a66c76efa089f98793b4819b1c586aab4dfd710f02d1510fe72d19dc9e753' },
  7: { original: 'b3973ffc96e2dd4dd583334ecc4827daae1a3017e71a8a5fde5b45e25a35d37c', codeChecksum: 'e204cc36d0b9eb98e5390466986e593d5ff80e3554fe24597d6e8a3e6a2d824b' },
  8: { original: '811718a50c40f319ba0e8b07927c848cd7171dc22fbc8ffffd84f7fbd2fbb7d3', codeChecksum: '950eff736cdfcb7cba534b191956f364ba9db5d9caaffdd72246168bb203b7e6' }
}

/**
 * The SQL code of a migration with comments removed, by a tokenizer that knows SQLite literals:
 * `'...'` strings (`''` escapes), `"..."`, `` `...` `` and `[...]` identifiers keep every character,
 * including a `--` or `/*` inside them; `-- line` and `/* block *\/` comments are dropped. Line
 * endings are LF, trailing spaces are trimmed and lines left empty outside a literal are dropped.
 * Everything else is significant, indentation and spacing inside a statement included (strict, but
 * insensitive to comments). Returns `null` for an unterminated literal or comment (fail closed:
 * such a file never matches a frozen code checksum).
 */
export function sqlCodeOf(sql: string): string | null {
  const text = sql.replace(/\r\n/g, '\n')
  const lines: string[] = []
  let buf = ''
  const endLine = () => {
    const line = buf.replace(/[ \t]+$/, '')
    if (line !== '') lines.push(line)
    buf = ''
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i] as string
    const next = text[i + 1]
    if (ch === '-' && next === '-') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) return null
      buf += ' '
      i = end + 2
    } else if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch
      buf += ch
      i++
      let closed = false
      while (i < text.length) {
        const c = text[i] as string
        buf += c
        i++
        if (c === close) {
          if (close !== ']' && text[i] === close) {
            buf += close // doubled quote is an escape
            i++
          } else {
            closed = true
            break
          }
        }
      }
      if (!closed) return null
    } else if (ch === '\n') {
      endLine()
      i++
    } else {
      buf += ch
      i++
    }
  }
  endLine()
  return lines.join('\n')
}

/** Checksum of `sqlCodeOf` (`null` when the SQL cannot be tokenized). */
export function codeChecksumSql(sql: string): string | null {
  const code = sqlCodeOf(sql)
  return code === null ? null : createHash('sha256').update(code).digest('hex')
}

/** Checksums a database may have recorded for this migration. */
function acceptedChecksums(migration: Migration): string[] {
  const frozen = FROZEN_ORIGINAL_CHECKSUMS[migration.version]
  const accepted = [migration.checksum]
  const code = frozen ? codeChecksumSql(migration.sql) : null
  if (frozen && code !== null && code === frozen.codeChecksum) accepted.push(frozen.original)
  return accepted
}

/** Validates and orders migration sources. Pure: no I/O. */
export function parseMigrations(sources: MigrationSource[]): Migration[] {
  const migrations = sources.map((source): Migration => {
    const match = MIGRATION_FILE.exec(source.fileName)
    if (!match) {
      throw new MigrationError(`Invalid migration file name "${source.fileName}" (expected NNNN_snake_case.sql)`)
    }
    if (source.sql.trim() === '') throw new MigrationError(`Migration ${source.fileName} is empty`)
    for (const statement of statementsOf(source.sql)) {
      const forbidden = FORBIDDEN_STATEMENT.exec(statement)
      if (forbidden) {
        const keyword = forbidden[1]?.replace(/\s+/g, ' ').toUpperCase()
        throw new MigrationError(`Migration ${source.fileName} must not contain ${keyword} statements (handled by the runner)`)
      }
    }
    return {
      version: Number(match[1]),
      name: match[2] as string,
      fileName: source.fileName,
      sql: source.sql,
      checksum: checksumSql(source.sql)
    }
  })

  migrations.sort((a, b) => a.version - b.version)
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new MigrationError(
        `Migration versions must be contiguous from 0001: expected ${String(index + 1).padStart(4, '0')}, found ${migration.fileName}`
      )
    }
  })
  return migrations
}

/** Reads every `.sql` file of a migrations directory (CLI and tests). */
export function readMigrationDirectory(dir: string): MigrationSource[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch (error) {
    throw new MigrationError(`Cannot read migrations directory ${dir}`, { cause: error })
  }
  return entries
    .filter((fileName) => fileName.endsWith('.sql'))
    .map((fileName) => ({ fileName, sql: readFileSync(join(dir, fileName), 'utf8') }))
}

/**
 * Decides which migrations are pending. Pure: applied history must be an
 * exact, checksum-matching prefix of the available migrations.
 */
export function planMigrations(available: Migration[], applied: AppliedMigration[]): Migration[] {
  const byVersion = new Map(available.map((migration) => [migration.version, migration]))
  for (const record of applied) {
    const known = byVersion.get(record.version)
    if (!known) {
      throw new MigrationError(
        `Database has migration ${record.version} (${record.name}) that this build does not know; refusing to run an older build on a newer database`
      )
    }
    if (!acceptedChecksums(known).includes(record.checksum) || known.name !== record.name) {
      throw new MigrationError(`Applied migration ${known.fileName} was modified after being applied; add a new migration instead`)
    }
  }
  const appliedVersions = new Set(applied.map((record) => record.version))
  const pending = available.filter((migration) => !appliedVersions.has(migration.version))
  const firstPending = pending[0]
  if (firstPending && applied.some((record) => record.version > firstPending.version)) {
    throw new MigrationError(`Migration history has a gap before ${firstPending.fileName}`)
  }
  return pending
}

export function ensureMigrationsTable(db: SqliteDatabase): void {
  db.exec(MIGRATIONS_TABLE_DDL)
}

function hasMigrationsTable(db: SqliteDatabase): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get() !== undefined
}

/** Read-only: an uninitialized database has no applied migrations. */
export function readAppliedMigrations(db: SqliteDatabase): AppliedMigration[] {
  if (!hasMigrationsTable(db)) return []
  return db
    .prepare('SELECT version, name, checksum, applied_at AS appliedAt FROM schema_migrations ORDER BY version')
    .all() as AppliedMigration[]
}

/** Read-only: 0 for an uninitialized database. */
export function currentSchemaVersion(db: SqliteDatabase): number {
  if (!hasMigrationsTable(db)) return 0
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number | null }
  return row.version ?? 0
}

/** Applies pending migrations, each in its own transaction. Idempotent. */
export function applyMigrations(
  db: SqliteDatabase,
  migrations: Migration[],
  clock: Clock = systemClock
): MigrationResult {
  ensureMigrationsTable(db)
  const pending = planMigrations(migrations, readAppliedMigrations(db))
  const findApplied = db.prepare('SELECT checksum FROM schema_migrations WHERE version = ?')
  const record = db.prepare('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
  const applied: Migration[] = []

  for (const migration of pending) {
    let ran: boolean
    try {
      ran = withTransaction(db, () => {
        // Re-check under the write lock: another process may have applied it meanwhile.
        const existing = findApplied.get(migration.version) as { checksum: string } | undefined
        if (existing) {
          if (!acceptedChecksums(migration).includes(existing.checksum)) {
            throw new MigrationError(`Applied migration ${migration.fileName} was modified after being applied; add a new migration instead`)
          }
          return false
        }
        db.exec(migration.sql)
        if (!db.inTransaction) throw new MigrationError('it ended the runner transaction')
        record.run(migration.version, migration.name, migration.checksum, new Date(clock.now()).toISOString())
        return true
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new MigrationError(`Migration ${migration.fileName} failed and was rolled back: ${reason}`, { cause: error })
    }
    if (ran) applied.push(migration)
  }

  return { applied, currentVersion: currentSchemaVersion(db) }
}
