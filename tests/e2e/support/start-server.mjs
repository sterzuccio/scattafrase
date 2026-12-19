// Starts the production build for Playwright with an isolated, temporary
// data directory and a random session secret; removes the directory on exit.
// The directory comes from E2E_DATA_DIR (created by playwright.config.ts, so
// flows can seed the database) and must be a scattafrase-e2e-* temp directory.
// E2E_EDITOR_PASSWORD sets the content editor password.
// Wheels: the standard example wheel plus the E2E fixture wheels of
// tests/e2e/fixtures/wheels, whose compositions make server draws
// deterministic (single eligible sector) without any test hook in the server.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..', '..')
const entry = join(root, '.output', 'server', 'index.mjs')

const dataDir = process.env.E2E_DATA_DIR ? resolve(process.env.E2E_DATA_DIR) : mkdtempSync(join(tmpdir(), 'scattafrase-e2e-'))
if (realpathSync(dirname(dataDir)) !== realpathSync(tmpdir()) || !basename(dataDir).startsWith('scattafrase-e2e-')) {
  console.error('E2E_DATA_DIR must be a scattafrase-e2e-* directory directly inside the system temp directory.')
  process.exit(1)
}
const cleanup = () => rmSync(dataDir, { recursive: true, force: true })
if (!existsSync(entry)) {
  cleanup()
  console.error('E2E needs a production build: run `npm run build` first (npm run test:gate does it).')
  process.exit(1)
}
mkdirSync(dataDir, { recursive: true })
const wheelsDir = join(dataDir, 'wheels')
mkdirSync(wheelsDir, { recursive: true })
for (const name of readdirSync(join(root, 'examples', 'wheels')).filter((file) => file.endsWith('.json'))) copyFileSync(join(root, 'examples', 'wheels', name), join(wheelsDir, name))
const fixtures = join(root, 'tests', 'e2e', 'fixtures', 'wheels')
for (const name of readdirSync(fixtures).filter((file) => file.endsWith('.json'))) copyFileSync(join(fixtures, name), join(wheelsDir, name))
mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
copyFileSync(join(root, 'tests', 'fixtures', 'legacy', 'phrases', 'it', 'facile.json'), join(dataDir, 'phrases', 'it', 'facile.json'))
// The password-protected test instance has additional languages. Do not alter shipped catalogs.
if (process.env.E2E_EDITOR_PASSWORD) {
  for (const language of ['en', 'de']) mkdirSync(join(dataDir, 'phrases', language), { recursive: true })
  copyFileSync(join(root, 'tests/e2e/fixtures/english.json'), join(dataDir, 'phrases', 'en', 'easy.json'))
  copyFileSync(join(root, 'tests/e2e/fixtures/german.json'), join(dataDir, 'phrases', 'de', 'leicht.json'))
}
const child = spawn(process.execPath, [entry], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: process.env.E2E_PORT ?? '3210',
    NUXT_SESSION_SECRET: randomBytes(32).toString('base64url'),
    SCATTAFRASE_DATA_DIR: dataDir,
    SCATTAFRASE_DB: join(dataDir, 'e2e.sqlite'),
    SCATTAFRASE_LOG_LEVEL: 'warn',
    // Optional content editor password (the locked E2E server only).
    ...(process.env.E2E_EDITOR_PASSWORD ? { SCATTAFRASE_EDITOR_PASSWORD: process.env.E2E_EDITOR_PASSWORD } : {})
  }
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
child.on('exit', (code, signal) => {
  cleanup()
  process.exit(code ?? (signal ? 0 : 1))
})
