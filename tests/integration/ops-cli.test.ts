import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { listDataBackups } from '../../server/lib/ops/data-backup'
import { SERVER_LOCK_FILE } from '../../server/lib/ops/server-lock'
import { useTempDirs } from '../support/temp-dir'

/** Operator command lines, run as real processes. */

const root = fileURLToPath(new URL('../..', import.meta.url))
const migrations = parseMigrations(readMigrationDirectory(join(root, 'database', 'migrations')))
const LATEST = migrations.length
const temp = useTempDirs()

function run(script: string, args: string[], env: Record<string, string>) {
  // A clean environment: only what the command needs (no inherited SCATTAFRASE_* or secrets).
  const result = spawnSync(process.execPath, [join(root, script), ...args], { cwd: temp.create(), env: { PATH: process.env.PATH ?? '', HOME: temp.create(), ...env }, encoding: 'utf8', timeout: 60_000 })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

function legacyDataDir(): string {
  const dataDir = temp.create()
  const db = openDatabase(join(dataDir, 'scattafrase.sqlite'))
  applyMigrations(db, migrations.slice(0, 7))
  closeDatabase(db)
  return dataDir
}

const schemaOf = (dataDir: string) => {
  const db = openDatabase(join(dataDir, 'scattafrase.sqlite'), { readonly: true })
  try {
    return (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }).v
  } finally {
    closeDatabase(db)
  }
}

describe('npm run db:migrate', () => {
  it('backs up an existing database before migrating it', () => {
    const dataDir = legacyDataDir()
    const result = run('bootstrap/scripts/db.mjs', ['migrate'], { SCATTAFRASE_DATA_DIR: dataDir })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toMatch(/Backup completo prima della migrazione: .*scattafrase-data-.*\.tar\.gz/)
    expect(schemaOf(dataDir)).toBe(LATEST)
    expect(listDataBackups(dataDir, LATEST).map((backup) => [backup.reason, backup.schemaVersion])).toEqual([['pre-migration', 7]])
    // Nothing pending: no further backup.
    expect(run('bootstrap/scripts/db.mjs', ['migrate'], { SCATTAFRASE_DATA_DIR: dataDir }).out).toMatch(/Nessuna migrazione pendente/)
    expect(listDataBackups(dataDir, LATEST)).toHaveLength(1)
  })

  it('refuses to migrate while a server owns the data directory', () => {
    const dataDir = legacyDataDir()
    writeFileSync(join(dataDir, SERVER_LOCK_FILE), JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: 'x', appVersion: 'x' }))
    const result = run('bootstrap/scripts/db.mjs', ['migrate'], { SCATTAFRASE_DATA_DIR: dataDir })
    expect(result.status).toBe(1)
    expect(result.out).toMatch(/Un altro server ScattaFrase sta usando questa directory dati/)
    expect(schemaOf(dataDir)).toBe(7)
  })

  it('refuses to migrate (or create a database) in a directory left by an interrupted restore', () => {
    const dataDir = temp.create()
    writeFileSync(join(dataDir, '.restore-in-progress'), '{}')
    const result = run('bootstrap/scripts/db.mjs', ['migrate'], { SCATTAFRASE_DATA_DIR: dataDir })
    expect(result.status).toBe(1)
    expect(result.out).toMatch(/interrupted data restore/)
    expect(existsSync(join(dataDir, 'scattafrase.sqlite'))).toBe(false)
  })

  it('creates a new database without a backup', () => {
    const dataDir = join(temp.create(), 'new-data')
    mkdirSync(dataDir)
    const result = run('bootstrap/scripts/db.mjs', ['migrate'], { SCATTAFRASE_DATA_DIR: dataDir })
    expect(result.status, result.out).toBe(0)
    expect(schemaOf(dataDir)).toBe(LATEST)
    expect(listDataBackups(dataDir, LATEST)).toEqual([])
  })
})

describe('backup and restore commands', () => {
  const cli = 'bootstrap/scripts/scattafrase.mjs'

  it('backs up, lists, verifies and restores a data directory; a restore needs --yes and keeps config.env', () => {
    const dataDir = legacyDataDir()
    mkdirSync(join(dataDir, 'wheels'), { recursive: true })
    writeFileSync(join(dataDir, 'wheels', 'mia.json'), '{"v":1}')
    writeFileSync(join(dataDir, 'config.env'), 'NUXT_SESSION_SECRET=secret-that-stays-here-secret-that-stays\n')
    const env = { SCATTAFRASE_DATA_DIR: dataDir }

    const backup = run(cli, ['backup'], env)
    expect(backup.status, backup.out).toBe(0)
    const archive = /Backup completo creato: (.+\.tar\.gz)/.exec(backup.out)?.[1] as string
    expect(existsSync(`${archive}.sha256`)).toBe(true)
    expect(readFileSync(archive).includes(Buffer.from('secret-that-stays-here'))).toBe(false)
    const id = /scattafrase-data-(\d{8}T\d{9}Z-[0-9a-f]{6})-manual\.tar\.gz$/.exec(archive)?.[1] as string
    expect(run(cli, ['backups'], env).out).toContain(`${id}  ok`)
    expect(run(cli, ['verify', id], env)).toMatchObject({ status: 0, out: expect.stringMatching(/OK .*schema 7, database integro, 1 file di contenuto/) })

    writeFileSync(join(dataDir, 'wheels', 'mia.json'), '{"v":2}')
    const dry = run(cli, ['restore', archive], env)
    expect(dry.status).toBe(3)
    expect(dry.out).toMatch(/ripetere il comando con --yes/)
    expect(readFileSync(join(dataDir, 'wheels', 'mia.json'), 'utf8')).toBe('{"v":2}')

    const restored = run(cli, ['restore', id, '--yes'], { ...env })
    expect(restored.status, restored.out).toBe(0)
    expect(restored.out).toMatch(/Stato precedente salvato in: .*scattafrase-data-.*\.tar\.gz/)
    expect(readFileSync(join(dataDir, 'wheels', 'mia.json'), 'utf8')).toBe('{"v":1}')
    expect(readFileSync(join(dataDir, 'config.env'), 'utf8')).toContain('secret-that-stays-here')
  })

  it('refuses a damaged archive and reports a missing data directory', () => {
    const dataDir = legacyDataDir()
    const env = { SCATTAFRASE_DATA_DIR: dataDir }
    const archive = /Backup completo creato: (.+\.tar\.gz)/.exec(run(cli, ['backup'], env).out)?.[1] as string
    const bytes = readFileSync(archive)
    bytes[100] = bytes[100]! ^ 0xff
    writeFileSync(archive, bytes)
    expect(run(cli, ['verify', archive], env)).toMatchObject({ status: 1, out: expect.stringMatching(/checksum mismatch/) })
    expect(run(cli, ['restore', archive, '--yes'], env)).toMatchObject({ status: 1, out: expect.stringMatching(/checksum mismatch/) })
    expect(run(cli, ['backup'], { SCATTAFRASE_DATA_DIR: join(dataDir, 'missing') })).toMatchObject({ status: 1, out: expect.stringMatching(/Directory dati inesistente/) })
  })

  it('prints the optional systemd unit without installing or enabling anything', () => {
    const dataDir = temp.create()
    const result = run(cli, ['service', '--user', 'scattafrase', '--data-dir', dataDir], {})
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain('User=scattafrase')
    expect(result.out).toContain(`Environment=SCATTAFRASE_DATA_DIR=${dataDir}`)
    expect(result.out).not.toMatch(/systemctl (enable|start)/)
  })
})
