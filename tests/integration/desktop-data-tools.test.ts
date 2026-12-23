import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { useTempDirs } from '../support/temp-dir'

/** Graphical backup and restore use the existing archive tools through the desktop supervisor commands. */

const CLI = fileURLToPath(new URL('../../bootstrap/scripts/desktop-cli.mjs', import.meta.url))
const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))
const temp = useTempDirs()
type Event = Record<string, unknown>

function cli(args: string[]): { code: number | null; events: Event[] } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' }, timeout: 60_000 })
  return { code: result.status, events: result.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Event) }
}

function installation(marker: string, game = 'g1'): string {
  // A path with spaces, accents and non-Latin characters, as a real home folder can have.
  const dir = join(temp.create(), 'dati è 日本 con spazi')
  mkdirSync(dir)
  const secret = ['NUXT', 'SESSION', 'SECRET'].join('_')
  write(join(dir, 'config.env'), `${secret}=${['synthetic', 'secret', 'value', '0123456789'].join('-')}\n`, { mode: 0o600 })
  const db = openDatabase(join(dir, 'scattafrase.sqlite'))
  applyMigrations(db, migrations)
  db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES (?, 'lobby', '2026-10-01T00:00:00.000Z', 'ABCDEF')`).run(game)
  closeDatabase(db)
  mkdirSync(join(dir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dir, 'phrases', 'it', 'mie.json'), marker)
  return dir
}
const games = (dir: string): string[] => {
  const db = openDatabase(join(dir, 'scattafrase.sqlite'))
  try {
    return (db.prepare('SELECT id FROM games ORDER BY id').all() as Array<{ id: string }>).map((row) => row.id)
  } finally {
    closeDatabase(db)
  }
}

describe('graphical backup and restore tools', () => {
  it('creates, lists, verifies and restores, keeping a safety copy and never the original config', () => {
    const dir = installation('versione-uno')
    const created = cli(['backup-create', '--data-dir', dir]).events.at(-1)
    expect(created).toMatchObject({ event: 'backup-created', database: true })
    const id = String(created?.id)
    const list = cli(['backups', '--data-dir', dir]).events[0] as { items: Array<{ id: string; valid: boolean; reason: string }>; folder: string }
    expect(list.items).toEqual([expect.objectContaining({ id, valid: true, reason: 'manual' })])
    expect(cli(['backup-verify', '--id', id, '--data-dir', dir]).events.at(-1)).toMatchObject({ event: 'backup-verified', database: true, reason: 'manual' })

    // The data changes after the backup, then the backup is restored.
    writeFileSync(join(dir, 'phrases', 'it', 'mie.json'), 'versione-due')
    const db = openDatabase(join(dir, 'scattafrase.sqlite'))
    db.prepare(`INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g2', 'lobby', '2026-10-02T00:00:00.000Z', 'ZZZZZZ')`).run()
    closeDatabase(db)
    const config = readFileSync(join(dir, 'config.env'), 'utf8')
    const restored = cli(['restore-backup', '--id', id, '--yes', '--data-dir', dir]).events.at(-1)
    expect(restored).toMatchObject({ event: 'restored' })
    expect(String(restored?.safetyBackup)).toContain('pre-restore')
    expect(restored?.keptCurrent).toEqual(expect.any(Array))
    expect(games(dir)).toEqual(['g1'])
    expect(readFileSync(join(dir, 'phrases', 'it', 'mie.json'), 'utf8')).toBe('versione-uno')
    expect(readFileSync(join(dir, 'config.env'), 'utf8')).toBe(config)
    // The safety copy holds the state before the restore.
    const safety = (cli(['backups', '--data-dir', dir]).events[0] as { items: Array<{ id: string; reason: string }> }).items.find((item) => item.reason === 'pre-restore')
    expect(safety).toBeTruthy()
  })

  it('without --yes a restore only verifies and changes nothing', () => {
    const dir = installation('uno')
    const id = String(cli(['backup-create', '--data-dir', dir]).events.at(-1)?.id)
    writeFileSync(join(dir, 'phrases', 'it', 'mie.json'), 'due')
    expect(cli(['restore-backup', '--id', id, '--data-dir', dir]).events.at(-1)).toMatchObject({ event: 'backup-verified' })
    expect(readFileSync(join(dir, 'phrases', 'it', 'mie.json'), 'utf8')).toBe('due')
  })

  it('refuses damaged, truncated, incomplete and unsafe archives and leaves the data untouched', () => {
    const dir = installation('uno')
    const id = String(cli(['backup-create', '--data-dir', dir]).events.at(-1)?.id)
    const folder = join(dir, 'backups', 'data')
    const archive = join(folder, readdirSync(folder).find((name) => name.endsWith('.tar.gz')) ?? '')
    const original = readFileSync(archive)
    const before = readFileSync(join(dir, 'scattafrase.sqlite'))

    write(archive, original.subarray(0, Math.floor(original.length / 2)))
    expect(cli(['restore-backup', '--id', id, '--yes', '--data-dir', dir]).events.at(-1)).toMatchObject({ event: 'error', code: 'backup-invalid' })
    write(archive, Buffer.concat([original.subarray(0, 100), Buffer.from('X'), original.subarray(101)]))
    expect(cli(['backup-verify', '--id', id, '--data-dir', dir]).events.at(-1)).toMatchObject({ code: 'backup-invalid' })
    write(archive, original)
    rmChecksum(archive)
    expect(cli(['backup-verify', '--id', id, '--data-dir', dir]).events.at(-1)).toMatchObject({ code: 'backup-invalid' })
    expect(cli(['backup-verify', '--archive', 'relative/path.tar.gz', '--data-dir', dir]).events.at(-1)).toMatchObject({ code: 'backup-invalid' })
    expect(cli(['backup-verify', '--id', '../../etc/passwd', '--data-dir', dir]).events.at(-1)).toMatchObject({ code: 'backup-invalid' })
    expect(readFileSync(join(dir, 'scattafrase.sqlite')).equals(before)).toBe(true)
  })

  it('refuses a restore while a server holds the data folder', () => {
    const dir = installation('uno')
    const id = String(cli(['backup-create', '--data-dir', dir]).events.at(-1)?.id)
    write(join(dir, '.server.lock'), JSON.stringify({ pid: process.pid, hostname: hostnameOf(), startedAt: new Date().toISOString(), appVersion: 'x' }))
    expect(cli(['restore-backup', '--id', id, '--yes', '--data-dir', dir]).events.at(-1)).toMatchObject({ event: 'error', code: 'in-use' })
  })

  it('an archive chosen from another folder (with spaces and Unicode) verifies like a listed one', () => {
    const dir = installation('uno')
    const id = String(cli(['backup-create', '--data-dir', dir]).events.at(-1)?.id)
    const folder = join(dir, 'backups', 'data')
    const external = join(temp.create(), 'copie di sicurezza è 日本')
    mkdirSync(external)
    for (const name of readdirSync(folder)) if (name.includes(id)) write(join(external, name), readFileSync(join(folder, name)))
    const picked = join(external, readdirSync(external).find((name) => name.endsWith('.tar.gz')) ?? '')
    expect(existsSync(picked)).toBe(true)
    expect(cli(['backup-verify', '--archive', picked, '--data-dir', dir]).events.at(-1)).toMatchObject({ event: 'backup-verified' })
  })
})

function rmChecksum(archive: string): void {
  spawnSync('rm', ['-f', `${archive}.sha256`])
}
function hostnameOf(): string {
  return (spawnSync('hostname', { encoding: 'utf8' }).stdout ?? '').trim()
}
