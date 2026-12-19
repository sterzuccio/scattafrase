import { gunzipSync, gzipSync } from 'node:zlib'

/**
 * Minimal, dependency-free `.tar.gz` (POSIX ustar) writer and a defensive
 * reader (data backups and release archives).
 *
 * The writer emits regular files only, with a fixed owner (0/0), the given
 * modification time and mode, and a gzip header without timestamp, so the
 * same input always gives the same bytes. The reader accepts only what the
 * writer produces: regular files (and plain directories, ignored), relative
 * POSIX paths without `..`, `.`, empty segments, backslashes or control
 * characters, no duplicates, no symbolic/hard links or devices, no pax
 * extensions, bounded sizes; a bad checksum or truncated data is refused.
 */

export type TarEntry = { path: string; content: Buffer; mode?: number }

export class TarError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TarError'
  }
}

const BLOCK = 512
// Letters, digits and a few punctuation marks (`[...path].ts` route files included); a leading dot only for plain dot-files.
const SAFE_SEGMENT = /^[A-Za-z0-9_@+=,[\]-][A-Za-z0-9_.@+=,[\]-]*$/

/** Paths read from an archive are quoted in messages: control characters never reach a terminal. */
const quote = (value: string) => JSON.stringify(value)

/** Relative POSIX path made only of safe segments (no traversal, no hidden tricks). */
export function isSafeArchivePath(path: string): boolean {
  if (path.length === 0 || path.length > 250 || path.startsWith('/') || path.endsWith('/')) return false
  return path.split('/').every((segment) => segment !== '.' && segment !== '..' && (SAFE_SEGMENT.test(segment) || /^\.[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(segment)))
}

function writeString(header: Buffer, value: string, offset: number, length: number): void {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length > length) throw new TarError(`tar field too long: ${value}`)
  bytes.copy(header, offset)
}

function writeOctal(header: Buffer, value: number, offset: number, length: number): void {
  const text = value.toString(8).padStart(length - 1, '0')
  if (text.length > length - 1) throw new TarError('tar numeric field overflow')
  header.write(`${text}\0`, offset, length, 'ascii')
}

function splitPath(path: string): { name: string; prefix: string } {
  if (Buffer.byteLength(path) <= 100) return { name: path, prefix: '' }
  const slash = path.lastIndexOf('/', path.length - 1)
  for (let index = slash; index > 0; index = path.lastIndexOf('/', index - 1)) {
    const prefix = path.slice(0, index)
    const name = path.slice(index + 1)
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) return { name, prefix }
  }
  throw new TarError(`path too long for ustar: ${path}`)
}

/** Deterministic `.tar.gz` of regular files. */
export function createTarGz(entries: readonly TarEntry[], mtimeSeconds: number): Buffer {
  const seen = new Set<string>()
  const blocks: Buffer[] = []
  for (const entry of entries) {
    if (!isSafeArchivePath(entry.path)) throw new TarError(`unsafe archive path: ${entry.path}`)
    if (seen.has(entry.path)) throw new TarError(`duplicate archive path: ${entry.path}`)
    seen.add(entry.path)
    const header = Buffer.alloc(BLOCK)
    const { name, prefix } = splitPath(entry.path)
    writeString(header, name, 0, 100)
    writeOctal(header, entry.mode ?? 0o644, 100, 8)
    writeOctal(header, 0, 108, 8)
    writeOctal(header, 0, 116, 8)
    writeOctal(header, entry.content.length, 124, 12)
    writeOctal(header, Math.max(0, Math.floor(mtimeSeconds)), 136, 12)
    header.fill(0x20, 148, 156)
    header.write('0', 156, 1, 'ascii')
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    writeString(header, prefix, 345, 155)
    let sum = 0
    for (const byte of header) sum += byte
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
    blocks.push(header, entry.content)
    const padding = (BLOCK - (entry.content.length % BLOCK)) % BLOCK
    if (padding > 0) blocks.push(Buffer.alloc(padding))
  }
  blocks.push(Buffer.alloc(BLOCK * 2))
  return gzipSync(Buffer.concat(blocks), { level: 9 })
}

function readString(block: Buffer, offset: number, length: number): string {
  const slice = block.subarray(offset, offset + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end === -1 ? length : end).toString('utf8')
}

function readOctal(block: Buffer, offset: number, length: number): number {
  const text = readString(block, offset, length).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/.test(text)) throw new TarError('invalid numeric field in archive')
  return Number.parseInt(text, 8)
}

export type ReadLimits = { maxEntries?: number; maxTotalBytes?: number; maxEntryBytes?: number }

/** Reads a `.tar.gz` written by `createTarGz` (or any equally plain ustar archive); refuses anything else. */
export function readTarGz(archive: Buffer, limits: ReadLimits = {}): TarEntry[] {
  const maxTotal = limits.maxTotalBytes ?? 2 * 1024 * 1024 * 1024
  let tar: Buffer
  try {
    tar = gunzipSync(archive, { maxOutputLength: maxTotal + 1024 * 1024 })
  } catch {
    throw new TarError('archive is not a valid gzip file or is too large')
  }
  const entries: TarEntry[] = []
  const seen = new Set<string>()
  let offset = 0
  let total = 0
  for (;;) {
    if (offset + BLOCK > tar.length) throw new TarError('archive is truncated')
    const header = tar.subarray(offset, offset + BLOCK)
    if (header.every((byte) => byte === 0)) break
    let sum = 0
    for (let index = 0; index < BLOCK; index++) sum += index >= 148 && index < 156 ? 0x20 : (header[index] as number)
    if (readOctal(header, 148, 8) !== sum) throw new TarError('archive header checksum mismatch')
    const type = String.fromCharCode(header[156] as number)
    const name = readString(header, 0, 100)
    const prefix = readString(header, 345, 155)
    const path = prefix ? `${prefix}/${name}` : name
    const size = readOctal(header, 124, 12)
    offset += BLOCK
    if (type === '5') {
      const dir = path.replace(/\/$/, '')
      if (!isSafeArchivePath(dir)) throw new TarError(`unsafe archive path: ${quote(path)}`)
      if (size !== 0) throw new TarError('directory entry with data')
      continue
    }
    if (type !== '0' && type !== '\0') throw new TarError(`unsupported archive entry type ${JSON.stringify(type)} for ${quote(path)} (links and special files are refused)`)
    if (!isSafeArchivePath(path)) throw new TarError(`unsafe archive path: ${quote(path)}`)
    if (seen.has(path)) throw new TarError(`duplicate archive path: ${quote(path)}`)
    seen.add(path)
    if (limits.maxEntryBytes !== undefined && size > limits.maxEntryBytes) throw new TarError(`archive entry too large: ${quote(path)}`)
    total += size
    if (total > maxTotal) throw new TarError('archive content too large')
    if (offset + size > tar.length) throw new TarError('archive is truncated')
    entries.push({ path, content: Buffer.from(tar.subarray(offset, offset + size)), mode: readOctal(header, 100, 8) })
    offset += size + ((BLOCK - (size % BLOCK)) % BLOCK)
    if (limits.maxEntries !== undefined && entries.length > limits.maxEntries) throw new TarError('too many archive entries')
  }
  return entries
}
