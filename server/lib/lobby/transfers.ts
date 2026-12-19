import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Clock } from '../../../shared/clock.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from './errors.ts'
import { createSessionToken, hashSessionToken, isWellFormedSessionToken, newId } from './tokens.ts'
import type { LobbyService } from './service.ts'

const key = z.string().regex(/^[A-F0-9]{12}$/)
export const transferBody = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('begin'), code: z.string().min(1).max(32), role: z.enum(['host', 'player']) }),
  z.strictObject({ action: z.literal('approve'), pairing: key, gameId: z.string().max(64), target: z.string().min(1).max(64), confirm: z.literal(true) }),
  z.strictObject({ action: z.literal('claim'), pairing: key })
])

type Ticket = {
  gameId: string; role: 'host' | 'player'; proof: string; expires: number
  approved?: { by: string; playerId: string | null; originalSession: string }
}
const invalid = () => new LobbyError('INVALID_STATE', 'Richiesta non valida o scaduta. Genera un nuovo codice sul dispositivo di destinazione.')

// An approval only binds an existing seat. Its display code is useless without
// the independent HttpOnly cookie issued to the requesting browser.
export function createTransfers(db: SqliteDatabase, clock: Clock) {
  const tickets = new Map<string, Ticket>()
  const player = db.prepare(`SELECT s.id FROM player_sessions s JOIN players p ON p.id=s.player_id AND p.game_id=s.game_id
    WHERE s.game_id=? AND s.player_id=? AND p.eliminated=0 AND s.revoked_at IS NULL`)
  const liveHost = db.prepare('SELECT 1 FROM host_sessions WHERE game_id=? AND id=? AND revoked_at IS NULL')
  const open = db.prepare("SELECT 1 FROM games WHERE id=? AND ended_at IS NULL AND status IN ('lobby','playing')")
  function read(pairing: string) {
    const t = tickets.get(hashSessionToken(pairing))
    if (!t || t.expires <= clock.now() || !open.get(t.gameId)) throw invalid()
    return t
  }
  return {
    begin(gameId: string, role: Ticket['role'], previous: unknown) {
      const prior = isWellFormedSessionToken(previous) ? hashSessionToken(previous) : null
      for (const [k,t] of tickets) if (t.expires <= clock.now() || t.proof === prior) tickets.delete(k)
      if (!open.get(gameId)) throw invalid()
      if (tickets.size >= 256) throw new LobbyError('RATE_LIMITED')
      const proof = createSessionToken()
      const pairing = randomBytes(6).toString('hex').toUpperCase()
      const digest = hashSessionToken(pairing)
      if (tickets.has(digest)) throw invalid()
      tickets.set(digest, { gameId, role, proof: hashSessionToken(proof), expires: clock.now() + 120_000 })
      return { proof, pairing }
    },
    approve(service: LobbyService, token: unknown, gameId: string, pairing: string, target: string) {
      const host = service.resolveHostSession(token)
      if (!host || host.gameId !== gameId) throw new LobbyError('UNAUTHORIZED')
      const t = read(pairing)
      if (t.approved || t.gameId !== gameId || (target === 'host') !== (t.role === 'host')) throw invalid()
      const playerId = target === 'host' ? null : target
      const originalSession = playerId ? (player.get(gameId,playerId) as { id: string } | undefined)?.id : host.sessionId
      if (!originalSession) throw invalid()
      t.approved = { by: host.sessionId, playerId, originalSession }
    },
    claim(pairing: string, proof: unknown) {
      const result = withTransaction(db, () => {
        const t = read(pairing)
        if (!isWellFormedSessionToken(proof) || hashSessionToken(proof) !== t.proof) throw invalid()
        if (!t.approved) throw new LobbyError('INVALID_STATE', 'Attendi la conferma del presentatore e riprova.')
        const { gameId, role } = t
        const { by, playerId, originalSession } = t.approved
        if (!liveHost.get(gameId, by)) throw invalid()
        const now = new Date(clock.now()).toISOString()
        const token = createSessionToken()
        const digest = hashSessionToken(token)
        if (playerId) {
          if ((player.get(gameId,playerId) as { id: string } | undefined)?.id !== originalSession) throw invalid()
          db.prepare('UPDATE player_sessions SET revoked_at=? WHERE game_id=? AND player_id=? AND revoked_at IS NULL').run(now,gameId,playerId)
          db.prepare('INSERT INTO player_sessions (id,game_id,player_id,token_hash,created_at,last_seen_at) VALUES (?,?,?,?,?,?)')
            .run(newId(),gameId,playerId,digest,now,now)
        } else {
          db.prepare('UPDATE host_sessions SET revoked_at=? WHERE game_id=? AND revoked_at IS NULL').run(now,gameId)
          db.prepare('INSERT INTO host_sessions (id,game_id,token_hash,created_at,last_seen_at) VALUES (?,?,?,?,?)')
            .run(newId(),gameId,digest,now,now)
        }
        db.prepare("INSERT INTO actions (id,game_id,player_id,action_type,payload_json,reversible,created_at) VALUES (?,?,?,'session:transfer',?,0,?)")
          .run(newId(),gameId,playerId,JSON.stringify({ role }),now)
        db.prepare('UPDATE games SET revision=revision+1 WHERE id=?').run(gameId)
        return { gameId, role, token }
      })
      tickets.delete(hashSessionToken(pairing))
      return result
    }
  }
}
