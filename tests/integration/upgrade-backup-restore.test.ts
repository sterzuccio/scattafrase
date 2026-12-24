import { readyPlans } from '../../app/composables/eveningPlan'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CLASSIFICATION_FILE, OVERRIDES_FILE } from '../../server/lib/content/classification'
import { contentFingerprint } from '../../server/lib/content/lineage'
import { EDITOR_META_FILE, emptyEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { NOTICES_FILE } from '../../server/lib/content/upgrade-notice'
import { closeDatabase, openDatabase } from '../../server/lib/db/connection'
import { parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createDataBackup, DataBackupError, restoreDataBackup, verifyDataBackup } from '../../server/lib/ops/data-backup'
import { startServerRuntime, type ServerRuntime } from '../../server/lib/startup'
import type { StoredPhrase } from '../../shared/content/editor'
import { useTempDirs } from '../support/temp-dir'

/**
 * Full data backup and restore across the upgrade: a backup of an earlier
 * release restored on this version, a backup of this version restored on
 * itself, and refused/failed restores that change nothing. Everything the
 * user owns is compared: games, sessions, history, saved plans and automatic
 * configurations (database rows), personal phrases, customizations, hidden
 * records, classifications, disabled catalogs, personal wheels, content
 * backups. Synthetic data only. `SF_BACKUP_RESTORE_OUT`: optional CSV of the checks.
 */

const REPO = fileURLToPath(new URL('../..', import.meta.url))
const sources = readMigrationDirectory(join(REPO, 'database', 'migrations'))
const migrations = parseMigrations(sources)
const LATEST = migrations.length
const secret = 'test-fixture-not-a-real-secret-B4c7K2m9P1x5'
const temp = useTempDirs()
const runtimes: ServerRuntime[] = []
const OUT = process.env.SF_BACKUP_RESTORE_OUT
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close()
})

function record(row: Record<string, string | number | boolean>): void {
  if (!OUT) return
  if (!existsSync(OUT)) writeFileSync(OUT, `${Object.keys(row).join(',')}\n`)
  appendFileSync(OUT, `${Object.values(row).map((value) => String(value).replaceAll(',', ';')).join(',')}\n`)
}

/** This version on a data directory, with the real catalogs of the repository (read only). */
function start(dataDir: string, appVersion = 'candidate'): ServerRuntime {
  const runtime = startServerRuntime({ env: { NUXT_SESSION_SECRET: secret, SCATTAFRASE_DATA_DIR: dataDir }, mode: 'production', cwd: REPO, migrations: sources, appVersion, logSink: () => {} })
  runtimes.push(runtime)
  return runtime
}
function stop(runtime: ServerRuntime): void {
  runtime.close()
  runtimes.splice(runtimes.indexOf(runtime), 1)
}
const dbPath = (dataDir: string) => join(dataDir, 'scattafrase.sqlite')
const writeJson = (root: string, path: string, value: unknown) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`)
}
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

/** Every user table, rows sorted: equal dumps mean the database content is the same. */
function dumpDatabase(path: string): Record<string, unknown[]> {
  const db = openDatabase(path, { readonly: true })
  try {
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((row) => row.name)
    return Object.fromEntries(tables.map((table) => [table, (db.prepare(`SELECT * FROM "${table}"`).all() as unknown[]).map((row) => JSON.stringify(row)).sort()]))
  } finally {
    closeDatabase(db)
  }
}

/** Content files of the data directory with their digests (database, locks, backups archives and notices excluded). */
function contentDigests(dataDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dataDir, { recursive: true }).map(String)) {
    const path = join(dataDir, entry)
    const rel = relative(dataDir, path)
    if (!statSync(path).isFile() || rel.startsWith('backups/data') || rel.startsWith('scattafrase.sqlite') || rel === NOTICES_FILE || rel.startsWith('.editor/imports') || rel.includes('.lock') || rel.startsWith('.server')) continue
    out[rel] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return out
}

/** What the game draws and what the editor knows, per record. */
function catalogState(runtime: ServerRuntime) {
  const phrases = runtime.lobby.catalog.phrases
  const view = runtime.editor.service.view()
  return {
    playable: phrases.length,
    byOrigin: phrases.reduce<Record<string, number>>((acc, phrase) => ({ ...acc, [phrase.origin]: (acc[phrase.origin] ?? 0) + 1 }), {}),
    personal: phrases.filter((phrase) => phrase.origin !== 'official').map((phrase) => `${phrase.id}|${phrase.origin}|${phrase.audience}|${phrase.ageBand}|${phrase.familyEligible}|${phrase.text}`).sort(),
    hidden: view.phrases.hidden.map((item) => item.id).sort(),
    disabled: view.phrases.catalogs.filter((catalog) => !catalog.enabled).map((catalog) => catalog.id).sort(),
    wheels: runtime.lobby.wheels.wheels.map((wheel) => wheel.id).sort()
  }
}

const itFacile = () => readJson<StoredPhrase[]>(join(REPO, 'examples', 'phrases', 'it', 'facile.json'))

/**
 * An installation of the previous release (2.0 layout, same database schema):
 * games with sessions, history and plans in the database; personal phrases, a
 * customized official record (2.0 bootstrap copy), a deleted one, a wheel and
 * an editor content backup in the data directory. No sidecars of this version.
 */
function previousRelease(): { dataDir: string; hostToken: string; customized: string; deleted: string; personal: string } {
  const dataDir = temp.create()
  const runtime = start(dataDir, '2.0.0-rc.2')
  const game = runtime.lobby.service.createGame()
  runtime.lobby.service.joinGame({ code: game.code, username: 'Anna' })
  runtime.lobby.service.joinGame({ code: game.code, username: 'Bruno' })
  runtime.lobby.service.changePlan(game.gameId, { action: 'save', revision: 0, plan: readyPlans()[0]! })
  runtime.db.prepare("INSERT INTO games (id, status, created_at, lobby_code) VALUES ('g-finished', 'finished', '2026-10-01T20:00:00.000Z', NULL)").run()
  runtime.db.prepare("INSERT INTO phrase_usage (game_id, phrase_id, use_count) VALUES ('g-finished', 'it-easy-000001', 1)").run()
  stop(runtime)
  const facile = itFacile()
  const customized = { ...facile[0]!, text: 'Testo cambiato dal gestore' }
  const deleted = facile[1]!
  const personal: StoredPhrase = { id: 'it-facile-900001', text: 'Frase scritta a mano', tags: ['personale'], hints: [{ id: 'h1', text: 'Aiuto', enabled: true }], enabled: true, notes: null }
  writeJson(dataDir, 'phrases/it/facile.json', [customized, ...facile.slice(2), personal])
  writeJson(dataDir, EDITOR_META_FILE, JSON.parse(serializeEditorMeta({ ...emptyEditorMeta(), managed: { phrases: true, wheels: true }, retired: { phrases: [deleted.id], hints: [], wheels: [] } })))
  writeJson(dataDir, 'wheels/serata.json', { id: 'serata', name: 'Serata', segments: [{ id: 's1', type: 'money', value: 300 }, { id: 's2', type: 'money', value: 500 }] })
  writeJson(dataDir, 'backups/content/20261001T200000000Z-abcdef/manifest.json', { note: 'editor backup of the earlier release' })
  // The earlier release has no notices sidecar.
  rmSync(join(dataDir, '.editor', 'notices.json'), { force: true })
  return { dataDir, hostToken: game.hostToken as string, customized: customized.id, deleted: deleted.id, personal: personal.id }
}

describe('backup of the previous release restored on this version', () => {
  it('everything comes back; the five Classic catalogs join, nothing personal is lost; integrity and checksums verified', () => {
    const old = previousRelease()
    const databaseBefore = dumpDatabase(dbPath(old.dataDir))
    const contentBefore = contentDigests(old.dataDir)
    const backup = createDataBackup({ dataDir: old.dataDir, databasePath: dbPath(old.dataDir), reason: 'manual', appVersion: '2.0.0-rc.2' })
    expect(verifyDataBackup(backup.archive, { latestSchema: LATEST, database: { migrations, workDir: temp.create() } }).warnings).toEqual([])
    const checksum = readFileSync(backup.checksumFile, 'utf8')
    expect(checksum).toBe(`${createHash('sha256').update(readFileSync(backup.archive)).digest('hex')}  ${backup.archive.split('/').at(-1)}\n`)

    // A new machine: this version, empty data directory, the backup restored before the first start.
    const target = temp.create()
    const result = restoreDataBackup({ dataDir: target, databasePath: dbPath(target), archivePath: backup.archive, appVersion: 'candidate', migrations })
    expect(result.preRestoreBackup).toBeNull()
    expect(dumpDatabase(dbPath(target))).toEqual(databaseBefore)
    expect(contentDigests(target)).toEqual(contentBefore)

    const runtime = start(target)
    // Restored data of an earlier release: an upgrade (the information notice is pending).
    expect(runtime.notices.current()).toEqual({ notice: { id: 'official-catalogs' } })
    expect(runtime.lobby.service.resolveHostSession(old.hostToken)).not.toBeNull()
    const state = catalogState(runtime)
    expect(state.playable).toBe(7300 - 1 + 1)
    expect(state.hidden).toEqual([old.deleted])
    expect(state.disabled).toEqual([])
    expect(state.personal).toEqual([`${old.customized}|modified|classic|null|false|TESTO CAMBIATO DAL GESTORE`, `${old.personal}|personal|classic|null|false|FRASE SCRITTA A MANO`])
    expect(state.wheels).toContain('serata')
    expect(runtime.lobby.service.plans(runtime.lobby.service.resolveHostSession(old.hostToken)!.gameId).plans).toHaveLength(1)
    stop(runtime)
    // Starting wrote nothing into the restored content.
    expect(contentDigests(target)).toEqual(contentBefore)
    record({ scenario: 'rc2-backup->candidate', database: 'identical', content: 'identical', playable: state.playable, hidden: state.hidden.length, personal: state.personal.length, result: 'PASS' })
  })
})

describe('backup of this version restored on this version', () => {
  it('disabled catalogs, classifications and customizations are part of the backup and come back exactly', () => {
    const old = previousRelease()
    let runtime = start(old.dataDir)
    // This version's own choices: Classic EN and DE off, a personal Junior record, a customization with its base.
    const official = runtime.lobby.catalog.phrases.find((phrase) => phrase.id === old.customized)!
    writeJson(old.dataDir, CLASSIFICATION_FILE, { format: 'scattafrase-classification', version: 1, phrases: { [old.personal]: { audience: 'junior', ageBand: '6-8', familyEligible: true } }, disabledCatalogs: ['classic-de', 'classic-en'] })
    const original = itFacile()[0]!
    writeJson(old.dataDir, OVERRIDES_FILE, { format: 'scattafrase-overrides', version: 1, base: { [official.id]: contentFingerprint(original) } })
    runtime.editor.service.view()
    stop(runtime)
    runtime = start(old.dataDir)
    const stateBefore = catalogState(runtime)
    expect(stateBefore.disabled).toEqual(['classic-de', 'classic-en'])
    expect(stateBefore.personal).toContain(`${old.personal}|personal|junior|6-8|true|FRASE SCRITTA A MANO`)
    stop(runtime)
    const databaseBefore = dumpDatabase(dbPath(old.dataDir))
    const contentBefore = contentDigests(old.dataDir)
    const backup = createDataBackup({ dataDir: old.dataDir, databasePath: dbPath(old.dataDir), reason: 'manual', appVersion: 'candidate' })
    expect(backup.manifest.files.map((file) => file.path)).toEqual(expect.arrayContaining([`content/${CLASSIFICATION_FILE}`, `content/${OVERRIDES_FILE}`, `content/${EDITOR_META_FILE}`]))
    // The notices state and the import staging are not content.
    expect(backup.manifest.files.some((file) => file.path.includes('notices') || file.path.includes('imports'))).toBe(false)

    // Changes after the backup: catalogs back on, classification dropped, a game added.
    runtime = start(old.dataDir)
    writeJson(old.dataDir, CLASSIFICATION_FILE, { format: 'scattafrase-classification', version: 1, phrases: {}, disabledCatalogs: [] })
    rmSync(join(old.dataDir, OVERRIDES_FILE))
    runtime.lobby.service.createGame()
    stop(runtime)
    expect(dumpDatabase(dbPath(old.dataDir))).not.toEqual(databaseBefore)

    const result = restoreDataBackup({ dataDir: old.dataDir, databasePath: dbPath(old.dataDir), archivePath: backup.archive, appVersion: 'candidate', migrations })
    expect(result.preRestoreBackup).not.toBeNull()
    expect(dumpDatabase(dbPath(old.dataDir))).toEqual(databaseBefore)
    expect(contentDigests(old.dataDir)).toEqual(contentBefore)
    runtime = start(old.dataDir)
    expect(catalogState(runtime)).toEqual(stateBefore)
    // The pre-restore backup holds the replaced state (undo of the restore).
    const undo = verifyDataBackup(result.preRestoreBackup!.archive, { latestSchema: LATEST })
    expect(undo.content.map((entry) => entry.path)).toContain(`content/${CLASSIFICATION_FILE}`)
    stop(runtime)
    record({ scenario: 'candidate-backup->candidate', database: 'identical', content: 'identical', playable: stateBefore.playable, hidden: stateBefore.hidden.length, personal: stateBefore.personal.length, result: 'PASS' })
  })

  it('a damaged or altered backup is refused and the data stay exactly as they were', () => {
    const old = previousRelease()
    const backup = createDataBackup({ dataDir: old.dataDir, databasePath: dbPath(old.dataDir), reason: 'manual', appVersion: 'candidate' })
    const runtime = start(old.dataDir)
    runtime.lobby.service.createGame()
    stop(runtime)
    const databaseBefore = dumpDatabase(dbPath(old.dataDir))
    const contentBefore = contentDigests(old.dataDir)
    const bytes = readFileSync(backup.archive)
    const middle = Math.floor(bytes.length / 2)
    bytes[middle] = (bytes[middle] as number) ^ 0xff
    const damaged = join(temp.create(), backup.archive.split('/').at(-1)!)
    writeFileSync(damaged, bytes)
    expect(() => restoreDataBackup({ dataDir: old.dataDir, databasePath: dbPath(old.dataDir), archivePath: damaged, appVersion: 'candidate', migrations })).toThrow(DataBackupError)
    expect(dumpDatabase(dbPath(old.dataDir))).toEqual(databaseBefore)
    expect(contentDigests(old.dataDir)).toEqual(contentBefore)
    expect(readdirSync(old.dataDir).filter((name) => name.startsWith('.restore'))).toEqual([])
    record({ scenario: 'damaged-backup-refused', database: 'unchanged', content: 'unchanged', playable: 0, hidden: 0, personal: 0, result: 'PASS' })
  })
})
