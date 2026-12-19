import { systemClock, type Clock } from '../../shared/clock.ts'

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]
export type LogFields = Record<string, unknown>

export type LogRecord = {
  time: string
  level: LogLevel
  scope: string
  message: string
  fields?: LogFields
}

export type LogSink = (record: LogRecord) => void

export interface Logger {
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  child(scope: string): Logger
}

export type LoggerOptions = {
  level?: LogLevel
  scope?: string
  sink?: LogSink
  clock?: Clock
}

/** Keys whose values are never written to logs. */
const SENSITIVE_KEY = /secret|token|password|passwd|authorization|cookie|session|credential|api[-_]?key/i
const REDACTED = '[REDACTED]'
const MAX_DEPTH = 5

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info'
  const sink = options.sink ?? consoleSink
  const clock = options.clock ?? systemClock
  const threshold = LOG_LEVELS.indexOf(level)

  const build = (scope: string): Logger => {
    const write = (recordLevel: LogLevel, message: string, fields?: LogFields) => {
      if (LOG_LEVELS.indexOf(recordLevel) < threshold) return
      const record: LogRecord = { time: new Date(clock.now()).toISOString(), level: recordLevel, scope, message }
      if (fields && Object.keys(fields).length > 0) {
        record.fields = sanitizeFields(fields, { includeStack: level === 'debug' })
      }
      sink(record)
    }
    return {
      debug: (message, fields) => write('debug', message, fields),
      info: (message, fields) => write('info', message, fields),
      warn: (message, fields) => write('warn', message, fields),
      error: (message, fields) => write('error', message, fields),
      child: (childScope) => build(`${scope}:${childScope}`)
    }
  }

  return build(options.scope ?? 'scattafrase')
}

/** Redacts sensitive keys and serializes errors without leaking stacks by default. */
export function sanitizeFields(fields: LogFields, options: { includeStack?: boolean } = {}): LogFields {
  return sanitizeValue(fields, options.includeStack ?? false, 0) as LogFields
}

function sanitizeValue(value: unknown, includeStack: boolean, depth: number): unknown {
  if (value instanceof Error) {
    const serialized: Record<string, unknown> = { name: value.name, message: value.message }
    if (includeStack && value.stack) serialized.stack = value.stack
    return serialized
  }
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return '[Truncated]'
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, includeStack, depth + 1))
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? REDACTED : sanitizeValue(entry, includeStack, depth + 1)
  }
  return output
}

export function formatRecord(record: LogRecord): string {
  const head = `${record.time} ${record.level.toUpperCase().padEnd(5)} [${record.scope}] ${record.message}`
  return record.fields ? `${head} ${JSON.stringify(record.fields)}` : head
}

export const consoleSink: LogSink = (record) => {
  const line = formatRecord(record)
  if (record.level === 'error') console.error(line)
  else if (record.level === 'warn') console.warn(line)
  else console.log(line)
}

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value)
}
