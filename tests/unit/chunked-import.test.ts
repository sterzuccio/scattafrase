import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Sha256, sha256Hex, toBase64 } from '../../app/composables/sha256'
import { partCount, prepareFile, startsAsPhraseFile } from '../../app/composables/chunkedImport'

const node = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

describe('SHA-256 without crypto.subtle (HTTP pages on another device)', () => {
  it('matches Node for the padding boundaries and random data', () => {
    for (const size of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 65536 + 7]) {
      const data = randomBytes(size)
      expect(sha256Hex(data), String(size)).toBe(node(data))
    }
  })
  it('is incremental: any split gives the same digest', () => {
    const data = randomBytes(5000)
    const hasher = new Sha256()
    for (let at = 0; at < data.length; at += 137) hasher.update(data.subarray(at, at + 137))
    expect(hasher.hex()).toBe(node(data))
  })
  it('encodes base64 like Buffer, also for large parts', () => {
    const data = randomBytes(1024 * 1024)
    expect(toBase64(data)).toBe(Buffer.from(data).toString('base64'))
  })
})

describe('chunked import preparation', () => {
  it('splits at 1 MiB and hashes every part and the whole file', async () => {
    const data = randomBytes(2 * 1024 * 1024 + 123)
    expect(partCount(data.length)).toBe(3)
    const progress: number[] = []
    const prepared = await prepareFile('x.json', data.length, async (i) => new Uint8Array(data.subarray(i * 1048576, (i + 1) * 1048576)), (done) => progress.push(done))
    expect(prepared?.sha256).toBe(node(data))
    expect(prepared?.partDigests).toEqual([0, 1, 2].map((i) => node(data.subarray(i * 1048576, (i + 1) * 1048576))))
    expect(progress).toEqual([1, 2, 3])
  })
  it('can be cancelled between parts', async () => {
    let calls = 0
    const prepared = await prepareFile('x.json', 3 * 1048576, async () => { calls++; return new Uint8Array(1) }, undefined, () => calls >= 1)
    expect(prepared).toBeNull()
  })
  it('recognizes a single phrase file by its first character', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    expect(startsAsPhraseFile(enc('  \n[{"id"'))).toBe(true)
    expect(startsAsPhraseFile(enc('{"format":"scattafrase-content"'))).toBe(false)
    expect(startsAsPhraseFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x5b]))).toBe(true)
  })
})
