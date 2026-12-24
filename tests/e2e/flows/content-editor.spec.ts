import { test, expect, type Page } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, createLobby, openRole } from '../support/lobby'

/**
 * Content editors against the production server. The E2E server has
 * no editor password, and every browser runs on the server machine
 * (loopback): the editor opens without login. Phrases are created in
 * a language of their own (`zz`) and removed at the end, so the other flows
 * keep the bundled example phrases (copied unchanged by the first edit).
 */

const feedback = (page: Page) => page.getByTestId('content-feedback')

/** No horizontal scrolling at phone width. */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

test('phrases: create, edit, move and delete from the phone; the Host catalog follows at once', async ({ browser, baseURL }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const editor = await openRole(browser, PHONE, monitor)
  const host = await openRole(browser, PHONE, monitor)
  const page = editor.page

  await page.goto('/contenuti')
  await expect(page.getByRole('heading', { level: 1, name: 'Contenuti' })).toBeVisible()
  await expect(page.getByTestId('content-tab-phrases')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('phrase-row').first()).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // Create: client hint for a phrase that cannot fit, server validation, then a valid phrase with hints.
  await page.getByTestId('phrase-new').click()
  const form = page.getByTestId('phrase-form')
  await form.getByTestId('phrase-language').fill('zz')
  await form.getByTestId('phrase-difficulty').fill('e2e')
  await form.getByTestId('phrase-text').fill('Supercalifragilistichespiralidoso')
  await expect(form.getByTestId('phrase-text-issue')).toContainText('non sta nel tabellone')
  await form.getByTestId('phrase-text').fill('Più veloce della luce')
  await expect(form.getByTestId('phrase-text-issue')).toHaveCount(0)
  await page.getByTestId('phrase-save').click()
  await expect(form.getByTestId('phrase-form-error')).toHaveText('Controlla i campi segnalati.')
  await form.getByTestId('phrase-tags').fill('modi di dire, fisica')
  await form.getByTestId('hint-add').click()
  await form.getByTestId('hint-text').fill('Riguarda la velocità.')
  await page.getByTestId('phrase-save').click()
  await expect(feedback(page)).toHaveText('Frase creata.')
  const row = page.locator('[data-testid="phrase-row"][data-id="zz-e2e-000001"]')
  await expect(row).toContainText('Più veloce della luce')
  await expect(row).toContainText('1 suggerimento')

  // Live application: a Host creating a game now sees the new language/difficulty.
  await createLobby(host.page)
  await expect(host.page.getByTestId('setup-source').locator('option', { hasText: 'ZZ · e2e' })).toHaveCount(1)

  // Edit and move to another difficulty: same id.
  await row.getByTestId('phrase-edit').click()
  await form.getByTestId('phrase-text').fill('Più veloce del suono')
  await form.getByTestId('phrase-difficulty').fill('e2e-bis')
  await page.getByTestId('phrase-save').click()
  await expect(feedback(page)).toHaveText('Frase salvata.')
  await expect(row).toContainText('Più veloce del suono')
  await expect(row).toContainText('ZZ · e2e-bis')

  // Delete: explicit confirmation, backup first.
  await row.getByTestId('phrase-delete').click()
  await expect(page.getByRole('dialog')).toContainText('identificativo ritirato')
  await page.getByTestId('phrase-delete-confirm').click()
  await expect(feedback(page)).toContainText('zz-e2e-000001 eliminata (backup salvato)')
  await expect(row).toHaveCount(0)
  await host.page.reload()
  await expect(host.page.getByTestId('setup-source').locator('option', { hasText: 'ZZ ·' })).toHaveCount(0)

  expect(monitor.external).toEqual([])
  await editor.context.close()
  await host.context.close()
})

test('wheels: create, edit and delete on desktop; the standard wheel is protected', async ({ browser, baseURL }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const editor = await openRole(browser, { viewport: { width: 1280, height: 900 } }, monitor)
  const page = editor.page
  await page.goto('/contenuti')
  await page.getByTestId('content-tab-wheels').click()
  await expect(page.getByTestId('content-tab-wheels')).toHaveAttribute('aria-selected', 'true')
  const standard = page.locator('[data-testid="wheel-row"][data-id="standard"]')
  await expect(standard).toContainText('ruota standard')
  await expect(standard.getByTestId('wheel-delete')).toBeDisabled()

  await page.getByTestId('wheel-new').click()
  const form = page.getByTestId('wheel-form')
  await form.getByTestId('wheel-id').fill('e2e-editor')
  await form.getByTestId('wheel-name').fill('Ruota di prova')
  await form.getByTestId('segment-add').click()
  await form.getByTestId('segment-type').nth(2).selectOption('jackpot')
  await form.getByTestId('segment-value').nth(1).fill('10.000')
  await page.getByTestId('wheel-save').click()
  await expect(page.getByTestId('content-feedback')).toHaveText('Ruota Ruota di prova creata.')
  const row = page.locator('[data-testid="wheel-row"][data-id="e2e-editor"]')
  await expect(row).toContainText('3 settori')
  await expect(row).toContainText('Jackpot')

  // A money sector without an amount is refused by the server, nothing changes.
  await row.getByTestId('wheel-edit').click()
  await form.getByTestId('segment-value').first().fill('')
  await page.getByTestId('wheel-save').click()
  await expect(form.getByTestId('wheel-form-error')).toHaveText('Controlla i campi segnalati.')
  await form.getByTestId('segment-value').first().fill('750')
  await form.getByRole('button', { name: 'Sposta giù il settore 1' }).click()
  await page.getByTestId('wheel-save').click()
  await expect(page.getByTestId('content-feedback')).toHaveText('Ruota Ruota di prova salvata.')
  await expect(row).toContainText('Bancarotta · 750')

  await row.getByTestId('wheel-delete').click()
  await page.getByTestId('wheel-delete-confirm').click()
  await expect(page.getByTestId('content-feedback')).toContainText('eliminata (backup salvato)')
  await expect(row).toHaveCount(0)
  expect(monitor.external).toEqual([])
  await editor.context.close()
})

test('import with preview and one strategy, export download, backup restore', async ({ browser, baseURL }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const editor = await openRole(browser, PHONE, monitor)
  const page = editor.page
  await page.goto('/contenuti')
  await page.getByTestId('content-tab-transfer').click()

  // Export: one versioned bundle.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('content-export').click()])
  expect(download.suggestedFilename()).toBe('scattafrase-content.json')

  // Import a phrase file with one invalid record: rejected entirely, nothing changes.
  const bad = [
    { id: 'zz-imp-1', text: 'Importata dal file', tags: ['import'], hints: [] },
    { id: 'zz-imp-2', text: '!!!', tags: ['import'], hints: [] }
  ]
  await page.getByTestId('import-file').setInputFiles({ name: 'e2e.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) })
  await page.getByTestId('import-language').fill('zz')
  await expect(page.getByTestId('import-difficulty')).toHaveValue('e2e')
  await page.getByTestId('import-preview').click()
  await expect(page.getByTestId('import-report')).toContainText('Import rifiutato: nessuna modifica')
  await expect(page.getByTestId('import-errors')).toContainText('phrases[1].text')

  // Changing the target after a preview asks for a new preview.
  await page.getByTestId('import-language').fill('zy')
  await expect(page.getByTestId('import-report')).toHaveCount(0)

  // A valid file: preview, then commit with confirmation.
  await page.getByTestId('import-file').setInputFiles({ name: 'e2e.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad.slice(0, 1))) })
  await page.getByTestId('import-language').fill('zz')
  await page.getByTestId('import-preview').click()
  await expect(page.getByTestId('import-count-new')).toHaveText('1')
  await expect(page.getByTestId('import-count-conflicts')).toHaveText('0')
  await page.getByTestId('import-commit').click()
  await page.getByTestId('import-confirm').click()
  await expect(page.getByTestId('import-result')).toContainText('Aggiunte 1')
  await expect(page.getByTestId('content-feedback')).toHaveText('Import completato (backup salvato).')
  await page.getByTestId('content-tab-phrases').click()
  await expect(page.locator('[data-testid="phrase-row"][data-id="zz-imp-1"]')).toBeVisible()

  // Backups: restore the state saved just before the import.
  await page.getByTestId('content-tab-backups').click()
  const newest = page.getByTestId('backup-row').first()
  await expect(newest).toContainText('Prima di un import')
  await newest.getByTestId('backup-restore').click()
  await page.getByTestId('backup-restore-confirm').click()
  await expect(page.getByTestId('content-feedback')).toContainText('ripristinato')
  await expect(page.getByTestId('backup-row').first()).toContainText('Prima di un ripristino')
  await page.getByTestId('content-tab-phrases').click()
  await expect(page.locator('[data-testid="phrase-row"][data-id="zz-imp-1"]')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  expect(monitor.external).toEqual([])
  await editor.context.close()
})

test('the editor API answers the server machine only (no password configured)', async ({ request }) => {
  // Never framed by another page (clickjacking): page and API.
  for (const path of ['/contenuti', '/api/editor/session']) {
    const response = await request.get(path)
    expect(response.headers()['x-frame-options']).toBe('DENY')
    expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  }
  const session = await request.get('/api/editor/session')
  expect(await session.json()).toEqual({ access: 'open', passwordConfigured: false })
  const foreign = await request.get('/api/editor/content', { headers: { origin: 'http://evil.example' } })
  expect(foreign.status()).toBe(403)
  expect(await foreign.text()).not.toContain('text')
})
