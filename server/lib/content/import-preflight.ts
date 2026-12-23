import type { FieldIssue } from '../../../shared/content/editor.ts'

/**
 * Bounded-memory preflight of an import file.
 *
 * A byte-level JSON scanner fed with the parts of a chunked import as they
 * arrive (or streamed again from the staging area). It never builds the
 * document: it keeps the container stack, the current key and a few short
 * strings, so its memory does not depend on the size of the file. It checks
 * the JSON syntax (a truncated or damaged file is reported with its byte
 * offset) and counts what the expensive steps would load: phrase records,
 * hints, wheels and phrase groups, plus the distinct phrase ids (a repeated id
 * is refused here). Every limit is applied while scanning, so a file above the
 * limits is refused at the first record past the limit, before the file is
 * assembled, decoded or parsed.
 *
 * The scanner is a gate, not the authority: the parse that follows still
 * validates every record and applies the same limits.
 */

export type PreflightLimits = {
  phrases: number
  hints: number
  wheels: number
  /** Phrase groups (language/difficulty files) of a bundle. */
  groups: number
}

export type PreflightSummary = {
  kind: 'bundle' | 'phrase_file' | 'wheel_file' | null
  phrases: number
  hints: number
  wheels: number
  groups: number
  /** Entries of the classification map of a v2 bundle. */
  classified: number
}

/** Deepest nesting of a valid export is 6 (bundle → groups → group → phrases → phrase → hints → hint). */
export const PREFLIGHT_MAX_DEPTH = 16
/** No field of a record is longer than 500 characters (6 bytes each when escaped): anything longer is not an export. */
export const PREFLIGHT_MAX_STRING_BYTES = 8 * 1024
const CAPTURE_MAX = 256
const TOKEN_MAX = 64

export class PreflightError extends Error {
  readonly issue: FieldIssue
  constructor(issue: FieldIssue) {
    super(issue.message)
    this.name = 'PreflightError'
    this.issue = issue
  }
}

type Role = 'root' | 'groupList' | 'group' | 'phraseList' | 'phrase' | 'hintList' | 'wheelList' | 'classRoot' | 'classMap' | 'other'
type Frame = { array: boolean; role: Role; key: string | null }

/** What the scanner expects next (plain constants: the server runs with type stripping only). */
const Expect = { Value: 0, ValueOrEnd: 1, KeyOrEnd: 2, Key: 3, Colon: 4, CommaOrEnd: 5, Done: 6 } as const
type Expect = (typeof Expect)[keyof typeof Expect]

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const isHex = (byte: number) => (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66)
const isTokenByte = (byte: number) => (byte >= 0x30 && byte <= 0x39) || (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x41 && byte <= 0x5a) || byte === 0x2b || byte === 0x2d || byte === 0x2e
const isSpace = (byte: number) => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09
const decoder = new TextDecoder('utf-8')

export function createImportScanner(limits: PreflightLimits) {
  const stack: Frame[] = []
  const ids = new Set<string>()
  const rootKeys = new Set<string>()
  const summary: PreflightSummary = { kind: null, phrases: 0, hints: 0, wheels: 0, groups: 0, classified: 0 }
  let expect: Expect = Expect.Value
  let offset = 0
  let failed: PreflightError | null = null
  let finished = false
  // String state.
  let inString = false
  let stringIsKey = false
  let escape = 0
  let hexLeft = 0
  let stringBytes = 0
  let capture: number[] | null = null
  let captureId = false
  // Number / literal state.
  let token: number[] | null = null

  const fail = (message: string, path = ''): never => {
    failed = new PreflightError({ path, message })
    throw failed
  }
  const syntax = (): never => fail(`JSON non valido vicino al byte ${offset}: il file è danneggiato o non è un export di ScattaFrase.`)

  const decodeCaptured = (bytes: number[] | null): string | null => {
    if (!bytes) return null
    try {
      const value: unknown = JSON.parse(`"${decoder.decode(Uint8Array.from(bytes))}"`)
      return typeof value === 'string' ? value : null
    } catch {
      return null
    }
  }

  const top = (): Frame | undefined => stack[stack.length - 1]

  const afterValue = (): void => {
    expect = stack.length === 0 ? Expect.Done : Expect.CommaOrEnd
  }

  /** Counts an element of a counted list and returns the role of a container that starts here. */
  const roleOf = (container: '{' | '[' | null): Role => {
    const parent = top()
    if (!parent) {
      if (container === '[') {
        summary.kind = 'phrase_file'
        return 'phraseList'
      }
      return container === '{' ? 'root' : 'other'
    }
    if (parent.array) {
      switch (parent.role) {
        case 'groupList':
          summary.groups += 1
          if (summary.groups > limits.groups) fail(`Al massimo ${limits.groups} gruppi di frasi (lingua e difficoltà) per import.`, 'phrases')
          return container === '{' ? 'group' : 'other'
        case 'phraseList':
          summary.phrases += 1
          if (summary.phrases > limits.phrases) fail(`Al massimo ${limits.phrases} frasi per import (il file ne contiene più di ${limits.phrases}).`, 'phrases')
          return container === '{' ? 'phrase' : 'other'
        case 'hintList':
          summary.hints += 1
          if (summary.hints > limits.hints) fail(`Al massimo ${limits.hints} suggerimenti per import (il file ne contiene più di ${limits.hints}).`, 'phrases')
          return 'other'
        case 'wheelList':
          summary.wheels += 1
          if (summary.wheels > limits.wheels) fail(`Al massimo ${limits.wheels} ruote per import.`, 'wheels')
          return 'other'
        default:
          return 'other'
      }
    }
    const key = parent.key
    if (parent.role === 'root' && stack.length === 1) {
      if (key === 'phrases' && container === '[') return 'groupList'
      if (key === 'wheels' && container === '[') return 'wheelList'
      if (key === 'classification' && container === '{') return 'classRoot'
    }
    if (parent.role === 'group' && key === 'phrases' && container === '[') return 'phraseList'
    if (parent.role === 'phrase' && key === 'hints' && container === '[') return 'hintList'
    if (parent.role === 'classRoot' && key === 'phrases' && container === '{') return 'classMap'
    return 'other'
  }

  const open = (array: boolean): void => {
    const role = roleOf(array ? '[' : '{')
    if (stack.length >= PREFLIGHT_MAX_DEPTH) fail(`JSON non valido: annidamento oltre ${PREFLIGHT_MAX_DEPTH} livelli (non è un export di ScattaFrase).`)
    stack.push({ array, role, key: null })
    expect = array ? Expect.ValueOrEnd : Expect.KeyOrEnd
  }

  const close = (): void => {
    stack.pop()
    afterValue()
  }

  const startString = (isKey: boolean): void => {
    inString = true
    stringIsKey = isKey
    escape = 0
    hexLeft = 0
    stringBytes = 0
    const parent = top()
    captureId = !isKey && parent !== undefined && !parent.array && parent.role === 'phrase' && parent.key === 'id'
    capture = isKey || captureId ? [] : null
  }

  const endString = (): void => {
    inString = false
    const parent = top()
    if (stringIsKey) {
      const key = decodeCaptured(capture)
      if (parent) parent.key = key
      if (parent?.role === 'root' && stack.length === 1 && key !== null) rootKeys.add(key)
      if (parent?.role === 'classMap') {
        summary.classified += 1
        if (summary.classified > limits.phrases) fail(`Al massimo ${limits.phrases} classificazioni per import.`, 'classification')
      }
      capture = null
      expect = Expect.Colon
      return
    }
    if (captureId) {
      const id = decodeCaptured(capture)
      if (id !== null) {
        if (ids.has(id)) fail(`Identificativo "${id}" ripetuto nell'import.`, 'phrases')
        ids.add(id)
      }
    }
    capture = null
    captureId = false
    afterValue()
  }

  const endToken = (): void => {
    const text = decoder.decode(Uint8Array.from(token ?? []))
    token = null
    if (text !== 'true' && text !== 'false' && text !== 'null' && !NUMBER.test(text)) syntax()
    afterValue()
  }

  const structural = (byte: number): void => {
    if (isSpace(byte)) return
    switch (expect) {
      case Expect.Value:
      case Expect.ValueOrEnd:
        if (byte === 0x5d && expect === Expect.ValueOrEnd) return close()
        if (byte === 0x7b) return open(false)
        if (byte === 0x5b) return open(true)
        if (byte === 0x22) {
          roleOf(null)
          return startString(false)
        }
        if (byte === 0x2d || (byte >= 0x30 && byte <= 0x39) || byte === 0x74 || byte === 0x66 || byte === 0x6e) {
          roleOf(null)
          token = [byte]
          return
        }
        return syntax()
      case Expect.KeyOrEnd:
      case Expect.Key:
        if (byte === 0x7d && expect === Expect.KeyOrEnd) return close()
        if (byte === 0x22) return startString(true)
        return syntax()
      case Expect.Colon:
        if (byte === 0x3a) {
          expect = Expect.Value
          return
        }
        return syntax()
      case Expect.CommaOrEnd: {
        const frame = top() as Frame
        if (byte === 0x2c) {
          expect = frame.array ? Expect.Value : Expect.Key
          return
        }
        if ((byte === 0x5d && frame.array) || (byte === 0x7d && !frame.array)) return close()
        return syntax()
      }
      case Expect.Done:
        return syntax()
    }
  }

  return {
    /** Bytes consumed so far (parts are pushed in order; a resent part is skipped by the caller). */
    get consumed(): number {
      return offset
    },

    /** Scans the next bytes of the file. Throws PreflightError at the first problem (and on every later call). */
    push(bytes: Uint8Array): void {
      if (failed) throw failed
      if (finished) fail('Il file contiene altri dati dopo la fine.')
      for (let index = 0; index < bytes.length; index += 1, offset += 1) {
        const byte = bytes[index] as number
        // UTF-8 byte order mark at the very start (JSON.parse ignores it after decoding too).
        if (offset < 3 && expect === Expect.Value && stack.length === 0 && !inString && token === null && byte === [0xef, 0xbb, 0xbf][offset]) continue
        if (inString) {
          if (byte === 0x22 && escape === 0 && hexLeft === 0) {
            endString()
            continue
          }
          stringBytes += 1
          if (stringBytes > PREFLIGHT_MAX_STRING_BYTES) fail(`Valore troppo lungo nel file (oltre ${PREFLIGHT_MAX_STRING_BYTES} byte vicino al byte ${offset}): non è un export di ScattaFrase.`)
          if (escape === 1) {
            if (byte === 0x75) hexLeft = 4
            else if (!(byte === 0x22 || byte === 0x5c || byte === 0x2f || byte === 0x62 || byte === 0x66 || byte === 0x6e || byte === 0x72 || byte === 0x74)) syntax()
            escape = 0
          } else if (hexLeft > 0) {
            if (!isHex(byte)) syntax()
            hexLeft -= 1
          } else if (byte === 0x5c) escape = 1
          else if (byte < 0x20) syntax()
          if (capture) {
            if (capture.length < CAPTURE_MAX) capture.push(byte)
            else capture = null
          }
          continue
        }
        if (token !== null) {
          if (isTokenByte(byte)) {
            if (token.length >= TOKEN_MAX) syntax()
            token.push(byte)
            continue
          }
          endToken()
        }
        structural(byte)
      }
    },

    /** End of the file: complete JSON, and the summary of what it contains. */
    end(): PreflightSummary {
      if (failed) throw failed
      if (token !== null) endToken()
      if (inString || expect !== Expect.Done) fail('JSON non valido: il file è interrotto (manca la parte finale).')
      finished = true
      if (summary.kind === null && rootKeys.has('format')) summary.kind = 'bundle'
      else if (summary.kind === null && rootKeys.has('segments')) summary.kind = 'wheel_file'
      return { ...summary }
    }
  }
}

export type ImportScanner = ReturnType<typeof createImportScanner>
