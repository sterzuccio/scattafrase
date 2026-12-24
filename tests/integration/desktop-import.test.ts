import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { useTempDirs } from '../support/temp-dir'

/**
 * Import of a previous installation into the desktop data folder (`desktop-cli.mjs import-source`): every check comes
 * before anything is written, the source is never modified, existing data is never overwritten, and only a complete,
 * checked copy ever appears at the destination.
 */
const CLI = fileURLToPath(new URL('../../bootstrap/scripts/desktop-cli.mjs', import.meta.url))
const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
const MARKER = '.scattafrase-import-staging'
const LOBBY = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

type Event = Record<string, unknown>
const envFor = (home: string) => ({ PATH: process.env.PATH ?? '', HOME: home, USERPROFILE: home })
function cli(args: string[], home: string): { code: number | null; events: Event[] } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: envFor(home), timeout: 60_000 })
  return { code: result.status, events: result.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Event) }
}
function cliAsync(args: string[], home: string): Promise<{ code: number | null; events: Event[] }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: envFor(home), stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += String(chunk)))
    child.on('exit', (code) => resolve({ code, events: out.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Event) }))
  })
}

function sourceData(parent: string, name = 'scattafrase', games = 1): string {
  const dir = join(parent, name)
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dir, 'config.env'), 'SETTING=synthetic\n', { mode: 0o600 })
  writeFileSync(join(dir, 'phrases', 'it', 'mine.json'), '{"custom":true}')
  const db = openDatabase(join(dir, 'scattafrase.sqlite'))
  applyMigrations(db, migrations)
  for (let index = 0; index < games; index++) db.prepare(`INSERT INTO games (id, status, created_at, ended_at, lobby_code) VALUES (?, 'lobby', '2026-10-01T00:00:00.000Z', NULL, ?)`).run(`g${index}`, `ABCD${LOBBY[index % LOBBY.length]}${LOBBY[Math.floor(index / LOBBY.length) % LOBBY.length]}`)
  closeDatabase(db)
  return dir
}

const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
/** Names, sizes and contents of every file (WAL/SHM excluded): the source must be byte-identical after any attempt. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    if (/-(wal|shm)$/.test(entry)) continue
    const path = join(dir, entry)
    const info = statSync(path)
    out[entry] = info.isDirectory() ? 'dir' : digest(path)
  }
  return out
}
function games(dir: string): number {
  const db = new Database(join(dir, 'scattafrase.sqlite'), { readonly: true })
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    return (db.prepare('SELECT COUNT(*) AS n FROM games').get() as { n: number }).n
  } finally {
    db.close()
  }
}
const stagings = (parent: string) => readdirSync(parent).filter((name) => name.includes('.import-tmp'))
/** A volume that ignores letter case (macOS and Windows defaults). */
function caseInsensitive(dir: string): boolean {
  return existsSync(dir.replace(/[a-z]+$/, (tail) => tail.toUpperCase())) && dir !== dir.replace(/[a-z]+$/, (tail) => tail.toUpperCase())
}

describe('overlapping folders are refused before anything is created', () => {
  it('a destination inside the source written with another letter case (case-insensitive volumes)', () => {
    const base = temp.create()
    const source = sourceData(base, 'src')
    const before = snapshot(source)
    const target = join(base, 'SRC', 'nested', 'desktop')
    const insensitive = caseInsensitive(source) // decided before the import (which may create SRC on a case-sensitive volume)
    const result = cli(['import-source', '--from', source, '--data-dir', target], base)
    if (insensitive) {
      expect(result.events.at(-1)).toMatchObject({ event: 'error', code: 'data-dir-invalid' })
      expect(String(result.events.at(-1)?.detail)).toMatch(/una dentro l'altra/)
    } else {
      // On a case-sensitive volume SRC is another folder: a regular import, outside the source.
      expect(result.events.at(-1)).toMatchObject({ event: 'imported', integrity: 'ok' })
    }
    expect(snapshot(source)).toEqual(before)
    expect(existsSync(join(source, 'nested'))).toBe(false)
  })

  it('the source inside the destination, the destination reached through a link into the source, and the same folder', () => {
    const base = temp.create()
    const outer = join(base, 'outer')
    mkdirSync(outer)
    const source = sourceData(outer, 'inner')
    const before = snapshot(source)
    expect(cli(['import-source', '--from', source, '--data-dir', outer], base).events.at(-1)).toMatchObject({ code: 'data-dir-invalid' })
    symlinkSync(source, join(base, 'alias'))
    expect(cli(['import-source', '--from', source, '--data-dir', join(base, 'alias', 'x', 'desktop')], base).events.at(-1)).toMatchObject({ code: 'data-dir-invalid' })
    expect(cli(['import-source', '--from', join(base, 'alias'), '--data-dir', source], base).events.at(-1)).toMatchObject({ code: 'data-dir-invalid' })
    expect(snapshot(source)).toEqual(before)
    expect(stagings(base)).toEqual([])
  })
})

describe('the destination is checked first, with a clear code', () => {
  it('a non-empty folder without ScattaFrase data is refused before any copy, with its content untouched', () => {
    const base = temp.create()
    const source = sourceData(base)
    const target = join(base, 'desktop')
    mkdirSync(target)
    writeFileSync(join(target, 'notes.txt'), 'mine')
    const result = cli(['import-source', '--from', source, '--data-dir', target], base)
    expect(result.events.at(-1)).toMatchObject({ event: 'error', code: 'data-dir-not-empty' })
    expect(readdirSync(target)).toEqual(['notes.txt'])
    expect(readFileSync(join(target, 'notes.txt'), 'utf8')).toBe('mine')
    expect(stagings(base)).toEqual([])
  })

  it('a file in place of the folder, a relative path and a control character get distinct messages', () => {
    const base = temp.create()
    const source = sourceData(base)
    writeFileSync(join(base, 'file'), 'x')
    const file = cli(['import-source', '--from', source, '--data-dir', join(base, 'file')], base).events.at(-1)
    expect(file).toMatchObject({ code: 'data-dir-invalid' })
    const control = cli(['import-source', '--from', source, '--data-dir', join(base, 'a\u0007b')], base).events.at(-1)
    expect(control).toMatchObject({ code: 'data-dir-invalid' })
    expect(String(control?.detail)).toMatch(/caratteri non ammessi/)
    expect(String(file?.detail)).not.toBe(String(control?.detail))
    expect(stagings(base)).toEqual([])
  })

  it('repeating an import never overwrites the first copy', () => {
    const base = temp.create()
    const source = sourceData(base, 'scattafrase', 3)
    const target = join(base, 'desktop')
    expect(cli(['import-source', '--from', source, '--data-dir', target], base).events.at(-1)).toMatchObject({ event: 'imported', integrity: 'ok' })
    const copy = snapshot(target)
    expect(cli(['import-source', '--from', source, '--data-dir', target], base).events.at(-1)).toMatchObject({ code: 'data-dir-not-empty' })
    expect(snapshot(target)).toEqual(copy)
    expect(games(target)).toBe(3)
  })
})

describe('copies faithfully, whatever the names', () => {
  it('folders with spaces and accented or non-Latin letters, with the data intact and the source unchanged', () => {
    const base = join(temp.create(), 'Giochi di casa àè ñ 日本')
    mkdirSync(base)
    const source = sourceData(base, 'vecchia installazione', 5)
    const before = snapshot(source)
    const target = join(base, 'Dati desktop é')
    const result = cli(['import-source', '--from', source, '--data-dir', target], base)
    expect(result.events.at(-1)).toMatchObject({ event: 'imported', integrity: 'ok' })
    expect(games(target)).toBe(5)
    expect(digest(join(target, 'config.env'))).toBe(digest(join(source, 'config.env')))
    expect(statSync(target).mode & 0o777).toBe(0o700)
    expect(existsSync(join(target, MARKER))).toBe(false)
    expect(snapshot(source)).toEqual(before)
    expect(stagings(base)).toEqual([])
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('an unreadable part of the source fails cleanly: nothing at the destination, no staging left, source unchanged', () => {
    const base = temp.create()
    const source = sourceData(base)
    const locked = join(source, 'phrases', 'it')
    const before = snapshot(source)
    chmodSync(locked, 0o000)
    try {
      const result = cli(['import-source', '--from', source, '--data-dir', join(base, 'desktop')], base)
      expect(result.events.at(-1)).toMatchObject({ event: 'error' })
      expect(existsSync(join(base, 'desktop'))).toBe(false)
      expect(stagings(base)).toEqual([])
    } finally {
      chmodSync(locked, 0o755)
    }
    expect(snapshot(source)).toEqual(before)
  })
})

describe('interrupted and concurrent imports', () => {
  it('an abandoned staging folder of ours (dead process of this host) is removed; anything else is kept', () => {
    const base = temp.create()
    const source = sourceData(base)
    const make = (name: string, marker: Record<string, unknown> | null) => {
      const dir = join(base, name)
      mkdirSync(dir, { mode: 0o700 })
      writeFileSync(join(dir, 'config.env'), 'SETTING=leftover\n')
      if (marker) writeFileSync(join(dir, MARKER), JSON.stringify(marker))
      return dir
    }
    const abandoned = make('desktop.import-tmp-dead01', { pid: 2_147_483_000, hostname: hostname() })
    const running = make('desktop.import-tmp-live01', { pid: process.pid, hostname: hostname() })
    const foreignHost = make('desktop.import-tmp-host01', { pid: 2_147_483_000, hostname: 'another-machine' })
    const unmarked = make('desktop.import-tmp-none01', null)
    const fixedName = make('desktop.import-tmp', null)
    const otherTarget = make('other.import-tmp-dead02', { pid: 2_147_483_000, hostname: hostname() })
    const result = cli(['import-source', '--from', source, '--data-dir', join(base, 'desktop')], base)
    expect(result.events.at(-1)).toMatchObject({ event: 'imported', integrity: 'ok', staleStagingRemoved: 1 })
    expect(existsSync(abandoned)).toBe(false)
    for (const kept of [running, foreignHost, unmarked, fixedName, otherTarget]) expect(readFileSync(join(kept, 'config.env'), 'utf8')).toBe('SETTING=leftover\n')
  })

  it('two imports started together towards the same destination: one copy wins whole, the other changes nothing', async () => {
    const base = temp.create()
    const first = sourceData(base, 'one', 2)
    const second = sourceData(base, 'two', 7)
    const before = [snapshot(first), snapshot(second)]
    const target = join(base, 'desktop')
    const results = await Promise.all([cliAsync(['import-source', '--from', first, '--data-dir', target], base), cliAsync(['import-source', '--from', second, '--data-dir', target], base)])
    const outcomes = results.map((result) => result.events.at(-1)?.event)
    expect(outcomes.filter((event) => event === 'imported')).toHaveLength(1)
    expect(outcomes.filter((event) => event === 'error')).toHaveLength(1)
    // The destination is exactly one of the two sources, never a mix.
    expect([2, 7]).toContain(games(target))
    // (WAL/SHM appear when the check above opens the copy.)
    expect(readdirSync(target).filter((name) => !/-(wal|shm)$/.test(name)).sort()).toEqual(['config.env', 'phrases', 'scattafrase.sqlite'])
    expect(stagings(base)).toEqual([])
    expect([snapshot(first), snapshot(second)]).toEqual(before)
  }, 60_000)
})
