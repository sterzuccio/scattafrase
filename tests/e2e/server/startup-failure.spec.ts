import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'

// Source target: the built server is started directly, as the tests always did.
// Package target (E2E_TARGET=package, see tests/e2e/README.md): an installed release refuses a
// direct server start without the operator tooling, so the same three behaviours are checked
// through the product's own start path (`scattafrase.mjs start --data-dir`), which prints the
// release-layout messages (the secret lives in config.env, a bad data directory is refused by the CLI).
const packaged = process.env.E2E_TARGET === 'package'
// The desktop application has its own supervisor (tests/unit/desktop-supervisor and the desktop QA script cover its refusals); the operator CLI needs npm.
test.skip(process.env.E2E_TARGET === 'desktop', 'covered by the desktop supervisor tests')
const appDir = packaged ? resolve(process.env.E2E_PACKAGE_DIR ?? '') : process.cwd()
const entry = resolve(appDir, '.output/server/index.mjs')
const cli = resolve(appDir, 'bootstrap/scripts/scattafrase.mjs')
// Never listens: every case fails before the port is bound.
const unusedPort = String(Number(process.env.E2E_PORT ?? 3210) + 2)

// Start from the caller's environment minus every app variable, so a developer's
// exported SCATTAFRASE_* / NUXT_* values cannot change which stage fails.
const baseEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NUXT_|NITRO_|SCATTAFRASE_|E2E_)/.test(key))) as Record<string, string>

/** Runs a command until it exits, collecting stdout and stderr. */
function run(args: string[], env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: appDir, env: { ...baseEnv(), HOST: '127.0.0.1', PORT: unusedPort, ...env } })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error(`server did not exit:\n${output}`))
    }, 30_000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      done({ code, output })
    })
  })
}

/** Source: the built server; package: the product's start command on that data directory. */
const runServer = (env: Record<string, string>, dataDir: string) =>
  packaged ? run([cli, 'start', '--data-dir', dataDir], env) : run([entry], { SCATTAFRASE_DATA_DIR: dataDir, ...env })

test.describe(`production startup fails fast with a clear message (${packaged ? 'package' : 'source'} layout)`, () => {
  let dir: string
  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'scattafrase-startup-'))
  })
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('missing session secret', async () => {
    // Package: config.env exists (the installation made it) but holds no secret.
    if (packaged) writeFileSync(join(dir, 'config.env'), '# no secret\n', { mode: 0o600 })
    const { code, output } = await runServer({}, dir)
    expect(code).toBe(1)
    expect(output).toContain('startup failed at stage "config"')
    expect(output).toContain('NUXT_SESSION_SECRET: is missing')
  })

  test('placeholder session secret from .env.example is never accepted', async () => {
    const placeholder = 'change-me-with-a-long-random-value'
    if (packaged) writeFileSync(join(dir, 'config.env'), `NUXT_SESSION_SECRET=${placeholder}\n`, { mode: 0o600 })
    const { code, output } = await runServer(packaged ? {} : { NUXT_SESSION_SECRET: placeholder }, dir)
    expect(code).toBe(1)
    expect(output).toContain('NUXT_SESSION_SECRET: is a placeholder')
    expect(output).not.toContain(placeholder)
  })

  test('unusable data directory', async () => {
    const file = join(dir, 'not-a-directory')
    writeFileSync(file, '')
    const { code, output } = await runServer({ NUXT_SESSION_SECRET: randomBytes(32).toString('base64url') }, file)
    expect(code).toBe(1)
    if (packaged) {
      // The operator CLI refuses the path before any server code runs, naming the cause.
      expect(output).toContain('ERRORE Il percorso della directory dati esiste ma non è una directory.')
    } else {
      expect(output).toContain('startup failed at stage "data-dir"')
    }
  })

  // Release layout only (a development checkout accepts the direct server start, covered above).
  if (packaged) {
    test('the release server entry refuses to run without the operator tooling', async () => {
      const withoutDir = await run([entry], {})
      expect(withoutDir.code).toBe(1)
      expect(withoutDir.output).toContain('SCATTAFRASE_DATA_DIR')
      const withoutConfig = await run([entry], { SCATTAFRASE_DATA_DIR: dir })
      expect(withoutConfig.code).toBe(1)
      // RC1 prints English, RC2 localises the operator messages (Italian): same cause, named by file.
      expect(withoutConfig.output).toMatch(/config\.env (missing in the data directory|manca nella directory dati)/)
    })
  }
})
