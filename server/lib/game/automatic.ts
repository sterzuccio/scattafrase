import { normalizeSpecial } from '../../../shared/game/languages.ts'
import { letterBase } from '../../../shared/game/phrase.ts'
import { AutoConfigSchema, type AutoConfig } from '../../../shared/game/intents.ts'
import { hiddenLetterIndexes } from '../../../shared/game/phrase.ts'
import { pauseAllowed } from '../../../shared/game/pause.ts'
import type { AutomaticView } from '../../../shared/realtime/contract.ts'
import type { Deadline } from '../realtime/deadline-timers.ts'
import type { LobbyRuntime } from '../lobby/runtime.ts'
import { LobbyError, isLobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import type { GameStateRecord } from './state.ts'

type Services = Pick<LobbyRuntime, 'service' | 'game' | 'controls' | 'player' | 'judge' | 'host' | 'reveal' | 'timed' | 'flash' | 'now'>
type Row = { config_json: string; stage: string | null; due_ms: number | null; saved_at_ms: number | null }
type Step = { key: string; delay: number }

export function canonicalAnswer(value: string, language = 'it') {
  return Array.from(normalizeSpecial(value.normalize('NFC'), language), c => letterBase(c, language)).join('').replace(/[^\p{L}\p{N}]/gu, '')
}

// Steps identify a phase, not a revision. Presence, saves and wrong buzzes
// must not reset a competitive window. The existing engines own live clocks.
function nextStep(s: GameStateRecord): Step | null {
  const r = s.round
  if (!r) return null
  if (r.status === 'ended') return { key: 'next', delay: 6000 }
  if (r.timed) return r.timed.phase === 'ready' ? { key: 'start', delay: 3000 } : null
  if (r.reveal) return r.reveal.phase === 'between_cycles' ? { key: 'cycle-' + r.reveal.cycle, delay: 3000 } : null
  if (r.flash) return r.flash.phase === 'open' ? { key: 'flash-' + r.flash.count, delay: r.flash.count ? 15000 : 2500 } : null
  const active = s.players.filter(p => p.status === 'active')
  if (active.some(p => p.connected) && !active.some(p => p.connected && p.id === r.currentPlayerId))
    return { key: 'pass-' + r.currentPlayerId, delay: 30000 }
  return null
}

export function createDirector(db: SqliteDatabase, api: Services) {
  const row = db.prepare("SELECT a.* FROM automatic_games a JOIN games g ON g.id=a.game_id WHERE a.game_id=? AND g.status='playing'")
  const get = (id: string) => row.get(id) as Row | undefined
  const schedule = db.prepare('UPDATE automatic_games SET stage=?,due_ms=? WHERE game_id=?')
  function deadline(id: string): Deadline | null {
    const plan = get(id)
    if (!plan || api.controls.paused(id)) return null
    const s = api.game.load(id)
    const step = nextStep(s)
    if (!step || !s.round) {
      if (plan.stage !== null) schedule.run(null, null, id)
      return null
    }
    const key = s.round.id + '/' + step.key
    let at = plan.due_ms
    if (key !== plan.stage || at === null) {
      at = api.now() + step.delay
      schedule.run(key, at, id)
    }
    return { gameId: id, roundId: s.round.id, at, key }
  }
  return {
    active: (id: string) => !!get(id),
    view(s: GameStateRecord): AutomaticView {
      const { id, revision, code, roundsPlayed, plannedRounds } = s.game
      const r = s.round!
      return {
        gameId: id, revision, code, view: 'host', status: 'automatic', ordinal: roundsPlayed,
        total: plannedRounds ?? 1, serverNow: api.now(), nextAt: get(id)!.due_ms, savedAt: get(id)!.saved_at_ms, paused: api.controls.paused(id),
        ended: r.status === 'ended', canPass: !!r.engine.wheel && s.players.filter(p => p.status === 'active').length > 1,
        canPause: pauseAllowed({ status: r.status, turn: r.engine.turn.phase, timed: r.timed?.phase ?? null,
          flash: r.flash?.phase ?? null, reveal: r.reveal?.phase ?? null })
      }
    },
    start(id: string, rev: number, config: AutoConfig) {
      return withTransaction(db, () => {
        const settings = 'sequence' in config
          ? { sequence: config.sequence.map(r => ({ ...r, plannedRounds: config.sequence.length })) }
          : { ...config, plannedRounds: config.plannedRounds ?? 1 }
        if ('sequence' in settings) api.host.validateSequence(id, settings.sequence)
        const result = api.host.startGame(id, rev, 'sequence' in settings ? settings.sequence[0]! : settings)
        db.prepare('INSERT INTO automatic_games(game_id,config_json) VALUES (?,?)').run(id, JSON.stringify(settings))
        deadline(id)
        return result
      })
    },
    save(id: string, rev: number) {
      return withTransaction(db, () => {
        if (!get(id)) throw new LobbyError('INVALID_STATE')
        assertExpectedRevision(api.game.load(id).game.revision, rev)
        db.prepare('UPDATE automatic_games SET saved_at_ms=? WHERE game_id=?').run(api.now(), id)
        db.prepare('UPDATE games SET revision=revision+1 WHERE id=?').run(id)
        return rev + 1
      })
    },
    pause(id: string, rev: number, suspend: boolean) {
      return withTransaction(db, () => {
        const at = get(id)?.due_ms
        if (suspend && at != null && at <= api.now()) throw new LobbyError('STALE_REVISION')
        const result = api.controls.pause(id, rev, suspend)
        if (suspend) db.prepare('UPDATE automatic_games SET suspended_ms=due_ms-?,due_ms=NULL WHERE game_id=?').run(api.now(),id)
        else db.prepare('UPDATE automatic_games SET due_ms=?+suspended_ms,suspended_ms=NULL WHERE game_id=?').run(api.now(),id)
        return result
      })
    },
    answer(id: string, playerId: string, rev: number, answer: string) {
      return withTransaction(db, () => {
        const plan = get(id)
        if (!plan || api.controls.paused(id)) throw new LobbyError('INVALID_STATE')
        if (plan.due_ms !== null && plan.due_ms <= api.now()) throw new LobbyError('STALE_REVISION')
        const round = api.game.load(id).round
        if (!round || round.status !== 'active') throw new LobbyError('NO_ACTIVE_ROUND')
        const normalized = canonicalAnswer(answer, round.language)
        if (!normalized) throw new LobbyError('INVALID_PAYLOAD')
        // Only the two ordinary game actions reach the audit, atomically.
        const pending = api.player.request(id, playerId, rev, 'solution:attempt', {})
        return api.judge(id, pending, normalized === canonicalAnswer(round.phraseText, round.language) ? 'correct' : 'wrong')
      })
    },
    deadline,
    deadlines() {
      const ids = db.prepare("SELECT game_id FROM automatic_games JOIN games ON id=game_id WHERE status='playing'").all() as { game_id: string }[]
      return ids.map(v => deadline(v.game_id)).filter((v): v is Deadline => !!v)
    },
    apply(d: Deadline): number | null {
      return withTransaction(db, () => {
        const id = d.gameId
        const current = deadline(id)
        if (!current || d.key !== current.key || d.at !== current.at || api.now() < d.at) return null
        const s = api.game.load(id)
        const r = s.round!
        const rev = s.game.revision
        if (r.status === 'ended') {
          if (r.ordinal < (s.game.plannedRounds ?? 1)) {
            const stored = AutoConfigSchema.parse(JSON.parse(get(id)!.config_json))
            const config = 'sequence' in stored ? stored.sequence[r.ordinal]! : stored
            try { return api.host.startNextRound(id, rev, config) }
            catch (e) {
              if (!isLobbyError(e) || !['PHRASES_EXHAUSTED','NO_PHRASES','NO_ACTIVE_PLAYERS','WHEEL_NOT_FOUND','WHEEL_UNAVAILABLE','BONUS_NOT_ON_WHEEL'].includes(e.code)) throw e
            }
          }
          return api.service.endGame(id, rev)
        }
        if (r.timed) return api.timed.start(id, rev)
        if (r.flash) {
          if (r.flash.count >= (r.flash.steps?.length ?? 3)) return api.host.endRound(id, rev)
          return api.flash.show(id, rev)
        }
        if (r.reveal) {
          const hidden = hiddenLetterIndexes(r.phraseText, r.revealed)
          if (hidden.length <= 1 && r.reveal.cycle > 0) return api.host.endRound(id, rev)
          const next = hidden.length > 1 ? api.reveal.reveal(id, rev, { kind: 'tile', tile: 1 }) : rev
          return api.reveal.startCycle(id, next, 20)
        }
        return api.host.advanceTurn(id, rev)
      })
    }
  }
}
