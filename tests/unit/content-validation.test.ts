import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GAME_MODES, PhraseFileSchema, PresetSchema, WheelSchema } from '../../shared/schemas/content'
import { classifyContentFile, formatContentIssue, validateContentDirectory } from '../../server/lib/data/content-validation'
import { useTempDirs } from '../support/temp-dir'

const examplesDir = fileURLToPath(new URL('../../examples', import.meta.url))

function writeJson(root: string, relativePath: string, value: unknown): void {
  const file = join(root, relativePath)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

const validWheel = { id: 'standard', name: 'Ruota', segments: [{ id: 's1', type: 'money', value: 300 }] }
const validPhrase = { id: 'it-easy-1', text: 'IL TEMPO VOLA', tags: ['modi-di-dire'], hints: [], enabled: true, notes: null }

describe('versioned examples', () => {
  it('are valid and recognized', () => {
    const report = validateContentDirectory(examplesDir, 'examples')
    expect(report.issues.map(formatContentIssue)).toEqual([])
    expect(report.files.map((file) => file.kind).sort()).toEqual(['games', 'games', 'games', 'games', 'games', 'phrases', 'phrases', 'phrases', 'presets', 'wheels', 'wheels'])
  })
})

describe('content schemas', () => {
  it('canonical modes exclude DIRECT_SOLVE and NO_BOARD', () => {
    expect(GAME_MODES).toEqual(['classic', 'hidden_used_letters', 'flash', 'flash_progressive', 'reveal_rounds', 'timed'])
  })

  it('phrases need at least one tag and unique hint ids', () => {
    expect(PhraseFileSchema.safeParse([{ ...validPhrase, tags: [] }]).success).toBe(false)
    const duplicateHints = [{ ...validPhrase, hints: [{ id: 'h1', text: 'a' }, { id: 'h1', text: 'b' }] }]
    expect(PhraseFileSchema.safeParse(duplicateHints).success).toBe(false)
  })

  it('phrase ids are unique within a file and unknown keys are rejected', () => {
    expect(PhraseFileSchema.safeParse([validPhrase, validPhrase]).success).toBe(false)
    expect(PhraseFileSchema.safeParse([{ ...validPhrase, use_count: 3 }]).success).toBe(false)
  })

  it('applies documented defaults for enabled and hints', () => {
    const parsed = PhraseFileSchema.parse([{ id: 'p', text: 'T', tags: ['t'] }])
    expect(parsed[0]).toMatchObject({ enabled: true, hints: [] })
  })

  it('wheel segments use canonical types and money needs a value', () => {
    expect(WheelSchema.safeParse({ ...validWheel, segments: [{ id: 's1', type: 'mystery' }] }).success).toBe(false)
    expect(WheelSchema.safeParse({ ...validWheel, segments: [{ id: 's1', type: 'money' }] }).success).toBe(false)
    // Duplicate segment ids (the former generic `bankrupt` type is covered in wheel-bonuses.test.ts).
    expect(WheelSchema.safeParse({ ...validWheel, segments: [{ id: 's1', type: 'bankrupt_round' }, { id: 's1', type: 'joker' }] }).success).toBe(false)
  })

  it('presets reject non-canonical modes', () => {
    const preset = { id: 'p', name: 'P', rounds: [{ game: 'direct_solve', difficulty: 'easy', wheel: null }] }
    expect(PresetSchema.safeParse(preset).success).toBe(false)
  })
})

describe('validateContentDirectory', () => {
  const temp = useTempDirs()

  it('derives the content kind from the canonical location', () => {
    expect(classifyContentFile('phrases/it/facile.json')).toBe('phrases')
    expect(classifyContentFile('phrases/facile.json')).toBeNull()
    expect(classifyContentFile('wheels/standard.json')).toBe('wheels')
    expect(classifyContentFile('misc/other.json')).toBeNull()
  })

  it('reports file, field and problem for invalid content', () => {
    const root = temp.create()
    writeJson(root, 'phrases/it/facile.json', [{ ...validPhrase, hints: [{ id: 'h1', text: '' }] }])
    const issues = validateContentDirectory(root, 'data').issues.map(formatContentIssue)
    expect(issues).toEqual(['data/phrases/it/facile.json: [0].hints[0].text: must be non-empty text'])
  })

  it('reports malformed JSON and unknown locations', () => {
    const root = temp.create()
    writeJson(root, 'wheels/broken.json', '{ "id": ')
    writeJson(root, 'notes/random.json', {})
    const issues = validateContentDirectory(root, 'data').issues
    expect(issues.map((issue) => issue.file).sort()).toEqual(['data/notes/random.json', 'data/wheels/broken.json'])
    expect(issues.find((issue) => issue.file === 'data/wheels/broken.json')?.message).toMatch(/cannot read JSON/)
  })

  it('detects phrase ids reused across files and duplicate entity ids', () => {
    const root = temp.create()
    writeJson(root, 'phrases/it/facile.json', [validPhrase])
    writeJson(root, 'phrases/it/medio.json', [validPhrase])
    writeJson(root, 'wheels/a.json', validWheel)
    writeJson(root, 'wheels/b.json', validWheel)
    const messages = validateContentDirectory(root).issues.map((issue) => issue.message)
    expect(messages).toEqual(expect.arrayContaining([expect.stringMatching(/phrase id "it-easy-1" is also used/), expect.stringMatching(/duplicate wheels id "standard"/)]))
  })

  it('checks preset wheel references', () => {
    const root = temp.create()
    writeJson(root, 'wheels/standard.json', validWheel)
    writeJson(root, 'presets/p.json', { id: 'p', name: 'P', rounds: [{ game: 'classic', difficulty: 'easy', wheel: 'missing' }] })
    expect(validateContentDirectory(root).issues.map(formatContentIssue)).toEqual(['./presets/p.json: rounds[0].wheel: unknown wheel "missing"'])
  })

  it('ignores the editor backups and dot entries (metadata, journal, temporary files)', () => {
    const root = temp.create()
    writeJson(root, 'wheels/standard.json', validWheel)
    writeJson(root, 'backups/content/20261011T000000000Z-abcd/wheels/standard.json', '{ broken')
    writeJson(root, '.editor/meta.json', { anything: true })
    writeJson(root, 'wheels/.standard.json.0123456789abcdef.tmp', 'partial')
    const report = validateContentDirectory(root, 'data')
    expect(report.issues).toEqual([])
    expect(report.files).toEqual([{ file: 'data/wheels/standard.json', kind: 'wheels' }])
  })

  it('reports a missing content directory', () => {
    expect(validateContentDirectory(join(temp.create(), 'nope'), 'data').issues[0]?.message).toMatch(/does not exist/)
  })
})
