import { z } from 'zod'

/**
 * One-time information notices for the Host (see server/lib/content/upgrade-notice.ts).
 * `official-catalogs`: after an upgrade, the official catalogs are available,
 * personal content is kept, catalogs can be turned off, Junior and Family are
 * an explicit choice (Italian only). Texts are localized by the client.
 */
export const UPGRADE_NOTICE_IDS = ['official-catalogs'] as const
export type UpgradeNoticeId = (typeof UPGRADE_NOTICE_IDS)[number]

export type UpgradeNoticeResponse = { notice: { id: UpgradeNoticeId } | null }

export const UpgradeNoticeDismissSchema = z.strictObject({ id: z.enum(UPGRADE_NOTICE_IDS) })
