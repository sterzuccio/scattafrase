import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { listDataBackups } from '../../server/lib/ops/data-backup'
import { SERVER_LOCK_FILE } from '../../server/lib/ops/server-lock'
import { useTempDirs } from '../support/temp-dir'

/**
 * Operator CLI against the production build: foreground start,
 * orderly stop on SIGTERM, persistence across restarts, health
 * check, refusals while running, pre-migration backup at a real startup.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))
const cli = join(root, 'bootstrap', 'scripts', 'scattafrase.mjs')
const migrations = parseMigrations(readMigrationDirectory(join(root, 'database', 'migrations')))
const LATEST = migrations.length
const temp = useTempDirs()
const children: ChildProcess[] = []

beforeAll(() => {
  if (!existsSync(join(root, '.output', 'server', 'index.mjs'))) throw new Error('Production build missing: run `npm run build` first (npm run test:gate does it).')
})

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

/** Only what the tooling needs: no inherited SCATTAFRASE_* variables or secrets. */
function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: process.env.PATH ?? '', HOME: temp.create(), ...extra }
}

function cliSync(args: string[], env: Record<string, string>) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: temp.create(), env, encoding: 'utf8', timeout: 150_000 })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

async function startServer(dataDir: string, port: number) {
  const child = spawn(process.execPath, [cli, 'start', '--data-dir', dataDir], { cwd: temp.create(), env: cleanEnv({ PORT: String(port), HOST: '127.0.0.1', SCATTAFRASE_LOG_LEVEL: 'warn' }), stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  let output = ''
  child.stdout?.on('data', (chunk) => (output += chunk))
  child.stderr?.on('data', (chunk) => (output += chunk))
  const exit = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`start exited early (${child.exitCode}):\n${output}`)
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((response) => response.json(), () => null)
    if (health?.status === 'ready') {
      // The operator CLI prints the addresses only once it has seen the server ready (after a short settle time).
      for (let wait = 0; wait < 50 && !output.includes('/join'); wait++) await new Promise((resolve) => setTimeout(resolve, 100))
      return { child, exit, health, output: () => output }
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`server not ready:\n${output}`)
}

const walSize = (dataDir: string) => (existsSync(join(dataDir, 'scattafrase.sqlite-wal')) ? statSync(join(dataDir, 'scattafrase.sqlite-wal')).size : 0)

describe('production start and orderly stop', () => {
  it('starts in the foreground, stops cleanly on SIGTERM and keeps the games across a restart', async () => {
    const dataDir = join(temp.create(), 'scattafrase-data')
    const port = await freePort()
    const first = await startServer(dataDir, port)
    expect(first.health).toMatchObject({ ok: true, schemaVersion: LATEST })
    expect(first.output()).toMatch(new RegExp(`Join \\(giocatori\\): +http://127\\.0\\.0\\.1:${port}/join`))
    expect(first.output()).toMatch(/HOST=127\.0\.0\.1: solo da questo computer/)
    expect(existsSync(join(dataDir, 'config.env'))).toBe(true)
    const created = await fetch(`http://127.0.0.1:${port}/api/games`, { method: 'POST', headers: { 'content-type': 'application/json' } })
    expect(created.status).toBe(201)
    const { code } = (await created.json()) as { code: string }

    // While running: a second server and a restore are refused, the health check reads the live server.
    const refused = cliSync(['start', '--data-dir', dataDir], cleanEnv({ PORT: String(await freePort()) })).out
    expect(refused).toMatch(/sta usando questa directory dati/)
    expect(refused).not.toMatch(/\/join|ScattaFrase 2\./) // a refusal shows the error only, never usable addresses
    expect(cliSync(['restore', 'missing.tar.gz', '--data-dir', dataDir, '--yes'], cleanEnv()).out).toMatch(/sta usando questa directory dati/)
    // No PORT given: the check finds the server through the port recorded in its lock.
    expect(cliSync(['check', '--data-dir', dataDir], cleanEnv())).toMatchObject({ status: 0 })

    first.child.kill('SIGTERM')
    expect(await first.exit).toBe(0)
    expect(existsSync(join(dataDir, SERVER_LOCK_FILE))).toBe(false)
    expect(walSize(dataDir)).toBe(0)
    const db = openDatabase(join(dataDir, 'scattafrase.sqlite'), { readonly: true })
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    closeDatabase(db)

    const second = await startServer(dataDir, port)
    const lobby = await fetch(`http://127.0.0.1:${port}/api/lobby/${code}`)
    expect(lobby.status).toBe(200)
    // A server that dies of something else than the forwarded stop (crash, OOM kill) is not a normal end.
    const serverPid = JSON.parse(readFileSync(join(dataDir, SERVER_LOCK_FILE), 'utf8')).pid as number
    expect(serverPid).not.toBe(second.child.pid)
    process.kill(serverPid, 'SIGKILL')
    expect(await second.exit).toBe(137)
  })

  it('checks health with a temporary server when none is running, and backs up before migrating an old database', async () => {
    const dataDir = temp.create()
    const db = openDatabase(join(dataDir, 'scattafrase.sqlite'))
    applyMigrations(db, migrations.slice(0, 7))
    closeDatabase(db)
    // Without configuration the check fails closed.
    expect(cliSync(['check', '--data-dir', dataDir], cleanEnv())).toMatchObject({ status: 1 })
    const port = await freePort()
    const server = await startServer(dataDir, port)
    expect(server.health.schemaVersion).toBe(LATEST)
    expect(listDataBackups(dataDir, LATEST).map((backup) => [backup.reason, backup.schemaVersion])).toEqual([['pre-migration', 7]])
    server.child.kill('SIGTERM')
    expect(await server.exit).toBe(0)
    const checked = cliSync(['check', '--data-dir', dataDir], cleanEnv())
    expect(checked.status, checked.out).toBe(0)
    expect(checked.out).toMatch(new RegExp(`OK verifica di salute: versione .*, schema ${LATEST},`))
    expect(readdirSync(dataDir)).not.toContain(SERVER_LOCK_FILE)
  })
})
