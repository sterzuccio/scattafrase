import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { E2E_EDITOR_PASSWORD, lockedPort as configuredLockedPort } from './tests/e2e/support/editor-env'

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
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  // Limit concurrent browsers on small QA machines without changing timeouts or retries.
  ...(process.env.E2E_WORKERS ? { workers: Number(process.env.E2E_WORKERS) } : {}),
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'line' : 'list',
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
    { name: 'flows', testMatch: /flows\/.*\.spec\.ts$/, use: { ...devices['Desktop Chrome'] } }
  ]
})
