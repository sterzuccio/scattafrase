import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { E2E_EDITOR_PASSWORD, lockedPort as configuredLockedPort } from './tests/e2e/support/editor-env'

// E2E_TARGET=source (default): the production build of this checkout (.output).
// E2E_TARGET=package: an installed official package (E2E_PACKAGE_DIR=<absolute dir>), started through
// its own operator CLI; the tests always come from this checkout. See tests/e2e/README.md.
// E2E_TARGET=desktop: the macOS application (E2E_DESKTOP_APP=<absolute path of ScattaFrase.app>), started through its own
// supervisor and embedded Node.js; it is an installed layout like `package` (the database lives in the data directory).
const desktop = process.env.E2E_TARGET === 'desktop'
const target = process.env.E2E_TARGET === 'package' || desktop ? 'package' : 'source'
if (process.env.E2E_TARGET && !['source', 'package', 'desktop'].includes(process.env.E2E_TARGET)) throw new Error(`E2E_TARGET must be "source", "package" or "desktop", got "${process.env.E2E_TARGET}"`)
if (target === 'package') {
  if (desktop && !process.env.E2E_DESKTOP_APP) throw new Error('E2E_TARGET=desktop needs E2E_DESKTOP_APP=<absolute path of ScattaFrase.app>')
  if (!desktop && !process.env.E2E_PACKAGE_DIR) throw new Error('E2E_TARGET=package needs E2E_PACKAGE_DIR=<absolute directory of an installed official package>')
  // The package database is <data dir>/scattafrase.sqlite (a release refuses SCATTAFRASE_DB).
  process.env.E2E_DB_FILE ??= 'scattafrase.sqlite'
}

/**
 * Two free loopback ports, chosen once by the runner and inherited by the workers (package mode):
 * random OS-assigned ports, or the first free ones of E2E_PORT_RANGE=<from>-<to> (e.g. 3560-3579).
 */
function freePorts(): [number, number] {
  const script = `const n=require('node:net');const range=(process.env.E2E_PORT_RANGE||'').split('-').map(Number);
const free=(p)=>new Promise((ok)=>{const s=n.createServer();s.once('error',()=>ok(false));s.listen(p,'127.0.0.1',()=>s.close(()=>ok(true)))});
(async()=>{const found=[];
if(range.length===2){for(let p=range[0];p<=range[1]&&found.length<2;p++)if(await free(p))found.push(p)}
else{const a=n.createServer(),b=n.createServer();await new Promise((ok)=>a.listen(0,'127.0.0.1',()=>b.listen(0,'127.0.0.1',ok)));found.push(a.address().port,b.address().port);a.close();b.close()}
console.log(found.join(' '))})()`
  const [first, second] = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' }).stdout.trim().split(' ').map(Number)
  if (!first || !second) throw new Error('No free loopback ports found (E2E_PORT_RANGE?)')
  return [first, second]
}
if (target === 'package' && !process.env.E2E_PORT) {
  const [main, locked] = freePorts()
  process.env.E2E_PORT = String(main)
  process.env.E2E_LOCKED_PORT ??= String(locked)
}
if (!process.env.TEST_WORKER_INDEX && !process.env.E2E_BANNER_PRINTED) {
  process.env.E2E_BANNER_PRINTED = '1'
  console.log(`[e2e] ${target === 'package' ? `${desktop ? `DESKTOP_APP_E2E (app ${process.env.E2E_DESKTOP_APP})` : `RELEASE_PACKAGE_E2E (package ${process.env.E2E_PACKAGE_DIR})`}` : 'SOURCE_E2E (this checkout .output)'}`)
}

const port = Number(process.env.E2E_PORT ?? 3210)
const baseURL = `http://127.0.0.1:${port}`

// Temporary data directory of the E2E server, created once by the runner and
// inherited by the workers through the environment, so flows can seed game
// state in the server's SQLite file. start-server.mjs deletes it on exit.
process.env.E2E_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-'))
// A second server with an editor password (its own data directory),
// for the editor login flow; the main server has no password (server-machine access).
const lockedPort = configuredLockedPort()
process.env.E2E_LOCKED_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-'))

/**
 * E2E runs against the production build (`npm run build` first), started by
 * tests/e2e/support/start-server.mjs with an isolated temporary database.
 * Only Chromium is required (`npx playwright install chromium`).
 */
const EDITOR_CONTENT_SPECS = /flows\/(content-editor|editor-audience)\.spec\.ts$/

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  // Limit concurrent browsers on small QA machines without changing timeouts or retries.
  ...(process.env.E2E_WORKERS ? { workers: Number(process.env.E2E_WORKERS) } : {}),
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [
    [process.env.CI ? 'line' : 'list'],
    // E2E_JSON=<file>: JSON report for tests/e2e/support/matrix.mjs.
    ...(process.env.E2E_JSON ? [['json', { outputFile: process.env.E2E_JSON }] as ['json', { outputFile: string }]] : [])
  ],
  // The report says which target produced it (SOURCE_E2E or RELEASE_PACKAGE_E2E).
  metadata: { e2eTarget: desktop ? 'DESKTOP_APP_E2E' : target === 'package' ? 'RELEASE_PACKAGE_E2E' : 'SOURCE_E2E', ...(target === 'package' ? { packageDir: desktop ? process.env.E2E_DESKTOP_APP : process.env.E2E_PACKAGE_DIR } : {}) },
  use: {
    baseURL,
    trace: 'retain-on-failure'
  },
  webServer: [
    {
      command: 'node tests/e2e/support/start-server.mjs',
      url: `${baseURL}/api/health`,
      env: { E2E_PORT: String(port), E2E_DATA_DIR: process.env.E2E_DATA_DIR },
      reuseExistingServer: false,
      timeout: 60_000,
      // SIGTERM lets start-server.mjs stop the server and delete its temp data.
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      stdout: 'pipe',
      stderr: 'pipe'
    },
    {
      command: 'node tests/e2e/support/start-server.mjs',
      url: `http://127.0.0.1:${lockedPort}/api/health`,
      env: { E2E_PORT: String(lockedPort), E2E_DATA_DIR: process.env.E2E_LOCKED_DATA_DIR, E2E_EDITOR_PASSWORD },
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      stdout: 'pipe',
      stderr: 'pipe'
    }
  ],
  projects: [
    { name: 'server', testMatch: /server\/.*\.spec\.ts$/ },
    { name: 'desktop', testMatch: /ui\/.*\.spec\.ts$/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', testMatch: /ui\/.*\.spec\.ts$/, use: { ...devices['Pixel 7'] } },
    // Multi-role flows: each test opens its own Board/Host/Player browser contexts (desktop, 16:9 or Pixel 7).
    { name: 'flows', testMatch: /flows\/.*\.spec\.ts$/, testIgnore: EDITOR_CONTENT_SPECS, use: { ...devices['Desktop Chrome'] } },
    // Specs that import, restore backups or switch catalogs on the shared server: they change the content every other
    // flow reads, so they run after the flows and one at a time.
    { name: 'editor-content', testMatch: EDITOR_CONTENT_SPECS, dependencies: ['flows'], workers: 1, use: { ...devices['Desktop Chrome'] } }
  ]
})
