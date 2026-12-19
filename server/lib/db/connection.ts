import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'

export type SqliteDatabase = Database.Database

export const MEMORY_DATABASE = ':memory:'
const BUSY_TIMEOUT_MS = 5000

export class DatabaseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DatabaseError'
  }
}

/**
 * Opens SQLite with the canonical connection settings:
 * foreign keys ON, WAL journal (writable file databases), busy timeout.
 * Settings are read back so a silently ignored PRAGMA fails loudly.
 */
export function openDatabase(path: string, options: { readonly?: boolean } = {}): SqliteDatabase {
  const inMemory = path === MEMORY_DATABASE
  const readonly = options.readonly === true && !inMemory
  if (!inMemory && !readonly) mkdirSync(dirname(path), { recursive: true })

  let db: SqliteDatabase
  try {
    // Read-only connections never create the file nor change its journal mode.
    db = readonly ? new Database(path, { readonly: true, fileMustExist: true }) : new Database(path)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new DatabaseError(`Cannot open SQLite database at ${path}: ${reason}`, { cause: error })
  }

  try {
    db.pragma('foreign_keys = ON')
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`)
    if (!inMemory && !readonly) db.pragma('journal_mode = WAL')

    if (db.pragma('foreign_keys', { simple: true }) !== 1) {
      throw new DatabaseError('SQLite foreign_keys could not be enabled')
    }
    if (!inMemory && !readonly && db.pragma('journal_mode', { simple: true }) !== 'wal') {
      throw new DatabaseError('SQLite WAL journal mode could not be enabled')
    }
    return db
  } catch (error) {
    db.close()
    throw error instanceof DatabaseError ? error : new DatabaseError('Cannot configure SQLite connection', { cause: error })
  }
}

/** Runs `work` inside an IMMEDIATE transaction; any throw rolls everything back. */
export function withTransaction<T>(db: SqliteDatabase, work: (db: SqliteDatabase) => T): T {
  return db.transaction(() => work(db)).immediate()
}

export function closeDatabase(db: SqliteDatabase): void {
  if (db.open) db.close()
}
