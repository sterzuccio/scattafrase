// Foundation data checks (needs installed dependencies): content JSON
// (examples/ and data/), design tokens, migration files.
// Reuses the application validators through Node 24 TypeScript type stripping.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { formatContentIssue, validateContentDirectory } from '../../server/lib/data/content-validation.ts'
import { parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations.ts'
import { parseDesignTokens } from '../../shared/design-tokens.ts'

const root = resolve(import.meta.dirname, '..', '..')
const problems = []

function check(label, run) {
  try {
    const summary = run()
    console.log(`OK ${label}${summary ? `: ${summary}` : ''}`)
  } catch (error) {
    problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

for (const dir of ['examples', 'data']) {
  const path = join(root, dir)
  if (dir === 'data' && !existsSync(path)) continue
  const report = validateContentDirectory(path, dir)
  if (report.issues.length > 0) problems.push(...report.issues.map(formatContentIssue))
  else console.log(`OK ${dir}/: ${report.files.length} file di contenuto validi`)
}

check('design tokens', () => {
  parseDesignTokens(JSON.parse(readFileSync(join(root, 'shared', 'design-tokens.json'), 'utf8')))
  return 'shared/design-tokens.json valido'
})

check('migrations', () => {
  const migrations = parseMigrations(readMigrationDirectory(join(root, 'database', 'migrations')))
  return `${migrations.length} file, versione ${migrations.at(-1)?.version ?? 0}`
})

if (problems.length > 0) {
  for (const problem of problems) console.error(`ERRORE ${problem}`)
  process.exit(1)
}
console.log('OK dati foundation validi')
