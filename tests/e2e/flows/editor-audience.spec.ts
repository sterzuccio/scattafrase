import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { PHONE, openRole } from '../support/lobby'

/** Editor 2.1: explicit classification, official/personal distinction, catalogs, chunked import of 20,000 solutions (synthetic data only). */
const shots = process.env.E2E_SHOTS

test('personal content: legacy stays Classic, explicit Junior/Family classification, filters', async ({ browser }) => {
  const { page, context } = await openRole(browser, { ...PHONE, viewport: { width: 390, height: 900 } })
  try {
    await page.goto('/contenuti')
    await page.getByTestId('phrase-new').click()
    const form = page.getByTestId('phrase-form')
    // Junior/Family content is Italian only in this edition: another language disables Junior and explains why.
    await form.getByTestId('phrase-language').fill('en')
    await expect(form.getByTestId('class-junior-language')).toBeVisible()
    await expect(form.getByTestId('class-audience').locator('option[value="junior"]')).toBeDisabled()
    await form.getByTestId('phrase-language').fill('it')
    await expect(form.getByTestId('class-junior-language')).toHaveCount(0)
    await form.getByTestId('phrase-difficulty').fill('cls')
    await form.getByTestId('phrase-text').fill('Una torta con le candeline')
    await form.getByTestId('phrase-tags').fill('feste')
    await expect(form.getByTestId('class-audience')).toHaveValue('classic')
    await form.getByTestId('class-audience').selectOption('junior')
    await form.getByTestId('class-band').selectOption('6-8')
    await form.getByTestId('class-family').check()
    if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, 'editor-classification-390.png') }) }
    await page.getByTestId('phrase-save').click()
    await expect(page.getByTestId('content-feedback')).toHaveText('Frase creata.')
    const row = page.locator('[data-testid="phrase-row"]', { hasText: 'Una torta con le candeline' })
    await expect(row.getByTestId('phrase-origin')).toHaveText('Personale')
    await expect(row.getByTestId('phrase-audience')).toContainText('Famiglia')
    await expect(row.getByTestId('phrase-audience')).toContainText('6–8')
    // Filters: Junior keeps it, Classic drops it; it is never shown as official.
    await page.getByTestId('phrase-audience-filter').selectOption('classic')
    await expect(row).toHaveCount(0)
    await page.getByTestId('phrase-audience-filter').selectOption('family')
    await expect(row).toHaveCount(1)
    await page.getByTestId('phrase-origin-filter').selectOption('official')
    await expect(row).toHaveCount(0)
    // Cleanup.
    await page.getByTestId('phrase-origin-filter').selectOption('')
    await page.getByTestId('phrase-audience-filter').selectOption('')
    await row.getByTestId('phrase-delete').click()
    await page.getByTestId('phrase-delete-confirm').click()
    await expect(row).toHaveCount(0)
  } finally { await context.close() }
})

test('catalogs tab lists the official catalogs with counts and a keyboard-operable switch', async ({ browser }) => {
  const { page, context } = await openRole(browser, { viewport: { width: 1366, height: 900 } })
  try {
    await page.goto('/contenuti')
    await page.getByTestId('content-tab-catalogs').click()
    await expect(page.getByTestId('catalog-counts')).toBeVisible()
    await expect(page.getByTestId('catalog-row')).not.toHaveCount(0)
    const toggle = page.getByTestId('catalog-toggle').first()
    await toggle.focus()
    await expect(toggle).toBeFocused()
    if (shots) await page.screenshot({ path: join(shots, 'editor-catalogs-1366.png') })
  } finally { await context.close() }
})

test('chunked import of 20,000 solutions: progress, global preview, single confirm, verifiable outcome', async ({ browser }) => {
  test.setTimeout(120_000)
  const { page, context } = await openRole(browser, { viewport: { width: 1366, height: 900 } })
  try {
    const phrases = Array.from({ length: 20_000 }, (_, i) => ({ id: `zz-bulk-${String(i).padStart(5, '0')}`, text: `Frase di prova numero ${i} con parole varie`, tags: ['prova'], hints: [], enabled: true, notes: null }))
    const bundle = { format: 'scattafrase-content', version: 1, exportedAt: '2026-12-23T00:00:00.000Z', wheels: [], phrases: [{ language: 'zz', difficulty: 'bulk', phrases }] }
    await page.goto('/contenuti')
    await page.getByTestId('content-tab-transfer').click()
    await page.getByTestId('import-file').setInputFiles({ name: 'bulk.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bundle)) })
    await page.getByTestId('import-preview').click()
    await expect(page.getByTestId('import-report')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('import-count-new')).toHaveText(/20[.\s\u202f]?000/)
    if (shots) await page.screenshot({ path: join(shots, 'editor-import-preview-1366.png') })
    await page.getByTestId('import-commit').click()
    await page.getByTestId('import-confirm').click()
    await expect(page.getByTestId('import-result')).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('import-result')).toContainText(/Aggiunte 20[.\s\u202f]?000|Aggiunte 20000/)
    await expect(page.getByTestId('import-result-now')).toContainText('giocabili')
    // Undo through the backup taken before the import.
    await page.getByTestId('content-tab-backups').click()
    await page.getByTestId('backup-row').first().getByTestId('backup-restore').click()
    await page.getByTestId('backup-restore-confirm').click()
    await expect(page.getByTestId('content-feedback')).toContainText('ripristinato')
  } finally { await context.close() }
})

test('import can be cancelled before any change and a bad file is rejected whole', async ({ browser }) => {
  const { page, context } = await openRole(browser, PHONE)
  try {
    await page.goto('/contenuti')
    await page.getByTestId('content-tab-transfer').click()
    await page.getByTestId('import-file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"scattafrase-content","version":1,"phrases":"x"') })
    await page.getByTestId('import-preview').click()
    await expect(page.getByTestId('import-report').or(page.getByTestId('import-failed'))).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('import-commit')).toHaveCount(0)
    const discard = page.getByTestId('import-discard').or(page.getByTestId('import-abandon'))
    await discard.first().click()
    await expect(page.getByTestId('import-report')).toHaveCount(0)
  } finally { await context.close() }
})
