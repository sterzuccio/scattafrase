import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitFiles } from '../../server/lib/content/atomic'
import { BACKUPS_DIR, BACKUP_RETENTION, createBackup, listBackups, listManagedFiles, loadBackup, pruneBackups } from '../../server/lib/content/backups'
import { EDITOR_META_FILE, emptyEditorMeta, serializeEditorMeta } from '../../server/lib/content/meta'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()
const PHRASES = `${JSON.stringify([{ id: 'p1', text: 'IL TEMPO VOLA', tags: ['a'], hints: [], enabled: true, notes: null }], null, 2)}\n`
const WHEEL = `${JSON.stringify({ id: 'standard', name: 'S', segments: [{ id: 's1', type: 'money', value: 100 }] })}\n`

function seeded(): string {
  const data = temp.create()
  commitFiles(data, [
    { path: 'phrases/it/facile.json', content: PHRASES },
    { path: 'wheels/standard.json', content: WHEEL },
    { path: EDITOR_META_FILE, content: serializeEditorMeta(emptyEditorMeta()) }
  ])
  // Not managed content: never backed up.
  mkdirSync(join(data, 'presets'), { recursive: true })
  writeFileSync(join(data, 'presets', 'serata.json'), '{}')
  writeFileSync(join(data, 'scattafrase.sqlite'), 'db')
  return data
}

describe('content backups', () => {
  it('copies only the managed content with a manifest of hashes', () => {
    const data = seeded()
    const id = createBackup(data, 'phrase:create', Date.parse('2026-10-11T08:00:00.000Z'))
    expect(id).toMatch(/^20261011T080000000Z-[0-9a-f]{6}$/)
    const dir = join(data, BACKUPS_DIR, id)
    expect(readdirSync(dir).sort()).toEqual(['.editor', 'manifest.json', 'phrases', 'wheels'])
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
    expect(manifest.files.map((file: { path: string }) => file.path)).toEqual(['.editor/meta.json', 'phrases/it/facile.json', 'wheels/standard.json'])
    expect(manifest.files[1].sha256).toBe(createHash('sha256').update(PHRASES).digest('hex'))
    expect(loadBackup(data, id).files.map((file) => file.content)).toEqual(listManagedFiles(data).map((file) => file.content))
    expect(JSON.stringify(manifest)).not.toContain('sqlite')
  })

  it('keeps the most recent 20 backups', () => {
    const data = seeded()
    const ids: string[] = []
    for (let index = 0; index < BACKUP_RETENTION + 3; index++) ids.push(createBackup(data, 'test', Date.parse('2026-10-11T08:00:00.000Z')))
    expect(new Set(ids).size).toBe(ids.length)
    mkdirSync(join(data, BACKUPS_DIR, '.staging-abandoned'), { recursive: true })
    expect(pruneBackups(data)).toBe(3)
    const left = listBackups(data)
    expect(left).toHaveLength(BACKUP_RETENTION)
    expect(left.map((backup) => backup.id)).toEqual(ids.slice(3).reverse())
    expect(existsSync(join(data, BACKUPS_DIR, '.staging-abandoned'))).toBe(false)
  })

  it('refuses a damaged backup: wrong hash, missing file, invalid content or manifest', () => {
    const data = seeded()
    const tampered = createBackup(data, 'test', Date.now())
    writeFileSync(join(data, BACKUPS_DIR, tampered, 'wheels', 'standard.json'), WHEEL.replace('100', '999'))
    expect(() => loadBackup(data, tampered)).toThrow(/hash mismatch/)

    const missing = createBackup(data, 'test', Date.now())
    writeFileSync(join(data, BACKUPS_DIR, missing, 'manifest.json'), readFileSync(join(data, BACKUPS_DIR, missing, 'manifest.json'), 'utf8').replace('"wheels/standard.json"', '"wheels/other.json"'))
    expect(() => loadBackup(data, missing)).toThrow()

    const invalid = createBackup(data, 'test', Date.now())
    const broken = '{ "id": "standard" }'
    const manifestPath = join(data, BACKUPS_DIR, invalid, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.files = manifest.files.map((file: { path: string }) => (file.path === 'wheels/standard.json' ? { ...file, sha256: createHash('sha256').update(broken).digest('hex') } : file))
    writeFileSync(manifestPath, JSON.stringify(manifest))
    writeFileSync(join(data, BACKUPS_DIR, invalid, 'wheels', 'standard.json'), broken)
    expect(() => loadBackup(data, invalid)).toThrow()

    const outside = createBackup(data, 'test', Date.now())
    const outsideManifest = JSON.parse(readFileSync(join(data, BACKUPS_DIR, outside, 'manifest.json'), 'utf8'))
    outsideManifest.files[0].path = '../../scattafrase.sqlite'
    writeFileSync(join(data, BACKUPS_DIR, outside, 'manifest.json'), JSON.stringify(outsideManifest))
    expect(() => loadBackup(data, outside)).toThrow()

    expect(() => loadBackup(data, '../../etc')).toThrow()
    const valid = createBackup(data, 'test', Date.now())
    const listed = new Map(listBackups(data).map((backup) => [backup.id, backup.valid]))
    expect([listed.get(tampered), listed.get(missing), listed.get(invalid), listed.get(outside), listed.get(valid)]).toEqual([false, false, false, false, true])
  })
})
