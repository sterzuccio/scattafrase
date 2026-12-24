import { expect, test, type Page } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole } from '../support/lobby'
import { E2E_EDITOR_PASSWORD, lockedBaseUrl } from '../support/editor-env'

test('independent interface preferences and a bilingual Timed run', async ({ browser }) => {
  const baseURL = lockedBaseUrl()
  const net = new ExternalRequestMonitor(baseURL)
  const host = await openRole(browser,{ ...PHONE, baseURL },net)
  const player = await openRole(browser,{ ...PHONE, baseURL },net)
  const board = await openRole(browser,{ ...TV, baseURL },net)
  const h = host.page, p = player.page, b = board.page
  try {
    await p.goto('/')
    // Selecting before hydration is lost: the stored language is re-applied when the app mounts.
    await p.waitForLoadState('networkidle')
    for (const lang of ['de','es','fr','it','en']) {
      await p.getByTestId('ui-locale').selectOption(lang)
      await expect(p.locator('html')).toHaveAttribute('lang',lang)
    }
    await expect(p.getByText('Content',{ exact:true })).toBeVisible()
    const lobby = await createLobby(h)
    await b.goto(localPath(lobby.boardUrl))
    // The Host link is live only once the Board is hydrated; a change made earlier is lost when hydration re-applies the stored language.
    await expect(b.getByTestId('board-host-status')).toContainText('Host collegato')
    await b.getByTestId('ui-locale').selectOption('fr')
    await expect(b.locator('html')).toHaveAttribute('lang','fr')
    await joinAs(p,localPath(lobby.joinUrl),'Ada')
    await expect(p.locator('html')).toHaveAttribute('lang','en')
    await expect(h.locator('html')).toHaveAttribute('lang','it')
    await h.getByTestId('setup-source').selectOption('it/facile')
    await h.getByTestId('setup-tag').selectOption('modi-di-dire')
    await h.getByTestId('add-language').selectOption('en/easy')
    await expect(h.getByTestId('setup-start')).toBeDisabled()
    await expect(h.getByText(/Categoria assente/)).toBeVisible()
    await h.getByTestId('setup-tag').selectOption('proverbi')
    await h.getByTestId('setup-mode').selectOption('timed')
    await h.getByTestId('setup-timed-phrases').fill('2')
    await expect(h.getByTestId('host-phrase-count')).toContainText('2 su 2')
    await h.getByTestId('setup-start').click()
    await expect(h.getByTestId('host-timed-start')).toBeVisible()
    for (const page of [b,p]) await expect(page.getByTestId('phrase-language')).toHaveCount(0)
    await h.getByTestId('host-timed-start').click()
    const label = h.getByTestId('phrase-language')
    await expect(label).toHaveText(/italiano|inglese/)
    const italian = (await label.innerText()).includes('italiano')
    await expect(b.getByTestId('phrase-language')).toContainText(italian ? 'italien':'anglais')
    await expect(p.getByTestId('phrase-language')).toContainText(italian ? 'Italian':'English')
    await p.getByTestId('ui-locale').selectOption('de')
    await expect(p.getByTestId('phrase-language')).toContainText(italian ? 'Italienisch':'Englisch')
    await p.getByTestId('player-skip').click()
    await expect(label).toContainText(italian ? 'inglese':'italiano')
    await expect(b.getByTestId('phrase-language')).toContainText(italian ? 'anglais':'italien')
    await expect(p.getByTestId('phrase-language')).toContainText(italian ? 'Englisch':'Italienisch')
    expect(net.external).toEqual([])
  } finally { await Promise.all([host,player,board].map(role => role.context.close())) }
})

test('German sharp S and second vowel page on an Italian phone', async ({ browser }) => {
  const baseURL = lockedBaseUrl()
  const net = new ExternalRequestMonitor(baseURL)
  const host = await openRole(browser, { ...PHONE, baseURL }, net)
  const player = await openRole(browser, { ...PHONE, baseURL }, net)
  const h = host.page, p = player.page
  try {
    const lobby = await createLobby(h)
    await joinAs(p, localPath(lobby.joinUrl), 'Ada')
    await h.getByTestId('setup-source').selectOption('de/leicht')
    await h.getByTestId('setup-wheel').selectOption('e2e-money')
    await h.getByTestId('setup-start').click()
    await p.getByTestId('player-spin').click()
    await p.locator('[data-testid="player-consonant"][data-letter="ẞ"]').click()
    await p.getByTestId('player-consonant-cta').click()
    await expect(p.getByTestId('player-used-letters')).toContainText('ẞ')
    await p.getByTestId('vowel-page').click()
    await expect(p.getByTestId('player-vowel-letter')).toHaveText(['Ä','Ö','Ü'])
    await p.getByTestId('player-vowel-letter').filter({ hasText: 'Ä' }).click()
    await p.getByTestId('player-vowel-cta').click()
    await expect(p.getByTestId('player-used-letters')).toContainText('Ä')
    await p.getByTestId('vowel-page').click()
    await expect(p.getByTestId('player-vowel-letter').filter({ hasText: 'A' })).toBeEnabled()
    expect(net.external).toEqual([])
  } finally { await Promise.all([host,player].map(role => role.context.close())) }
})

test('one board, two phones and a host share the same English puzzle in different interfaces', async ({ browser }) => {
  const baseURL = lockedBaseUrl()
  const net = new ExternalRequestMonitor(baseURL)
  const screens = await Promise.all([PHONE, TV, PHONE, PHONE].map(view => openRole(browser, { ...view, baseURL }, net)))
  const [h,b,a,z] = screens.map(s => s.page) as [Page, Page, Page, Page]
  try {
    const lobby = await createLobby(h)
    await b.goto(localPath(lobby.boardUrl))
    await joinAs(a, localPath(lobby.joinUrl), 'Emma')
    await joinAs(z, localPath(lobby.joinUrl), 'Leo')
    await h.getByTestId('hints-toggle').click()
    await expect(h.getByTestId('hints-toggle')).toHaveAttribute('aria-checked','true')
    await h.getByTestId('ui-locale').selectOption('en')
    await h.getByTestId('setup-source').selectOption('en/easy')
    await h.getByTestId('setup-wheel').selectOption('e2e-money')
    await h.getByTestId('setup-start').click()
    await expect(a.getByTestId('phrase-language')).toContainText('inglese')
    await a.getByTestId('ui-locale').selectOption('de')
    await z.getByTestId('ui-locale').selectOption('es')
    await expect(a.getByTestId('player-game')).toHaveAttribute('data-state','my_turn')
    await expect(h.getByTestId('host-current-turn')).toContainText('Emma')
    await h.getByTestId('host-tab-hints').click()
    await h.getByTestId('hint-next').click()
    await expect(b.getByTestId('hint-text')).toHaveText('A change outdoors.')
    await h.getByTestId('host-tab-round').click()
    await a.getByTestId('player-spin').click()
    await a.locator('[data-testid="player-consonant"][data-letter="R"]').click()
    await a.getByTestId('player-consonant-cta').click()
    await expect(a.getByTestId('player-round-score')).toHaveText('3.000 €')
    await expect(b.getByTestId('score-card').filter({hasText:'Emma'}).getByTestId('score-card-round')).toContainText('3.000')
    await z.reload()
    for (const phone of [a,z]) await expect(phone.getByTestId('player-hint')).toContainText('A change outdoors.')
    await expect(z.getByTestId('player-current-turn')).toContainText('Emma')
    for (const [page,language] of [[a,'Englisch'],[b,'inglese'],[z,'inglés'],[h,'English']] as const) {
      await expect(page.getByTestId('phrase-language').first()).toContainText(language)
      await expect(page.getByTestId('ui-locale')).toHaveAccessibleName(/.+/)
      if (page !== h) await expect(page.getByTestId('phrase-board').first()).toHaveAttribute('data-revealed','3')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
      expect(await page.locator('body').innerText()).not.toMatch(/\b(player|host|setup|boardView)\.\w+/)
    }
    expect(net.external).toEqual([])
  } finally { await Promise.all(screens.map(s => s.context.close())) }
})

for (const variant of ['manual','auto','repeat'] as const) {
  test('multilingual plan to podium · ' + variant, async ({ browser }) => {
    test.setTimeout(80000)
    const baseURL = lockedBaseUrl()
    const {page:h} = await openRole(browser, { ...TV, baseURL })
    const {page:p} = await openRole(browser, { ...PHONE, baseURL })
    const id = (key: string) => h.getByTestId(key)
    try {
      const lobby = await createLobby(h)
      await joinAs(p,localPath(lobby.joinUrl),'Ada')
      if (variant !== 'manual') {
        await id('setup-auto').check()
        await id('setup-sequence').check()
      }
      const rounds = variant === 'repeat' ? 2 : 3
      await id('evening-plan').locator('summary').click()
      await id('plan-name').fill('IT + EN')
      await id('setup-source').selectOption('it/facile')
      await id('setup-tag').selectOption('proverbi')
      if (variant !== 'repeat') {
        await id('plan-add').click()
        await id('setup-source').selectOption('en/easy')
        await id('setup-tag').selectOption('proverbi')
        await id('plan-add').click()
        await id('setup-source').selectOption('it/facile')
      }
      await id('add-language').selectOption('en/easy')
      await id('setup-tag').selectOption('proverbi')
      await id('plan-add').click()
      if (variant === 'repeat') await id('plan-add').click()
      await expect(id('plan-availability')).toHaveCount(4)
      if (variant === 'manual') {
        await id('plan-save').click()
        await expect(h.getByText('Scaletta salvata sul server.')).toBeVisible()
        await h.reload()
      } else {
        if (variant !== 'repeat') await id('plan-repeat').check()
        await id('setup-start').click()
      }
      const seen = new Set<string>()
      for (let i=0; i<rounds; i++) {
        if (variant === 'manual') {
          await id('evening-plan').locator('summary').click()
          await id('plan-use').nth(i).click()
          await id('setup-start').click()
          if (i===2) await id('allow-repeat').click()
        }
        const label = p.getByTestId('phrase-language')
        await expect(label).toContainText(/italiano|inglese/, {timeout:12000})
        const it = (await label.innerText()).includes('italiano')
        if (i<2 && variant !== 'repeat') expect(it).toBe(i===0)
        seen.add(it ? 'it' : 'en')
        await p.getByTestId('player-solve').click()
        if (variant === 'manual') await id('host-judge-correct').click()
        else {
          await p.getByLabel('La tua soluzione').fill(it ? 'chi dorme non piglia pesci' : 'after the summer rain')
          await p.getByText('Invia soluzione',{exact:true}).click()
        }
        await expect(p.getByTestId('player-winner')).toBeVisible()
        if (variant !== 'manual' && i+1<rounds) await expect(p.getByTestId('player-winner')).toBeHidden({timeout:12000})
      }
      if (variant === 'manual') {
        await id('host-end-game').click()
        await id('host-confirm-end-game').click()
      }
      expect(seen.size).toBe(2)
      await expect(id('final-result')).toContainText('Ada',{timeout:12000})
    } finally { await Promise.all([h.context().close(),p.context().close()]) }
  })
}

test('French editor imports, edits, exports and reimports two languages', async ({ browser }) => {
  const { page } = await openRole(browser, { ...PHONE, baseURL:lockedBaseUrl() })
  const id = (key: string) => page.getByTestId(key)
  try {
    await page.goto('/contenuti')
    // Selecting before hydration is lost: the stored language is re-applied when the app mounts.
    await page.waitForLoadState('networkidle')
    await id('ui-locale').selectOption('fr')
    await expect(page.locator('html')).toHaveAttribute('lang','fr')
    await id('content-password').fill(E2E_EDITOR_PASSWORD)
    await id('content-login-submit').click()
    await id('content-tab-transfer').click()
    const source = {format:'scattafrase-content', version:1, exportedAt:'2026-10-11T00:00:00.000Z', wheels:[],
      phrases: ['it','en'].map(language => ({language,difficulty:'qa',phrases:[
        { id:'qa-'+language, text:language==='it' ? 'ARIA FRESCA' : 'FRESH AIR', tags:['qa'], enabled:true, notes:null, hints:[] }
      ]}))}
    await id('import-file').setInputFiles({name:'qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(source))})
    await id('import-preview').click()
    await expect(id('import-count-new')).toHaveText('2')
    await expect(id('import-catalog-count')).not.toHaveCount(0)
    await id('import-commit').click()
    await id('import-confirm').click()
    await expect(id('import-confirm')).toBeHidden()
    await id('content-tab-phrases').click()
    const row = page.locator('[data-testid="phrase-row"][data-id="qa-en"]')
    await row.getByTestId('phrase-edit').click()
    await id('phrase-text').fill('FRESH NIGHT AIR')
    await id('phrase-save').click()
    await expect(row).toContainText('FRESH NIGHT AIR')
    await id('content-tab-transfer').click()
    const [download] = await Promise.all([page.waitForEvent('download'), id('content-export').click()])
    // Edited after the export: the reimport differs in exactly this record, and "keep" preserves the current text.
    await id('content-tab-phrases').click()
    await row.getByTestId('phrase-edit').click()
    await id('phrase-text').fill('FRESH MORNING AIR')
    await id('phrase-save').click()
    await expect(row).toContainText('FRESH MORNING AIR')
    await id('content-tab-transfer').click()
    await id('import-file').setInputFiles(await download.path())
    await id('import-preview').click()
    await expect(id('import-count-changed')).toHaveText('1')
    await id('import-keep').check()
    await id('import-commit').click()
    await id('import-confirm').click()
    await expect(id('import-confirm')).toBeHidden()
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang','fr')
    await expect(row).toContainText('FRESH MORNING AIR')
    await expect(page.locator('[data-id="qa-it"]')).toContainText('ARIA FRESCA')
  } finally { await page.context().close() }
})
