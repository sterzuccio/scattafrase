import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UnsafePathError, resolveExistingWithin, resolveWithin } from '../../server/lib/data/safe-path'
import { useTempDirs } from '../support/temp-dir'

const base = resolve('/srv/scattafrase/data')

describe('resolveWithin', () => {
  it('resolves nested relative paths inside the base directory', () => {
    expect(resolveWithin(base, 'phrases/it/facile.json')).toBe(join(base, 'phrases', 'it', 'facile.json'))
    expect(resolveWithin(base, './wheels/../wheels/standard.json')).toBe(join(base, 'wheels', 'standard.json'))
  })

  it.each([
    ['parent traversal', '../secrets.json'],
    ['nested traversal', 'phrases/../../etc/passwd'],
    ['absolute posix path', '/etc/passwd'],
    ['windows drive path', 'C:\\Windows\\win.ini'],
    ['windows root path', '\\server\\share'],
    ['NUL byte', 'phrases/it\0.json'],
    ['empty path', ''],
    ['base directory itself', '.']
  ])('rejects %s', (_label, input) => {
    expect(() => resolveWithin(base, input)).toThrow(UnsafePathError)
  })
})

describe('resolveExistingWithin', () => {
  const temp = useTempDirs()

  it('accepts real files inside the base', () => {
    const dir = temp.create()
    writeFileSync(join(dir, 'ok.json'), '{}')
    expect(resolveExistingWithin(dir, 'ok.json')).toMatch(/ok\.json$/)
  })

  it('rejects symlinks that escape the base directory', () => {
    const dir = temp.create()
    const outside = temp.create()
    writeFileSync(join(outside, 'secret.json'), '{}')
    mkdirSync(join(dir, 'content'))
    symlinkSync(join(outside, 'secret.json'), join(dir, 'content', 'link.json'))
    expect(() => resolveExistingWithin(dir, 'content/link.json')).toThrow(UnsafePathError)
  })
})
