import { createTransfers } from './transfers.ts'
import { gameControls } from '../game/controls.ts'
import { createDirector } from '../game/automatic.ts'
import { isLoopbackHostname, lanIPv4Candidates, readInterfaces } from './public-url.ts'
import { hostname as osHostname, networkInterfaces as osNetworkInterfaces } from 'node:os'
import type { Clock } from '../../../shared/clock.ts'
import type { RandomBytes } from '../../../shared/lobby/code.ts'
import type { IntentAck } from '../../../shared/realtime/contract.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { cryptoRandom, type RandomSource } from '../../../shared/random.ts'
import { createLiveCatalogs, type LiveCatalogs } from '../content/live.ts'
import type { ContentOrigin, PhraseCatalog } from '../content/phrases.ts'
import type { WheelCatalog } from '../content/wheels.ts'
import { createClassicEngine, type ClassicEngine } from '../game/classic-engine.ts'
import { createRevealEngine, type RevealEngine } from '../game/reveal-engine.ts'
import { createFlashEngine, type FlashEngine } from '../game/flash-engine.ts'
import { createTimedEngine, type TimedEngine } from '../game/timed-engine.ts'
import { createPhraseDraw } from '../game/phrase-draw.ts'
import { createGameStateReader, type GameStateReader } from '../game/state.ts'
import { createHostService, type HostService } from '../game/host-service.ts'
import { createTurnStore } from '../game/turns.ts'
import { createPlayerActionService, type PlayerActionService } from '../game/player-actions.ts'
import { createRequestDeduper, type RequestDeduper } from './dedupe.ts'
import { createOriginPolicy, type OriginPolicy } from './origin.ts'
import { createPresenceTracker, type PresenceTracker } from './presence.ts'
import { resolvePublicBaseUrl, type NetworkInterfaces, type ResolvedPublicUrl } from './public-url.ts'
import { createRateLimiter, type RateLimitRule, type RateLimitRuleName, type RateLimiter } from './rate-limit.ts'
import { createLobbyService, type LobbyService } from './service.ts'

/** Process-wide lobby dependencies shared by HTTP bootstrap routes and realtime. */
export type LobbyRuntime = {
  director: ReturnType<typeof createDirector>
  lanAddresses(): string[]
  transfers: ReturnType<typeof createTransfers>
  controls: ReturnType<typeof gameControls>
  service: LobbyService
  /** In-game read model. */
  game: GameStateReader
  /** Host control plane. */
  host: HostService
  /** Runtime phrase catalog loaded at startup, reloaded after every editor change. */
  catalog: PhraseCatalog
  /** Runtime wheel catalog loaded at startup, reloaded after every editor change. */
  wheels: WheelCatalog
  /** Content roots and the reload of both catalogs (content editors). */
  content: LiveCatalogs
  /** Player action boundary, implemented by the Classic engine. */
  player: PlayerActionService
  /** Classic engine: Host judgement and Jolly confirmation. */
  engine: ClassicEngine
  /** Reveal Rounds engine: reveals, cycles, judgement, timer expiry. */
  reveal: RevealEngine
  /** Flash / Flash Progressive engine: flashes, buzz-in, judgement, window expiry. */
  flash: FlashEngine
  /** Timed engine: run clock, automatic reveals, judgement, skip. */
  timed: TimedEngine
  /** `solution:judge` routed by the mode of the current round (Classic, Reveal Rounds, Flash modes or Timed). */
  judge(gameId: string, expectedRevision: number, verdict: 'correct' | 'wrong'): number
  /** Timer scheduler of the server-side deadlines (Reveal Rounds turns, flash windows and Timed clocks); injectable in tests. */
  scheduler: Scheduler
  /** Server clock (epoch ms) for snapshots and timers. */
  now(): number
  limiter: RateLimiter
  originPolicy: OriginPolicy
  dedupe: RequestDeduper<IntentAck>
  presence: PresenceTracker
  resolveBaseUrl(requestHost: string | undefined, protocol: 'http' | 'https'): ResolvedPublicUrl
}

/** setTimeout-like scheduler (real timers in production, controlled ones in tests). */
export type Scheduler = { set(callback: () => void, delayMs: number): unknown; clear(handle: unknown): void }

export const realScheduler: Scheduler = {
  set: (callback, delayMs) => {
    const handle = setTimeout(callback, Math.max(0, delayMs))
    // A pending turn deadline never keeps the process alive.
    handle.unref?.()
    return handle
  },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}

export type LobbyRuntimeOptions = {
  db: SqliteDatabase
  clock: Clock
  publicUrl: string | null
  interfaces?: () => NetworkInterfaces
  /** Interfaces whose addresses are advertised in join links and QR codes (defaults to `interfaces`); the origin policy always sees them all. */
  advertisedInterfaces?: () => NetworkInterfaces
  hostname?: () => string
  /** Address the HTTP server binds to (HOST/NITRO_HOST). A loopback bind advertises no LAN address. */
  bindHost?: string | undefined
  randomBytes?: RandomBytes
  rateLimits?: Partial<Record<RateLimitRuleName, RateLimitRule>>
  /** Game randomness (phrase, hint, wheel draw); CSPRNG-backed by default. */
  random?: RandomSource
  /** Content roots in priority order (default: none, i.e. an empty catalog). */
  contentRoots?: ReadonlyArray<{ origin: ContentOrigin; dir: string }>
  /** Server-side turn deadlines (default: real timers). */
  scheduler?: Scheduler
}

export function createLobbyRuntime(options: LobbyRuntimeOptions): LobbyRuntime {
  const interfaces = options.interfaces ?? (() => readInterfaces(osNetworkInterfaces))
  // Bound to loopback only: no phone can reach a LAN address, so none is advertised (the request origin is used).
  const loopbackBind = options.bindHost !== undefined && isLoopbackHostname(options.bindHost.trim())
  const advertiseFrom = options.advertisedInterfaces ?? interfaces
  const advertisedInterfaces = (): NetworkInterfaces => (loopbackBind ? {} : advertiseFrom())
  const hostname = options.hostname ?? (() => osHostname())
  const content = createLiveCatalogs(options.contentRoots ?? [])
  const catalog = content.phrases
  const wheels = content.wheels
  const random = options.random ?? cryptoRandom
  const turns = createTurnStore(options.db, options.clock)
  const game = createGameStateReader(options.db)
  const engine = createClassicEngine({ db: options.db, clock: options.clock, random, game })
  const reveal = createRevealEngine({ db: options.db, clock: options.clock, random, game })
  const flash = createFlashEngine({ db: options.db, clock: options.clock, random, game })
  const timed = createTimedEngine({ db: options.db, clock: options.clock, random, game, phrases: createPhraseDraw({ db: options.db, clock: options.clock, random, catalog }) })
  const modeOf = (gameId: string): string | null => {
    try {
      return game.load(gameId).round?.mode ?? null
    } catch {
      return null
    }
  }
  const services: Omit<LobbyRuntime, 'director'> = {
    lanAddresses: () => options.publicUrl ? [] : lanIPv4Candidates(advertisedInterfaces()),
    transfers: createTransfers(options.db, options.clock),
    controls: gameControls(options.db, options.clock),
    service: createLobbyService({
      db: options.db,
      clock: options.clock,
      ...(options.randomBytes ? { randomBytes: options.randomBytes } : {}),
      onPlayerDeactivated: (gameId, playerId) => void turns.advanceIfCurrent(gameId, playerId)
    }),
    game,
    player: createPlayerActionService({ game, engine, reveal, flash, timed }),
    engine,
    reveal,
    flash,
    timed,
    judge: (gameId, expectedRevision, verdict) => {
      switch (modeOf(gameId)) {
        case 'reveal_rounds':
          return reveal.judge(gameId, expectedRevision, verdict)
        case 'flash':
        case 'flash_progressive':
          return flash.judge(gameId, expectedRevision, verdict)
        case 'timed':
          return timed.judge(gameId, expectedRevision, verdict)
        default:
          return engine.judge(gameId, expectedRevision, verdict)
      }
    },
    scheduler: options.scheduler ?? realScheduler,
    host: createHostService({ db: options.db, clock: options.clock, random, catalog, wheels }),
    catalog,
    wheels,
    content,
    now: () => options.clock.now(),
    limiter: createRateLimiter({ clock: options.clock, ...(options.rateLimits ? { rules: options.rateLimits } : {}) }),
    originPolicy: createOriginPolicy({ publicOrigin: options.publicUrl ?? undefined, interfaces, hostname }),
    // Only successful intents are remembered: a failed one changed nothing and may be retried.
    dedupe: createRequestDeduper<IntentAck>({ clock: options.clock, cacheIf: (ack) => ack.ok }),
    presence: createPresenceTracker(),
    resolveBaseUrl: (requestHost, protocol) =>
      resolvePublicBaseUrl({ configured: options.publicUrl ?? undefined, requestHost, protocol, interfaces: advertisedInterfaces() })
  }
  return { ...services, director: createDirector(options.db, services) }
}
