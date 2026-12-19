import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ContentWriteError, JOURNAL_FILE, commitFiles, recoverPendingCommit } from '../../server/lib/content/atomic'
import { readRootContent, revisionOf, serializePhraseFile } from '../../server/lib/content/store'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()

function listAll(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listAll(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]
  )
}

const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8')

describe('atomic content commits', () => {
  it('replaces, creates and deletes several files in one commit, leaving no temporary file or journal', () => {
    const data = temp.create()
    mkdirSync(join(data, 'wheels'), { recursive: true })
    writeFileSync(join(data, 'wheels', 'old.json'), 'old')
    writeFileSync(join(data, 'wheels', 'keep.json'), 'keep')
    commitFiles(data, [
      { path: 'phrases/it/facile.json', content: 'A' },
      { path: 'wheels/keep.json', content: 'KEEP 2' },
      { path: 'wheels/old.json', content: null }
    ])
    expect(read(data, 'phrases/it/facile.json')).toBe('A')
    expect(read(data, 'wheels/keep.json')).toBe('KEEP 2')
    expect(listAll(data).sort()).toEqual(['phrases/it/facile.json', 'wheels/keep.json'])
  })

  it('changes nothing when staging fails (injected failure)', () => {
    const data = temp.create()
    commitFiles(data, [{ path: 'wheels/a.json', content: 'one' }])
    const before = listAll(data).sort()
    expect(() =>
      commitFiles(data, [{ path: 'wheels/a.json', content: 'two' }, { path: 'wheels/b.json', content: 'new' }], {
        afterStage: () => {
          throw new Error('disk full (simulated)')
        }
      })
    ).toThrow(ContentWriteError)
    expect(read(data, 'wheels/a.json')).toBe('one')
    expect(listAll(data).sort()).toEqual(before)
  })

  it('finishes a commit interrupted while renaming: never a mix of old and new files', () => {
    const data = temp.create()
    commitFiles(data, [{ path: 'wheels/a.json', content: 'a1' }, { path: 'wheels/b.json', content: 'b1' }])
    let thrown = false
    commitFiles(data, [{ path: 'wheels/a.json', content: 'a2' }, { path: 'wheels/b.json', content: 'b2' }], {
      beforeApply: (index) => {
        if (index === 1 && !thrown) {
          thrown = true
          throw new Error('rename failed (simulated)')
        }
      }
    })
    expect([read(data, 'wheels/a.json'), read(data, 'wheels/b.json')]).toEqual(['a2', 'b2'])
    expect(existsSync(join(data, JOURNAL_FILE))).toBe(false)
  })

  it('recovers at startup from a journal left by a stopped process, and refuses new commits until then', () => {
    const data = temp.create()
    commitFiles(data, [{ path: 'wheels/a.json', content: 'a1' }, { path: 'wheels/b.json', content: 'b1' }])
    // State left by a process stopped after renaming a.json but before b.json.
    writeFileSync(join(data, 'wheels', 'a.json'), 'a2')
    writeFileSync(join(data, 'wheels', '.b.json.0123456789abcdef.tmp'), 'b2')
    writeFileSync(
      join(data, JOURNAL_FILE),
      JSON.stringify({
        format: 'scattafrase-editor-journal',
        version: 1,
        operations: [
          { target: 'wheels/a.json', temp: 'wheels/.a.json.fedcba9876543210.tmp' },
          { target: 'wheels/b.json', temp: 'wheels/.b.json.0123456789abcdef.tmp' },
          { target: 'wheels/c.json', temp: null }
        ]
      })
    )
    writeFileSync(join(data, 'wheels', 'c.json'), 'c')
    expect(() => commitFiles(data, [{ path: 'wheels/x.json', content: 'x' }])).toThrow(/pending/)
    expect(recoverPendingCommit(data)).toEqual({ recovered: true, operations: 3, strayTemps: 0 })
    expect([read(data, 'wheels/a.json'), read(data, 'wheels/b.json'), existsSync(join(data, 'wheels', 'c.json'))]).toEqual(['a2', 'b2', false])
    expect(existsSync(join(data, JOURNAL_FILE))).toBe(false)
  })

  it('removes stray temporary files and rejects a tampered journal', () => {
    const data = temp.create()
    mkdirSync(join(data, 'phrases', 'it'), { recursive: true })
    writeFileSync(join(data, 'phrases', 'it', '.facile.json.00112233445566ff.tmp'), 'partial')
    writeFileSync(join(data, 'phrases', 'it', 'facile.json'), '[]')
    expect(recoverPendingCommit(data)).toEqual({ recovered: false, operations: 0, strayTemps: 1 })
    expect(listAll(data)).toEqual(['phrases/it/facile.json'])

    mkdirSync(join(data, '.editor'), { recursive: true })
    writeFileSync(join(data, JOURNAL_FILE), JSON.stringify({ format: 'scattafrase-editor-journal', version: 1, operations: [{ target: '../outside.json', temp: null }] }))
    expect(() => recoverPendingCommit(data)).toThrow()
  })

  it('never writes outside the data directory or through a symbolic link', () => {
    const data = temp.create()
    const outside = temp.create()
    expect(() => commitFiles(data, [{ path: '../escape.json', content: 'x' }])).toThrow(ContentWriteError)
    expect(() => commitFiles(data, [{ path: '/etc/passwd', content: 'x' }])).toThrow(ContentWriteError)
    mkdirSync(join(data, 'wheels'), { recursive: true })
    writeFileSync(join(outside, 'target.json'), 'outside')
    symlinkSync(join(outside, 'target.json'), join(data, 'wheels', 'linked.json'))
    expect(() => commitFiles(data, [{ path: 'wheels/linked.json', content: 'x' }])).toThrow(ContentWriteError)
    symlinkSync(outside, join(data, 'phrases'))
    expect(() => commitFiles(data, [{ path: 'phrases/it/facile.json', content: 'x' }])).toThrow(ContentWriteError)
    expect(read(outside, 'target.json')).toBe('outside')
    expect(existsSync(join(outside, 'it'))).toBe(false)
  })
})

describe('editable content view', () => {
  it('reads every record (disabled included), revisions and invalid files', () => {
    const root = temp.create()
    const phrases = [
      { id: 'p1', text: 'IL TEMPO VOLA', tags: ['a'], hints: [{ id: 'h1', text: 'x', enabled: true }], enabled: false, notes: null }
    ]
    const bytes = serializePhraseFile(phrases)
    commitFiles(root, [
      { path: 'phrases/it/facile.json', content: bytes },
      { path: 'phrases/it/rotto.json', content: '{ not json' },
      { path: 'wheels/standard.json', content: JSON.stringify({ id: 'standard', name: 'S', segments: [{ id: 's1', type: 'money', value: 1 }] }) },
      { path: 'wheels/bad.json', content: JSON.stringify({ id: 'bad', name: 'B', segments: [{ id: 's1', type: 'bankrupt' }] }) }
    ])
    const content = readRootContent(root)
    expect(content.phraseFiles.map((file) => [file.key, file.error === null])).toEqual([
      ['it/facile', true],
      ['it/rotto', false]
    ])
    expect(content.phraseFiles[0]).toMatchObject({ revision: revisionOf(bytes), phrases })
    expect(content.wheelFiles.map((file) => [file.id, file.error === null])).toEqual([
      ['bad', false],
      ['standard', true]
    ])
  })
})
