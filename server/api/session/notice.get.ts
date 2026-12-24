import { defineEventHandler } from 'h3'
import { getServerRuntime } from '../../lib/context.ts'
import { upgradeNoticeRoute } from '../../lib/content/upgrade-notice-route.ts'
import { withLobby } from '../../lib/lobby/h3.ts'

/** Pending information notice for the Host session (never for Players or the Board). */
export default defineEventHandler((event) => withLobby(event, (lobby, logger, request) => upgradeNoticeRoute(lobby, getServerRuntime()!.notices, logger, request)))
