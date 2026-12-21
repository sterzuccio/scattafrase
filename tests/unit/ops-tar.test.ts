import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createTarGz, isSafeArchivePath, readTarGz, TarError } from '../../server/lib/ops/tar'

/** Hand-made ustar entry (to build archives the writer would never produce). */
function rawEntry(path: string, type: string, content = Buffer.alloc(0), linkname = ''): Buffer {
  const header = Buffer.alloc(512)
  header.write(path, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header.write(type, 156, 1, 'ascii')
  header.write(linkname, 157, 100, 'utf8')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  const padding = Buffer.alloc((512 - (content.length % 512)) % 512)
  return Buffer.concat([header, content, padding])
}

const archiveOf = (...entries: Buffer[]) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))

describe('tar.gz writer and safe reader', () => {
  it('round-trips files, modes and long paths, deterministically', () => {
    const long = `${'deep/'.repeat(30)}file.json`
    const entries = [
      { path: 'manifest.json', content: Buffer.from('{"a":1}\n') },
      { path: 'bootstrap/start.sh', content: Buffer.from('#!/bin/sh\n'), mode: 0o755 },
      { path: 'server/api/editor/[...path].ts', content: Buffer.from('x') },
      { path: '.npmrc', content: Buffer.from('strict-allow-scripts=true\n') },
      { path: long, content: Buffer.alloc(1500, 7) }
    ]
    const first = createTarGz(entries, 1_791_700_000)
    expect(createTarGz(entries, 1_791_700_000).equals(first)).toBe(true)
    const read = readTarGz(first)
    expect(read.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path))
    expect(read[1]?.mode).toBe(0o755)
    expect(read[4]?.content.equals(entries[4]!.content)).toBe(true)
  })

  it('refuses unsafe paths when writing', () => {
    for (const path of ['../x', '/etc/passwd', 'a/../b', 'a//b', './a', 'a\\b', 'a/\u0000b', '', 'dir/']) {
      expect(isSafeArchivePath(path)).toBe(false)
      expect(() => createTarGz([{ path, content: Buffer.alloc(0) }], 0)).toThrow(TarError)
    }
    expect(() => createTarGz([{ path: 'a', content: Buffer.alloc(0) }, { path: 'a', content: Buffer.alloc(0) }], 0)).toThrow(/duplicato/)
  })

  it('refuses traversal, absolute paths, links, devices, pax headers and duplicates when reading', () => {
    expect(() => readTarGz(archiveOf(rawEntry('../escape.json', '0', Buffer.from('x'))))).toThrow(/percorso non sicuro/)
    expect(() => readTarGz(archiveOf(rawEntry('/etc/passwd', '0', Buffer.from('x'))))).toThrow(/percorso non sicuro/)
    expect(() => readTarGz(archiveOf(rawEntry('content/link.json', '2', Buffer.alloc(0), '/etc/passwd')))).toThrow(/collegamenti e file speciali/)
    expect(() => readTarGz(archiveOf(rawEntry('content/hard.json', '1', Buffer.alloc(0), 'manifest.json')))).toThrow(/collegamenti e file speciali/)
    expect(() => readTarGz(archiveOf(rawEntry('dev', '3')))).toThrow(/collegamenti e file speciali/)
    expect(() => readTarGz(archiveOf(rawEntry('pax', 'x', Buffer.from('30 path=../../etc/passwd\n'))))).toThrow(/collegamenti e file speciali/)
    expect(() => readTarGz(archiveOf(rawEntry('a.json', '0', Buffer.from('1')), rawEntry('a.json', '0', Buffer.from('2'))))).toThrow(/duplicato/)
  })

  it('refuses damaged archives: not gzip, bad checksum, truncated, oversized', () => {
    expect(() => readTarGz(Buffer.from('not an archive'))).toThrow(/gzip/)
    const good = Buffer.concat([rawEntry('a.json', '0', Buffer.from('{}')), Buffer.alloc(1024)])
    const badSum = Buffer.from(good)
    badSum[0] = 'b'.charCodeAt(0)
    expect(() => readTarGz(gzipSync(badSum))).toThrow(/checksum/)
    expect(() => readTarGz(gzipSync(good.subarray(0, 600)))).toThrow(/troncato/)
    expect(() => readTarGz(gzipSync(good), { maxEntryBytes: 1 })).toThrow(/troppo grande/)
    expect(() => readTarGz(gzipSync(good), { maxTotalBytes: 1 })).toThrow()
  })

  it('writes the same gzip operating system byte on every host, so the archive bytes do not depend on where it is packed', () => {
    const archive = createTarGz([{ path: 'a.txt', content: Buffer.from('x'), mode: 0o644 }], 0)
    expect(archive[9]).toBe(3)
    expect(readTarGz(archive)[0]?.path).toBe('a.txt')
  })
})
