import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { admits, audienceAcceptsLanguage, AUDIENCE_CONTENT_LANGUAGES, CLASSIFICATION_FILE, classificationFitsLanguage, textKey, type PhraseFacts, type PlayAudience, type PoolAvailability, type PoolFilter } from '../../shared/content/catalog'
import { canonicalAnswer } from '../../shared/game/phrase'
import { http } from '../support/lobby-server'
import { useModeHarness, type ModeCtx } from '../support/mode-harness'
import { summarizeCatalog } from '../../server/lib/game/audience-summary'
import { JUNIOR_LANGUAGE_MESSAGE } from '../../server/lib/content/junior-language'
import { useTempDirs } from '../support/temp-dir'
import { ACTOR, createHarness, encode, REAL_EXAMPLES_DIR, stage, syntheticBundle, type Harness } from '../support/content-import'

/**
 * Junior and Family are Italian-only content in this edition, whatever the
 * interface language. One rule (`AUDIENCE_CONTENT_LANGUAGES` +
 * `audienceAcceptsLanguage` in shared/content/catalog.ts) serves the draw,
 * the counts, the Host summary, the editor and the import. Stored data that
 * does not fit is kept as it is (never deleted, never converted) and simply
 * never played as Junior or Family; Custom keeps every personal record.
 */

const temp = useTempDirs()
const DIFF: Record<string, string> = { it: 'facile', en: 'easy', es: 'facil', fr: 'facile', de: 'leicht' }
const LANGS = ['it', 'en', 'es', 'fr', 'de'] as const

const facts = (language: string, over: Partial<PhraseFacts> = {}): PhraseFacts => ({
  language, difficulty: DIFF[language] ?? 'x', tags: ['t'], audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'personal', origin: 'personal', ...over
})
const filter = (audience: PlayAudience, language: string, over: Partial<PoolFilter> = {}): PoolFilter => ({ audience, sources: [{ language, difficulty: DIFF[language] ?? 'x' }], tags: [], ageBand: null, ...over })

describe('central contract (pure)', () => {
  it('Junior and Family accept Italian only; Classic and Custom every language', () => {
    expect(AUDIENCE_CONTENT_LANGUAGES).toEqual({ classic: null, junior: ['it'] })
    for (const language of LANGS) {
      expect(audienceAcceptsLanguage('junior', language), language).toBe(language === 'it')
      expect(audienceAcceptsLanguage('family', language), language).toBe(language === 'it')
      expect(audienceAcceptsLanguage('classic', language), language).toBe(true)
      expect(audienceAcceptsLanguage('custom', language), language).toBe(true)
      expect(classificationFitsLanguage({ audience: 'junior' }, language)).toBe(language === 'it')
      expect(classificationFitsLanguage({ audience: 'classic' }, language)).toBe(true)
    }
    // Regional codes follow the base language.
    expect(audienceAcceptsLanguage('junior', 'it-CH')).toBe(true)
    expect(audienceAcceptsLanguage('junior', 'IT')).toBe(true)
    expect(audienceAcceptsLanguage('junior', 'en-GB')).toBe(false)
  })

  it('admits(): positive for Italian Junior/Family records, negative for every other language, whatever origin', () => {
    for (const language of LANGS) {
      for (const origin of [{ catalog: 'personal', origin: 'personal' }, { catalog: 'junior-it', origin: 'official' }, { catalog: 'junior-it', origin: 'modified' }] as const) {
        const phrase = facts(language, origin)
        expect(admits(phrase, filter('junior', language)), `${language} junior ${origin.origin}`).toBe(language === 'it')
        expect(admits(phrase, filter('family', language)), `${language} family ${origin.origin}`).toBe(language === 'it')
        expect(admits(phrase, filter('junior', language, { ageBand: '6-8' })), `${language} junior band`).toBe(language === 'it')
        expect(admits(phrase, filter('classic', language)), `${language} classic`).toBe(false)
      }
      // Custom keeps the approved behaviour: every personal record, every language.
      expect(admits(facts(language), filter('custom', language)), `${language} custom`).toBe(true)
      expect(admits(facts(language, { audience: 'classic', ageBand: null, familyEligible: false }), filter('classic', language))).toBe(true)
      // Family still needs explicit eligibility in Italian.
      expect(admits(facts(language, { familyEligible: false }), filter('family', language))).toBe(false)
    }
  })

  it('the Host summary counts Junior/Family with the same rule (no foreign language offered)', () => {
    const phrases = LANGS.map((language, index) => ({ ...facts(language), id: `p${index}`, text: `Frase ${index}`, hints: [], textKey: `${language}:frase ${index}`, enabled: true }))
    const summary = summarizeCatalog(phrases as never, new Set())
    expect(summary.audiences.junior.total).toBe(1)
    expect(summary.audiences.family.total).toBe(1)
    expect(summary.audiences.junior.languages.map((entry: { language: string }) => entry.language)).toEqual(['it'])
    expect(summary.audiences.family.languages.map((entry: { language: string }) => entry.language)).toEqual(['it'])
    expect(summary.audiences.custom.total).toBe(5)
  })
})

const draft = (text: string) => ({ text, tags: ['prova'], hints: [{ id: null, text: 'Aiuto', enabled: true }], enabled: true, notes: null })
const JUNIOR = { audience: 'junior', ageBand: '9-11', familyEligible: true } as const
const CLASSIC = { audience: 'classic', ageBand: null, familyEligible: false } as const

function entry(h: Harness, id: string) {
  for (const file of h.editor.view().phrases.files) {
    const phrase = file.phrases.find((item) => item.id === id)
    if (phrase) return { revision: file.revision, phrase }
  }
  throw new Error(`not in view: ${id}`)
}
/** Revision of a place (null when no file and no official record lives there). */
const rev = (h: Harness, language: string, difficulty: string): string | null => h.editor.view().phrases.files.find((file) => file.key === `${language}/${difficulty}`)?.revision ?? null
const languageRefusal = expect.objectContaining({ code: 'VALIDATION_FAILED', issues: [expect.objectContaining({ path: 'classification.audience', message: JUNIOR_LANGUAGE_MESSAGE })] })

describe('editor enforcement (server side, independent of the UI)', () => {
  it('create: Junior/Family classification only for Italian content, for each of the five languages', () => {
    const h = createHarness(temp.create())
    for (const language of LANGS) {
      const create = () => h.editor.createPhrase({ language, difficulty: DIFF[language]!, revision: rev(h, language, DIFF[language]!), phrase: draft(`Junior ${language} prova`), classification: JUNIOR }, ACTOR)
      if (language === 'it') expect(h.live.phrases.byId(create().id!)).toMatchObject({ audience: 'junior', familyEligible: true })
      else {
        expect(create, language).toThrow(languageRefusal)
        // Classic classification of the same content is fine.
        const created = h.editor.createPhrase({ language, difficulty: DIFF[language]!, revision: rev(h, language, DIFF[language]!), phrase: draft(`Classico ${language} prova`), classification: CLASSIC }, ACTOR)
        expect(h.live.phrases.byId(created.id!)).toMatchObject({ audience: 'classic', language })
      }
    }
    const stored = JSON.parse(readFileSync(join(h.dataDir, CLASSIFICATION_FILE), 'utf8')) as { phrases: Record<string, { audience: string }> }
    expect(Object.values(stored.phrases).filter((c) => c.audience === 'junior')).toHaveLength(1)
  })

  it('classify: a personal English/Spanish/French/German record cannot become Junior or Family', () => {
    const h = createHarness(temp.create())
    for (const language of LANGS.filter((l) => l !== 'it')) {
      const { id } = h.editor.createPhrase({ language, difficulty: DIFF[language]!, revision: rev(h, language, DIFF[language]!), phrase: draft(`Personale ${language} uno`) }, ACTOR)
      expect(() => h.editor.classifyPhrase({ id: id!, revision: h.editor.view().revision, classification: JUNIOR }, ACTOR), language).toThrow(languageRefusal)
      expect(() => h.editor.classifyPhrase({ id: id!, revision: h.editor.view().revision, classification: { ...JUNIOR, familyEligible: false } }, ACTOR), language).toThrow(languageRefusal)
      expect(h.live.phrases.byId(id!)).toMatchObject({ audience: 'classic', language })
    }
  })

  it('update: Italian Junior content cannot move to another language while it is Junior; reclassified Classic it can', () => {
    const h = createHarness(temp.create())
    const { id } = h.editor.createPhrase({ language: 'it', difficulty: 'facile', revision: rev(h, 'it', 'facile'), phrase: draft('Il gatto rosso'), classification: JUNIOR }, ACTOR)
    for (const language of LANGS.filter((l) => l !== 'it')) {
      const shown = entry(h, id!)
      const move = (classification?: typeof JUNIOR | typeof CLASSIC) => h.editor.updatePhrase({ id: id!, revision: shown.revision, language, difficulty: DIFF[language]!, targetRevision: null, phrase: draft('Il gatto rosso'), ...(classification ? { classification } : {}) }, ACTOR)
      expect(() => move(), `${language} stored junior`).toThrow(languageRefusal)
      expect(() => move(JUNIOR), `${language} explicit junior`).toThrow(languageRefusal)
      expect(h.live.phrases.byId(id!)).toMatchObject({ language: 'it', audience: 'junior' })
    }
    // Same language: editing Junior text is untouched by the rule.
    const shown = entry(h, id!)
    h.editor.updatePhrase({ id: id!, revision: shown.revision, language: 'it', difficulty: 'facile', targetRevision: null, phrase: draft('Il gatto nero') }, ACTOR)
    expect(h.live.phrases.byId(id!)).toMatchObject({ language: 'it', audience: 'junior', text: 'IL GATTO NERO' })
    // Explicit Classic + language change: allowed, nothing converted silently.
    const again = entry(h, id!)
    h.editor.updatePhrase({ id: id!, revision: again.revision, language: 'en', difficulty: 'easy', targetRevision: null, phrase: draft('The black cat'), classification: CLASSIC }, ACTOR)
    expect(h.live.phrases.byId(id!)).toMatchObject({ language: 'en', audience: 'classic', familyEligible: false })
  })

  it('import: a bundle classifying non-Italian content as Junior is refused with an explanation (nothing written)', () => {
    for (const language of LANGS) {
      const h = createHarness(temp.create())
      const bundle = syntheticBundle(3, { prefix: `imp-${language}`, language, difficulty: DIFF[language]!, version: 2, classification: { [`imp-${language}-000001`]: JUNIOR } })
      const staged = stage(h, encode(bundle))
      if (language === 'it') {
        expect(staged.state, language).toBe('ready')
        expect(staged.analysis?.errors).toEqual([])
      } else {
        expect(staged.state, language).not.toBe('ready')
        expect(staged.analysis?.errors.map((issue) => issue.message)).toEqual([`"imp-${language}-000001": ${JUNIOR_LANGUAGE_MESSAGE}`])
        expect(existsSync(join(h.dataDir, 'phrases', language))).toBe(false)
      }
    }
  })
})

describe('stored data that does not fit (hand-edited or saved by an earlier candidate)', () => {
  it('is kept unchanged, flagged in the editor, never counted or drawn as Junior/Family, still in Custom', () => {
    const dataDir = temp.create()
    mkdirSync(join(dataDir, 'phrases', 'en'), { recursive: true })
    mkdirSync(join(dataDir, 'phrases', 'it'), { recursive: true })
    mkdirSync(join(dataDir, '.editor'), { recursive: true })
    const enFile = `${JSON.stringify([{ id: 'my-en-1', text: 'Happy birthday', tags: ['party'], hints: [{ id: 'h1', text: 'Cake', enabled: true }], enabled: true, notes: null }], null, 2)}\n`
    const itFile = `${JSON.stringify([{ id: 'my-it-1', text: 'Buon compleanno', tags: ['festa'], hints: [{ id: 'h1', text: 'Torta', enabled: true }], enabled: true, notes: null }], null, 2)}\n`
    const classification = `${JSON.stringify({ format: 'scattafrase-classification', version: 1, phrases: { 'my-en-1': JUNIOR, 'my-it-1': JUNIOR }, disabledCatalogs: [] }, null, 2)}\n`
    writeFileSync(join(dataDir, 'phrases', 'en', 'easy.json'), enFile)
    writeFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), itFile)
    writeFileSync(join(dataDir, CLASSIFICATION_FILE), classification)
    for (let start = 0; start < 2; start++) {
      const h = createHarness(dataDir)
      const all = h.live.phrases.phrases
      const en = all.find((p) => p.id === 'my-en-1')!
      expect(en).toMatchObject({ audience: 'junior', language: 'en' })
      expect(admits(en, filter('junior', 'en'))).toBe(false)
      expect(admits(en, filter('family', 'en'))).toBe(false)
      expect(admits(en, filter('custom', 'en'))).toBe(true)
      expect(admits(all.find((p) => p.id === 'my-it-1')!, filter('family', 'it'))).toBe(true)
      expect(entry(h, 'my-en-1').phrase.problems).toContain(JUNIOR_LANGUAGE_MESSAGE)
      expect(entry(h, 'my-it-1').phrase.problems).not.toContain(JUNIOR_LANGUAGE_MESSAGE)
      // Editor statistics use the same rule: only the Italian record is counted in Junior and Family.
      expect(h.editor.view().phrases.counts).toMatchObject({ junior: 1, family: 1 })
      // Text edit in the same language stays possible (no forced reclassification), nothing is deleted or converted.
      if (start === 0) {
        const shown = entry(h, 'my-en-1')
        h.editor.updatePhrase({ id: 'my-en-1', revision: shown.revision, language: 'en', difficulty: 'easy', targetRevision: null, phrase: { text: 'Happy birthday', tags: ['party'], hints: [{ id: 'h1', text: 'Cake', enabled: true }], enabled: true, notes: 'kept' } }, ACTOR)
      }
      expect(JSON.parse(readFileSync(join(dataDir, CLASSIFICATION_FILE), 'utf8')).phrases).toEqual({ 'my-en-1': JUNIOR, 'my-it-1': JUNIOR })
      expect(readFileSync(join(dataDir, 'phrases', 'it', 'facile.json'), 'utf8')).toBe(itFile)
    }
  })
})

// Real stack (SQLite + Socket.IO + availability route): API selections cannot reach foreign-language Junior/Family content.
const T = (id: string, text: string, tags: string[] = ['t']) => ({ id, text, tags })
const game = useModeHarness(
  {
    facile: [T('c1', 'Sole'), T('jr1', 'Il gatto dorme', ['animali']), T('pjr-it', 'Il mio orsetto', ['mio'])],
    'en/easy': [T('e1', 'After the rain'), T('pjr-en', 'My teddy bear', ['mine'])],
    'es/facil': [T('s1', 'Buenos días'), T('pjr-es', 'Mi osito', ['mio'])],
    'fr/facile': [T('f1', 'Le soleil'), T('pjr-fr', 'Mon ourson', ['mien'])],
    'de/leicht': [T('d1', 'Die Sonne'), T('pjr-de', 'Mein Teddy', ['mein'])]
  },
  true
)

async function gameReady(): Promise<ModeCtx> {
  const ctx = await game.setup({})
  for (const phrase of ctx.server.runtime.lobby.catalog.phrases) {
    if (phrase.id === 'jr1') Object.assign(phrase, { audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'junior-it', origin: 'official' })
    // What an earlier candidate let the editor store: personal content of every language classified Junior + Family.
    else if (phrase.id.startsWith('pjr-')) Object.assign(phrase, { audience: 'junior', ageBand: '6-8', familyEligible: true, catalog: 'personal', origin: 'personal' })
    else Object.assign(phrase, { audience: 'classic', ageBand: null, familyEligible: false, catalog: `classic-${phrase.language}`, origin: 'official' })
    phrase.textKey = textKey(phrase.language, canonicalAnswer(phrase.text, phrase.language))
  }
  return ctx
}
const ask = (ctx: ModeCtx, body: unknown) => http<PoolAvailability>(ctx.server, 'POST', '/api/session/availability', { body, cookie: ctx.game.hostCookie })

describe('API paths (availability, start, automatic Host, sequence/plan rows)', () => {
  it('counts and draws use the same rule for the five languages; Custom keeps every personal record', async () => {
    const c = await gameReady()
    for (const language of LANGS) {
      const source = { language, difficulty: DIFF[language]! }
      const expected = language === 'it' ? 2 : 0
      expect((await ask(c, { audience: 'junior', sources: [source] })).body.eligible, `junior ${language}`).toBe(expected)
      expect((await ask(c, { audience: 'family', sources: [source] })).body.eligible, `family ${language}`).toBe(expected)
      expect((await ask(c, { audience: 'junior', sources: [source], ageBand: '6-8' })).body.eligible, `junior band ${language}`).toBe(expected)
      expect((await ask(c, { audience: 'custom', sources: [source] })).body.eligible, `custom ${language}`).toBe(1)
    }
    // The Host summary uses the same predicate (pure test above): its snapshot was built before this test's classification.
  })

  it('a foreign-language Junior/Family configuration sent directly is NO_PHRASES (never Classic, never the foreign record)', async () => {
    for (const language of LANGS.filter((l) => l !== 'it')) {
      for (const audience of ['junior', 'family'] as const) {
        const c = await gameReady()
        const config = { mode: 'classic', language, difficulty: DIFF[language]!, tag: null, allowRepeat: true, plannedRounds: null, audience }
        expect(await game.act(c, c.host, 'game:start', config), `${audience} ${language}`).toMatchObject({ ok: false, code: 'NO_PHRASES' })
        expect(await game.act(c, c.host, 'game:auto-start', config)).toMatchObject({ ok: false, code: 'NO_PHRASES' })
        expect(await game.act(c, c.host, 'game:auto-start', { sequence: [{ ...config, language: 'it', difficulty: 'facile' }, config] })).toMatchObject({ ok: false, code: 'NO_PHRASES' })
        // Mixed IT + foreign source: the foreign source is refused, not silently dropped.
        expect(await game.act(c, c.host, 'game:start', { ...config, language: 'it', difficulty: 'facile', additionalSources: [{ language, difficulty: DIFF[language]! }] })).toMatchObject({ ok: false, code: 'NO_PHRASES' })
      }
    }
  })

  it('Italian Junior/Family draws only Italian Junior records', async () => {
    for (const audience of ['junior', 'family'] as const) {
      const c = await gameReady()
      const config = { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null, audience }
      expect(await game.act(c, c.host, 'game:start', config)).toMatchObject({ ok: true })
      expect((await game.act(c, c.host, 'round:end', {})).ok).toBe(true)
      expect(await game.act(c, c.host, 'round:start', config)).toMatchObject({ ok: true })
      const drawn = (c.server.runtime.db.prepare('SELECT phrase_id AS id FROM phrase_usage WHERE game_id = ?').all(c.game.gameId) as Array<{ id: string }>).map((row) => row.id).sort()
      expect(drawn).toEqual(['jr1', 'pjr-it'])
    }
  })
})

describe('customized official Junior records', () => {
  it('cannot move to another language (the catalog audience counts)', () => {
    const h = createHarness(temp.create(), { examples: REAL_EXAMPLES_DIR })
    const junior = h.live.phrases.phrases.find((phrase) => phrase.catalog === 'junior-it')!
    const shown = entry(h, junior.id)
    const payload = { text: shown.phrase.text, tags: [...shown.phrase.tags], hints: shown.phrase.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })), enabled: true, notes: null }
    for (const language of LANGS.filter((l) => l !== 'it')) {
      expect(() => h.editor.updatePhrase({ id: junior.id, revision: shown.revision, language, difficulty: DIFF[language]!, targetRevision: rev(h, language, DIFF[language]!), phrase: payload }, ACTOR), language).toThrow(languageRefusal)
    }
    // A local customization in Italian is still allowed.
    h.editor.updatePhrase({ id: junior.id, revision: shown.revision, language: junior.language, difficulty: junior.difficulty, targetRevision: null, phrase: { ...payload, notes: 'nota' } }, ACTOR)
    expect(h.live.phrases.byId(junior.id)).toMatchObject({ origin: 'modified', audience: 'junior', language: 'it' })
  })
})
