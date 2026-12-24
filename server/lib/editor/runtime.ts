import type { Clock } from '../../../shared/clock.ts'
import { createContentChangeLog } from '../content/change-log.ts'
import { createContentEditor, importMaxPhrases, type EditorTestHooks } from '../content/editor-service.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import type { LobbyRuntime } from '../lobby/runtime.ts'
import type { NetworkInterfaces } from '../lobby/public-url.ts'
import type { Logger } from '../logger.ts'
import { createEditorAuth } from './auth.ts'
import type { EditorRuntime } from './http.ts'

/**
 * Content editor runtime: authorization boundary, editor service on
 * the live catalogs of the lobby runtime, the metadata-only change log
 * (`content_changes`) and the ids already used by games (never
 * generated again).
 */
export function createEditorRuntime(options: {
  db: SqliteDatabase
  clock: Clock
  logger: Logger
  lobby: LobbyRuntime
  passwordDigest: string | null
  interfaces: () => NetworkInterfaces
  hooks?: EditorTestHooks
  /** Phrases per import (`SCATTAFRASE_IMPORT_MAX_PHRASES`, default 20,000, at most 50,000). */
  importMaxPhrases?: number
}): EditorRuntime {
  const logger = options.logger.child('editor')
  const sql = {
    phrases: options.db.prepare(
      `SELECT phrase_id AS id FROM phrase_usage
       UNION SELECT phrase_id FROM rounds WHERE phrase_id IS NOT NULL
       UNION SELECT phrase_id FROM round_phrases WHERE phrase_id IS NOT NULL`
    ),
    hints: options.db.prepare(`SELECT DISTINCT phrase_id || '#' || hint_id AS key FROM hint_usage`)
  }
  const service = createContentEditor({
    live: options.lobby.content,
    clock: options.clock,
    logger,
    history: () => ({
      phrases: new Set((sql.phrases.all() as Array<{ id: string }>).map((row) => row.id)),
      hints: new Set((sql.hints.all() as Array<{ key: string }>).map((row) => row.key))
    }),
    recordChange: createContentChangeLog(options.db, options.clock).record,
    importMaxPhrases: options.importMaxPhrases ?? importMaxFromEnv(process.env.SCATTAFRASE_IMPORT_MAX_PHRASES),
    ...(options.hooks ? { hooks: options.hooks } : {})
  })
  return {
    auth: createEditorAuth({ passwordDigest: options.passwordDigest, clock: options.clock, interfaces: options.interfaces }),
    service,
    limiter: options.lobby.limiter,
    originPolicy: options.lobby.originPolicy,
    logger
  }
}

/** `SCATTAFRASE_IMPORT_MAX_PHRASES`: a positive integer, capped at 50,000; anything else keeps the default (20,000). */
export function importMaxFromEnv(value: string | undefined): number {
  return importMaxPhrases(value !== undefined && /^\d{1,6}$/.test(value.trim()) ? Number(value.trim()) : undefined)
}
