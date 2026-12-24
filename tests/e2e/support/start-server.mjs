// Starts the production build for Playwright with an isolated, temporary
// data directory and a random session secret; removes the directory on exit.
// The directory comes from E2E_DATA_DIR (created by playwright.config.ts, so
// flows can seed the database) and must be a scattafrase-e2e-* temp directory.
// E2E_EDITOR_PASSWORD sets the content editor password.
//
// Two targets (E2E_TARGET):
//   source  (default) starts <repo>/.output/server/index.mjs directly, as always.
//   package           starts an INSTALLED OFFICIAL PACKAGE (E2E_PACKAGE_DIR=<absolute dir that
//                     already ran bootstrap/install>) through the product's own start path
//                     `node bootstrap/scripts/scattafrase.mjs start --data-dir <tmp>`. Like the
//                     installer, this harness first writes config.env (random session secret) into
//                     the data directory, which also marks it as a dedicated ScattaFrase directory;
//                     SCATTAFRASE_DB is not allowed (the database is <data dir>/scattafrase.sqlite).
//                     The tests still come from this checkout.
// In both modes the whole process tree is stopped on SIGTERM/SIGINT/SIGHUP, when the parent
// (Playwright) dies, and the temp data directory is deleted.
// Wheels: the standard example wheel plus the E2E fixture wheels of
// tests/e2e/fixtures/wheels, whose compositions make server draws
// deterministic (single eligible sector) without any test hook in the server.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..', '..')
const target = process.env.E2E_TARGET === 'package' ? 'package' : process.env.E2E_TARGET === 'desktop' ? 'desktop' : 'source'
// desktop: the macOS application bundle (E2E_DESKTOP_APP=<absolute path of ScattaFrase.app>), started through its own supervisor
// with its embedded Node.js, exactly as the launcher does; nothing of the caller's PATH or shell is used.
const desktopApp = process.env.E2E_DESKTOP_APP ? resolve(process.env.E2E_DESKTOP_APP) : ''
const packageDir = target === 'desktop' ? join(desktopApp, 'Contents', 'Resources', 'app') : process.env.E2E_PACKAGE_DIR ? resolve(process.env.E2E_PACKAGE_DIR) : ''
if (target === 'desktop' && (!desktopApp || !existsSync(join(desktopApp, 'Contents', 'Resources', 'runtime', 'bin', 'node')))) {
  console.error('E2E_TARGET=desktop needs E2E_DESKTOP_APP=<absolute path of ScattaFrase.app>.')
  process.exit(1)
}
if (target === 'package' && (!packageDir || !existsSync(join(packageDir, 'RELEASE.json')))) {
  console.error('E2E_TARGET=package needs E2E_PACKAGE_DIR=<absolute directory of an installed official package (with RELEASE.json)>.')
  process.exit(1)
}
const installed = target !== 'source'
const appDir = installed ? packageDir : root
const entry = join(appDir, '.output', 'server', 'index.mjs')

const dataDir = process.env.E2E_DATA_DIR ? resolve(process.env.E2E_DATA_DIR) : mkdtempSync(join(tmpdir(), 'scattafrase-e2e-'))
if (realpathSync(dirname(dataDir)) !== realpathSync(tmpdir()) || !basename(dataDir).startsWith('scattafrase-e2e-')) {
  console.error('E2E_DATA_DIR must be a scattafrase-e2e-* directory directly inside the system temp directory.')
  process.exit(1)
}
const cleanup = () => rmSync(dataDir, { recursive: true, force: true })
if (!existsSync(entry)) {
  cleanup()
  console.error(installed ? `The package in ${appDir} is not installed (no .output): run bootstrap/install first.` : 'E2E needs a production build: run `npm run build` first (npm run test:gate does it).')
  process.exit(1)
}
mkdirSync(dataDir, { recursive: true })
const secret = randomBytes(32).toString('base64url')
if (installed) writeFileSync(join(dataDir, 'config.env'), `# E2E harness: session secret of this run\nNUXT_SESSION_SECRET=${secret}\n`, { mode: 0o600 })
// E2E_REAL_SEED=fresh: a brand-new installation (nothing at all in the data directory before the first start).
const freshInstall = process.env.E2E_REAL_CATALOGS === '1' && process.env.E2E_REAL_SEED === 'fresh'
if (!freshInstall) {
  const wheelsDir = join(dataDir, 'wheels')
  mkdirSync(wheelsDir, { recursive: true })
  for (const name of readdirSync(join(appDir, 'examples', 'wheels')).filter((file) => file.endsWith('.json'))) copyFileSync(join(appDir, 'examples', 'wheels', name), join(wheelsDir, name))
  const fixtures = join(root, 'tests', 'e2e', 'fixtures', 'wheels')
  for (const name of readdirSync(fixtures).filter((file) => file.endsWith('.json'))) copyFileSync(join(fixtures, name), join(wheelsDir, name))
}
// E2E_REAL_CATALOGS=1 (tests/e2e/real-catalogs.config.ts): the REAL shipped catalogs stay enabled and no Italian
// fixture is written. E2E_REAL_SEED=personal adds a few synthetic personal phrases with their classification
// (a second instance with content for the Custom audience); without it Custom is empty.
const realCatalogs = process.env.E2E_REAL_CATALOGS === '1'
if (realCatalogs) {
  if (!freshInstall) mkdirSync(join(dataDir, '.editor'), { recursive: true })
  if (process.env.E2E_REAL_SEED === 'personal') {
    const personal = (id, text, tags) => ({ id, text, tags, hints: [1, 2, 3].map((n) => ({ id: `h${n}`, text: `Indizio sintetico ${n} per ${id}`, enabled: true })), enabled: true, notes: null })
    const write = (language, difficulty, phrases) => {
      mkdirSync(join(dataDir, 'phrases', language), { recursive: true })
      writeFileSync(join(dataDir, 'phrases', language, `${difficulty}.json`), `${JSON.stringify(phrases, null, 2)}\n`)
    }
    write('it', 'facile', [
      personal('e2e-p-it-1', 'UN PIATTO DI PROVA', ['proverbi']),
      personal('e2e-p-it-2', 'LA CASA DEL TEST', ['proverbi']),
      personal('e2e-p-it-3', 'IL CANE DI PROVA', ['proverbi'])
    ])
    write('it', 'media', [personal('e2e-p-it-4', 'UNA STORIA SINTETICA', ['proverbi'])])
    write('en', 'easy', [personal('e2e-p-en-1', 'A SYNTHETIC SENTENCE', ['proverbi'])])
    writeFileSync(join(dataDir, '.editor', 'classification.json'), `${JSON.stringify({ format: 'scattafrase-classification', version: 1, disabledCatalogs: [], phrases: {
      'e2e-p-it-2': { audience: 'junior', ageBand: '9-11', familyEligible: true },
      'e2e-p-it-3': { audience: 'junior', ageBand: '12-14', familyEligible: false }
    } }, null, 2)}\n`)
  }
} else {
mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
// The two Italian fixture records are written as personal records (own ids): with the official ids they
// would be local copies of the shipped Classic IT catalog, which the two-layer model merges with it.
{
  const legacy = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'legacy', 'phrases', 'it', 'facile.json'), 'utf8'))
  const rename = (phrase) => ({ ...phrase, id: phrase.id.replace(/^it-/, 'e2e-it-') })
  const value = Array.isArray(legacy) ? legacy.map(rename) : { ...legacy, phrases: legacy.phrases.map(rename) }
  writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), `${JSON.stringify(value, null, 2)}\n`)
}
// The password-protected test instance has additional languages. Do not alter shipped catalogs.
if (process.env.E2E_EDITOR_PASSWORD) {
  for (const language of ['en', 'de']) mkdirSync(join(dataDir, 'phrases', language), { recursive: true })
  copyFileSync(join(root, 'tests/e2e/fixtures/english.json'), join(dataDir, 'phrases', 'en', 'easy.json'))
  copyFileSync(join(root, 'tests/e2e/fixtures/german.json'), join(dataDir, 'phrases', 'de', 'leicht.json'))
}
// Deterministic Classic pools: the flows were written against the small personal fixtures above, so
// the shipped Classic catalogs are switched off in this test data directory only (an ordinary user
// setting, `.editor/classification.json`). The official Junior catalog stays on, so the Junior/Family
// flows run against the real data. Shipped catalogs are never altered.
mkdirSync(join(dataDir, '.editor'), { recursive: true })
writeFileSync(join(dataDir, '.editor', 'classification.json'), `${JSON.stringify({ format: 'scattafrase-classification', version: 1, phrases: {}, disabledCatalogs: ['classic-it', 'classic-en', 'classic-es', 'classic-fr', 'classic-de'] }, null, 2)}\n`)
}
// The server limits requests per client IP and every browser of a parallel run comes from loopback: give the suite headroom (the limiter itself is covered by integration tests).
const RATE_SCALE = process.env.E2E_RATE_LIMIT_SCALE ?? '10'
const port = process.env.E2E_PORT ?? '3210'
const editor = process.env.E2E_EDITOR_PASSWORD ? { SCATTAFRASE_EDITOR_PASSWORD: process.env.E2E_EDITOR_PASSWORD } : {}
const child =
  target === 'desktop'
    ? // The desktop supervisor with the embedded runtime. Its stdin stays open: closing it stops the server (launcher death).
      // E2E_SANDBOX_PROFILE=<file>: the server runs under a macOS sandbox profile (offline proof: no outbound network but loopback).
      spawn(...(process.env.E2E_SANDBOX_PROFILE ? ['/usr/bin/sandbox-exec', ['-f', process.env.E2E_SANDBOX_PROFILE, join(desktopApp, 'Contents', 'Resources', 'runtime', 'bin', 'node'), join(appDir, 'bootstrap', 'scripts', 'desktop-cli.mjs'), 'serve', '--data-dir', dataDir, '--port', port]] : [join(desktopApp, 'Contents', 'Resources', 'runtime', 'bin', 'node'), [join(appDir, 'bootstrap', 'scripts', 'desktop-cli.mjs'), 'serve', '--data-dir', dataDir, '--port', port]]), {
        cwd: appDir,
        stdio: ['pipe', 'inherit', 'inherit'],
        detached: true,
        env: { HOME: homedir(), PATH: '/usr/bin:/bin', HOST: '127.0.0.1', SCATTAFRASE_LOG_LEVEL: 'warn',
          SCATTAFRASE_RATE_LIMIT_SCALE: RATE_SCALE, ...editor }
      })
    : target === 'package'
    ? // The product's own start path; the secret comes from the config.env written above.
      // Variables of the caller's shell must not leak into the installation under test.
      spawn(process.execPath, [join(appDir, 'bootstrap', 'scripts', 'scattafrase.mjs'), 'start', '--data-dir', dataDir], {
        cwd: appDir,
        stdio: 'inherit',
        detached: true,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NUXT_|NITRO_|SCATTAFRASE_|E2E_)/.test(key))),
          HOST: '127.0.0.1',
          PORT: port,
          SCATTAFRASE_LOG_LEVEL: 'warn',
          SCATTAFRASE_RATE_LIMIT_SCALE: RATE_SCALE,
          ...editor
        }
      })
    : spawn(process.execPath, [entry], {
        cwd: root,
        stdio: 'inherit',
        detached: true,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOST: '127.0.0.1',
          PORT: port,
          NUXT_SESSION_SECRET: secret,
          SCATTAFRASE_DATA_DIR: dataDir,
          SCATTAFRASE_DB: join(dataDir, 'e2e.sqlite'),
          SCATTAFRASE_LOG_LEVEL: 'warn',
          SCATTAFRASE_RATE_LIMIT_SCALE: RATE_SCALE,
          ...editor
        }
      })
console.log(`[e2e] target=${target}${installed ? ` package=${appDir}` : ''} port=${port} data=${dataDir}`)

// Stop the whole tree: ask the leader (the operator CLI forwards the signal for an orderly
// stop), then SIGKILL the process group if anything is left after 5 s.
let stopping = false
const stop = (signal) => {
  if (stopping) return
  stopping = true
  try {
    child.kill(signal)
  } catch {}
  setTimeout(() => {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  }, 5_000).unref()
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(signal === 'SIGHUP' ? 'SIGTERM' : signal))
// Parent death (Playwright killed without a signal): the parent pid changes or stops existing.
const parent = process.ppid
setInterval(() => {
  let alive = process.ppid === parent
  if (alive) {
    try {
      process.kill(parent, 0)
    } catch {
      alive = false
    }
  }
  if (!alive) stop('SIGTERM')
}, 1_000).unref()
process.on('disconnect', () => stop('SIGTERM'))
child.on('exit', (code, signal) => {
  // Sweep anything the leader left behind in its group.
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {}
  cleanup()
  process.exit(code ?? (signal ? 0 : 1))
})
