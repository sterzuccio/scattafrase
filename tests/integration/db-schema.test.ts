import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../../server/lib/db/connection'
import { applyMigrations, parseMigrations, readMigrationDirectory } from '../../server/lib/db/migrations'

const fromRoot = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const open: SqliteDatabase[] = []

afterEach(() => {
  for (const db of open.splice(0)) closeDatabase(db)
})

/** Structural description of a schema, independent of DDL formatting. */
function describeSchema(db: SqliteDatabase) {
  const objects = db
    .prepare("SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all() as Array<{ type: string; name: string; tableName: string; sql: string | null }>
  return objects.map(({ sql, ...object }) => {
    // Normalized DDL also covers CHECK constraints, defaults and trigger/view bodies.
    const ddl = (sql ?? '').replace(/\s+/g, ' ').replace(/ IF NOT EXISTS /i, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()
    if (object.type === 'table') {
      return {
        ...object,
        ddl,
        columns: db.pragma(`table_xinfo(${object.name})`),
        foreignKeys: db.pragma(`foreign_key_list(${object.name})`),
        indexes: (db.pragma(`index_list(${object.name})`) as Array<{ name: string; unique: number; origin: string }>).map((index) => ({
          unique: index.unique,
          origin: index.origin,
          columns: (db.pragma(`index_info(${index.name})`) as Array<{ name: string }>).map((column) => column.name)
        }))
      }
    }
    return { ...object, ddl, columns: db.pragma(`index_info(${object.name})`) }
  })
}

describe('database/schema.sql snapshot', () => {
  it('matches the schema produced by the versioned migrations', () => {
    const migrated = openDatabase(':memory:')
    const snapshot = openDatabase(':memory:')
    open.push(migrated, snapshot)

    applyMigrations(migrated, parseMigrations(readMigrationDirectory(fromRoot('database/migrations'))))
    snapshot.exec(readFileSync(fromRoot('database/schema.sql'), 'utf8'))

    expect(describeSchema(snapshot)).toEqual(describeSchema(migrated))
  })
})
