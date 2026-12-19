// ScattaFrase operator CLI entry. Production install and start,
// health check, full data backup and offline restore, optional systemd unit:
//
//   node bootstrap/scripts/scattafrase.mjs install  [--data-dir DIR] [--no-check]
//   node bootstrap/scripts/scattafrase.mjs start    [--data-dir DIR]
//   node bootstrap/scripts/scattafrase.mjs check    [--data-dir DIR]
//   node bootstrap/scripts/scattafrase.mjs backup   [--data-dir DIR]
//   node bootstrap/scripts/scattafrase.mjs backups  [--data-dir DIR]
//   node bootstrap/scripts/scattafrase.mjs verify   <archivio|id> [--data-dir DIR]
//   node bootstrap/scripts/scattafrase.mjs restore  <archivio|id> [--data-dir DIR] [--yes]
//   node bootstrap/scripts/scattafrase.mjs service  [--data-dir DIR] [--user UTENTE]
//
// Plain JavaScript with Node.js builtins only: an unsupported Node.js version
// or platform gets a clear message here, before any TypeScript module is
// loaded (they need Node.js 24). The commands live in operator-cli.mjs.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unsupportedNode, unsupportedPlatform } from './package-policy.mjs'

const problem = unsupportedNode(process.versions.node) ?? unsupportedPlatform(process.platform, process.arch)
if (problem) {
  console.error(`ERRORE ${problem}. Vedi docs/INSTALL.md.`)
  process.exit(1)
}
// A release installation has no .env: its configuration is config.env in the data directory.
const root = resolve(import.meta.dirname, '..', '..')
// npm run in a development checkout: settings from .env (explicit environment variables win).
if (process.env.npm_lifecycle_event && !existsSync(join(root, 'RELEASE.json')) && existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'))
await import('./operator-cli.mjs')
