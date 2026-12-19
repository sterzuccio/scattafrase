import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'

const entry = resolve('.output/server/index.mjs')

/** Runs the production server with a given environment until it exits. */
function runServer(env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((done, fail) => {
    // Start from the caller's environment minus every app variable, so a developer's
    // exported SCATTAFRASE_* / NUXT_* values cannot change which stage fails.
    const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NUXT_|SCATTAFRASE_)/.test(key)))
    const child = spawn(process.execPath, [entry], { env: { ...baseEnv, HOST: '127.0.0.1', PORT: '3299', ...env } })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error(`server did not exit:\n${output}`))
    }, 15_000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      done({ code, output })
    })
  })
}

test.describe('production startup fails fast with a clear message', () => {
  let dir: string
  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'scattafrase-startup-'))
  })
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('missing session secret', async () => {
    const { code, output } = await runServer({ SCATTAFRASE_DATA_DIR: dir })
    expect(code).toBe(1)
    expect(output).toContain('startup failed at stage "config"')
    expect(output).toContain('NUXT_SESSION_SECRET: is missing')
  })

  test('placeholder session secret from .env.example is never accepted', async () => {
    const placeholder = 'change-me-with-a-long-random-value'
    const { code, output } = await runServer({ SCATTAFRASE_DATA_DIR: dir, NUXT_SESSION_SECRET: placeholder })
    expect(code).toBe(1)
    expect(output).toContain('NUXT_SESSION_SECRET: is a placeholder')
    expect(output).not.toContain(placeholder)
  })

  test('unusable data directory', async () => {
    const file = join(dir, 'not-a-directory')
    writeFileSync(file, '')
    const { code, output } = await runServer({ SCATTAFRASE_DATA_DIR: file, NUXT_SESSION_SECRET: randomBytes(32).toString('base64url') })
    expect(code).toBe(1)
    expect(output).toContain('startup failed at stage "data-dir"')
  })
})
