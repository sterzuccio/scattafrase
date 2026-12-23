import { test, expect } from '@playwright/test'
import { officialPhrases } from './catalog-files'
import { recordAudience, recordReal } from './evidence'
import { ALL_IT, PERSONAL, availabilityNumbers, catalogOf, configure, endRound, hostSolution, idsOf, matches, openTable, playRound, start, type Pair, type Table } from './table'

const instanceB = () => process.env.E2E_REAL_URL_B as string
const family = (solution: string) => matches(solution, { audience: 'family' })

test('mixed Classic sources: two rounds draw only from the chosen language/difficulty pairs', async ({ browser, baseURL }) => {
  const pairs: Pair[] = [['it', 'facile'], ['en', 'easy'], ['fr', 'medium']]
  const t = await openTable(browser, baseURL as string)
  try {
    for (const mode of ['classic', 'flash'] as const) {
      await configure(t.host.page, { audience: 'classic', mode, pairs })
      await expect(t.host.page.getByTestId('mixed-counts')).toBeVisible()
      await start(t.host.page)
      const solution = await playRound(t, mode)
      const found = matches(solution, { audience: 'classic', pairs })
      expect(found, `"${solution}" is outside the mixed sources`).not.toHaveLength(0)
      recordReal({ audience: 'classic', language: found.map((p) => p.language).join('|'), band: '', mode, phraseId: idsOf(found), catalog: catalogOf(found), difficulty: found.map((p) => p.difficulty).join('|'), scenario: 'mixed-sources' })
    }
  } finally {
    await t.close()
  }
})

test('interruption and resume: reloading Host, Board and phone mid-round keeps the same phrase, and the round is then completed', async ({ browser, baseURL }) => {
  const t = await openTable(browser, baseURL as string)
  try {
    await configure(t.host.page, { audience: 'junior', mode: 'reveal_rounds', pairs: ALL_IT, band: '9-11' })
    await start(t.host.page)
    const before = await hostSolution(t.host.page)
    await t.host.page.reload()
    await t.board.page.reload()
    await t.player.page.reload()
    await expect(t.host.page.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
    expect(await hostSolution(t.host.page)).toBe(before)
    const solution = await playRound(t, 'reveal_rounds')
    expect(solution).toBe(before)
    const found = matches(solution, { audience: 'junior', band: '9-11' })
    expect(found).not.toHaveLength(0)
    recordAudience({ audience: 'junior', band: '9-11', mode: 'reveal_rounds', phraseId: idsOf(found), catalog: catalogOf(found), scenario: 'reload-resume' })
  } finally {
    await t.close()
  }
})

test('the configuration changes between rounds of one game: Junior, then Classic EN, then Family Timed', async ({ browser, baseURL }) => {
  const t = await openTable(browser, baseURL as string)
  try {
    await configure(t.host.page, { audience: 'junior', mode: 'flash', pairs: ALL_IT, band: '6-8' })
    await start(t.host.page)
    const first = await playRound(t, 'flash')
    expect(matches(first, { audience: 'junior', band: '6-8' })).not.toHaveLength(0)
    await expect(t.host.page.getByTestId('setup-start')).toBeVisible()
    await configure(t.host.page, { audience: 'classic', mode: 'classic', pairs: [['en', 'easy']] })
    await start(t.host.page)
    const second = await playRound(t, 'classic')
    expect(matches(second, { audience: 'classic', pairs: [['en', 'easy']] })).not.toHaveLength(0)
    await configure(t.host.page, { audience: 'family', mode: 'timed', pairs: ALL_IT, band: '' })
    await start(t.host.page)
    const third = await playRound(t, 'timed')
    expect(family(third)).not.toHaveLength(0)
    expect(new Set([first, second, third]).size).toBe(3)
    recordAudience({ audience: 'junior>classic>family', band: '6-8', mode: 'flash>classic>timed', phraseId: [first, second, third].map((s) => idsOf(matches(s, { audience: 'classic' }).concat(matches(s, { audience: 'junior' })))).join('>'), catalog: 'junior-it|classic-en|junior-it', scenario: 'config-change-between-rounds' })
  } finally {
    await t.close()
  }
})

test('history: a played phrase leaves the usable count of every audience that contains it (total unchanged)', async ({ browser, baseURL }) => {
  const t = await openTable(browser, baseURL as string)
  const h = t.host.page
  try {
    await configure(h, { audience: 'junior', mode: 'classic', pairs: ALL_IT, band: '' })
    await expect.poll(async () => (await availabilityNumbers(h)).usable).toBe(1500)
    await start(h)
    const solution = await playRound(t, 'classic')
    const record = matches(solution, { audience: 'junior' })[0]!
    await configure(h, { audience: 'junior', mode: 'classic', pairs: ALL_IT, band: '' })
    await expect.poll(async () => (await availabilityNumbers(h)).usable).toBe(1499)
    expect((await availabilityNumbers(h)).total).toBe(1500)
    await configure(h, { audience: 'family', mode: 'classic', pairs: ALL_IT, band: '' })
    await expect.poll(async () => (await availabilityNumbers(h)).usable).toBe(record.familyEligible ? 1300 : 1301)
    recordAudience({ audience: 'junior+family', band: 'all', mode: 'classic', phraseId: record.id, catalog: record.catalog, scenario: 'history-counts' })
  } finally {
    await t.close()
  }
})

test('saved plan and Birthday preset: the six rows are saved, survive a reload and are played with Family phrases', async ({ browser, baseURL }) => {
  const t = await openTable(browser, baseURL as string)
  const h = t.host.page
  try {
    const plan = h.getByTestId('evening-plan')
    await plan.locator('summary').click()
    await expect(h.getByTestId('birthday-preset')).toBeVisible()
    await h.getByTestId('birthday-apply').click()
    await expect(h.getByTestId('plan-row')).toHaveCount(6)
    await h.getByTestId('plan-save').click()
    await expect(h.getByTestId('plan-save')).toBeEnabled()
    await h.reload()
    await h.getByTestId('evening-plan').locator('summary').click()
    await expect(h.getByTestId('plan-row')).toHaveCount(6)
    const modes = ['classic', 'flash', 'classic', 'reveal_rounds', 'classic', 'timed'] as const
    const seen: string[] = []
    for (const [index, mode] of modes.entries()) {
      if (index > 0) await h.getByTestId('evening-plan').locator('summary').click().catch(() => undefined)
      await h.getByTestId('plan-use').nth(index).click()
      await expect(h.getByTestId('setup-mode')).toHaveValue(mode)
      await h.getByTestId('setup-start').click()
      await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
      const solution = await playRound(t, mode, { endTimedRun: mode === 'timed' })
      const found = family(solution)
      expect(found, `"${solution}" is not a Family phrase`).not.toHaveLength(0)
      seen.push(idsOf(found))
      recordAudience({ audience: 'family', band: 'all', mode, phraseId: idsOf(found), catalog: catalogOf(found), scenario: `birthday-plan-row-${index + 1}` })
    }
    expect(new Set(seen).size).toBe(seen.length)
  } finally {
    await t.close()
  }
})

test('insufficient availability is explained, never replaced: Timed options and the exhausted pool', async ({ browser }) => {
  const t = await openTable(browser, instanceB())
  const h = t.host.page
  try {
    await configure(h, { audience: 'custom', mode: 'timed', pairs: [['it', 'facile']] })
    for (const n of [5, 10, 15, 20]) {
      await expect(h.getByTestId(`timed-option-${n}`)).toBeDisabled()
      await expect(h.getByTestId(`timed-why-${n}`)).toBeVisible()
      await expect(h.getByTestId(`timed-option-${n}`)).toHaveAttribute('aria-describedby', `timed-why-${n}`)
    }
    // One personal English phrase: round 1 uses it, round 2 finds the pool exhausted and only an explicit repeat continues.
    await configure(h, { audience: 'custom', mode: 'classic', pairs: [['en', 'easy']] })
    await start(h)
    const first = await playRound(t, 'classic')
    expect(first.toUpperCase()).toBe('A SYNTHETIC SENTENCE')
    await configure(h, { audience: 'custom', mode: 'classic', pairs: [['en', 'easy']] })
    await h.getByTestId('setup-start').click()
    await expect(h.getByTestId('phrases-exhausted')).toBeVisible()
    await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'ended')
    await h.getByTestId('allow-repeat').click()
    await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
    expect((await hostSolution(h)).toUpperCase()).toBe('A SYNTHETIC SENTENCE')
    recordAudience({ audience: 'custom', band: '', mode: 'classic', phraseId: 'e2e-p-en-1', catalog: 'personal', scenario: 'exhausted-explicit-repeat' })
  } finally {
    await t.close()
  }
})

test('Family with a narrow filter: the usable count is exact, Timed lengths that do not fit are disabled with the reason and nothing changes by itself', async ({ browser, baseURL }) => {
  // The smallest Family selection (reading band + one category) of the shipped catalog, computed from the files.
  const counts = new Map<string, number>()
  for (const p of officialPhrases().filter((x) => x.familyEligible)) for (const tag of new Set(p.tags)) counts.set(`${p.ageBand}|${tag}`, (counts.get(`${p.ageBand}|${tag}`) ?? 0) + 1)
  const [key, count] = [...counts].filter(([, n]) => n > 0).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0] as [string, number]
  const [band, tag] = key.split('|') as ['6-8' | '9-11' | '12-14', string]
  const t = await openTable(browser, baseURL as string)
  const h = t.host.page
  try {
    await configure(h, { audience: 'family', mode: 'timed', pairs: ALL_IT, band, tags: [tag] })
    await expect.poll(async () => (await availabilityNumbers(h)).total).toBe(count)
    for (const n of [5, 10, 15, 20]) {
      if (n > count) {
        await expect(h.getByTestId(`timed-option-${n}`)).toBeDisabled()
        await expect(h.getByTestId(`timed-why-${n}`)).toBeVisible()
      }
    }
    // The audience, band and category are still the ones chosen: no silent fallback to a wider pool.
    await expect(h.getByTestId('setup-band')).toHaveValue(band)
    await expect(h.getByTestId(`tag-${tag}`)).toBeChecked()
    // A difficulty with no phrase under the filter makes the start refuse, with a visible explanation (never another pool).
    const withPhrases = [...new Set(officialPhrases().filter((x) => x.familyEligible && x.ageBand === band && x.tags.includes(tag)).map((x) => x.difficulty))]
    await h.getByTestId('setup-mode').selectOption('classic')
    if (withPhrases.length < ALL_IT.length) {
      // Said before the click: the empty difficulty is named while the counts still show usable phrases.
      await expect(h.getByTestId('audience-empty-sources')).toBeVisible()
      await h.getByTestId('setup-start').click()
      await expect(h.getByText(/Nessuna frase disponibile/)).toBeVisible()
      await expect(h.getByTestId('host-round')).toHaveCount(0)
      await configure(h, { audience: 'family', mode: 'classic', pairs: withPhrases.map((d) => ['it', d] as const), band, tags: [tag] })
    }
    await expect(h.getByTestId('audience-empty-sources')).toHaveCount(0)
    await start(h)
    const solution = await playRound(t, 'classic')
    const found = matches(solution, { audience: 'family', band })
    expect(found.filter((p) => p.tags.includes(tag)), `"${solution}" is outside band ${band} / category ${tag}`).not.toHaveLength(0)
    recordAudience({ audience: 'family', band, mode: 'classic', phraseId: idsOf(found), catalog: catalogOf(found), scenario: `narrow-filter-${tag}-${count}` })
  } finally {
    await t.close()
  }
})

for (const n of [5, 10, 15, 20] as const) {
  test(`[timed:${n}] Timed ${n} phrases on Family: ${n} distinct Family phrases are played in one run`, async ({ browser, baseURL }) => {
    const t = await openTable(browser, baseURL as string)
    const h = t.host.page
    try {
      await configure(h, { audience: 'family', mode: 'timed', pairs: ALL_IT, band: '' })
      await h.getByTestId(`timed-option-${n}`).click()
      await expect(h.getByTestId('setup-timed-phrases')).toHaveValue(String(n))
      await h.getByTestId('setup-timed-duration').fill('600')
      await start(h)
      await h.getByTestId('host-timed-start').click()
      const solved: string[] = []
      for (let i = 0; i < n; i++) {
        await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phrase', String(i + 1))
        const solution = await hostSolution(h)
        expect(family(solution), `"${solution}" is not a Family phrase`).not.toHaveLength(0)
        solved.push(solution)
        await t.player.page.getByTestId('player-solve').click()
        await h.getByTestId('host-timed-correct').click()
      }
      await expect(t.board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
      expect(new Set(solved).size).toBe(n)
      recordAudience({ audience: 'family', band: 'all', mode: 'timed', phraseId: solved.map((s) => idsOf(family(s))).join('|'), catalog: 'junior-it', scenario: `timed-${n}-phrases` })
    } finally {
      await t.close()
    }
  })
}

for (const mode of ['hidden_used_letters', 'reveal_rounds', 'flash', 'flash_progressive', 'timed'] as const) {
  test(`[automatic][mode:${mode}] automatic game on Custom: the phone types the personal solution and the podium follows`, async ({ browser }) => {
    const t: Table = await openTable(browser, instanceB())
    const h = t.host.page
    const p = t.player.page
    try {
      await configure(h, { audience: 'custom', mode, pairs: [['en', 'easy']] })
      await h.getByTestId('setup-auto').check()
      if (mode === 'flash' || mode === 'flash_progressive') await h.getByTestId('setup-flash-seconds').fill('2')
      await h.getByRole('heading', { name: 'Configura la partita' }).click()
      await h.keyboard.press('Alt+Enter')
      await expect(h.getByTestId('automatic-pc')).toBeVisible()
      await p.getByTestId('player-solve').click({ timeout: 20_000 })
      await p.getByLabel('La tua soluzione').fill('a synthetic sentence')
      await p.getByText('Invia soluzione', { exact: true }).click()
      await expect(h.getByTestId('final-result')).toContainText('Ada', { timeout: 20_000 })
      recordAudience({ audience: 'custom', band: '', mode, phraseId: PERSONAL[4].id, catalog: 'personal', scenario: 'automatic-mode' })
    } finally {
      await t.close()
    }
  })
}

test('endRound helper stays available for the plan rows (sanity: official catalogs are not modified by the run)', () => {
  expect(officialPhrases().length).toBe(7300)
  expect(typeof endRound).toBe('function')
})
