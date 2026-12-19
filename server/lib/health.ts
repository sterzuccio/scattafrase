import type { Readiness } from './context.ts'
import type { SqliteDatabase } from './db/connection.ts'
import type { StartupStage } from './startup.ts'

export type CheckState = 'ok' | 'error' | 'pending'

export type HealthReport = {
  ok: boolean
  service: 'scattafrase'
  version: string
  status: 'starting' | 'ready' | 'error'
  checks: { config: CheckState; database: CheckState; migrations: CheckState }
  schemaVersion: number | null
}

const STAGE_ORDER: StartupStage[] = ['config', 'data-dir', 'database', 'migrations']

/**
 * Builds the public health payload. Exposes only coarse states: no paths,
 * secrets, error messages or stack traces.
 */
export function buildHealthReport(input: {
  version: string
  readiness: Readiness
  db?: SqliteDatabase | undefined
  schemaVersion?: number | undefined
}): { statusCode: 200 | 503; body: HealthReport } {
  const base = { service: 'scattafrase' as const, version: input.version }

  if (input.readiness.status === 'starting') {
    return {
      statusCode: 503,
      body: { ...base, ok: false, status: 'starting', checks: { config: 'pending', database: 'pending', migrations: 'pending' }, schemaVersion: null }
    }
  }

  if (input.readiness.status === 'failed') {
    const failed = input.readiness.stage
    const failedAt = STAGE_ORDER.indexOf(failed)
    // A check failed if it owns the failing stage, passed if all its stages ran before it.
    const state = (stages: StartupStage[]): CheckState =>
      stages.includes(failed) ? 'error' : stages.every((stage) => STAGE_ORDER.indexOf(stage) < failedAt) ? 'ok' : 'pending'
    return {
      statusCode: 503,
      body: {
        ...base,
        ok: false,
        status: 'error',
        checks: { config: state(['config']), database: state(['data-dir', 'database']), migrations: state(['migrations']) },
        schemaVersion: null
      }
    }
  }

  const databaseOk = input.db ? pingDatabase(input.db) : false
  return {
    statusCode: databaseOk ? 200 : 503,
    body: {
      ...base,
      ok: databaseOk,
      status: databaseOk ? 'ready' : 'error',
      checks: { config: 'ok', database: databaseOk ? 'ok' : 'error', migrations: 'ok' },
      schemaVersion: input.schemaVersion ?? null
    }
  }
}

function pingDatabase(db: SqliteDatabase): boolean {
  try {
    return db.open && (db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined)?.ok === 1
  } catch {
    return false
  }
}
