import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../shared/clock'
import { createLogger, formatRecord, sanitizeFields, type LogRecord } from '../../server/lib/logger'

function capture(level: 'debug' | 'info' | 'warn' | 'error' = 'info') {
  const records: LogRecord[] = []
  const logger = createLogger({ level, sink: (record) => records.push(record), clock: createManualClock(0) })
  return { logger, records }
}

describe('logger', () => {
  it('filters records below the configured level', () => {
    const { logger, records } = capture('warn')
    logger.debug('hidden')
    logger.info('hidden')
    logger.warn('shown')
    logger.error('shown')
    expect(records.map((record) => record.level)).toEqual(['warn', 'error'])
  })

  it('scopes child loggers and timestamps with the injected clock', () => {
    const { logger, records } = capture()
    logger.child('db').info('opened')
    expect(records[0]).toEqual({ time: '1970-01-01T00:00:00.000Z', level: 'info', scope: 'scattafrase:db', message: 'opened' })
  })

  it('redacts secrets and tokens at any depth', () => {
    const { logger, records } = capture()
    logger.info('config', {
      sessionSecret: 'super-secret',
      nested: { authToken: 'abc', password: 'p', apiKey: 'k', cookie: 'c', ok: 'visible' },
      list: [{ NUXT_SESSION_SECRET: 'x' }]
    })
    const line = formatRecord(records[0] as LogRecord)
    for (const secret of ['super-secret', '"abc"', '"p"', '"k"', '"c"', '"x"']) expect(line).not.toContain(secret)
    expect(line).toContain('visible')
    expect(line).toContain('[REDACTED]')
  })

  it('serializes errors without stack traces unless debugging', () => {
    const error = new Error('boom')
    expect(sanitizeFields({ error })).toEqual({ error: { name: 'Error', message: 'boom' } })
    expect((sanitizeFields({ error }, { includeStack: true }).error as { stack?: string }).stack).toContain('boom')
  })

  it('formats a single readable line', () => {
    const line = formatRecord({ time: 't', level: 'warn', scope: 's', message: 'm', fields: { a: 1 } })
    expect(line).toBe('t WARN  [s] m {"a":1}')
  })
})
