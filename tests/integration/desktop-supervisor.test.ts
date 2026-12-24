import { spawnSync } from 'node:child_process'
import { hostname } from 'node:os'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { currentBootId } from '../../server/lib/ops/server-lock'
import { probeLocalSockets } from '../support/local-sockets'
import { useTempDirs } from '../support/temp-dir'

/** The desktop supervisor commands that need no built server: detection, import (copy), status, diagnostics. */

const CLI = fileURLToPath(new URL('../../bootstrap/scripts/desktop-cli.mjs', import.meta.url))
const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const sockets = await probeLocalSockets()
/** The boot record of this very PID namespace (Linux), so a lock below is provably from here; nothing elsewhere. */
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}
// Built at runtime: the export scanner blocks credential-looking literals.
const SECRET_KEY = ['NUXT', 'SESSION', 'SECRET'].join('_')
const SECRET_VALUE = ['synthetic', 'value', 'for', 'the', 'test', '0123456789'].join('-')

type Event = Record<string, unknown>
function cli(args: string[], env: Record<string, string> = {}): { code: number | null; events: Event[]; text: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env }, timeout: 30_000 })
  const events = result.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Event)
  return { code: result.status, events, text: result.stdout }
}

/** A synthetic data directory of the source distribution: config, database with one game in the lobby, a catalogue file. */
function sourceData(parent: string, name = 'scattafrase', game: { status: string; ended: string | null } = { status: 'lobby', ended: null }): string {
  const dir = join(parent, name)
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dir, 'config.env'), `${SECRET_KEY}=${SECRET_VALUE}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'phrases', 'it', 'mine.json'), '{"custom":true}')
  const db = openDatabase(join(dir, 'scattafrase.sqlite'))
  applyMigrations(db, migrations)
  db.prepare(`INSERT INTO games (id, status, created_at, ended_at, lobby_code) VALUES ('g1', ?, '2026-10-01T00:00:00.000Z', ?, 'ABCDEF')`).run(game.status, game.ended)
  closeDatabase(db)
  return dir
}

const tree = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((entry) => !/-(wal|shm)$/.test(entry))
    .sort()
const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

describe('detect-source (read only)', () => {
  it('finds the folder of the source distribution and reports whether the desktop already has data', () => {
    const home = temp.create()
    const support = process.platform === 'darwin' ? join(home, 'Library', 'Application Support') : process.platform === 'win32' ? join(home, 'AppData', 'Roaming') : join(home, '.local', 'share')
    mkdirSync(support, { recursive: true })
    sourceData(support)
    const { events } = cli(['detect-source'], { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming') })
    expect(events[0]).toMatchObject({ event: 'source', found: true, desktopHasData: false, lockActive: false })
    expect(String(events[0]?.pathDisplay)).toContain(join(process.platform === 'darwin' ? 'Application Support' : process.platform === 'win32' ? 'Roaming' : 'share', 'scattafrase'))
  })

  it('reports nothing when there is no previous installation', () => {
    const home = temp.create()
    expect(cli(['detect-source'], { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming') }).events[0]).toMatchObject({ found: false })
  })
})

describe('import-source copies and never touches the source', () => {
  it('copies config, database and content, skips the lock, checks integrity and leaves the source byte-identical', () => {
    const base = temp.create()
    const source = sourceData(base)
    // A leftover of a server that is gone: a dead process id on this host.
    writeFileSync(join(source, '.server.lock'), JSON.stringify({ pid: 2_147_483_000, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'x', ...here() }))
    const before = { tree: tree(source), db: digest(join(source, 'scattafrase.sqlite')), config: digest(join(source, 'config.env')) }
    const target = join(base, 'desktop')
    const result = cli(['import-source', '--from', source, '--data-dir', target], { HOME: base })
    // The lock file is a leftover without a live process: the source is "free", the copy must not carry it.
    expect(result.events.at(-1)).toMatchObject({ event: 'imported', integrity: 'ok' })
    expect(existsSync(join(target, '.server.lock'))).toBe(false)
    expect(readFileSync(join(target, 'phrases', 'it', 'mine.json'), 'utf8')).toBe('{"custom":true}')
    expect(digest(join(target, 'config.env'))).toBe(before.config)
    expect(tree(source)).toEqual(before.tree)
    expect(digest(join(source, 'scattafrase.sqlite'))).toBe(before.db)
  })

  it('refuses to overwrite desktop data and a source folder without ScattaFrase data', () => {
    const base = temp.create()
    const source = sourceData(base)
    const target = sourceData(base, 'desktop')
    const config = digest(join(target, 'config.env'))
    const refused = cli(['import-source', '--from', source, '--data-dir', target], { HOME: base })
    expect(refused.events.at(-1)).toMatchObject({ event: 'error', code: 'data-dir-not-empty' })
    expect(refused.code).toBe(1)
    expect(digest(join(target, 'config.env'))).toBe(config)
    const empty = join(base, 'nothing')
    mkdirSync(empty)
    expect(cli(['import-source', '--from', empty, '--data-dir', join(base, 'd2')], { HOME: base }).events.at(-1)).toMatchObject({ code: 'missing-files' })
    expect(cli(['import-source', '--from', source, '--data-dir', source], { HOME: base }).events.at(-1)).toMatchObject({ code: 'data-dir-invalid' })
  })

  it('refuses a source that a running server holds', () => {
    const base = temp.create()
    const source = sourceData(base)
    // This test process is alive and on this host: an active lock.
    writeFileSync(join(source, '.server.lock'), JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'x', ...here() }))
    const result = cli(['import-source', '--from', source, '--data-dir', join(base, 'desktop')], { HOME: base })
    expect(result.events.at(-1)).toMatchObject({ event: 'error' })
    expect(existsSync(join(base, 'desktop', 'scattafrase.sqlite'))).toBe(false)
  })
})

describe('import is staged and never follows links', () => {
  it('refuses a destination nested in the source without creating directories', () => {
    const base = temp.create()
    const source = sourceData(base)
    const target = join(source, 'nested', 'desktop')
    const before = tree(source)
    expect(cli(['import-source', '--from', source, '--data-dir', target], { HOME: base }).events.at(-1)).toMatchObject({ event: 'error', code: 'data-dir-invalid' })
    expect(tree(source)).toEqual(before)
  })

  it('a damaged source database leaves no desktop folder and no staging folder behind', () => {
    const base = temp.create()
    const source = sourceData(base)
    writeFileSync(join(source, 'scattafrase.sqlite'), Buffer.from('not a database '.repeat(300)))
    const target = join(base, 'desktop')
    const result = cli(['import-source', '--from', source, '--data-dir', target], { HOME: base })
    expect(result.events.at(-1)).toMatchObject({ event: 'error' })
    expect(existsSync(target)).toBe(false)
    expect(readdirSync(base).filter((name) => name.startsWith('desktop.import-tmp'))).toEqual([])
  })

  it('symbolic links in the source are skipped, so nothing can be written through them', () => {
    const base = temp.create()
    const source = sourceData(base)
    const previous = join(base, 'desktop.import-tmp')
    mkdirSync(previous)
    writeFileSync(join(previous, 'note'), 'preserved')
    const outside = join(base, 'outside.txt')
    writeFileSync(outside, 'private')
    symlinkSync(outside, join(source, 'phrases', 'link.json'))
    const target = join(base, 'desktop')
    expect(cli(['import-source', '--from', source, '--data-dir', target], { HOME: base }).events.at(-1)).toMatchObject({ event: 'imported' })
    expect(existsSync(join(target, 'phrases', 'link.json'))).toBe(false)
    expect(readFileSync(outside, 'utf8')).toBe('private')
    expect(readFileSync(join(previous, 'note'), 'utf8')).toBe('preserved')
  })
})

describe('status', () => {
  it('tells whether a game can be resumed, reading the database without writing it', () => {
    const base = temp.create()
    const dir = sourceData(base, 'a', { status: 'playing', ended: null })
    const before = digest(join(dir, 'scattafrase.sqlite'))
    expect(cli(['status', '--data-dir', dir], { HOME: base }).events[0]).toMatchObject({ event: 'status', state: 'free', resumable: true, playing: true })
    expect(digest(join(dir, 'scattafrase.sqlite'))).toBe(before)
    const finished = sourceData(base, 'b', { status: 'finished', ended: '2026-10-02T00:00:00.000Z' })
    expect(cli(['status', '--data-dir', finished], { HOME: base }).events[0]).toMatchObject({ resumable: false, playing: false })
  })
})

describe('diagnostics', () => {
  it('prints no secret and no personal path', () => {
    const base = temp.create()
    const dir = sourceData(base)
    const out = cli(['diagnostics', '--data-dir', dir], { HOME: base }).text
    expect(out).toContain('ScattaFrase ')
    expect(out).not.toContain(SECRET_VALUE)
    expect(out).not.toContain(base)
  })
})

describe('serve against an owner that has taken the directory but has no readable lock file yet', () => {
  // The owner here is a real listening socket; without one the same refusal is checked by ops-server-lock-nosocket.test.ts.
  it.runIf(sockets.available)(`waits briefly, then refuses with the stable in-use code (never a generic error) [needs a local socket: ${sockets.reason}]`, async () => {
    const dir = join(temp.create(), 'dati')
    mkdirSync(dir)
    // The kernel-managed endpoint of the owner: listening, but no .server.lock beside it (the window between bind and write).
    const owner = createServer((socket) => socket.destroy())
    await new Promise<void>((resolve) => owner.listen(join(dir, '.server.sock'), resolve))
    try {
      const { code, events } = cli(['serve', '--detached', '--data-dir', dir, '--port', '39155'])
      expect(code).not.toBe(0)
      expect(events.find((event) => event.event === 'error')).toMatchObject({ code: 'in-use' })
      expect(existsSync(join(dir, 'scattafrase.sqlite'))).toBe(false)
    } finally {
      await new Promise<void>((resolve) => owner.close(() => resolve()))
    }
  }, 60_000)
})
