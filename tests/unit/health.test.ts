import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { buildHealthReport } from '../../server/lib/health'

const version = '0.0.0'

describe('buildHealthReport', () => {
  it('reports ready with a live database', () => {
    const db = new Database(':memory:')
    const { statusCode, body } = buildHealthReport({ version, readiness: { status: 'ready' }, db, schemaVersion: 1 })
    db.close()
    expect(statusCode).toBe(200)
    expect(body).toEqual({
      ok: true,
      service: 'scattafrase',
      version,
      status: 'ready',
      checks: { config: 'ok', database: 'ok', migrations: 'ok' },
      schemaVersion: 1
    })
  })

  it('reports an error when the database is no longer usable', () => {
    const db = new Database(':memory:')
    db.close()
    const { statusCode, body } = buildHealthReport({ version, readiness: { status: 'ready' }, db, schemaVersion: 1 })
    expect(statusCode).toBe(503)
    expect(body).toMatchObject({ ok: false, status: 'error', checks: { database: 'error' } })
  })

  it('reports starting before startup completes', () => {
    const { statusCode, body } = buildHealthReport({ version, readiness: { status: 'starting' } })
    expect(statusCode).toBe(503)
    expect(body).toMatchObject({ ok: false, status: 'starting', checks: { config: 'pending', database: 'pending', migrations: 'pending' } })
  })

  it.each([
    ['config', { config: 'error', database: 'pending', migrations: 'pending' }],
    ['data-dir', { config: 'ok', database: 'error', migrations: 'pending' }],
    ['database', { config: 'ok', database: 'error', migrations: 'pending' }],
    ['migrations', { config: 'ok', database: 'ok', migrations: 'error' }]
  ] as const)('maps a failure at stage %s to coarse checks', (stage, checks) => {
    const { statusCode, body } = buildHealthReport({ version, readiness: { status: 'failed', stage } })
    expect(statusCode).toBe(503)
    expect(body.checks).toEqual(checks)
    expect(body.status).toBe('error')
  })

  it('never exposes paths, messages or stacks', () => {
    const { body } = buildHealthReport({ version, readiness: { status: 'failed', stage: 'database' } })
    expect(Object.keys(body).sort()).toEqual(['checks', 'ok', 'schemaVersion', 'service', 'status', 'version'])
    expect(JSON.stringify(body)).not.toMatch(/\/|stack|Error/)
  })
})
