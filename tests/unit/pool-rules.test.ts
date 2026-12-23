import { describe, expect, it } from 'vitest'
import { admits, textKey, type PhraseFacts, type PoolFilter } from '../../shared/content/catalog'
import { AvailabilityRequestSchema } from '../../shared/game/availability'
import { AutoConfigSchema, RoundConfigSchema } from '../../shared/game/intents'
import { categoryTagOf, effectiveTags, hasDuplicateSource, poolFilterOf, poolKey, storedPoolFields } from '../../shared/game/pool'
import { EveningPlanSchema } from '../../shared/game/plans'
import { baseAt, canonicalAnswer, indexesOfBase, letterBase, letterKind, maskPhrase, catalogText, letterIndexes, phraseCells } from '../../shared/game/phrase'
import { extraConsonants, extraVowels, normalizeSpecial } from '../../shared/game/languages'
import { TimedStoredConfigSchema } from '../../shared/game/timed'
import { canonicalAnswer as fromAutomatic } from '../../server/lib/game/automatic'

const legacyRound = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }

describe('pool configuration is backward compatible (AD-3)', () => {
  it('parses legacy rounds and automatic configurations unchanged and defaults to Classic', () => {
    const parsed = RoundConfigSchema.parse(legacyRound)
    expect(parsed).toEqual(legacyRound)
    expect(poolFilterOf(parsed)).toEqual({ audience: 'classic', sources: [{ language: 'it', difficulty: 'facile' }], tags: [], ageBand: null })
    expect(AutoConfigSchema.safeParse(legacyRound).success).toBe(true)
    expect(AutoConfigSchema.safeParse({ sequence: [legacyRound, { ...legacyRound, tag: 'cinema' }] }).success).toBe(true)
    expect(poolFilterOf({ ...legacyRound, tag: 'cinema' }).tags).toEqual(['cinema'])
  })

  it('accepts audience, age band and tags, and tags supersede the legacy tag', () => {
    const parsed = RoundConfigSchema.parse({ ...legacyRound, tag: 'cinema', audience: 'junior', ageBand: '6-8', tags: ['animali', 'scuola', 'animali'] })
    expect(effectiveTags(parsed)).toEqual(['animali', 'scuola'])
    expect(poolFilterOf(parsed)).toMatchObject({ audience: 'junior', ageBand: '6-8', tags: ['animali', 'scuola'] })
    expect(categoryTagOf(parsed, ['scuola', 'x'])).toBe('scuola')
    expect(categoryTagOf({ tag: null }, ['x'])).toBe('x')
    // An empty `tags` falls back to the legacy tag.
    expect(effectiveTags({ tag: 'cinema', tags: [] })).toEqual(['cinema'])
  })

  it('rejects invalid pool fields and more than 30 tags', () => {
    expect(RoundConfigSchema.safeParse({ ...legacyRound, audience: 'adult' }).success).toBe(false)
    expect(RoundConfigSchema.safeParse({ ...legacyRound, ageBand: '3-5' }).success).toBe(false)
    expect(RoundConfigSchema.safeParse({ ...legacyRound, tags: Array.from({ length: 30 }, (_, i) => `t${i}`) }).success).toBe(true)
    expect(RoundConfigSchema.safeParse({ ...legacyRound, tags: Array.from({ length: 31 }, (_, i) => `t${i}`) }).success).toBe(false)
    expect(RoundConfigSchema.safeParse({ ...legacyRound, tags: [''] }).success).toBe(false)
  })

  it('ignores the age band outside Junior and Family', () => {
    expect(poolFilterOf({ ...legacyRound, audience: 'classic', ageBand: '9-11' }).ageBand).toBeNull()
    expect(poolFilterOf({ ...legacyRound, audience: 'custom', ageBand: '9-11' }).ageBand).toBeNull()
    expect(poolFilterOf({ ...legacyRound, audience: 'family', ageBand: '9-11' }).ageBand).toBe('9-11')
  })

  it('allows the same language with several difficulties but never the same pair twice', () => {
    const base = { ...legacyRound, language: 'it', difficulty: 'facile' }
    expect(RoundConfigSchema.safeParse({ ...base, additionalSources: [{ language: 'it', difficulty: 'media' }] }).success).toBe(true)
    expect(RoundConfigSchema.safeParse({ ...base, additionalSources: [{ language: 'it', difficulty: 'facile' }] }).success).toBe(false)
    expect(RoundConfigSchema.safeParse({ ...base, additionalSources: [{ language: 'en', difficulty: 'easy' }, { language: 'en', difficulty: 'easy' }] }).success).toBe(false)
    expect(hasDuplicateSource([{ language: 'a', difficulty: 'x' }, { language: 'a', difficulty: 'y' }])).toBe(false)
  })

  it('keeps the stored Timed configuration and the plan rows compatible', () => {
    const stored = { durationSeconds: 60, phraseLimit: 5, revealSeconds: 5, points: 1000, bonusSeconds: 0, wrongPenaltySeconds: 5, skipAllowed: true, skipPenaltySeconds: 5, language: 'it', difficulty: 'facile', tag: null, allowRepeat: false }
    expect(TimedStoredConfigSchema.safeParse(stored).success).toBe(true)
    expect(TimedStoredConfigSchema.safeParse({ ...stored, audience: 'family', ageBand: null, tags: ['a'] }).success).toBe(true)
    expect(TimedStoredConfigSchema.safeParse({ ...stored, audience: 'nope' }).success).toBe(false)
    expect(storedPoolFields({})).toEqual({})
    expect(storedPoolFields({ audience: 'junior', tags: ['a'] })).toEqual({ audience: 'junior', tags: ['a'] })

    const row = {
      mode: 'classic', sourceKey: 'it/facile', tag: '', planned: '1', wheelId: '', activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '',
      timeModes: { flashTiles: '', flashSeconds: '', flashPrize: '', flashSteps: [], timedDuration: '', timedPhraseLimit: '', timedRevealSeconds: '', timedPoints: '', timedBonus: '', timedWrongPenalty: '', timedSkipAllowed: true, timedSkipPenalty: '' }
    }
    const plan = (r: object) => EveningPlanSchema.safeParse({ name: 'x', rows: [r] }).success
    expect(plan(row)).toBe(true)
    expect(plan({ ...row, audience: 'junior', ageBand: '6-8', tags: ['a', 'b'] })).toBe(true)
    expect(plan({ ...row, audience: 'x' })).toBe(false)
    expect(plan({ ...row, additionalSources: [{ language: 'it', difficulty: 'facile' }] })).toBe(false)
    expect(plan({ ...row, additionalSources: [{ language: 'it', difficulty: 'media' }] })).toBe(true)
  })

  it('validates the availability request strictly and never accepts a game or identity', () => {
    expect(AvailabilityRequestSchema.parse({ sources: [] })).toEqual({ audience: 'classic', sources: [], tags: [], ageBand: null })
    expect(AvailabilityRequestSchema.safeParse({ sources: [], gameId: 'g' }).success).toBe(false)
    expect(AvailabilityRequestSchema.safeParse({ sources: [], role: 'host' }).success).toBe(false)
    expect(AvailabilityRequestSchema.safeParse({ sources: [{ language: 'it', difficulty: 'a' }, { language: 'it', difficulty: 'a' }] }).success).toBe(false)
    expect(AvailabilityRequestSchema.safeParse({ sources: Array.from({ length: 17 }, (_, i) => ({ language: 'it', difficulty: `d${i}` })) }).success).toBe(false)
    expect(AvailabilityRequestSchema.safeParse({ sources: [], audience: 'x' }).success).toBe(false)
  })

  it('keys equal selections the same way regardless of order', () => {
    const a: PoolFilter = { audience: 'junior', sources: [{ language: 'it', difficulty: 'a' }, { language: 'it', difficulty: 'b' }], tags: ['y', 'x'], ageBand: null }
    const b: PoolFilter = { ...a, sources: [...a.sources].reverse(), tags: ['x', 'y'] }
    expect(poolKey(a)).toBe(poolKey(b))
    expect(poolKey({ ...a, audience: 'family' })).not.toBe(poolKey(a))
  })
})

const fact = (over: Partial<PhraseFacts>): PhraseFacts => ({ language: 'it', difficulty: 'facile', tags: ['t'], audience: 'classic', ageBand: null, familyEligible: false, catalog: 'classic-it', origin: 'official', ...over })
const filter = (audience: PoolFilter['audience'], over: Partial<PoolFilter> = {}): PoolFilter => ({ audience, sources: [{ language: 'it', difficulty: 'facile' }], tags: [], ageBand: null, ...over })

describe('admission predicate: isolation of the audiences', () => {
  const classicOfficial = fact({})
  const classicPersonal = fact({ catalog: 'personal', origin: 'personal' })
  const junior = fact({ audience: 'junior', ageBand: '6-8', catalog: 'junior-it' })
  const family = fact({ audience: 'junior', ageBand: '9-11', familyEligible: true, catalog: 'junior-it' })
  const personalJunior = fact({ audience: 'junior', ageBand: '12-14', catalog: 'personal', origin: 'personal' })

  it('Classic never takes Junior, Junior never takes Classic, Family never takes unclassified content', () => {
    expect([classicOfficial, classicPersonal, junior, family, personalJunior].map((p) => admits(p, filter('classic')))).toEqual([true, true, false, false, false])
    expect([classicOfficial, classicPersonal, junior, family, personalJunior].map((p) => admits(p, filter('junior')))).toEqual([false, false, true, true, true])
    expect([classicOfficial, classicPersonal, junior, family, personalJunior].map((p) => admits(p, filter('family')))).toEqual([false, false, false, true, false])
    expect([classicOfficial, classicPersonal, junior, family, personalJunior].map((p) => admits(p, filter('custom')))).toEqual([false, true, false, false, true])
  })

  it('age band, categories and (language, difficulty) pairs narrow the pool', () => {
    expect([junior, family, personalJunior].map((p) => admits(p, filter('junior', { ageBand: '9-11' })))).toEqual([false, true, false])
    expect(admits(junior, filter('classic', { ageBand: '9-11' }))).toBe(false) // audience still rules
    expect(admits(classicOfficial, filter('classic', { tags: ['other'] }))).toBe(false)
    expect(admits(classicOfficial, filter('classic', { tags: ['other', 't'] }))).toBe(true)
    expect(admits(classicOfficial, filter('classic', { sources: [{ language: 'it', difficulty: 'media' }] }))).toBe(false)
    expect(admits(classicOfficial, filter('classic', { sources: [{ language: 'it', difficulty: 'media' }, { language: 'it', difficulty: 'facile' }] }))).toBe(true)
    expect(admits(classicOfficial, filter('classic', { sources: [] }))).toBe(false)
  })
})

describe('multilingual engine: letters, tiles and judgement per language', () => {
  it('moved canonicalAnswer is the same function the automatic Host exposes', () => {
    expect(fromAutomatic).toBe(canonicalAnswer)
    expect(textKey('de-AT', 'X')).toBe('de:X')
    expect(canonicalAnswer("È più d'un test 3")).toBe('EPIUDUNTEST3')
  })

  it.each([
    ['it', "L'ESTATE È QUI", ''],
    ['en', "DON'T COUNT YOUR CHICKENS", ''],
    ['es', '¡ARRIBA EL AÑO NUEVO!', 'Ñ'],
    ['fr', "L'ŒUF ET L'ÆTHER À CÔTÉ", 'ŒÆ'],
    ['de', 'DIE STRAẞE ÜBER ÖL UND ÄPFEL', 'ẞÜÖÄ']
  ])('%s: apostrophes and punctuation stay symbols, language letters are tiles', (language, text, special) => {
    const normalized = catalogText(text, language)
    const letters = letterIndexes(normalized).map((i) => phraseCells(normalized)[i]!)
    expect(letters.every((cell) => cell.kind === 'letter' && /^\p{L}$/u.test(cell.char))).toBe(true)
    expect(phraseCells(normalized).filter((cell) => cell.kind === 'symbol').every((cell) => !/\p{L}/u.test(cell.char))).toBe(true)
    for (const char of special) expect(normalized).toContain(char)
    expect(maskPhrase(normalized, []).revealedCount).toBe(0)
  })

  it('Spanish Ñ is a consonant tile of its own, never an N', () => {
    expect(extraConsonants('es')).toBe('Ñ')
    expect(letterBase('Ñ', 'es')).toBe('Ñ')
    expect(letterKind('Ñ', 'es')).toBe('consonant')
    expect(indexesOfBase('AÑO NUEVO', 'N', 'es')).toEqual([4])
    expect(indexesOfBase('AÑO NUEVO', 'Ñ', 'es')).toEqual([1])
    expect(canonicalAnswer('año', 'es')).not.toBe(canonicalAnswer('ano', 'es'))
    // Decomposed input is the same letter.
    expect(canonicalAnswer('an\u0303o', 'es')).toBe('AÑO')
  })

  it('French Œ and Æ are vowels of their own; accents fold to the base letter', () => {
    expect(extraVowels('fr')).toBe('ŒÆ')
    expect(letterKind('Œ', 'fr')).toBe('vowel')
    expect(letterBase('Œ', 'fr')).toBe('Œ')
    expect(letterBase('É', 'fr')).toBe('E')
    expect(letterBase('Ç', 'fr')).toBe('C')
    expect(indexesOfBase("L'ŒUF À CÔTÉ", 'O', 'fr')).toEqual([9])
    expect(canonicalAnswer('Cœur à cœur', 'fr')).toBe('CŒURACŒUR')
  })

  it('German umlauts are vowels of their own and ß is the single tile ẞ (a consonant)', () => {
    expect(extraVowels('de')).toBe('ÄÖÜ')
    expect(extraConsonants('de')).toBe('ẞ')
    expect(normalizeSpecial('Straße', 'de')).toBe('Straẞe')
    expect(catalogText('Straße', 'de')).toBe('STRAẞE')
    expect(letterKind('Ä', 'de')).toBe('vowel')
    expect(letterKind('ẞ', 'de')).toBe('consonant')
    expect(indexesOfBase('ÖL ODER ÖFEN', 'O', 'de')).toEqual([3])
    expect(baseAt('STRAẞE', 4, 'de')).toBe('ẞ')
    expect(canonicalAnswer('Straße äußere', 'de')).toBe('STRAẞEÄUẞERE')
    // Other languages do not rewrite ß.
    expect(normalizeSpecial('Straße', 'it')).toBe('Straße')
  })

  it('Italian accents fold on the base vowel; automatic judgement ignores case, punctuation, spaces and accents', () => {
    expect(letterBase('È', 'it')).toBe('E')
    expect(letterKind('E', 'it')).toBe('vowel')
    expect(letterKind('B', 'it')).toBe('consonant')
    expect(canonicalAnswer("l'estate è qui!")).toBe(canonicalAnswer("L ESTATE E QUI"))
    expect(canonicalAnswer('Né', 'it')).toBe(canonicalAnswer('ne', 'it'))
  })

  it('language profiles use the primary subtag only', () => {
    expect(extraVowels('de-AT')).toBe('ÄÖÜ')
    expect(extraConsonants('es-MX')).toBe('Ñ')
    expect(extraVowels('en')).toBe('')
  })

  it('textKey equates the same solution across audiences and different ids', () => {
    expect(textKey('it', canonicalAnswer('Il cielo è blu'))).toBe(textKey('it', canonicalAnswer('IL CIELO E BLU!')))
    expect(textKey('it', canonicalAnswer('Sole'))).not.toBe(textKey('en', canonicalAnswer('Sole')))
  })
})
