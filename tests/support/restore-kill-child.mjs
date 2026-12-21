// Child process for tests: runs a restore and SIGKILLs itself just before the Nth rename (0 = never).
// Usage: node restore-kill-child.mjs <dataDir> <archive> <killAtRename>
import { renameSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { restoreDataBackup } from '../../server/lib/ops/data-backup.ts'
import { parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations.ts'

const [dataDir, archivePath, kill] = process.argv.slice(2)
const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
let renames = 0
restoreDataBackup({
  dataDir,
  databasePath: join(dataDir, 'scattafrase.sqlite'),
  archivePath,
  appVersion: 't',
  migrations,
  log: () => {},
  rename: (from, to) => {
    renames++
    if (Number(kill) === renames) process.kill(process.pid, 'SIGKILL')
    renameSync(from, to)
  }
})
process.stdout.write(`renames=${renames}\n`)
