import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { listManagedFiles } from '../../server/lib/content/backups'
import { createUpgradeNotices, hasPreviousInstallation, NOTICES_FILE } from '../../server/lib/content/upgrade-notice'
import { createLogger, type LogRecord } from '../../server/lib/logger'
import { useTempDirs } from '../support/temp-dir'
import { createGame, http, joinGame, type LobbyTestServer } from '../support/lobby-server'
import { startEditorServer } from '../support/editor'

/**
 * One-time information notice after an upgrade: new installation vs upgrade,
 * shown once, persisted only in its own sidecar (never in content files or
 * content backups), Host session only. Synthetic data directories.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const clock = createManualClock(Date.UTC(2026, 11, 23))
function notices(dataDir: string, previousInstallation: boolean) {
  const logs: LogRecord[] = []
  const service = createUpgradeNotices({ dataDir, previousInstallation, clock, logger: createLogger({ level: 'debug', sink: (record) => logs.push(record) }) })
  return { service, logs }
}

/** A data directory as an earlier version leaves it: one personal phrase file (synthetic). */
function earlierInstallation(): string {
  const dataDir = temp.create()
  mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
  writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), `${JSON.stringify([{ id: 'mia-1', text: 'Prova personale', tags: ['prova'], hints: [], enabled: true, notes: null }], null, 2)}\n`)
  return dataDir
}

const digest = (dataDir: string) =>
  readdirSync(dataDir, { recursive: true })
    .map(String)
    .filter((entry) => !entry.startsWith('.editor') && statSync(join(dataDir, entry)).isFile())
    .sort()
    .map((entry) => `${entry}:${createHash('sha256').update(readFileSync(join(dataDir, entry))).digest('hex')}`)

describe('new installation or upgrade', () => {
  it('signals of an earlier start: database, content files, editor sidecars, backups; an empty directory is new', () => {
    const empty = temp.create()
    expect(hasPreviousInstallation(empty, false)).toBe(false)
    expect(hasPreviousInstallation(empty, true)).toBe(true)
    expect(hasPreviousInstallation(earlierInstallation(), false)).toBe(true)
    const editor = temp.create()
    mkdirSync(join(editor, '.editor'))
    // An empty editor directory alone is not data.
    expect(hasPreviousInstallation(editor, false)).toBe(false)
    writeFileSync(join(editor, '.editor', 'meta.json'), '{}')
    expect(hasPreviousInstallation(editor, false)).toBe(true)
    const backups = temp.create()
    mkdirSync(join(backups, 'backups', 'data'), { recursive: true })
    expect(hasPreviousInstallation(backups, false)).toBe(true)
    const emptyPhrases = temp.create()
    mkdirSync(join(emptyPhrases, 'phrases'))
    expect(hasPreviousInstallation(emptyPhrases, false)).toBe(false)
  })

  it('new installation: no notice, now or at later starts (when the database exists)', () => {
    const dataDir = temp.create()
    expect(notices(dataDir, false).service.current()).toEqual({ notice: null })
    expect(JSON.parse(readFileSync(join(dataDir, NOTICES_FILE), 'utf8'))).toMatchObject({ format: 'scattafrase-notices', installation: 'new', notices: { 'official-catalogs': 'dismissed' } })
    expect(notices(dataDir, true).service).toMatchObject({ installation: 'new' })
    expect(notices(dataDir, true).service.current()).toEqual({ notice: null })
  })

  it('upgrade: shown until dismissed, then never again (also at later upgrades); content untouched and never backed up', () => {
    const dataDir = earlierInstallation()
    const before = digest(dataDir)
    const first = notices(dataDir, true).service
    expect(first.installation).toBe('upgrade')
    expect(first.current()).toEqual({ notice: { id: 'official-catalogs' } })
    // A restart before the dismissal shows it again.
    expect(notices(dataDir, true).service.current()).toEqual({ notice: { id: 'official-catalogs' } })
    expect(first.dismiss('official-catalogs')).toEqual({ notice: null })
    expect(first.dismiss('official-catalogs')).toEqual({ notice: null })
    expect(notices(dataDir, true).service.current()).toEqual({ notice: null })
    expect(digest(dataDir)).toEqual(before)
    expect(listManagedFiles(dataDir).map((file) => file.path)).not.toContain(NOTICES_FILE)
    // Only the sidecar was added in the editor directory, with no content and no personal data.
    expect(readdirSync(join(dataDir, '.editor'))).toEqual(['notices.json'])
    expect(readFileSync(join(dataDir, NOTICES_FILE), 'utf8')).not.toMatch(/mia-1|Prova/)
  })

  it('an unreadable or unknown sidecar is left untouched and shows nothing', () => {
    for (const content of ['{ damaged', JSON.stringify({ format: 'scattafrase-notices', version: 9 })]) {
      const dataDir = earlierInstallation()
      mkdirSync(join(dataDir, '.editor'), { recursive: true })
      writeFileSync(join(dataDir, NOTICES_FILE), content)
      const { service, logs } = notices(dataDir, true)
      expect(service.current()).toEqual({ notice: null })
      service.dismiss('official-catalogs')
      expect(readFileSync(join(dataDir, NOTICES_FILE), 'utf8')).toBe(content)
      expect(logs.some((record) => record.level === 'warn')).toBe(true)
    }
  })

  it('a data directory where the sidecar cannot be written: the notice is shown and the failure only logged', () => {
    const dataDir = earlierInstallation()
    // `.editor` is a file: the sidecar directory cannot be created.
    writeFileSync(join(dataDir, '.editor'), 'not a directory')
    const { service, logs } = notices(dataDir, true)
    expect(service.current()).toEqual({ notice: { id: 'official-catalogs' } })
    expect(service.dismiss('official-catalogs')).toEqual({ notice: null })
    expect(logs.filter((record) => record.message === 'notices sidecar not written')).toHaveLength(2)
  })
})

describe('over HTTP (Host session only)', () => {
  it('upgrade: the Host sees the notice and dismisses it; no session, Players and foreign origins are refused; a restart keeps it dismissed', async () => {
    const dataDir = earlierInstallation()
    let server = await startEditorServer(dataDir)
    servers.push(server)
    expect(server.runtime.notices.installation).toBe('upgrade')
    expect(await http(server, 'GET', '/api/session/notice')).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHORIZED' } } })
    const game = await createGame(server)
    const player = await joinGame(server, game.code, 'Anna')
    expect(await http(server, 'GET', '/api/session/notice', { cookie: player.playerCookie })).toMatchObject({ status: 401 })
    expect(await http(server, 'GET', '/api/session/notice', { cookie: game.hostCookie })).toMatchObject({ status: 200, body: { notice: { id: 'official-catalogs' } } })
    expect(await http(server, 'POST', '/api/session/notice', { cookie: game.hostCookie, body: { id: 'unknown' } })).toMatchObject({ status: 400 })
    expect(await http(server, 'POST', '/api/session/notice', { cookie: game.hostCookie, origin: 'http://evil.example', body: { id: 'official-catalogs' } })).toMatchObject({ status: 403 })
    expect(await http(server, 'POST', '/api/session/notice', { cookie: player.playerCookie, body: { id: 'official-catalogs' } })).toMatchObject({ status: 401 })
    expect(await http(server, 'GET', '/api/session/notice', { cookie: game.hostCookie })).toMatchObject({ body: { notice: { id: 'official-catalogs' } } })
    expect(await http(server, 'POST', '/api/session/notice', { cookie: game.hostCookie, body: { id: 'official-catalogs' } })).toMatchObject({ status: 200, body: { notice: null } })
    await server.close()
    servers.length = 0
    server = await startEditorServer(dataDir)
    servers.push(server)
    expect(server.runtime.notices.installation).toBe('upgrade')
    expect(await http(server, 'GET', '/api/session/notice', { cookie: game.hostCookie })).toMatchObject({ status: 200, body: { notice: null } })
  })

  it('new installation: never shown, also after the database was created', async () => {
    const dataDir = temp.create()
    let server = await startEditorServer(dataDir)
    servers.push(server)
    const game = await createGame(server)
    expect(await http(server, 'GET', '/api/session/notice', { cookie: game.hostCookie })).toMatchObject({ status: 200, body: { notice: null } })
    await server.close()
    servers.length = 0
    expect(existsSync(join(dataDir, NOTICES_FILE))).toBe(true)
    server = await startEditorServer(dataDir)
    servers.push(server)
    expect(server.runtime.notices.installation).toBe('new')
    const again = await createGame(server)
    expect(await http(server, 'GET', '/api/session/notice', { cookie: again.hostCookie })).toMatchObject({ body: { notice: null } })
  })
})
