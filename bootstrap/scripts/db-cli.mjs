// SQLite maintenance CLI commands, loaded by db.mjs after the Node.js check.
// Paths come from .env / environment (SCATTAFRASE_DATA_DIR, SCATTAFRASE_DB); in a
// release installation the external data directory of the operator tooling
// (SCATTAFRASE_DATA_DIR or the per-OS default, never ./data).
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadServerConfig } from '../../server/lib/config.ts'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection.ts'
import { parseMigrations, planMigrations, readAppliedMigrations, readMigrationDirectory } from '../../server/lib/db/migrations.ts'
import { readRestoreMarker, RestoreInProgressError } from '../../server/lib/ops/data-backup.ts'
import { migrateWithBackup } from '../../server/lib/ops/migrate.ts'
import { isReleaseInstall, resolveDataDir } from '../../server/lib/ops/operator.ts'
import { acquireServerLock } from '../../server/lib/ops/server-lock.ts'

const root = resolve(import.meta.dirname, '..', '..')
const command = process.argv[2]
if (command !== 'migrate' && command !== 'status') {
  console.error('Uso: node bootstrap/scripts/db.mjs <migrate|status>')
  process.exit(2)
}

let db
let releaseLock = () => {}
try {
  let config
  if (isReleaseInstall(root)) {
    if (process.env.SCATTAFRASE_DB !== undefined) throw new Error("SCATTAFRASE_DB non è ammesso in un'installazione di release: il database sta nella directory dati.")
    const { dataDir } = resolveDataDir(root, undefined, { platform: process.platform, env: process.env, home: homedir(), cwd: process.cwd() })
    config = { dataDir, databasePath: join(dataDir, 'scattafrase.sqlite') }
  } else {
    // Only storage paths are used here; session-secret warnings are irrelevant.
    config = loadServerConfig(process.env, { mode: 'development', cwd: process.cwd() }).config
  }
  if (config.databasePath === ':memory:') throw new Error('SCATTAFRASE_DB=:memory: non è persistente: nessuna operazione.')
  const migrations = parseMigrations(readMigrationDirectory(join(root, 'database', 'migrations')))

  if (command === 'status' && !existsSync(config.databasePath)) {
    console.log(`Database non ancora creato: ${config.databasePath}`)
    console.log(`Migrazioni da applicare: ${migrations.map((m) => m.fileName).join(', ') || 'nessuna'}`)
    console.log('Eseguire `npm run db:migrate` (o avviare il server).')
  } else {
    if (command === 'migrate') {
      // Never migrate under a running server: the same lock the server holds.
      mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
      const appVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
      releaseLock = acquireServerLock(config.dataDir, appVersion)
      // Before opening (which would create an empty database in a half-swapped directory).
      if (readRestoreMarker(config.dataDir)) throw new RestoreInProgressError(config.dataDir)
      const databaseExisted = existsSync(config.databasePath)
      db = openDatabase(config.databasePath)
      console.log(`Database: ${config.databasePath}`)
      const result = migrateWithBackup(db, { dataDir: config.dataDir, databasePath: config.databasePath, databaseExisted, migrations, appVersion })
      if (result.backup) console.log(`Backup completo prima della migrazione: ${result.backup.archive}`)
      if (result.applied.length === 0) console.log('Nessuna migrazione pendente.')
      for (const migration of result.applied) console.log(`Applicata ${migration.fileName}`)
      console.log(`Versione schema: ${result.currentVersion}`)
    } else {
      db = openDatabase(config.databasePath, { readonly: true })
      console.log(`Database: ${config.databasePath}`)
      const applied = readAppliedMigrations(db)
      const pending = planMigrations(migrations, applied)
      for (const record of applied) console.log(`Applicata ${String(record.version).padStart(4, '0')}_${record.name} (${record.appliedAt})`)
      console.log(`Pendenti: ${pending.map((m) => m.fileName).join(', ') || 'nessuna'}`)
    }
  }
} catch (error) {
  console.error(`ERRORE ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  if (db) closeDatabase(db)
  releaseLock()
}
