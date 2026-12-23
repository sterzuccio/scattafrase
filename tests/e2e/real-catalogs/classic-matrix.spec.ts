import { test, expect } from '@playwright/test'
import { CLASSIC_LANGUAGES, classicDifficulties, totals } from './catalog-files'
import { recordReal } from './evidence'
import { MODES, catalogOf, configure, idsOf, matches, openTable, playRound, start, type Pair } from './table'

/**
 * Classic IT/EN/ES/FR/DE x the six modes = 30 identifiable combinations. Each one is a complete round played through
 * the interface on the REAL official catalogs; the phrase the Host sees is looked up in the catalog files of the
 * requested language and difficulty (the difficulty rotates with the mode so every difficulty of every language is drawn).
 */
test('the shipped catalogs have the documented size', () => {
  const sums = totals()
  expect(sums.phrases).toBe(7300)
  expect(sums.hints).toBe(29200)
  expect(sums.byCatalog).toEqual({ 'classic-it': 3000, 'junior-it': 1500, 'classic-en': 1000, 'classic-es': 600, 'classic-fr': 600, 'classic-de': 600 })
})

for (const language of CLASSIC_LANGUAGES) {
  for (const [index, mode] of MODES.entries()) {
    const difficulties = classicDifficulties(language)
    const difficulty = difficulties[index % difficulties.length] as string
    test(`[classic:${language}][mode:${mode}] Classic ${language.toUpperCase()} / ${difficulty} / ${mode}: a complete round with a phrase of that language and difficulty`, async ({ browser, baseURL }) => {
      const pairs: Pair[] = [[language, difficulty]]
      const t = await openTable(browser, baseURL as string)
      try {
        await configure(t.host.page, { audience: 'classic', mode, pairs })
        await expect(t.host.page.getByTestId('host-phrase-count')).toBeVisible()
        await start(t.host.page)
        const solution = await playRound(t, mode)
        const found = matches(solution, { audience: 'classic', pairs })
        expect(found, `"${solution}" is not a ${language}/${difficulty} Classic phrase`).not.toHaveLength(0)
        recordReal({ audience: 'classic', language, band: '', mode, phraseId: idsOf(found), catalog: catalogOf(found), difficulty, scenario: 'complete-round' })
      } finally {
        await t.close()
      }
    })
  }
}
