// Developer/CI setup, safe to re-run:
//   1. toolchain check (Node 24 LTS, npm >= 11)
//   2. .env from .env.example with a locally generated session secret (only if missing)
//   3. deterministic install from package-lock.json (`npm ci`; recreates node_modules)
//      with the strict dependency install-script policy from .npmrc
//   4. Playwright Chromium for E2E (skip with --no-browsers)
//   5. npm run verify and database migrations
import { execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const skipBrowsers = process.argv.includes('--no-browsers')

function step(title, command) {
  console.log(`\n> ${title}`)
  execSync(command, { stdio: 'inherit', cwd: root })
}

try {
  step('Verifica toolchain', 'node bootstrap/scripts/verify-env.mjs')

  const envFile = join(root, '.env')
  if (existsSync(envFile)) {
    console.log('\n> .env esistente mantenuto')
  } else {
    const template = readFileSync(join(root, '.env.example'), 'utf8')
    const secret = randomBytes(32).toString('base64url')
    writeFileSync(envFile, template.replace(/^NUXT_SESSION_SECRET=.*$/m, `NUXT_SESSION_SECRET=${secret}`), { mode: 0o600 })
    console.log('\n> Creato .env con un session secret generato localmente (non committare .env)')
  }

  step('Installazione dipendenze da package-lock.json (policy install script strict)', 'npm ci --no-fund')
  if (skipBrowsers) console.log('\n> Browser Playwright saltati (--no-browsers)')
  else step('Installazione browser Playwright Chromium', 'npx playwright install chromium')
  step('Verifica foundation', 'npm run verify')
  step('Database SQLite (migrazioni)', 'npm run db:migrate')
  console.log('\nSetup completato. Avvio sviluppo: npm run dev (LAN su 0.0.0.0).')
} catch (error) {
  console.error(`\nSetup interrotto: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
