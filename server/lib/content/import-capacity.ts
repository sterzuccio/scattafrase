import { totalmem } from 'node:os'
import { EDITOR_LIMITS } from '../../../shared/content/editor.ts'

/**
 * Import capacity of this server: how many records and how many bytes one
 * import may carry, from the configured maximum and the memory the process
 * can use. Applied before anything expensive happens: the declared file size
 * at the start of an import, the record count while the parts arrive.
 *
 * - File size: proportional to the record maximum (a real export takes about
 *   0.8 KiB per solution with four hints; `IMPORT_BYTES_PER_RECORD` leaves
 *   room for long hints and notes), never above `importFileBytesMax`.
 * - Memory: the peak of an import grows with the number of records
 *   (`IMPORT_MEMORY_PER_RECORD`, measured with long hints and notes, plus the
 *   process at rest `IMPORT_MEMORY_BASE`). A configured maximum that would not
 *   fit in `IMPORT_MEMORY_SHARE` of the memory limit (container limit when
 *   there is one, otherwise the machine) is lowered, never below the default
 *   maximum: a size the device cannot sustain is refused with a clear message
 *   instead of stopping the server halfway.
 */

/** Bytes of file allowed per record of the maximum (plus one part of slack). */
export const IMPORT_BYTES_PER_RECORD = 2 * 1024
/**
 * Peak memory of an import per record of the maximum, commit included. Measured
 * at about 8.5 times the file size above the server at rest (Node 24, 64-bit):
 * with a file at its size limit (`IMPORT_BYTES_PER_RECORD` per record, long
 * hints and notes) that is about 17 KiB per record.
 */
export const IMPORT_MEMORY_PER_RECORD = 17 * 1024
/** Memory of the running server before an import (all official catalogs loaded, measured about 200 MiB). */
export const IMPORT_MEMORY_BASE = 256 * 1024 * 1024
/**
 * Peak memory of an import per byte of file above the server at rest: measured
 * 15 to 17 times the file size (text, JSON tree, validated records, backup,
 * reload of the catalogs and verification after the commit).
 */
export const IMPORT_MEMORY_PER_FILE_BYTE = 18
/** The file limit is never lowered below this size: a standard export of 20,000 solutions takes about 15 MiB. */
export const IMPORT_FILE_BYTES_FLOOR = 16 * 1024 * 1024
/** Share of the memory limit an import may plan to use. */
export const IMPORT_MEMORY_SHARE = 0.85

export type ImportCapacity = {
  /** Records per import actually accepted. */
  phrases: number
  /** Largest file accepted. */
  fileBytes: number
  /** Configured maximum (environment), before the memory check. */
  configured: number
  /** Memory limit used for the check, in bytes (null: not checked). */
  memoryBytes: number | null
  /** True when the memory lowered the configured maximum. */
  limitedByMemory: boolean
}

/** Memory available to the process: the container (cgroup) limit when there is one, otherwise the machine. */
export function detectMemoryLimit(): number {
  const machine = totalmem()
  const constrained = typeof process.constrainedMemory === 'function' ? process.constrainedMemory() : 0
  return constrained > 0 && constrained < machine ? constrained : machine
}

export function importFileBytesLimit(phrases: number): number {
  return Math.min(EDITOR_LIMITS.importFileBytesMax, EDITOR_LIMITS.importPartBytesMax + phrases * IMPORT_BYTES_PER_RECORD)
}

/** Records an import of this size needs in memory at its peak (estimate). */
export function importMemoryNeeded(phrases: number): number {
  return IMPORT_MEMORY_BASE + phrases * IMPORT_MEMORY_PER_RECORD
}

export function importCapacity(configured: number, memoryBytes: number | null): ImportCapacity {
  let phrases = configured
  let limitedByMemory = false
  let fileBytes = importFileBytesLimit(configured)
  if (memoryBytes !== null && memoryBytes > 0) {
    const free = memoryBytes * IMPORT_MEMORY_SHARE - IMPORT_MEMORY_BASE
    if (configured > EDITOR_LIMITS.importPhrasesMax) {
      // Rounded down to a thousand; never below the default maximum.
      const allowed = Math.max(EDITOR_LIMITS.importPhrasesMax, Math.floor(Math.floor(free / IMPORT_MEMORY_PER_RECORD) / 1000) * 1000)
      if (allowed < configured) {
        phrases = allowed
        limitedByMemory = true
      }
    }
    fileBytes = importFileBytesLimit(phrases)
    // The memory of an import follows the bytes of the file more than its records (long hints and notes).
    const bytesAllowed = Math.max(IMPORT_FILE_BYTES_FLOOR, Math.floor(free / IMPORT_MEMORY_PER_FILE_BYTE / (1024 * 1024)) * 1024 * 1024)
    if (bytesAllowed < fileBytes) {
      fileBytes = bytesAllowed
      limitedByMemory = true
    }
  }
  return { phrases, fileBytes, configured, memoryBytes, limitedByMemory }
}
