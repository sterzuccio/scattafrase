import { test, expect } from '@playwright/test'
import { officialPhrases } from './catalog-files'
import { recordAudience } from './evidence'
import { ALL_IT, BANDS, MODES, PERSONAL, availabilityNumbers, catalogOf, configure, idsOf, matches, openTable, playRound, start, type Audience } from './table'

/**
 * Junior, Family and Custom on the real catalogs, in all six modes and (Junior/Family) every reading band.
 * The phrase must belong to the requested audience, language and band, read from the official files.
 */
const inst = (baseURL: string | undefined) => baseURL as string
const instanceB = () => process.env.E2E_REAL_URL_B as string
const bandLabel = (band: string) => band || 'all'

for (const audience of ['junior', 'family'] as const satisfies readonly Audience[]) {
  for (const band of BANDS) {
    for (const mode of MODES) {
      test(`[${audience}][band:${bandLabel(band)}][mode:${mode}] ${audience} ${bandLabel(band)}: a complete round with a phrase of the audience, Italian and the band`, async ({ browser, baseURL }) => {
        const t = await openTable(browser, inst(baseURL))
        try {
          await configure(t.host.page, { audience, mode, pairs: ALL_IT, band })
          await start(t.host.page)
          const solution = await playRound(t, mode)
          const found = matches(solution, { audience, band })
          expect(found, `"${solution}" is not a ${audience} ${bandLabel(band)} phrase`).not.toHaveLength(0)
          recordAudience({ audience, band: bandLabel(band), mode, phraseId: idsOf(found), catalog: catalogOf(found), scenario: 'complete-round' })
        } finally {
          await t.close()
        }
      })
    }
  }
}

test('Junior and Family counts are the shipped ones (1.500 Junior, 1.301 Family) and the bands partition them', async ({ browser, baseURL }) => {
  const t = await openTable(browser, inst(baseURL))
  const h = t.host.page
  try {
    const junior = officialPhrases().filter((p) => p.audience === 'junior')
    const family = junior.filter((p) => p.familyEligible)
    expect(junior).toHaveLength(1500)
    expect(family).toHaveLength(1301)
    await configure(h, { audience: 'junior', mode: 'classic', pairs: ALL_IT, band: '' })
    expect((await availabilityNumbers(h)).total).toBe(1500)
    for (const band of BANDS.slice(1)) {
      await h.getByTestId('setup-band').selectOption(band)
      await expect.poll(async () => (await availabilityNumbers(h)).total).toBe(junior.filter((p) => p.ageBand === band).length)
    }
    await configure(h, { audience: 'family', mode: 'classic', pairs: ALL_IT, band: '' })
    await expect.poll(async () => (await availabilityNumbers(h)).total).toBe(1301)
    for (const band of BANDS.slice(1)) {
      await h.getByTestId('setup-band').selectOption(band)
      await expect.poll(async () => (await availabilityNumbers(h)).total).toBe(family.filter((p) => p.ageBand === band).length)
    }
  } finally {
    await t.close()
  }
})

for (const locale of ['en', 'es', 'fr', 'de'] as const) {
  for (const [audience, mode] of [['junior', 'flash'], ['family', 'classic']] as const) {
    test(`[ui:${locale}][${audience}] ${audience} stays Italian-only with the interface in ${locale}: the note is shown, the phrase is an Italian ${audience} one`, async ({ browser, baseURL }) => {
      const t = await openTable(browser, inst(baseURL))
      const h = t.host.page
      try {
        await h.getByTestId('ui-locale').first().selectOption(locale)
        await expect(h.locator('html')).toHaveAttribute('lang', locale)
        await configure(h, { audience, mode, pairs: ALL_IT, band: '' })
        await expect(h.getByTestId('audience-italian-only')).toBeVisible()
        await expect(h.getByTestId('setup-source')).toHaveCount(0)
        // Only Italian is offered in the matrix (three difficulties of one language).
        await expect(h.getByTestId('setup-matrix').locator('[data-testid^="source-"]')).toHaveCount(3)
        await start(h)
        const solution = await playRound(t, mode, { checkEnd: false })
        const found = matches(solution, { audience })
        expect(found, `"${solution}" is not an Italian ${audience} phrase`).not.toHaveLength(0)
        recordAudience({ audience, band: 'all', mode, phraseId: idsOf(found), catalog: catalogOf(found), scenario: `ui-${locale}` })
      } finally {
        await t.close()
      }
    })
  }
}

test('Custom without personal phrases is offered as unavailable and never replaced by another audience', async ({ browser, baseURL }) => {
  const t = await openTable(browser, inst(baseURL))
  const h = t.host.page
  try {
    const custom = h.getByTestId('audience-custom').locator('input[type=radio]')
    await expect(custom).toBeDisabled()
    await expect(h.getByTestId('audience-classic').locator('input[type=radio]')).toBeChecked()
    await expect(h.getByTestId('audience-custom')).toContainText(/\S/)
    recordAudience({ audience: 'custom', band: '', mode: 'any', phraseId: '', catalog: 'personal', scenario: 'empty-no-fallback' })
  } finally {
    await t.close()
  }
})

for (const mode of MODES) {
  test(`[custom][mode:${mode}] Custom (personal phrases only): a complete round with a seeded personal phrase`, async ({ browser }) => {
    const t = await openTable(browser, instanceB())
    try {
      await configure(t.host.page, { audience: 'custom', mode, pairs: [['it', 'facile']] })
      await start(t.host.page)
      const solution = await playRound(t, mode)
      const hit = PERSONAL.filter((p) => p.language === 'it' && p.difficulty === 'facile' && p.text === solution.toUpperCase())
      expect(hit, `"${solution}" is not a personal it/facile phrase`).toHaveLength(1)
      // No official catalog phrase is ever drawn for Custom.
      expect(matches(solution, { audience: 'classic' })).toHaveLength(0)
      recordAudience({ audience: 'custom', band: '', mode, phraseId: hit[0]!.id, catalog: 'personal', scenario: 'personal-only' })
    } finally {
      await t.close()
    }
  })
}

test('personal classifications reach Junior/Family counts and Classic counts exactly (+1 each), official data unchanged', async ({ browser, baseURL }) => {
  const a = await openTable(browser, inst(baseURL))
  const b = await openTable(browser, instanceB())
  try {
    const only = [['it', 'facile']] as const
    const count = async (page: typeof a.host.page, audience: Audience, band: '' | '9-11' | '12-14') => {
      await configure(page, { audience, mode: 'classic', pairs: only, band })
      await page.getByTestId('audience-availability').waitFor()
      return (await availabilityNumbers(page)).total
    }
    const official = officialPhrases().filter((p) => p.language === 'it' && p.difficulty === 'facile')
    expect(await count(a.host.page, 'junior', '12-14')).toBe(official.filter((p) => p.audience === 'junior' && p.ageBand === '12-14').length)
    await expect.poll(async () => count(b.host.page, 'junior', '12-14')).toBe(official.filter((p) => p.audience === 'junior' && p.ageBand === '12-14').length + 1)
    await expect.poll(async () => count(b.host.page, 'family', '9-11')).toBe(official.filter((p) => p.familyEligible && p.ageBand === '9-11').length + 1)
    // The unclassified personal phrase is Classic (never Junior, never Family): Classic it/facile grows by one.
    await b.host.page.getByTestId('audience-classic').locator('input[type=radio]').check()
    await b.host.page.getByTestId('setup-source').selectOption('it/facile')
    await expect(b.host.page.getByTestId('host-phrase-count')).toContainText(String(official.filter((p) => p.audience === 'classic').length + 1))
    recordAudience({ audience: 'junior+family+classic', band: '9-11|12-14', mode: 'any', phraseId: 'e2e-p-it-1|e2e-p-it-2|e2e-p-it-3', catalog: 'personal', scenario: 'classification-counts' })
  } finally {
    await a.close()
    await b.close()
  }
})
