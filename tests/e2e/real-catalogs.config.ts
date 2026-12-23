// Extended qualification suite: the REAL shipped catalogs (Classic IT/EN/ES/FR/DE, Junior IT, Family) drive
// complete rounds through the interface. It is NOT part of the ordinary gate (`npx playwright test` never
// reaches tests/e2e/real-catalogs/): run it explicitly, after `npm run build`:
//
//   npx playwright test -c tests/e2e/real-catalogs.config.ts
//   E2E_REAL_EVIDENCE_DIR=<dir> E2E_WORKERS=2 npx playwright test -c tests/e2e/real-catalogs.config.ts --grep "Classic"
//
// Four servers (own temporary data directories, started by tests/e2e/support/start-server.mjs with E2E_REAL_CATALOGS=1):
//   instance A  real catalogs only, Custom audience empty        (baseURL)
//   instance B  real catalogs + a few synthetic personal phrases (E2E_REAL_URL_B)
//   instance C  brand-new installation, instance D existing data before the first start (upgrade notice)
// Ports: E2E_REAL_PORT (default 3310) and E2E_REAL_PORT + 1. Results: <E2E_REAL_EVIDENCE_DIR>/REAL-CATALOG-E2E.csv
// and AUDIENCE-MATRIX.csv (one PASS row per combination that passed every assertion).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const portA = Number(process.env.E2E_REAL_PORT ?? 3310)
const portB = portA + 1
process.env.E2E_REAL_URL_B = `http://127.0.0.1:${portB}`
// Instance C is a brand-new installation, instance D an existing one (personal content before the first start): upgrade notice.
process.env.E2E_REAL_URL_FRESH = `http://127.0.0.1:${portA + 2}`
process.env.E2E_REAL_URL_UPGRADE = `http://127.0.0.1:${portA + 3}`
process.env.E2E_REAL_URL_UPGRADE_ESC = `http://127.0.0.1:${portA + 4}`
const dirA = (process.env.E2E_REAL_DIR_A ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-')))
const dirB = (process.env.E2E_REAL_DIR_B ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-')))
const dirC = (process.env.E2E_REAL_DIR_C ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-')))
const dirD = (process.env.E2E_REAL_DIR_D ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-')))
const dirE = (process.env.E2E_REAL_DIR_E ??= mkdtempSync(join(tmpdir(), 'scattafrase-e2e-')))
// Tests that seed in-game state (Board with many players) open the database of instance A.
process.env.E2E_DATA_DIR = dirA
const cwd = resolve(import.meta.dirname, '..', '..')
const server = (port: number, dataDir: string, seed: string) => ({
  command: 'node tests/e2e/support/start-server.mjs',
  cwd,
  url: `http://127.0.0.1:${port}/api/health`,
  env: { E2E_PORT: String(port), E2E_DATA_DIR: dataDir, E2E_REAL_CATALOGS: '1', E2E_REAL_SEED: seed },
  reuseExistingServer: false,
  timeout: 60_000,
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
  stdout: 'pipe' as const,
  stderr: 'pipe' as const
})

export default defineConfig({
  testDir: './real-catalogs',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './real-catalogs/global-setup.ts',
  fullyParallel: false,
  ...(process.env.E2E_WORKERS ? { workers: Number(process.env.E2E_WORKERS) } : { workers: 2 }),
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [[process.env.CI ? 'line' : 'list'], ...(process.env.E2E_JSON ? [['json', { outputFile: process.env.E2E_JSON }] as ['json', { outputFile: string }]] : [])],
  metadata: { e2eTarget: 'REAL_CATALOG_E2E' },
  use: { baseURL: `http://127.0.0.1:${portA}`, trace: 'retain-on-failure' },
  webServer: [server(portA, dirA, ''), server(portB, dirB, 'personal'), server(portA + 2, dirC, 'fresh'), server(portA + 3, dirD, 'personal'), server(portA + 4, dirE, 'personal')],
  projects: [{ name: 'real-catalogs', use: { ...devices['Desktop Chrome'] } }]
})
