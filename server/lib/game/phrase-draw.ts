import { admits, TIMED_PHRASE_OPTIONS, textKey, type PoolAvailability, type PoolFilter } from '../../../shared/content/catalog.ts'
import { canonicalAnswer } from '../../../shared/game/phrase.ts'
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
 *
 * Pool: a candidate is a catalog phrase that `admits()` accepts for the
 * round's `PoolFilter` (audience, language/difficulty pairs, categories, age
 * band). The same predicate feeds the draw, the availability counts, the Timed
 * start check and the sequence validation, so they can never disagree.
 *
 * Anti-repetition: inside one game a phrase whose `textKey` (language +
 * canonical answer) was already played counts as played, whatever its id (the
 * Junior/Classic coincidences, personal duplicates). The global history stays
 * per id and is never reset. Language weighting stays proportional to the
 * phrases still available per language (approved rule, see docs/USER_GUIDE.md).
 *
 * Cost: counts, availability and the Host summary read only the usage of the
 * game (primary key lookup); the global history is read only when a phrase is
 * drawn, and only for the candidates (index on `phrase_usage.phrase_id`), never
 * as a scan of every game ever played. The candidate list of a filter is
 * computed once per catalog version.
 */


export type PhraseFilter = PoolFilter & { allowRepeat: boolean }

/** Usage inside one game: count per id and the textual keys already played. */
type Usage = { byId: Map<string, number>; keys: Set<string> }

/** Candidate lists kept per catalog version (the array is replaced on every reload) and filter. */
const CANDIDATE_CACHE_SIZE = 32
// The length is checked too: a list changed in place (never done by the loader) is never served stale.
const candidateCache = new WeakMap<readonly CatalogPhrase[], { length: number; lists: Map<string, readonly CatalogPhrase[]> }>()

function filterKey(filter: PoolFilter): string {
  return JSON.stringify([filter.audience, filter.ageBand, filter.sources.map((source) => [source.language, source.difficulty]), filter.tags])
}

export type PhraseDraw = ReturnType<typeof createPhraseDraw>

export function createPhraseDraw(options: { db: SqliteDatabase; clock: Clock; random: RandomSource; catalog: PhraseCatalog }) {
  const { db, clock, random, catalog } = options
  const sql = {
    // One row per phrase of this game (primary key game_id, phrase_id).
    gameUsage: db.prepare('SELECT phrase_id AS phraseId, use_count AS game FROM phrase_usage WHERE game_id = ?'),
    // Every game's uses of the given ids only (JSON array of ids; index idx_phrase_usage_phrase).
    globalUsage: db.prepare(
      `SELECT phrase_id AS phraseId, SUM(use_count) AS global FROM phrase_usage
       WHERE phrase_id IN (SELECT value FROM json_each(?)) GROUP BY phrase_id`
    ),
    // Played phrases that left the catalog (disabled or removed mid-game) keep their text in the round.
    roundTexts: db.prepare('SELECT DISTINCT phrase_id AS phraseId, phrase_text AS text, phrase_language AS language FROM rounds WHERE game_id = ? AND phrase_id IS NOT NULL AND phrase_text IS NOT NULL'),
    usePhrase: db.prepare(
      `INSERT INTO phrase_usage (game_id, phrase_id, use_count, first_used_at, last_used_at) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(game_id, phrase_id) DO UPDATE SET use_count = use_count + 1, last_used_at = excluded.last_used_at`
    )
  }

  /** Records the filter admits, in catalog order (shared, frozen: callers never change it). */
  const candidatesOf = (filter: PoolFilter): readonly CatalogPhrase[] => {
    const phrases = catalog.phrases
    let entry = candidateCache.get(phrases)
    if (!entry || entry.length !== phrases.length) candidateCache.set(phrases, (entry = { length: phrases.length, lists: new Map() }))
    const lists = entry.lists
    const key = filterKey(filter)
    const known = lists.get(key)
    if (known) return known
    const list = Object.freeze(phrases.filter((phrase) => admits(phrase, filter)))
    if (lists.size >= CANDIDATE_CACHE_SIZE) lists.delete(lists.keys().next().value!)
    lists.set(key, list)
    return list
  }

  const usageOf = (gameId: string): Usage => {
    const byId = new Map((sql.gameUsage.all(gameId) as Array<{ phraseId: string; game: number }>).map((row) => [row.phraseId, row.game]))
    const keys = new Set<string>()
    let texts: Map<string, { text: string; language: string | null }> | null = null
    for (const [id, game] of byId) {
      if (game <= 0) continue
      const known = catalog.byId(id)
      if (known) {
        keys.add(known.textKey)
        continue
      }
      texts ??= new Map((sql.roundTexts.all(gameId) as Array<{ phraseId: string; text: string; language: string | null }>).map((r) => [r.phraseId, r]))
      const round = texts.get(id)
      if (round) {
        const language = round.language ?? 'it'
        keys.add(textKey(language, canonicalAnswer(round.text, language)))
      }
    }
    return { byId, keys }
  }

  /** Times the phrase counts as played in this game: its own use, or the same text under another id. */
  const gameCount = (usage: Usage, phrase: CatalogPhrase): number => Math.max(usage.byId.get(phrase.id) ?? 0, usage.keys.has(phrase.textKey) ? 1 : 0)

  /** Uses of the candidates over every game (the tie-break of the draw). */
  const globalOf = (candidates: readonly CatalogPhrase[]): Map<string, number> => {
    if (candidates.length === 0) return new Map()
    const rows = sql.globalUsage.all(JSON.stringify(candidates.map((phrase) => phrase.id))) as Array<{ phraseId: string; global: number }>
    return new Map(rows.map((row) => [row.phraseId, row.global]))
  }

  /** Distinct solutions (textKey) among the candidates not yet played in the game. */
  const distinctUnused = (usage: Usage, candidates: readonly CatalogPhrase[]): number => {
    const keys = new Set<string>()
    for (const phrase of candidates) if (gameCount(usage, phrase) === 0) keys.add(phrase.textKey)
    return keys.size
  }

  const drawAmong = (gameId: string, filter: PhraseFilter, candidates: readonly CatalogPhrase[]): { ok: true; phrase: CatalogPhrase } | { ok: false; reason: 'NO_PHRASES' | 'PHRASES_EXHAUSTED' } => {
    const usage = usageOf(gameId)
    const global = globalOf(candidates)
    const counts = new Map(candidates.map((phrase) => [phrase.id, { game: gameCount(usage, phrase), global: global.get(phrase.id) ?? 0 }]))
    if (filter.sources.length > 1 && candidates.length) {
      // One ticket per eligible phrase (weighting proportional to the phrases
      // available per language). The global tie-break
      // is kept within the drawn language.
      const least = candidates.reduce((n, p) => Math.min(n, counts.get(p.id)!.game), Infinity)
      if (!least || filter.allowRepeat) {
        const eligible = candidates.filter((p) => counts.get(p.id)!.game === least)
        const tickets = eligible.map((p) => p.language).sort()
        const chosen = tickets[randomInt(random, tickets.length)]
        candidates = eligible.filter((p) => p.language === chosen)
      }
    }
    const selection = selectPhrase(candidates, (id) => counts.get(id) ?? { game: 0, global: 0 }, { allowRepeat: filter.allowRepeat }, random)
    if (!selection.ok) return selection
    const at = new Date(clock.now()).toISOString()
    sql.usePhrase.run(gameId, selection.phrase.id, at, at)
    return selection
  }

  const timedFlags = (unused: number): PoolAvailability['timed'] =>
    Object.fromEntries(TIMED_PHRASE_OPTIONS.map((amount) => [amount, unused >= amount])) as PoolAvailability['timed']

  return {
    /** Every selected source must admit at least one phrase (a configuration that no longer matches the catalog is NO_PHRASES, never fixed silently). */
    validateSources(filter: PoolFilter) {
      for (const source of filter.sources) {
        if (!catalog.phrases.some((phrase) => admits(phrase, { ...filter, sources: [source] }))) throw new LobbyError('NO_PHRASES')
      }
    },
    /** Distinct phrases of the filter not yet played in this game (Timed checks there are enough for the whole run). */
    unusedCount(gameId: string, filter: PoolFilter): number {
      return distinctUnused(usageOf(gameId), candidatesOf(filter))
    },
    /** Records the filter admits (any usage). */
    eligibleCount(filter: PoolFilter): number {
      return candidatesOf(filter).length
    },
    /** Textual keys already played in the game (the Host catalog summary counts with them). */
    usedKeys(gameId: string): Set<string> {
      return usageOf(gameId).keys
    },

    /** Exact counts of a selection, computed with the draw predicate and the in-game usage. Counts only: no text. */
    availability(gameId: string, filter: PoolFilter): PoolAvailability {
      const usage = usageOf(gameId)
      const candidates = candidatesOf(filter)
      const unused = distinctUnused(usage, candidates)
      const bySource = filter.sources.map((source) => {
        const inSource = candidates.filter((phrase) => phrase.language === source.language && phrase.difficulty === source.difficulty)
        return { language: source.language, difficulty: source.difficulty, eligible: inSource.length, unusedInGame: distinctUnused(usage, inSource) }
      })
      // Per category of the selection's sources, ignoring the category filter: the counts a Host needs to choose categories.
      const widest = filter.tags.length ? candidatesOf({ ...filter, tags: [] }) : candidates
      const groups = new Map<string, CatalogPhrase[]>()
      for (const phrase of widest) for (const tag of new Set(phrase.tags)) (groups.get(tag) ?? groups.set(tag, []).get(tag)!).push(phrase)
      const byTag = [...groups.entries()]
        .map(([tag, list]) => ({ tag, eligible: list.length, unusedInGame: distinctUnused(usage, list) }))
        .sort((a, b) => a.tag.localeCompare(b.tag, 'it'))
      return { eligible: candidates.length, unusedInGame: unused, timed: timedFlags(unused), bySource, byTag }
    },

    /** Draws (and counts) one phrase; `NO_PHRASES` / `PHRASES_EXHAUSTED` as the rules say. */
    draw(gameId: string, filter: PhraseFilter): CatalogPhrase {
      const phrase = drawAmong(gameId, filter, candidatesOf(filter))
      if (!phrase.ok) throw new LobbyError(phrase.reason)
      return phrase.phrase
    },

    /**
     * Timed: next phrase of a run, never one already played in the
     * same run (`excludeIds`: a skipped phrase never returns; the same text
     * under another id is excluded too), with the same anti-repetition
     * otherwise. Null when no phrase is left: the run ends instead of failing
     * the judgement or skip that asked for it.
     */
    drawExcluding(gameId: string, filter: PhraseFilter, excludeIds: ReadonlySet<string>): CatalogPhrase | null {
      const excludedKeys = new Set([...excludeIds].map((id) => catalog.byId(id)?.textKey).filter((key): key is string => !!key))
      const phrase = drawAmong(gameId, filter, candidatesOf(filter).filter((candidate) => !excludeIds.has(candidate.id) && !excludedKeys.has(candidate.textKey)))
      return phrase.ok ? phrase.phrase : null
    }
  }
}
