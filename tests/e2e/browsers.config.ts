// Cross-browser run of the multi-role flows and UI specs on Firefox and WebKit.
// Same servers, fixtures and reports as ../../playwright.config.ts (both E2E targets work):
//
//   E2E_ENGINE=firefox npx playwright test -c tests/e2e/browsers.config.ts --project=firefox
//   E2E_ENGINE=webkit  npx playwright test -c tests/e2e/browsers.config.ts --project=webkit
//
// E2E_ENGINE tells the helpers (tests/e2e/support/lobby.ts) which engine runs: Firefox has no
// mobile emulation, so the "phone" there is the Pixel 7 viewport without isMobile.
// Install the engines once with `npx playwright install chromium firefox webkit`.
import { resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import base from '../../playwright.config'

const argv = process.argv.join(' ')
process.env.E2E_ENGINE ??= /--project[= ]firefox/.test(argv) ? 'firefox' : /--project[= ]webkit/.test(argv) ? 'webkit' : ''

export default defineConfig({
  ...base,
  testDir: '.',
  // The servers start from the repository root, exactly as with the main config.
  webServer: [base.webServer ?? []].flat().map((server) => ({ ...server, cwd: resolve(import.meta.dirname, '..', '..') })),
  projects: [
    { name: 'firefox', testMatch: /(flows|ui)\/.*\.spec\.ts$/, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testMatch: /(flows|ui)\/.*\.spec\.ts$/, use: { ...devices['Desktop Safari'] } }
  ]
})
