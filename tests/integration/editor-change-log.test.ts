import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'
import { createContentChangeLog } from '../../server/lib/content/change-log'
import { useTempDirs } from '../support/temp-dir'
import type { LobbyTestServer } from '../support/lobby-server'
import { createPhrase, findPhrase, getContent, phraseDraft, post, startEditorServer } from '../support/editor'

/** Migration 0008 and the metadata-only content change log. */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
const databases: SqliteDatabase[] = []
const PASSWORD = 'registro-modifiche-9'

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const db of databases.splice(0)) closeDatabase(db)
})

const migrations = parseMigrations(readMigrationDirectory(fileURLToPath(new URL('../../database/migrations', import.meta.url))))

describe('migration 0008_content_changes', () => {
  it('applies over a database created before the editor without touching game data', () => {
    const db = openDatabase(join(temp.create(), 'before-editor.sqlite'))
    databases.push(db)
    applyMigrations(db, migrations.slice(0, 7))
    db.prepare(`INSERT INTO games (id, status, created_at) VALUES ('g1', 'lobby', '2026-10-10T00:00:00.000Z')`).run()
    const result = applyMigrations(db, migrations)
    expect(result.applied.map((migration) => migration.fileName)).toEqual(['0008_content_changes.sql', '0009_round_controls.sql', '0010_automatic_games.sql', '0011_host_plans.sql', '0012_phrase_languages.sql'])
    expect(db.prepare('SELECT id FROM games').all()).toEqual([{ id: 'g1' }])
    expect(db.prepare('SELECT COUNT(*) AS n FROM content_changes').get()).toEqual({ n: 0 })
  })

  it('refuses rows outside the metadata contract', () => {
    const db = openDatabase(':memory:')
    databases.push(db)
    applyMigrations(db, migrations)
    const insert = db.prepare('INSERT INTO content_changes (at, operation, kind, item_id, backup_id, actor, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    expect(() => insert.run('t', 'phrase:rename', 'phrase', 'x', 'b', 'local', '{}')).toThrow()
    expect(() => insert.run('t', 'phrase:create', 'phrase', 'x', 'b', 'host', '{}')).toThrow()
    expect(() => insert.run('t', 'phrase:create', 'phrase', 'x', 'b', 'local', 'not json')).toThrow()
    const log = createContentChangeLog(db, { now: () => 0 })
    log.record({ operation: 'phrase:create', kind: 'phrase', itemId: 'x', backupId: 'b', actor: 'local', details: { language: 'it', text: 'NEVER STORED TEXT', count: 2 } })
    expect(log.list()[0]?.details).toEqual({ language: 'it', count: 2 })
  })
})

describe('content change log', () => {
  it('records every write with its backup and actor, never any content text', async () => {
    const dataDir = temp.create()
    const server = await startEditorServer(dataDir, { env: { SCATTAFRASE_EDITOR_PASSWORD: PASSWORD } })
    servers.push(server)
    const login = await post(server, 'login', { password: PASSWORD })
    const cookie = (login.setCookie ?? '').split(';')[0] as string
    const withSession = async <T>(work: () => Promise<T>): Promise<T> => {
      const originalFetch = globalThis.fetch
      globalThis.fetch = (input, init = {}) => originalFetch(input, { ...init, headers: { ...(init.headers as Record<string, string>), cookie } })
      try {
        return await work()
      } finally {
        globalThis.fetch = originalFetch
      }
    }
    await withSession(async () => {
      const created = await createPhrase(server, 'zz', 'log', phraseDraft({ text: 'Testo segreto', tags: ['categoria-segreta'], hints: [{ id: null, text: 'Indizio segreto', enabled: true }], notes: 'nota segreta' }))
      const entry = findPhrase(created.view, created.id)!
      await post(server, 'phrases/delete', { id: created.id, revision: entry.revision, confirm: true })
      await post(server, 'wheels/create', { id: 'registro', wheel: { name: 'Ruota segreta', segments: [{ id: null, type: 'money', value: 100 }] } })
      const view = await getContent(server)
      const imported = await post(server, 'import/commit', { source: [{ id: 'zz-x-1', text: 'Importata segreta', tags: ['t'], hints: [] }], language: 'zz', difficulty: 'x', strategy: 'keep', revision: view.revision, confirm: true })
      expect(imported.status).toBe(200)
    })
    const rows = server.runtime.db.prepare('SELECT * FROM content_changes ORDER BY id').all() as Array<Record<string, unknown>>
    expect(rows.map((row) => [row.operation, row.kind, row.item_id, row.actor])).toEqual([
      ['phrase:create', 'phrase', 'zz-log-000001', 'session'],
      ['phrase:delete', 'phrase', 'zz-log-000001', 'session'],
      ['wheel:create', 'wheel', 'registro', 'session'],
      ['content:import', 'content', null, 'session']
    ])
    for (const row of rows) expect(existsSync(join(dataDir, 'backups', 'content', String(row.backup_id), 'manifest.json'))).toBe(true)
    expect(JSON.parse(String(rows[3]?.details_json))).toMatchObject({ strategy: 'keep', source: 'phrase_file', phrasesAdded: 1 })
    const dump = JSON.stringify(rows)
    for (const secret of ['segret', 'Segret', 'SEGRET', 'Importata', PASSWORD]) expect(dump).not.toContain(secret)
  })

  it('records the server machine as the actor when no password is configured', async () => {
    const server = await startEditorServer(temp.create())
    servers.push(server)
    await createPhrase(server, 'zz', 'log', phraseDraft())
    expect(server.runtime.db.prepare('SELECT actor FROM content_changes').all()).toEqual([{ actor: 'local' }])
  })
})
