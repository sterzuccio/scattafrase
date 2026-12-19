import { defineEventHandler, setResponseHeader, setResponseStatus } from 'h3'
import { getReadiness, getServerRuntime } from '../lib/context.ts'
import { buildHealthReport } from '../lib/health.ts'

export default defineEventHandler((event) => {
  const runtime = getServerRuntime()
  const { statusCode, body } = buildHealthReport({
    version: useRuntimeConfig(event).public.appVersion,
    readiness: getReadiness(),
    db: runtime?.db,
    schemaVersion: runtime?.schemaVersion
  })
  setResponseStatus(event, statusCode)
  setResponseHeader(event, 'cache-control', 'no-store')
  return body
})
