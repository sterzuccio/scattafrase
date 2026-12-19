// SQLite maintenance CLI entry:
//   npm run db:migrate  -> creates the database if needed and applies pending migrations
//                          (an existing database is backed up in full first)
//   npm run db:status   -> shows applied and pending migrations (read-only)
// Plain JavaScript with Node.js builtins only: an unsupported Node.js gets a
// clear message before any TypeScript module is loaded. Through npm run in a
// development checkout it loads .env (explicit environment variables win); a
// release installation has no .env. The commands live in db-cli.mjs.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unsupportedNode } from './package-policy.mjs'

const problem = unsupportedNode(process.versions.node)
if (problem) {
  console.error(`ERRORE ${problem}. Vedi docs/INSTALL.md.`)
  process.exit(1)
}
const root = resolve(import.meta.dirname, '..', '..')
// npm run in a development checkout: settings from .env (explicit environment variables win).
if (process.env.npm_lifecycle_event && !existsSync(join(root, 'RELEASE.json')) && existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'))
await import('./db-cli.mjs')
