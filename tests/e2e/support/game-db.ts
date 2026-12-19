import { join } from 'node:path'
import Database from 'better-sqlite3'

/**
 * Opens the E2E server's SQLite database from the test process (WAL allows a
 * second connection) to seed in-game state for Board flows: the engines that
 * write round state are not driven here. See tests/support/game-fixtures.ts.
 */
export function openE2eDatabase(): Database.Database {
  const dataDir = process.env.E2E_DATA_DIR
  if (!dataDir) throw new Error('E2E_DATA_DIR is not set (see playwright.config.ts)')
  const db = new Database(join(dataDir, 'e2e.sqlite'), { fileMustExist: true })
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  return db
}
