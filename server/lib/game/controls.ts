import { pauseAllowed } from '../../../shared/game/pause.ts'
import type { Clock } from '../../../shared/clock.ts'
import { withTransaction, type SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'
import { assertExpectedRevision } from '../lobby/rules.ts'
import { newId } from '../lobby/tokens.ts'

type Control = {
  id: string; revision: number; status: string; turn: string; flash: string | null; timed: string | null; reveal: string | null
  admissions: number | null; ends: number | null; next: number | null; paused: number | null; remaining: number | null; untilReveal: number | null
}

export function gameControls(db: SqliteDatabase, clock: Clock) {
  const select = db.prepare(`SELECT r.id,g.revision,r.status,r.turn_phase AS turn,r.flash_phase AS flash,r.timed_phase AS timed,
    r.reveal_phase AS reveal,r.timer_ends_at_ms AS ends,r.timed_next_reveal_at_ms AS next,
    c.admissions,c.paused,c.remaining_ms AS remaining,c.reveal_ms AS untilReveal
    FROM games g JOIN rounds r ON r.id=g.current_round_id AND r.game_id=g.id
    LEFT JOIN round_controls c ON c.round_id=r.id WHERE g.id=? AND g.status='playing'`)
  const read = (id: string) => select.get(id) as Control | undefined
  function save(id: string, round: Control, action: string) {
    if (db.prepare('UPDATE games SET revision=revision+1 WHERE id=? AND revision=?').run(id, round.revision).changes !== 1)
      throw new LobbyError('STALE_REVISION')
    db.prepare(`INSERT INTO actions (id, game_id, round_id, action_type, payload_json, reversible, created_at)
      VALUES (?,?,?,?, '{}',0,?)`).run(newId(), id, round.id, action, new Date(clock.now()).toISOString())
    return round.revision + 1
  }
  return {
    paused: (id: string) => !!read(id)?.paused,
    admissionsOpen: (id: string) => read(id)?.admissions === 1,
    admissions(id: string, revision: number, open: boolean) {
      return withTransaction(db, () => {
        const r = read(id)
        if (!r) throw new LobbyError('INVALID_STATE')
        assertExpectedRevision(r.revision, revision)
        if (r.status !== 'ended' || !!r.admissions === open) throw new LobbyError('INVALID_STATE')
        if (open) db.prepare('INSERT INTO round_controls (round_id, admissions) VALUES (?,1)').run(r.id)
        else db.prepare('DELETE FROM round_controls WHERE round_id=? AND admissions=1').run(r.id)
        return save(id, r, open ? 'admissions:open' : 'admissions:close')
      })
    },
    pause(id: string, revision: number, suspend: boolean) {
      return withTransaction(db, () => {
        const r = read(id)
        if (!r) throw new LobbyError('NO_ACTIVE_ROUND')
        assertExpectedRevision(r.revision, revision)
        if (!pauseAllowed(r) || !!r.paused === suspend) throw new LobbyError('INVALID_STATE', 'Pausa non disponibile in questa fase.')
        const now = clock.now()
        if (suspend) {
          if ((r.ends !== null && r.ends <= now) || (r.next !== null && r.next <= now))
            throw new LobbyError('STALE_REVISION', 'Aggiornamento del timer in corso. Riprova.')
          db.prepare('INSERT INTO round_controls (round_id,paused,remaining_ms,reveal_ms) VALUES (?,1,?,?)')
            .run(r.id, r.ends === null ? null : r.ends - now, r.next === null ? null : r.next - now)
        } else {
          db.prepare(`UPDATE rounds SET timer_ends_at_ms=?, timed_next_reveal_at_ms=?, tick_base_revision=NULL, tick_revision=NULL WHERE id=?`)
            .run(r.remaining === null ? null : now + r.remaining, r.untilReveal === null ? null : now + r.untilReveal, r.id)
          db.prepare('DELETE FROM round_controls WHERE round_id=?').run(r.id)
        }
        return save(id, r, suspend ? 'game:pause' : 'game:resume')
      })
    }
  }
}
