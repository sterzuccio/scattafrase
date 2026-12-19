import { sourcesOf, type Source } from '../../../shared/game/languages.ts'
import { randomInt } from '../../../shared/random.ts'
import type { Clock } from '../../../shared/clock.ts'
import { selectPhrase } from '../../../shared/game/rules.ts'
import type { RandomSource } from '../../../shared/random.ts'
import type { CatalogPhrase, PhraseCatalog } from '../content/phrases.ts'
import type { SqliteDatabase } from '../db/connection.ts'
import { LobbyError } from '../lobby/errors.ts'

/**
 * Server phrase draw with the anti-repetition rules, shared by the
 * Host control plane (one phrase per manche) and the Timed engine (several phrases per run, drawn one at a time with the same filter). Callers
 * run inside their own IMMEDIATE transaction; a drawn phrase is counted in
 * `phrase_usage` at once.
 */

export type PhraseFilter = { additionalSources?: Source[] | undefined; language: string; difficulty: string; tag: string | null; allowRepeat: boolean }

export type PhraseDraw = ReturnType<typeof createPhraseDraw>

export function createPhraseDraw(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; catalog: PhraseCatalog }) {
  const { db, clock, random, catalog } = options
  const sql = {
    usage: db.prepare(
      `SELECT phrase_id AS phraseId, SUM(use_count) AS global, SUM(CASE WHEN game_id = ? THEN use_count ELSE 0 END) AS game
       FROM phrase_usage GROUP BY phrase_id`
    ),
    usePhrase: db.prepare(
      `INSERT INTO phrase_usage (game_id, phrase_id, use_count, first_used_at, last_used_at) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(game_id, phrase_id) DO UPDATE SET use_count = use_count + 1, last_used_at = excluded.last_used_at`
    )
  }

  const candidatesOf = (filter: PhraseFilter): CatalogPhrase[] => {
    const chosen = new Map(sourcesOf(filter).map(s => [s.language, s.difficulty]))
    return catalog.phrases.filter(
      (phrase) => chosen.get(phrase.language) === phrase.difficulty && (filter.tag === null || phrase.tags.includes(filter.tag))
    )
  }

  const usageOf = (gameId: string) =>
    new Map((sql.usage.all(gameId) as Array<{ phraseId: string; global: number; game: number }>).map((row) => [row.phraseId, row]))

  const drawAmong = (gameId: string, filter: PhraseFilter, candidates: CatalogPhrase[]): { ok: true; phrase: CatalogPhrase } | { ok: false; reason: 'NO_PHRASES' | 'PHRASES_EXHAUSTED' } => {
    const usage = usageOf(gameId)
    if (filter.additionalSources?.length && candidates.length) {
      // One ticket per eligible phrase. Retain the global tie-break within
      // the drawn language, without weighting a smaller library equally.
      const least = candidates.reduce((n, p) => Math.min(n, usage.get(p.id)?.game ?? 0), Infinity)
      if (!least || filter.allowRepeat) {
        const eligible = candidates.filter(p => (usage.get(p.id)?.game ?? 0) === least)
        const tickets = eligible.map(p => p.language).sort()
        const chosen = tickets[randomInt(random, tickets.length)]
        candidates = eligible.filter(p => p.language === chosen)
      }
    }
    const selection = selectPhrase(candidates, (id) => usage.get(id) ?? { game: 0, global: 0 }, { allowRepeat: filter.allowRepeat }, random)
    if (!selection.ok) return selection
    const at = new Date(clock.now()).toISOString()
    sql.usePhrase.run(gameId, selection.phrase.id, at, at)
    return selection
  }

  return {
    validateSources(filter: PhraseFilter) {
      if (!filter.additionalSources?.length) return
      for (const source of sourcesOf(filter)) {
        if (!candidatesOf({ ...source, allowRepeat: false, tag: filter.tag }).length) throw new LobbyError('NO_PHRASES')
      }
    },
    /** Phrases of the filter not yet used in this game (Timed checks there are enough for the whole run). */
    unusedCount(gameId: string, filter: PhraseFilter): number {
      const usage = usageOf(gameId)
      return candidatesOf(filter).filter((phrase) => (usage.get(phrase.id)?.game ?? 0) === 0).length
    },

    /** Draws (and counts) one phrase; `NO_PHRASES` / `PHRASES_EXHAUSTED` as the rules say. */
    draw(gameId: string, filter: PhraseFilter): CatalogPhrase {
      const phrase = drawAmong(gameId, filter, candidatesOf(filter))
      if (!phrase.ok) throw new LobbyError(phrase.reason)
      return phrase.phrase
    },

    /**
     * Timed: next phrase of a run, never one already played in the
     * same run (`excludeIds`: a skipped phrase never returns), with
     * the same anti-repetition otherwise. Null when no phrase is left: the run
     * ends instead of failing the judgement or skip that asked for it.
     */
    drawExcluding(gameId: string, filter: PhraseFilter, excludeIds: ReadonlySet<string>): CatalogPhrase | null {
      const phrase = drawAmong(gameId, filter, candidatesOf(filter).filter((candidate) => !excludeIds.has(candidate.id)))
      return phrase.ok ? phrase.phrase : null
    }
  }
}
