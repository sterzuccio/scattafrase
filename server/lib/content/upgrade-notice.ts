import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { Clock } from '../../../shared/clock.ts'
import { UPGRADE_NOTICE_IDS, type UpgradeNoticeId, type UpgradeNoticeResponse } from '../../../shared/content/notices.ts'
import { resolveWithin } from '../data/safe-path.ts'
import type { Logger } from '../logger.ts'
import { CLASSIFICATION_FILE, OVERRIDES_FILE } from './classification.ts'
import { EDITOR_META_DIR, EDITOR_META_FILE } from './meta.ts'

/**
 * One-time information notice shown to the Host after an upgrade: the
 * official catalogs are available, personal content is kept, a catalog can be
 * turned off in Contenuti → Cataloghi, Junior and Family are an explicit
 * choice (Italian only).
 *
 * The state lives in its own sidecar `.editor/notices.json` in the data
 * directory, never in the content files and never in a content backup (it is
 * not managed content). Nothing leaves the machine.
 *
 * New installation or upgrade: decided once, at the first start of a version
 * with notices, from what the data directory held before that start (the
 * database, content files or editor sidecars of an earlier version mean an
 * upgrade; an empty directory is a new installation and shows nothing). The
 * decision is written at once, so later starts (when the database exists)
 * never mistake a new installation for an upgrade. A dismissed notice stays
 * dismissed through later upgrades. An unreadable sidecar is never rewritten
 * and shows nothing.
 */

export const NOTICES_FILE = `${EDITOR_META_DIR}/notices.json`

const NoticesFileSchema = z.strictObject({
  format: z.literal('scattafrase-notices'),
  version: z.literal(1),
  installation: z.enum(['new', 'upgrade']),
  notices: z.record(z.string().min(1).max(64), z.enum(['pending', 'dismissed'])),
  updatedAt: z.string().max(40)
})
type NoticesFile = z.infer<typeof NoticesFileSchema>

/** Files and directories an earlier version leaves in the data directory (besides the database). */
const PREVIOUS_CONTENT = ['phrases', 'wheels', 'backups', EDITOR_META_FILE, CLASSIFICATION_FILE, OVERRIDES_FILE]

/** True when the data directory already held data of an earlier start (call before the database is created). */
export function hasPreviousInstallation(dataDir: string, databaseExisted: boolean): boolean {
  if (databaseExisted) return true
  for (const entry of PREVIOUS_CONTENT) {
    const path = join(dataDir, entry)
    if (!existsSync(path)) continue
    try {
      const stat = lstatSync(path)
      if (stat.isFile()) return true
      if (stat.isDirectory() && readdirSync(path).length > 0) return true
    } catch {
      // Unreadable: decided by the other entries.
    }
  }
  return false
}

function writeAtomically(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  const fd = openSync(temp, 'wx', 0o600)
  try {
    const buffer = Buffer.from(content, 'utf8')
    let offset = 0
    while (offset < buffer.length) offset += writeSync(fd, buffer, offset, buffer.length - offset)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(temp, path)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

export type UpgradeNotices = {
  /** Decided at the first start with notices (null: unknown, sidecar unreadable). */
  installation: 'new' | 'upgrade' | null
  current(): UpgradeNoticeResponse
  /** Dismisses a notice for good (idempotent). */
  dismiss(id: UpgradeNoticeId): UpgradeNoticeResponse
}

export function createUpgradeNotices(options: { dataDir: string; previousInstallation: boolean; clock: Clock; logger: Logger }): UpgradeNotices {
  const log = options.logger.child('notices')
  let path: string
  try {
    path = resolveWithin(options.dataDir, NOTICES_FILE)
  } catch {
    log.warn('notices sidecar path not allowed: no notice shown')
    return { installation: null, current: () => ({ notice: null }), dismiss: () => ({ notice: null }) }
  }

  let state: NoticesFile | null = null
  let writable = true
  if (existsSync(path)) {
    try {
      const parsed = NoticesFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
      if (parsed.success) state = parsed.data
      else log.warn('notices sidecar not recognized: left untouched, no notice shown')
    } catch {
      log.warn('notices sidecar unreadable: left untouched, no notice shown')
    }
    // Never overwrite a sidecar we cannot read (it may come from a later version).
    if (!state) writable = false
  } else {
    const upgrade = options.previousInstallation
    state = {
      format: 'scattafrase-notices',
      version: 1,
      installation: upgrade ? 'upgrade' : 'new',
      // A new installation has nothing to be informed about.
      notices: Object.fromEntries(UPGRADE_NOTICE_IDS.map((id) => [id, upgrade ? 'pending' : 'dismissed'])),
      updatedAt: new Date(options.clock.now()).toISOString()
    }
    persist()
    log.info('installation recorded', { installation: state.installation })
  }

  function persist(): void {
    if (!state || !writable) return
    try {
      writeAtomically(path, `${JSON.stringify(state, null, 2)}\n`)
    } catch (error) {
      // Read-only data directory: the notice is still shown (and shown again at the next start).
      log.warn('notices sidecar not written', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  const pending = (): UpgradeNoticeId | null => {
    if (!state) return null
    for (const id of UPGRADE_NOTICE_IDS) if (state.notices[id] === 'pending') return id
    return null
  }

  const current = (): UpgradeNoticeResponse => {
    const id = pending()
    return { notice: id ? { id } : null }
  }

  return {
    installation: (state as NoticesFile | null)?.installation ?? null,
    current,
    dismiss(id) {
      if (state && state.notices[id] === 'pending') {
        state = { ...state, notices: { ...state.notices, [id]: 'dismissed' }, updatedAt: new Date(options.clock.now()).toISOString() }
        persist()
        log.info('notice dismissed', { notice: id })
      }
      return current()
    }
  }
}
