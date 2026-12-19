import type { Clock } from '../../../shared/clock.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import type { ChangeRecord } from './editor-service.ts'

/**
 * Content editor change log (migration `0008`): one row per
 * successful write with operation, kind, id, backup and actor. Metadata only:
 * detail values are counts, flags and short identifiers chosen by the service
 * (language, difficulty, strategy), never phrase, solution or hint text.
 */

export type ContentChangeRow = { at: string; operation: string; kind: string; itemId: string | null; backupId: string; actor: string; details: Record<string, string | number | boolean> }

const SAFE_STRING = /^[A-Za-z0-9_.:-]{0,64}$/

export function createContentChangeLog(db: SqliteDatabase, clock: Clock) {
  const insert = db.prepare(
    `INSERT INTO content_changes (at, operation, kind, item_id, backup_id, actor, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  const select = db.prepare(
    `SELECT at, operation, kind, item_id AS itemId, backup_id AS backupId, actor, details_json AS details FROM content_changes ORDER BY id DESC LIMIT ?`
  )
  return {
    record(change: ChangeRecord): void {
      const details: Record<string, string | number | boolean> = {}
      for (const [key, value] of Object.entries(change.details)) {
        if (typeof value === 'number' || typeof value === 'boolean') details[key] = value
        else if (typeof value === 'string' && SAFE_STRING.test(value)) details[key] = value
      }
      insert.run(new Date(clock.now()).toISOString(), change.operation, change.kind, change.itemId, change.backupId, change.actor, JSON.stringify(details))
    },
    /** Most recent first. */
    list(limit = 100): ContentChangeRow[] {
      return (select.all(limit) as Array<Omit<ContentChangeRow, 'details'> & { details: string }>).map((row) => ({ ...row, details: JSON.parse(row.details) as ContentChangeRow['details'] }))
    }
  }
}
