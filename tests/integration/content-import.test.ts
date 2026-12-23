import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EDITOR_LIMITS } from '../../shared/content/editor'
import { journalPending } from '../../server/lib/content/atomic'
import { importStatePath } from '../../server/lib/content/import-sessions'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness, encode, importFile, peakRssMiB, sendPart, stage, syntheticBundle, syntheticPhrase, upload, type Harness } from '../support/content-import'

/**
 * Chunked import: matrix of sizes, malformed sources, interruptions,
 * failures and idempotency. Synthetic records only (generated in code).
 * `INT_B_IMPORT_MATRIX`: optional CSV path where every matrix row is appended.
 */

const temp = useTempDirs()
const MATRIX_OUT = process.env.INT_B_IMPORT_MATRIX

function record(row: Record<string, string | number | boolean>): void {
  if (!MATRIX_OUT) return
  if (!existsSync(MATRIX_OUT)) writeFileSync(MATRIX_OUT, `${Object.keys(row).join(',')}\n`)
  appendFileSync(MATRIX_OUT, `${Object.values(row).map((value) => String(value).replaceAll(',', ';')).join(',')}\n`)
}

const backups = (dataDir: string) => (existsSync(join(dataDir, 'backups', 'content')) ? readdirSync(join(dataDir, 'backups', 'content')).length : 0)
const localIds = (h: Harness) => h.live.phrases.phrases.filter((phrase) => phrase.origin === 'personal').length

function harness(options: { importMaxPhrases?: number } = {}): Harness {
  return createHarness(temp.create(), options)
}

describe('import matrix (default maximum 20,000)', () => {
  const counts = [0, 1, 999, 1000, 4999, 5000, 5001, 5800, 7300, 19_999, 20_000, 20_001]
  for (const count of counts) {
    it(`${count} phrases`, { timeout: 120_000 }, () => {
      const h = harness()
      const file = encode(syntheticBundle(count, { groupSize: 1000 }), false)
      const started = performance.now()
      const staged = stage(h, file)
      const expectValid = count > 0 && count <= EDITOR_LIMITS.importPhrasesMax
      record({ case: `count-${count}`, phrases: count, hints: count * 4, bytes: file.length, parts: staged.parts, state: staged.state, valid: staged.analysis?.valid ?? false })
      if (!expectValid) {
        expect(staged.state).toBe('invalid')
        expect(staged.analysis?.errors[0]?.message).toMatch(count === 0 ? /non contiene/ : /Al massimo 20000 frasi/)
        expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'IMPORT_NOT_READY' }))
        expect(existsSync(join(h.dataDir, 'phrases'))).toBe(false)
        return
      }
      expect(staged.analysis).toMatchObject({ valid: true, totals: { phrases: count, hints: count * 4 }, phrases: { new: count, changed: 0, unchanged: 0 } })
      expect(staged.analysis?.byCatalog).toEqual([{ catalog: 'personal', audience: 'classic', new: count, changed: 0, unchanged: 0 }])
      expect(staged.analysis?.unknownCategories).toEqual(['prova'])
      const committed = h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)
      const ms = Math.round(performance.now() - started)
      expect(committed.import.state).toBe('committed')
      expect(committed.import.result?.applied.phrasesAdded).toBe(count)
      expect(localIds(h)).toBe(count)
      expect(backups(h.dataDir)).toBe(1)
      record({ case: `count-${count}-commit`, phrases: count, hints: count * 4, bytes: file.length, parts: committed.import.parts, state: 'committed', valid: true, ms, peakRssMiB: peakRssMiB() })
    })
  }
})

describe('configurable maximum', () => {
  it('max and max+1 with a configured maximum; the configuration is clamped to 50,000', () => {
    const h = harness({ importMaxPhrases: 25 })
    expect(h.editor.view().phrases.importLimits).toMatchObject({ phrases: 25, hints: 100 })
    expect(importFile(h, encode(syntheticBundle(25))).result?.applied.phrasesAdded).toBe(25)
    const over = stage(createHarness(temp.create(), { importMaxPhrases: 25 }), encode(syntheticBundle(26)))
    expect(over).toMatchObject({ state: 'invalid' })
    expect(over.analysis?.errors[0]?.message).toContain('Al massimo 25 frasi')
    expect(harness({ importMaxPhrases: 60_000 }).editor.view().phrases.importLimits.phrases).toBe(50_000)
    expect(harness({ importMaxPhrases: 0 }).editor.view().phrases.importLimits.phrases).toBe(20_000)
    record({ case: 'max-25', phrases: 25, hints: 100, bytes: 0, parts: 1, state: 'committed', valid: true })
    record({ case: 'max+1-26', phrases: 26, hints: 104, bytes: 0, parts: 1, state: 'invalid', valid: false })
  })

  it('refuses more than four hints per phrase on average', () => {
    const h = harness({ importMaxPhrases: 10 })
    const bundle = syntheticBundle(10)
    ;(bundle.phrases[0]!.phrases[0] as { hints: unknown[] }).hints.push({ id: 'h5', text: 'Uno in più', enabled: true })
    const staged = stage(h, encode(bundle))
    expect(staged.state).toBe('invalid')
    expect(staged.analysis?.errors[0]?.message).toContain('Al massimo 40 suggerimenti')
  })
})

describe('file sizes, encodings and formats', () => {
  it('imports files above 4 MiB and 8 MiB (several parts)', { timeout: 120_000 }, () => {
    for (const [label, count] of [['>4MiB', 7_000], ['>8MiB', 14_000]] as const) {
      const h = harness()
      const file = encode(syntheticBundle(count, { unicode: true, groupSize: 2000 }))
      expect(file.length).toBeGreaterThan(label === '>4MiB' ? 4 * 1024 * 1024 : 8 * 1024 * 1024)
      const done = importFile(h, file)
      expect(done.parts).toBe(Math.ceil(file.length / EDITOR_LIMITS.importPartBytesMax))
      expect(done.result?.applied.phrasesAdded).toBe(count)
      record({ case: `size-${label}`, phrases: count, hints: count * 4, bytes: file.length, parts: done.parts, state: done.state, valid: true })
    }
  })

  it('part limit ±1 byte: exactly 1 MiB is one part, 1 MiB + 1 byte two parts, a longer part is refused', () => {
    const partBytes = EDITOR_LIMITS.importPartBytesMax
    const base = encode(syntheticBundle(10), false)
    for (const size of [partBytes - 1, partBytes, partBytes + 1]) {
      const h = harness()
      // JSON whitespace pads the file to the exact size (still a valid bundle).
      const file = Buffer.concat([base, Buffer.alloc(size - base.length, 0x20)])
      expect(file.length).toBe(size)
      const done = importFile(h, file)
      expect(done.parts).toBe(size > partBytes ? 2 : 1)
      record({ case: `bytes-${size}`, phrases: 10, hints: 40, bytes: size, parts: done.parts, state: done.state, valid: true })
    }
    const h = harness()
    const file = Buffer.concat([base, Buffer.alloc(partBytes + 1 - base.length, 0x20)])
    // 1 MiB + 1 byte declared as one part: refused before anything is staged.
    expect(() => h.editor.importStart({ bytes: file.length, sha256: '0'.repeat(64), parts: 1 })).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))
    expect(h.editor.importStatus()).toEqual({ import: null })
  })

  it('reassembles multibyte characters split across parts; indented and compact JSON give the same result', () => {
    const bundle = syntheticBundle(3000, { unicode: true })
    const boundary = EDITOR_LIMITS.importPartBytesMax
    // Leading JSON whitespace moves a multibyte character so that it starts one byte before the part boundary.
    const split = (file: Buffer): Buffer => {
      let lead = boundary - 2
      while (file[lead]! < 0xc0) lead -= 1
      return Buffer.concat([Buffer.alloc(boundary - 1 - lead, 0x20), file])
    }
    const indented = split(encode(bundle, true))
    const compact = split(encode(bundle, false))
    const crossing = [indented, compact].every((file) => file[boundary - 1]! >= 0xc0 && (file[boundary]! & 0xc0) === 0x80)
    expect(crossing).toBe(true)
    const a = harness()
    const b = harness()
    importFile(a, indented)
    importFile(b, compact)
    const texts = (h: Harness) => h.live.phrases.phrases.filter((phrase) => phrase.origin === 'personal').map((phrase) => [phrase.id, phrase.text, phrase.hints.map((hint) => hint.text)])
    expect(texts(a)).toEqual(texts(b))
    // Language "zz": default upper-casing (ß -> SS); German records keep ẞ (tested in editor-transfer).
    expect(a.live.phrases.byId('syn-000001')?.text).toBe('CITTÀ AAB PERCHÉ STRASSE ÑANDÚ')
    record({ case: 'unicode-indented-vs-compact', phrases: 3000, hints: 12000, bytes: indented.length, parts: Math.ceil(indented.length / boundary), state: 'committed', valid: true, crossingBoundary: crossing })
  })

  it('reports malformed JSON, invalid UTF-8, a wrong total digest and a wrong part digest', () => {
    const h = harness()
    const broken = Buffer.from('{ "format": "scattafrase-content", ', 'utf8')
    expect(stage(h, broken)).toMatchObject({ state: 'invalid', analysis: { valid: false, errors: [{ message: expect.stringContaining('JSON non valido') }] } })

    const bad = Buffer.from([0x5b, 0xff, 0xfe, 0x5d])
    expect(() => upload(harness(), bad)).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))

    const file = encode(syntheticBundle(5))
    const wrong = harness()
    const view = wrong.editor.importStart({ bytes: file.length, sha256: 'a'.repeat(64), parts: 1 })
    sendPart(wrong, view.importId, file, 0)
    expect(wrong.editor.importFinish({ importId: view.importId })).toMatchObject({ state: 'invalid' })

    const part = harness()
    const started = part.editor.importStart({ bytes: file.length, sha256: 'b'.repeat(64), parts: 1 })
    expect(() => part.editor.importPart({ importId: started.importId, index: 0, sha256: 'c'.repeat(64), data: file.toString('base64') })).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))
    record({ case: 'malformed', phrases: 0, hints: 0, bytes: broken.length, parts: 1, state: 'invalid', valid: false })
  })

  it('unknown category: allowed for personal content and reported; invalid difficulty segment and duplicate ids are errors', () => {
    const h = harness()
    const bundle = syntheticBundle(2)
    ;(bundle.phrases[0]!.phrases[1] as { tags: string[] }).tags = ['categoria-sconosciuta']
    const staged = stage(h, encode(bundle))
    expect(staged.analysis).toMatchObject({ valid: true, unknownCategories: ['categoria-sconosciuta', 'prova'] })

    const segment = syntheticBundle(2, { difficulty: 'Non/Valida' })
    const invalid = stage(harness(), encode(segment))
    expect(invalid.state).toBe('invalid')
    expect(invalid.analysis?.errors.map((error) => error.path)).toContain('phrases[0].difficulty')

    const duplicate = syntheticBundle(2)
    duplicate.phrases[0]!.phrases.push(syntheticPhrase(0))
    expect(stage(harness(), encode(duplicate)).analysis?.valid).toBe(false)

    // The same id in two groups (two parts of the file) is a conflict inside the file.
    const across = syntheticBundle(4000, { groupSize: 2000, unicode: true })
    across.phrases[1]!.phrases[0] = syntheticPhrase(0)
    const file = encode(across)
    expect(file.length).toBeGreaterThan(EDITOR_LIMITS.importPartBytesMax)
    const conflicting = stage(harness(), file)
    expect(conflicting.state).toBe('invalid')
    expect(conflicting.analysis?.errors.some((error) => error.message.includes('syn-000000'))).toBe(true)
    record({ case: 'unknown-category+segment+duplicates', phrases: 4000, hints: 16000, bytes: file.length, parts: conflicting.parts, state: 'invalid', valid: false })
  })
})

describe('policy with existing personal data', () => {
  it('keep vs replace; identical records are never rewritten; the counts per catalog are exact', () => {
    const h = harness()
    importFile(h, encode(syntheticBundle(10)))
    const next = syntheticBundle(12)
    ;(next.phrases[0]!.phrases[0] as { text: string }).text = 'Testo cambiato'
    const staged = stage(h, encode(next))
    expect(staged.analysis?.phrases).toMatchObject({ new: 2, changed: 1, unchanged: 9, conflicts: 1 })
    const kept = h.editor.importCommit({ importId: staged.importId, policy: 'keep' }, ACTOR)
    expect(kept.import.result?.applied).toMatchObject({ phrasesAdded: 2, phrasesKept: 1, phrasesReplaced: 0, phrasesUnchanged: 9 })
    expect(h.live.phrases.byId('syn-000000')?.text).toBe('PROVA AAA FINE')
    const replaced = importFile(h, encode(next), 'replace')
    expect(replaced.result?.applied).toMatchObject({ phrasesAdded: 0, phrasesReplaced: 1, phrasesUnchanged: 11 })
    expect(h.live.phrases.byId('syn-000000')?.text).toBe('TESTO CAMBIATO')
    record({ case: 'existing-personal-keep-replace', phrases: 12, hints: 48, bytes: 0, parts: 1, state: 'committed', valid: true })
  })
})

describe('session lifecycle', () => {
  it('cancel removes the staging; one import at a time; supersede replaces an unfinished one', () => {
    const h = harness()
    const file = encode(syntheticBundle(5))
    const first = upload(h, file)
    expect(() => upload(h, file)).toThrow(expect.objectContaining({ code: 'IMPORT_BUSY' }))
    const second = upload(h, file, { supersede: true })
    expect(second.importId).not.toBe(first.importId)
    expect(existsSync(join(h.dataDir, '.editor', 'imports', first.importId))).toBe(false)
    expect(h.editor.importCancel({ importId: second.importId })).toEqual({ import: null })
    expect(existsSync(join(h.dataDir, '.editor', 'imports', second.importId))).toBe(false)
    expect(h.editor.importStatus()).toEqual({ import: null })
    expect(() => h.editor.importFinish({ importId: second.importId })).toThrow(expect.objectContaining({ code: 'IMPORT_NOT_FOUND' }))
    record({ case: 'cancel+busy+supersede', phrases: 5, hints: 20, bytes: file.length, parts: 1, state: 'cancelled', valid: true })
  })

  it('retry: resending a received part is accepted, a different part with the same index is refused, parts must arrive in order', () => {
    const h = harness()
    const file = encode(syntheticBundle(4000, { unicode: true }))
    const view = upload(h, file, { stopAfter: 1 })
    expect(view.received).toBe(1)
    expect(sendPart(h, view.importId, file, 0).received).toBe(1)
    expect(() => sendPart(h, view.importId, file, 2)).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))
    const other = Buffer.from(file.subarray(0, EDITOR_LIMITS.importPartBytesMax))
    other[10] = 0x20
    expect(() => h.editor.importPart({ importId: view.importId, index: 0, sha256: 'd'.repeat(64), data: other.toString('base64') })).toThrow(expect.objectContaining({ code: 'IMPORT_PART_INVALID' }))
    for (let index = 1; index < view.parts; index += 1) sendPart(h, view.importId, file, index)
    expect(h.editor.importFinish({ importId: view.importId }).state).toBe('ready')
    record({ case: 'retry-part', phrases: 4000, hints: 16000, bytes: file.length, parts: view.parts, state: 'ready', valid: true })
  })

  it('double confirm applies once and returns the same result (idempotent per import id)', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(50)))
    const once = h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)
    const twice = h.editor.importCommit({ importId: staged.importId, policy: 'keep' }, ACTOR)
    expect(twice.import).toEqual(once.import)
    expect(backups(h.dataDir)).toBe(1)
    // After a restart too.
    const restarted = createHarness(h.dataDir, { clock: h.clock })
    expect(restarted.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR).import.result).toEqual(once.import.result)
    expect(backups(h.dataDir)).toBe(1)
    record({ case: 'double-confirm', phrases: 50, hints: 200, bytes: 0, parts: 1, state: 'committed', valid: true })
  })

  it('a preview computed before another change is stale at commit', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(5)))
    importFile(createHarness(h.dataDir, { clock: h.clock }), encode(syntheticBundle(2, { prefix: 'other' })), 'replace')
    // The other harness superseded nothing: the import of `h` is a different session in the same directory.
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow()
  })

  it('expiry: imports older than one hour are removed (and unfinished ones at startup)', () => {
    const h = harness()
    const file = encode(syntheticBundle(5))
    const unfinished = upload(h, file, { stopAfter: 0 })
    // Restart: unfinished staging is removed.
    createHarness(h.dataDir, { clock: h.clock })
    expect(existsSync(join(h.dataDir, '.editor', 'imports', unfinished.importId))).toBe(false)
    const ready = stage(h, file)
    h.clock.advance(EDITOR_LIMITS.importExpiryMinutes * 60_000 + 1)
    expect(h.editor.importStatus()).toEqual({ import: null })
    expect(existsSync(join(h.dataDir, '.editor', 'imports', ready.importId))).toBe(false)
    expect(() => h.editor.importCommit({ importId: ready.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'IMPORT_NOT_FOUND' }))
    record({ case: 'expiry+startup-cleanup', phrases: 5, hints: 20, bytes: file.length, parts: 1, state: 'expired', valid: true })
  })
})

describe('interruptions and failures', () => {
  it('interruption during upload: the import resumes from the next part after a reconnection', () => {
    const h = harness()
    const file = encode(syntheticBundle(4000, { unicode: true }))
    const view = upload(h, file, { stopAfter: 1 })
    const status = h.editor.importStatus().import
    expect(status).toMatchObject({ importId: view.importId, state: 'receiving', received: 1 })
    for (let index = status!.received; index < status!.parts; index += 1) sendPart(h, view.importId, file, index)
    expect(h.editor.importFinish({ importId: view.importId }).state).toBe('ready')
    expect(existsSync(join(h.dataDir, 'phrases'))).toBe(false)
    record({ case: 'interrupt-upload', phrases: 4000, hints: 16000, bytes: file.length, parts: view.parts, state: 'ready', valid: true })
  })

  it('interruption during commit + restart: the journal completes the import (content and committed state together)', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(300, { groupSize: 100 })))
    h.hooks.commit!.beforeApply = (index) => {
      if (index === 2) throw new Error('power loss')
    }
    h.hooks.commit!.beforeRecover = () => {
      throw new Error('still down')
    }
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
    expect(journalPending(h.dataDir)).toBe(true)
    const restarted = createHarness(h.dataDir, { recover: true, clock: h.clock })
    expect(journalPending(h.dataDir)).toBe(false)
    expect(localIds(restarted)).toBe(300)
    const state = JSON.parse(readFileSync(join(h.dataDir, importStatePath(staged.importId)), 'utf8'))
    expect(state.state).toBe('committed')
    expect(restarted.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR).import.result?.applied.phrasesAdded).toBe(300)
    record({ case: 'interrupt-commit+restart', phrases: 300, hints: 1200, bytes: 0, parts: 1, state: 'committed', valid: true })
  })

  it('insufficient space while staging a part: nothing changes, the same part can be sent again', () => {
    const h = harness()
    const file = encode(syntheticBundle(20))
    const view = h.editor.importStart({ bytes: file.length, sha256: createHash('sha256').update(file).digest('hex'), parts: 1 })
    h.hooks.imports!.beforeImportWrite = (what) => {
      if (what === 'part') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    }
    expect(() => sendPart(h, view.importId, file, 0)).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
    delete h.hooks.imports!.beforeImportWrite
    expect(sendPart(h, view.importId, file, 0).received).toBe(1)
    expect(h.editor.importFinish({ importId: view.importId }).state).toBe('ready')
    record({ case: 'disk-full-part', phrases: 20, hints: 80, bytes: file.length, parts: 1, state: 'ready', valid: true })
  })

  it('insufficient space during the commit (staging of the content files): nothing written, the import stays ready', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(20)))
    h.hooks.commit!.afterStage = () => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    }
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
    expect(existsSync(join(h.dataDir, 'phrases', 'zz', 'bulk.json'))).toBe(false)
    expect(readdirSync(join(h.dataDir, 'phrases', 'zz'))).toEqual([])
    expect(h.editor.importStatus().import?.state).toBe('ready')
    delete h.hooks.commit!.afterStage
    expect(h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR).import.state).toBe('committed')
    record({ case: 'disk-full-commit', phrases: 20, hints: 80, bytes: 0, parts: 1, state: 'committed-after-retry', valid: true })
  })

  it('journal error (unreadable journal at restart) is reported and never applied silently', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(20)))
    h.hooks.commit!.beforeApply = () => {
      throw new Error('crash')
    }
    h.hooks.commit!.beforeRecover = () => {
      throw new Error('still down')
    }
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow()
    writeFileSync(join(h.dataDir, '.editor', 'journal.json'), '{ damaged')
    expect(() => createHarness(h.dataDir, { recover: true })).toThrow()
    // The editor refuses writes while the journal is pending.
    const blocked = createHarness(h.dataDir)
    expect(() => blocked.editor.importStart({ bytes: 10, sha256: 'e'.repeat(64), parts: 1 })).toThrow()
    record({ case: 'journal-error', phrases: 20, hints: 80, bytes: 0, parts: 1, state: 'refused', valid: false })
  })

  it('backup failure: nothing is written and the import stays ready', () => {
    const h = harness()
    const staged = stage(h, encode(syntheticBundle(20)))
    h.hooks.beforeBackup = () => {
      throw new Error('backup disk full')
    }
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
    expect(existsSync(join(h.dataDir, 'phrases'))).toBe(false)
    expect(h.editor.importStatus().import?.state).toBe('ready')
    record({ case: 'backup-failure', phrases: 20, hints: 80, bytes: 0, parts: 1, state: 'ready', valid: true })
  })

  it('verification failure: rollback to the previous content, the import stays ready', () => {
    const h = harness()
    importFile(h, encode(syntheticBundle(5, { prefix: 'before' })))
    const before = readFileSync(join(h.dataDir, 'phrases', 'zz', 'bulk.json'), 'utf8')
    const staged = stage(h, encode(syntheticBundle(30)))
    h.hooks.verify = () => false
    expect(() => h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR)).toThrow(expect.objectContaining({ code: 'WRITE_FAILED' }))
    expect(readFileSync(join(h.dataDir, 'phrases', 'zz', 'bulk.json'), 'utf8')).toBe(before)
    expect(localIds(h)).toBe(5)
    expect(h.editor.importStatus().import?.state).toBe('ready')
    delete h.hooks.verify
    expect(h.editor.importCommit({ importId: staged.importId, policy: 'replace' }, ACTOR).import.result?.applied.phrasesAdded).toBe(30)
    record({ case: 'rollback', phrases: 30, hints: 120, bytes: 0, parts: 1, state: 'committed-after-rollback', valid: true })
  })
})

describe('export -> reimport cycles', () => {
  it('two full cycles give identical content (v2 bundle with classification)', () => {
    const a = harness()
    importFile(a, encode(syntheticBundle(200, { language: 'it', version: 2, classification: { 'syn-000001': { audience: 'junior', ageBand: '6-8', familyEligible: true } } })))
    expect(a.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'junior', familyEligible: true })
    let exported = a.editor.exportBundle()
    expect(JSON.parse(exported.body)).toMatchObject({ version: 2, classification: { phrases: { 'syn-000001': { audience: 'junior' } } } })
    for (let cycle = 0; cycle < 2; cycle += 1) {
      const b = harness()
      importFile(b, Buffer.from(exported.body, 'utf8'))
      const again = b.editor.exportBundle()
      expect({ ...JSON.parse(again.body), exportedAt: null }).toEqual({ ...JSON.parse(exported.body), exportedAt: null })
      exported = again
    }
    record({ case: 'export-reimport-x2', phrases: 200, hints: 800, bytes: exported.body.length, parts: 1, state: 'committed', valid: true })
  })

  it('"keep" never reclassifies an identical existing record; "replace" does', () => {
    const h = harness()
    // Junior content is Italian only in this edition: the classified fixture is Italian.
    importFile(h, encode(syntheticBundle(5, { language: 'it' })))
    expect(h.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'classic', familyEligible: false })
    const junior = encode(syntheticBundle(5, { language: 'it', version: 2, classification: { 'syn-000001': { audience: 'junior', ageBand: '6-8', familyEligible: true } } }))
    importFile(h, junior, 'keep')
    expect(h.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'classic', familyEligible: false })
    importFile(h, junior, 'replace')
    expect(h.live.phrases.byId('syn-000001')).toMatchObject({ audience: 'junior', familyEligible: true })
  })

  it('export is v1 when no personal record is classified', () => {
    const h = harness()
    importFile(h, encode(syntheticBundle(3)))
    expect(JSON.parse(h.editor.exportBundle().body).version).toBe(1)
    expect(JSON.parse(h.editor.exportBundle({ localOnly: true }).body).phrases.flatMap((group: { phrases: unknown[] }) => group.phrases)).toHaveLength(3)
  })
})

it('cleans the staging after a committed import expires', () => {
  const h = harness()
  const done = importFile(h, encode(syntheticBundle(3)))
  expect(existsSync(join(h.dataDir, '.editor', 'imports', done.importId))).toBe(true)
  h.clock.advance(EDITOR_LIMITS.importExpiryMinutes * 60_000 + 1)
  h.editor.importStatus()
  expect(existsSync(join(h.dataDir, '.editor', 'imports', done.importId))).toBe(false)
  rmSync(h.dataDir, { recursive: true, force: true })
})
