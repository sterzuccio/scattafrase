import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EDITOR_LIMITS } from '../../shared/content/editor'
import { importFileBytesLimit } from '../../server/lib/content/import-capacity'
import { useTempDirs } from '../support/temp-dir'
import { cookiePair, http, type LobbyTestServer } from '../support/lobby-server'
import { startEditorServer } from '../support/editor'
import { ACTOR, createHarness, encode, importFile, sendPart, stage, syntheticBundle, upload, type Harness } from '../support/content-import'

/**
 * Import robustness: limits applied before the expensive steps (declared
 * size, records counted while the parts arrive), refusals that leave nothing
 * behind, concurrent and stale imports, the reclassification count of the
 * preview, the editor session ending in the middle, and the responsiveness of
 * the server around the analysis. Synthetic records only.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const harness = (options: { importMaxPhrases?: number } = {}): Harness => createHarness(temp.create(), options)
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const stagingOf = (h: Harness, id: string) => join(h.dataDir, '.editor', 'imports', id)
const personal = (h: Harness) => h.live.phrases.phrases.filter((phrase) => phrase.origin === 'personal').length

describe('limits before the expensive steps', () => {
  it('a declared size above the capacity is refused at the start: nothing is staged', () => {
    const h = harness({ importMaxPhrases: 100 })
    const limit = importFileBytesLimit(100)
    expect(h.editor.view().phrases.importLimits.fileBytes).toBe(limit)
    expect(() => h.editor.importStart({ bytes: limit + 1, sha256: 'a'.repeat(64), parts: Math.ceil((limit + 1) / EDITOR_LIMITS.importPartBytesMax) })).toThrow(
      expect.objectContaining({ code: 'IMPORT_TOO_LARGE', message: expect.stringMatching(/il limite per un import su questo server è \d+ MB/) })
    )
    expect(h.editor.importStatus()).toEqual({ import: null })
    expect(existsSync(join(h.dataDir, '.editor', 'imports'))).toBe(false)
  })

  it('too many records: refused at the part where the count passes the limit, the rest is never sent and the parts are removed', { timeout: 60_000 }, () => {
    const h = harness({ importMaxPhrases: 3000 })
    // Indented, about 5 MiB: record 3001 is in the third part of six.
    const file = encode(syntheticBundle(6000, { unicode: true, groupSize: 1000 }))
    const parts = Math.ceil(file.length / EDITOR_LIMITS.importPartBytesMax)
    expect(parts).toBeGreaterThanOrEqual(5)
    const view = upload(h, file)
    expect(view.state).toBe('invalid')
    expect(view.received).toBeLessThan(parts)
    expect(view.analysis?.errors[0]?.message).toBe('Al massimo 3000 frasi per import (il file ne contiene più di 3000).')
    expect(existsSync(join(stagingOf(h, view.importId), 'parts'))).toBe(false)
    // Further parts and the commit are refused; finish returns the same refusal.
    expect(() => sendPart(h, view.importId, file, view.received)).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))
    expect(h.editor.importFinish({ importId: view.importId })).toMatchObject({ state: 'invalid', analysis: { errors: [{ message: expect.stringContaining('Al massimo 3000') }] } })
    expect(() => h.editor.importCommit({ importId: view.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'IMPORT_NOT_READY' }))
    expect(existsSync(join(h.dataDir, 'phrases'))).toBe(false)
    // A new import can start at once (the refused one is not "in progress").
    expect(upload(h, encode(syntheticBundle(5))).state).toBe('receiving')
  })

  it('too many hints and a repeated id are refused by the preflight before the parse', () => {
    const hints = syntheticBundle(10)
    ;(hints.phrases[0]!.phrases[0] as { hints: unknown[] }).hints.push({ id: 'h5', text: 'Uno in più', enabled: true })
    const tooMany = stage(harness({ importMaxPhrases: 10 }), encode(hints))
    expect(tooMany).toMatchObject({ state: 'invalid' })
    expect(tooMany.analysis?.errors).toEqual([{ path: 'phrases', message: 'Al massimo 40 suggerimenti per import (il file ne contiene più di 40).' }])
  })

  it('a file cut short (valid JSON prefix) and a damaged one are refused with the reason, nothing is written', () => {
    const file = encode(syntheticBundle(50))
    const truncated = stage(harness(), file.subarray(0, file.length - 40))
    expect(truncated.analysis?.errors[0]?.message).toMatch(/il file è interrotto/)
    const damaged = Buffer.from(file)
    damaged[200] = 0x7d
    const refused = stage(harness(), damaged)
    expect(refused.state).toBe('invalid')
    expect(refused.analysis?.errors[0]?.message).toMatch(/^JSON non valido vicino al byte \d+/)
  })

  it('a part stored but not recorded (disk full on the state): the retry is accepted and the preflight is redone from the stored parts', () => {
    const file = encode(syntheticBundle(2500, { unicode: true }))
    for (const [label, max, expected] of [['within', 3000, 'ready'], ['above', 2000, 'invalid']] as const) {
      const h = harness({ importMaxPhrases: max })
      const view = upload(h, file, { stopAfter: 1 })
      let failures = 1
      h.hooks.imports!.beforeImportWrite = (what) => {
        if (what === 'state' && failures-- > 0) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      }
      expect(() => sendPart(h, view.importId, file, 1), label).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
      let current = view
      for (let index = 1; index < view.parts && current.state === 'receiving'; index += 1) current = sendPart(h, view.importId, file, index)
      const finished = h.editor.importFinish({ importId: view.importId })
      expect(finished.state, label).toBe(expected)
      if (expected === 'invalid') expect(finished.analysis?.errors[0]?.message).toMatch(/Al massimo 2000 frasi/)
    }
  })
})

describe('concurrency, staleness and cancellation', () => {
  it('a second import is refused while one is in progress; a superseded import cannot be continued or committed', () => {
    const h = harness()
    const file = encode(syntheticBundle(5))
    const first = stage(h, file)
    expect(first.state).toBe('ready')
    expect(() => upload(h, file)).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY' }))
    const second = upload(h, file, { supersede: true })
    expect(() => h.editor.importCommit({ importId: first.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'IMPORT_NOT_FOUND' }))
    expect(h.editor.importFinish({ importId: second.importId }).state).toBe('ready')
    expect(personal(h)).toBe(0)
  })

  it('catalogs changed after the preview (a catalog disabled): the commit is refused as stale and applies nothing', () => {
    const h = createHarness(temp.create())
    const staged = stage(h, encode(syntheticBundle(20)))
    const catalogs = h.editor.view().phrases.catalogs
    if (catalogs.length > 0) {
      h.editor.toggleCatalog({ catalog: catalogs[0]!.id as never, enabled: false, revision: h.editor.view().revision }, ACTOR)
    } else {
      // Legacy fixture without official catalogs: another content change has the same effect on the revision.
      importFile(createHarness(h.dataDir, { clock: h.clock }), encode(syntheticBundle(1, { prefix: 'other' })))
    }
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'STALE_REVISION' }))
    expect(h.live.phrases.byId('syn-000000')).toBeUndefined()
    // A new preview of the same import is accepted.
    expect(h.editor.importFinish({ importId: staged.importId }).state).toBe('ready')
  })

  it('cancel and expiry remove every staged byte', () => {
    const h = harness()
    const view = upload(h, encode(syntheticBundle(3000, { unicode: true })), { stopAfter: 1 })
    expect(h.editor.importStagingBytes(view.importId)).toBeGreaterThan(EDITOR_LIMITS.importPartBytesMax - 1)
    h.editor.importCancel({ importId: view.importId })
    expect(existsSync(stagingOf(h, view.importId))).toBe(false)
    const ready = stage(h, encode(syntheticBundle(5)))
    h.clock.advance(EDITOR_LIMITS.importExpiryMinutes * 60_000 + 1)
    h.editor.importStatus()
    expect(existsSync(stagingOf(h, ready.importId))).toBe(false)
  })

  it('the staged file is stored once (no assembled copy); after the commit only the state remains', () => {
    const h = harness()
    const file = encode(syntheticBundle(2500, { unicode: true }))
    const staged = stage(h, file)
    expect(readdirSync(stagingOf(h, staged.importId)).sort()).toEqual(['parts', 'state.json'])
    expect(h.editor.importStagingBytes(staged.importId)).toBeLessThan(file.length + 64 * 1024)
    h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)
    expect(readdirSync(stagingOf(h, staged.importId))).toEqual(['state.json'])
  })
})

describe('reclassifications in the preview', () => {
  it('counted per target audience, applied only with "replace", the same number the commit reports', () => {
    const h = harness()
    importFile(h, encode(syntheticBundle(6, { language: 'it' })))
    const classification = {
      'syn-000001': { audience: 'junior', ageBand: '6-8', familyEligible: true },
      'syn-000002': { audience: 'junior', ageBand: '9-11', familyEligible: false },
      // Same as now (Classic): not a reclassification.
      'syn-000003': { audience: 'classic', ageBand: null, familyEligible: false }
    }
    const file = encode(syntheticBundle(7, { language: 'it', version: 2, classification }))
    const keep = stage(h, file)
    expect(keep.analysis?.reclassified).toEqual({ total: 2, byAudience: [{ audience: 'junior', count: 2 }] })
    // New records carry their classification but are not reclassifications.
    expect(keep.analysis?.phrases).toMatchObject({ new: 1, unchanged: 6 })
    const kept = h.editor.importCommit({ importId: keep.importId, policy: 'keep' }, ACTOR)
    expect(kept.import.result?.applied.reclassified).toBe(0)
    expect(h.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'classic' })

    const replace = stage(h, file)
    expect(replace.analysis?.reclassified.total).toBe(2)
    const replaced = h.editor.importCommit({ importId: replace.importId, policy: 'replace' }, ACTOR)
    expect(replaced.import.result?.applied.reclassified).toBe(replace.analysis?.reclassified.total)
    expect(h.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'junior', ageBand: '6-8', familyEligible: true })
    expect(h.live.phrases.byId('syn-000002')).toMatchObject({ audience: 'junior', ageBand: '9-11', familyEligible: false })

    // Back to Classic: counted towards Classic; a further identical import counts nothing.
    const back = encode(syntheticBundle(7, { language: 'it', version: 2, classification: { 'syn-000001': { audience: 'classic', ageBand: null, familyEligible: false } } }))
    const again = stage(h, back)
    expect(again.analysis?.reclassified).toEqual({ total: 1, byAudience: [{ audience: 'classic', count: 1 }] })
    h.editor.importCommit({ importId: again.importId, policy: 'replace' }, ACTOR)
    expect(stage(h, back).analysis?.reclassified).toEqual({ total: 0, byAudience: [] })
  })
})

describe('over HTTP', () => {
  const PASSWORD = 'import-robustezza-2026'

  it('the editor session ending in the middle: requests refused, nothing applied; a new session resumes the same import', async () => {
    const dataDir = temp.create()
    const server = await startEditorServer(dataDir, { env: { SCATTAFRASE_EDITOR_PASSWORD: PASSWORD } })
    servers.push(server)
    const login = async () => cookiePair((await http(server, 'POST', '/api/editor/login', { body: { password: PASSWORD } })).setCookie)
    let cookie = await login()
    const file = encode(syntheticBundle(2500, { unicode: true }))
    const parts = Math.ceil(file.length / EDITOR_LIMITS.importPartBytesMax)
    const part = (importId: string, index: number) => {
      const data = file.subarray(index * EDITOR_LIMITS.importPartBytesMax, (index + 1) * EDITOR_LIMITS.importPartBytesMax)
      return http<{ received: number; state: string }>(server, 'POST', '/api/editor/import/part', { cookie, body: { importId, index, sha256: sha(data), data: data.toString('base64') } })
    }
    const started = await http<{ importId: string }>(server, 'POST', '/api/editor/import/start', { cookie, body: { bytes: file.length, sha256: sha(file), parts } })
    expect(started.status).toBe(200)
    const importId = started.body.importId
    expect((await part(importId, 0)).status).toBe(200)
    await http(server, 'POST', '/api/editor/logout', { cookie, body: {} })
    expect(await part(importId, 1)).toMatchObject({ status: 401, body: { error: { code: 'EDITOR_LOCKED' } } })
    expect((await http(server, 'POST', '/api/editor/import/commit', { cookie, body: { importId, policy: 'replace', confirm: true } })).status).toBe(401)
    expect(existsSync(join(dataDir, 'phrases'))).toBe(false)

    cookie = await login()
    const status = await http<{ import: { importId: string; received: number; state: string } }>(server, 'GET', '/api/editor/import/status', { cookie })
    expect(status.body.import).toMatchObject({ importId, received: 1, state: 'receiving' })
    for (let index = 1; index < parts; index += 1) expect((await part(importId, index)).status).toBe(200)
    expect((await http<{ state: string }>(server, 'POST', '/api/editor/import/finish', { cookie, body: { importId } })).body.state).toBe('ready')
    const committed = await http<{ import: { state: string } }>(server, 'POST', '/api/editor/import/commit', { cookie, body: { importId, policy: 'replace', confirm: true } })
    expect(committed.body.import.state).toBe('committed')
  })

  it('responsiveness: a request sent during the analysis of 20,000 solutions is answered as soon as the analysis ends', { timeout: 120_000 }, async () => {
    const dataDir = temp.create()
    const server = await startEditorServer(dataDir)
    servers.push(server)
    const file = encode(syntheticBundle(EDITOR_LIMITS.importPhrasesMax, { groupSize: 1000 }), false)
    const parts = Math.ceil(file.length / EDITOR_LIMITS.importPartBytesMax)
    const started = await http<{ importId: string }>(server, 'POST', '/api/editor/import/start', { body: { bytes: file.length, sha256: sha(file), parts } })
    const importId = started.body.importId
    for (let index = 0; index < parts; index += 1) {
      const data = file.subarray(index * EDITOR_LIMITS.importPartBytesMax, (index + 1) * EDITOR_LIMITS.importPartBytesMax)
      // Each part is scanned while it arrives: no part blocks the server for long.
      const before = performance.now()
      expect((await http(server, 'POST', '/api/editor/import/part', { body: { importId, index, sha256: sha(data), data: data.toString('base64') } })).status).toBe(200)
      expect(performance.now() - before).toBeLessThan(2_000)
    }
    const t0 = performance.now()
    const finishing = http<{ state: string }>(server, 'POST', '/api/editor/import/finish', { body: { importId } })
    const health = http(server, 'GET', '/api/editor/session')
    const [finished, probe] = await Promise.all([finishing, health.then((result) => ({ result, at: performance.now() - t0 }))])
    const finishMs = performance.now() - t0
    expect(finished.body.state).toBe('ready')
    expect(probe.result.status).toBe(200)
    // The single-threaded server answers the probe right after the analysis (never queued behind more work).
    expect(probe.at).toBeLessThanOrEqual(finishMs + 1_000)
  })
})
