import { describe, expect, it } from 'vitest'
import { EDITOR_LIMITS } from '../../shared/content/editor'
import { createImportScanner, PREFLIGHT_MAX_DEPTH, PREFLIGHT_MAX_STRING_BYTES, PreflightError, type PreflightLimits } from '../../server/lib/content/import-preflight'
import { importCapacity, importFileBytesLimit, IMPORT_FILE_BYTES_FLOOR, IMPORT_MEMORY_BASE, IMPORT_MEMORY_PER_FILE_BYTE, IMPORT_MEMORY_PER_RECORD } from '../../server/lib/content/import-capacity'

/**
 * Bounded-memory preflight of import files: syntax, counts and limits checked
 * on the bytes as they arrive (any split), before any parse. Synthetic data only.
 */

const LIMITS: PreflightLimits = { phrases: 100, hints: 400, wheels: 5, groups: 10 }
const bytes = (text: string) => Buffer.from(text, 'utf8')

function scan(input: string | Buffer, limits: PreflightLimits = LIMITS, split = 0) {
  const data = typeof input === 'string' ? bytes(input) : input
  const scanner = createImportScanner(limits)
  if (split <= 0) scanner.push(data)
  else for (let at = 0; at < data.length; at += split) scanner.push(data.subarray(at, at + split))
  return scanner.end()
}

function issue(input: string | Buffer, limits: PreflightLimits = LIMITS): string {
  try {
    scan(input, limits)
  } catch (error) {
    if (error instanceof PreflightError) return error.issue.message
    throw error
  }
  return 'accepted'
}

const phrase = (id: string, hints = 4) => ({ id, text: 'Prova', tags: ['prova'], hints: Array.from({ length: hints }, (_, n) => ({ id: `h${n + 1}`, text: `Aiuto ${n}`, enabled: true })), enabled: true, notes: null })
const bundle = (groups: number[], extra: Record<string, unknown> = {}) => ({
  format: 'scattafrase-content',
  version: 1,
  exportedAt: '2026-12-01T00:00:00.000Z',
  phrases: groups.map((count, group) => ({ language: 'zz', difficulty: `d${group}`, phrases: Array.from({ length: count }, (_, index) => phrase(`syn-${group}-${index}`)) })),
  wheels: [],
  ...extra
})

describe('import preflight scanner', () => {
  it('counts records, hints, groups, wheels and classifications of the three kinds of file, for any split of the bytes', () => {
    const text = JSON.stringify(bundle([3, 2], { version: 2, wheels: [{ id: 'w1', name: 'Ruota', segments: [] }], classification: { phrases: { 'syn-0-0': { audience: 'junior', ageBand: '6-8', familyEligible: true } } } }), null, 2)
    const expected = { kind: 'bundle', phrases: 5, hints: 20, wheels: 1, groups: 2, classified: 1 }
    for (const split of [0, 1, 2, 3, 7, 64, 1000]) expect(scan(text, LIMITS, split)).toEqual(expected)
    expect(scan(JSON.stringify([phrase('a'), phrase('b', 2)]))).toMatchObject({ kind: 'phrase_file', phrases: 2, hints: 6 })
    expect(scan(JSON.stringify({ id: 'w', name: 'Ruota', segments: [{ id: 's1', type: 'bankrupt' }] }))).toMatchObject({ kind: 'wheel_file', phrases: 0 })
    expect(scan('{"other":1}')).toMatchObject({ kind: null })
  })

  it('accepts a byte order mark, escapes and multibyte characters split anywhere', () => {
    const text = JSON.stringify([{ ...phrase('città-ß'), text: 'Città "perché" \\ ñandú 漢字 😀' }])
    const data = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes(text)])
    for (const split of [0, 1, 2, 5]) expect(scan(data, LIMITS, split)).toMatchObject({ kind: 'phrase_file', phrases: 1, hints: 4 })
  })

  it('refuses a truncated file, a damaged one, trailing data and invalid literals, naming the byte', () => {
    const text = JSON.stringify(bundle([3]))
    expect(issue(text.slice(0, -1))).toMatch(/^JSON non valido: il file è interrotto/)
    expect(issue(text.slice(0, text.length / 2))).toMatch(/interrotto/)
    expect(issue('{"format" "x"}')).toMatch(/^JSON non valido vicino al byte 10/)
    expect(issue(`${text} {}`)).toMatch(/^JSON non valido vicino al byte/)
    expect(issue('[tru]')).toMatch(/^JSON non valido/)
    expect(issue('[01]')).toMatch(/^JSON non valido/)
    expect(issue('["a\\x"]')).toMatch(/^JSON non valido/)
    expect(issue('["a\u0001"]')).toMatch(/^JSON non valido/)
    expect(issue('')).toMatch(/interrotto/)
  })

  it('agrees with JSON.parse on random damage of a valid file', () => {
    const base = JSON.stringify(bundle([2, 1], { classification: { phrases: {} } }))
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const alphabet = '{}[],:"\\ 0123456789aetrufnl-.'
    for (let round = 0; round < 3000; round += 1) {
      const chars = [...base]
      const at = Math.floor(random() * chars.length)
      const action = random()
      if (action < 0.4) chars.splice(at, 1)
      else if (action < 0.7) chars.splice(at, 0, alphabet[Math.floor(random() * alphabet.length)] as string)
      else chars[at] = alphabet[Math.floor(random() * alphabet.length)] as string
      const text = chars.join('')
      let parses = true
      try {
        JSON.parse(text)
      } catch {
        parses = false
      }
      const verdict = issue(text, { phrases: 1000, hints: 4000, wheels: 100, groups: 100 })
      // A mutation can create a repeated id: that refusal is not a syntax verdict.
      if (verdict.includes('ripetuto')) continue
      expect({ text, accepted: verdict === 'accepted' }).toEqual({ text, accepted: parses })
    }
  })

  it('applies every limit at the first record past it, before the end of the file', () => {
    const limits = { phrases: 4, hints: 100, wheels: 1, groups: 2 }
    const scanner = createImportScanner(limits)
    const text = bytes(JSON.stringify(bundle([2, 3])))
    // Refused while scanning: end() is never reached.
    expect(() => scanner.push(text)).toThrow(/Al massimo 4 frasi per import/)
    expect(issue(JSON.stringify(bundle([4])), limits)).toBe('accepted')
    expect(issue(JSON.stringify(bundle([1, 1, 1])), limits)).toMatch(/Al massimo 2 gruppi/)
    expect(issue(JSON.stringify(bundle([3])), { ...limits, hints: 11 })).toMatch(/Al massimo 11 suggerimenti/)
    expect(issue(JSON.stringify(bundle([1], { wheels: [{}, {}] })), limits)).toMatch(/Al massimo 1 ruote/)
    expect(issue(JSON.stringify(Array.from({ length: 5 }, (_, n) => phrase(`p${n}`))), limits)).toMatch(/Al massimo 4 frasi/)
    const classification = Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`c${n}`, { audience: 'classic', ageBand: null, familyEligible: false }]))
    expect(issue(JSON.stringify(bundle([1], { classification: { phrases: classification } })), limits)).toMatch(/Al massimo 4 classificazioni/)
  })

  it('refuses a repeated phrase id across groups, also when written with escapes', () => {
    const doc = bundle([2, 2])
    doc.phrases[1]!.phrases[1] = phrase('syn-0-1')
    expect(issue(JSON.stringify(doc))).toBe('Identificativo "syn-0-1" ripetuto nell\'import.')
    const escaped = JSON.stringify([phrase('abc'), phrase('PLACEHOLDER')]).replace('PLACEHOLDER', '\\u0061bc')
    expect(issue(escaped)).toMatch(/"abc" ripetuto/)
    // Escaped keys are understood too: the records are still counted.
    expect(scan(JSON.stringify(bundle([3])).replace('"phrases":[{"language"', '"\\u0070hrases":[{"language"'))).toMatchObject({ phrases: 3 })
  })

  it('refuses deep nesting and overlong values (no export has them)', () => {
    expect(issue('['.repeat(PREFLIGHT_MAX_DEPTH) + ']'.repeat(PREFLIGHT_MAX_DEPTH))).toBe('accepted')
    expect(issue('['.repeat(PREFLIGHT_MAX_DEPTH + 1) + ']'.repeat(PREFLIGHT_MAX_DEPTH + 1))).toMatch(/annidamento oltre/)
    expect(issue(JSON.stringify([{ ...phrase('x'), notes: 'n'.repeat(PREFLIGHT_MAX_STRING_BYTES) }]))).toBe('accepted')
    expect(issue(JSON.stringify([{ ...phrase('x'), notes: 'n'.repeat(PREFLIGHT_MAX_STRING_BYTES + 1) }]))).toMatch(/troppo lungo/)
  })

  it('keeps refusing after the first error and after the end', () => {
    const scanner = createImportScanner(LIMITS)
    expect(() => scanner.push(bytes('[}'))).toThrow(PreflightError)
    expect(() => scanner.push(bytes(']'))).toThrow(PreflightError)
    const done = createImportScanner(LIMITS)
    done.push(bytes('[]'))
    done.end()
    expect(() => done.push(bytes(' '))).toThrow(/dopo la fine/)
  })

  it('scans 20,000 records with four hints in bounded memory and linear time', () => {
    const text = bytes(JSON.stringify(bundle(Array.from({ length: 20 }, () => 1000))))
    const limits = { phrases: EDITOR_LIMITS.importPhrasesMax, hints: EDITOR_LIMITS.importPhrasesMax * 4, wheels: 200, groups: 1000 }
    const started = performance.now()
    expect(scan(text, limits, EDITOR_LIMITS.importPartBytesMax)).toMatchObject({ phrases: 20_000, hints: 80_000, groups: 20 })
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(issue(JSON.stringify(bundle(Array.from({ length: 21 }, () => 1000))), limits)).toMatch(/Al massimo 20000 frasi/)
  })
})

describe('import capacity', () => {
  const MiB = 1024 * 1024
  it('file size proportional to the record maximum, never above the hard cap', () => {
    expect(importFileBytesLimit(20_000)).toBe(MiB + 20_000 * 2048)
    expect(importFileBytesLimit(50_000)).toBe(EDITOR_LIMITS.importFileBytesMax)
    expect(importCapacity(25, null)).toMatchObject({ phrases: 25, fileBytes: MiB + 25 * 2048, limitedByMemory: false })
  })

  it('lowers a configured maximum the memory cannot sustain, never below the default', () => {
    const fits = (records: number) => Math.ceil((IMPORT_MEMORY_BASE + records * IMPORT_MEMORY_PER_RECORD) / 0.85)
    expect(importCapacity(50_000, 64 * 1024 * MiB)).toMatchObject({ phrases: 50_000, fileBytes: EDITOR_LIMITS.importFileBytesMax, limitedByMemory: false })
    expect(importCapacity(50_000, fits(50_000))).toMatchObject({ phrases: 50_000, configured: 50_000 })
    expect(importCapacity(50_000, fits(30_500))).toMatchObject({ phrases: 30_000, configured: 50_000, limitedByMemory: true })
    expect(importCapacity(50_000, 256 * MiB)).toMatchObject({ phrases: EDITOR_LIMITS.importPhrasesMax, limitedByMemory: true })
    // The default maximum of records is never reduced.
    expect(importCapacity(20_000, 256 * MiB).phrases).toBe(20_000)
  })

  it('lowers the file size the memory cannot sustain, never below a standard 20,000-solution export', () => {
    const forBytes = (bytes: number) => Math.ceil((IMPORT_MEMORY_BASE + bytes * IMPORT_MEMORY_PER_FILE_BYTE) / 0.85)
    expect(importCapacity(20_000, forBytes(importFileBytesLimit(20_000) + MiB))).toMatchObject({ phrases: 20_000, fileBytes: importFileBytesLimit(20_000), limitedByMemory: false })
    // 768 MiB (a small container): about 22 MiB of file, enough for 20,000 standard solutions (about 15 MiB).
    const small = importCapacity(20_000, 768 * MiB)
    expect(small).toMatchObject({ phrases: 20_000, limitedByMemory: true })
    expect(small.fileBytes).toBe(22 * MiB)
    expect(importCapacity(20_000, 256 * MiB)).toMatchObject({ phrases: 20_000, fileBytes: IMPORT_FILE_BYTES_FLOOR, limitedByMemory: true })
    expect(importCapacity(50_000, 768 * MiB)).toMatchObject({ phrases: 23_000, fileBytes: 22 * MiB })
  })
})
