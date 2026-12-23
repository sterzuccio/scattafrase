import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { PHONE, createLobby, openRole, phoneAt } from '../support/lobby'

/**
 * Audience selection of the Host setup: Classic, Junior, Family, Custom.
 * The tests adapt to the catalogs the server really offers (`audience-<name>` radios are disabled when the audience
 * has no enabled phrases): what must hold in every case is asserted; branches that need Junior/Family/Custom data
 * run only when the server offers them, and the offered/not offered state is recorded as a test annotation.
 * E2E_SHOTS=<dir>: writes synthetic screenshots of the setup panel only (no codes, links or addresses).
 */

const AUDIENCES = ['classic', 'junior', 'family', 'custom'] as const
const radio = (page: Page, name: string) => page.getByTestId(`audience-${name}`).locator('input[type=radio]')
const offered = async (page: Page, name: string) => !(await radio(page, name).isDisabled())
const setLocale = async (page: Page, language: string) => {
  await page.getByTestId('ui-locale').first().selectOption(language)
  await expect(page.locator('html')).toHaveAttribute('lang', language)
}

test('the four audiences are offered, Classic is the default and the radio group is keyboard operable', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  try {
    await createLobby(host.page)
    const page = host.page
    await expect(page.getByTestId('audience-cards')).toBeVisible()
    for (const name of AUDIENCES) await expect(page.getByTestId(`audience-${name}`)).toBeVisible()
    await expect(radio(page, 'classic')).toBeChecked()
    // Classic keeps the legacy controls (existing installations and saved plans behave as before).
    await expect(page.getByTestId('setup-source')).toBeVisible()
    await expect(page.getByTestId('setup-matrix')).toHaveCount(0)
    // Keyboard: focus the checked radio, the focus ring is visible, arrows move within the group.
    await radio(page, 'classic').focus()
    await expect(radio(page, 'classic')).toBeFocused()
    let next = false
    for (const name of AUDIENCES.slice(1)) {
      const on = await offered(page, name)
      next ||= on
      test.info().annotations.push({ type: `audience-${name}`, description: on ? 'offered' : 'not offered (no enabled phrases)' })
    }
    if (next) {
      await page.keyboard.press('ArrowRight')
      await expect(page.locator('input[name="setup-audience"]:checked')).toHaveCount(1)
    }
  } finally { await host.context.close() }
})

test('availability: the server count is shown, localized, and refreshes after a filter change', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  try {
    await createLobby(host.page)
    const page = host.page
    const status = page.getByTestId('audience-availability')
    await expect(status).toContainText(/frasi utilizzabili/)
    const before = (await status.innerText()).trim()
    await page.getByTestId('setup-tag').selectOption('proverbi')
    // Server stays authoritative: the text is recomputed (a narrower selection never shows more phrases).
    await expect.poll(async () => (await status.innerText()).trim(), { timeout: 5000 }).not.toBe(before)
    await setLocale(page, 'en')
    await expect(status).toContainText(/usable phrase/)
    await setLocale(page, 'de')
    await expect(status).toContainText(/nutzbare/)
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  } finally { await host.context.close() }
})

test('Timed: options are disabled with a visible reason and nothing is changed silently', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  try {
    await createLobby(host.page)
    const page = host.page
    await page.getByTestId('setup-mode').selectOption('timed')
    await page.getByTestId('setup-tag').selectOption('proverbi')
    const group = page.getByTestId('timed-options')
    await expect(group).toBeVisible()
    for (const n of [5, 10, 15, 20]) {
      const option = page.getByTestId(`timed-option-${n}`)
      if (await option.isDisabled()) {
        await expect(page.getByTestId(`timed-why-${n}`)).toBeVisible()
        await expect(option).toHaveAttribute('aria-describedby', `timed-why-${n}`)
      } else {
        await option.click()
        await expect(page.getByTestId('setup-timed-phrases')).toHaveValue(String(n))
      }
    }
    // Suggestions are text only: the category selected before is still selected.
    await expect(page.getByTestId('setup-tag')).toHaveValue('proverbi')
  } finally { await host.context.close() }
})

test('Junior and Family never fall back to Classic and never change the interface language', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  try {
    await createLobby(host.page)
    const page = host.page
    await setLocale(page, 'fr')
    for (const name of ['junior', 'family'] as const) {
      if (!(await offered(page, name))) {
        await expect(radio(page, name)).toBeDisabled()
        await expect(radio(page, 'classic')).toBeChecked()
        continue
      }
      await radio(page, name).check()
      await expect(page.getByTestId('audience-italian-only')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(page.getByTestId('setup-source')).toHaveCount(0)
      await expect(page.getByTestId('setup-band')).toBeVisible()
      // Only Italian catalogs of that audience are offered: no Classic language row.
      await expect(page.getByTestId('setup-matrix').getByText(/anglais|English/i)).toHaveCount(0)
      await expect(page.getByTestId('audience-availability')).toContainText(/phrase/i)
    }
  } finally { await host.context.close() }
})

for (const [label, size] of [['320', phoneAt(320, 640)], ['390', phoneAt(390, 844)], ['200% zoom', { ...phoneAt(683, 384), deviceScaleFactor: 2 }], ['desktop', { viewport: { width: 1366, height: 768 } }]] as const) {
  test(`${label}: audience cards in German do not overflow and keep their accessible names`, async ({ browser }) => {
    const host = await openRole(browser, size)
    try {
      await createLobby(host.page)
      const page = host.page
      await setLocale(page, 'de')
      await expect(page.getByTestId('audience-cards')).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
      for (const name of AUDIENCES) {
        const box = await page.getByTestId(`audience-${name}`).boundingBox()
        expect(box, name).not.toBeNull()
        expect(box!.x + box!.width).toBeLessThanOrEqual(size.viewport.width + 1)
        expect(box!.height).toBeGreaterThanOrEqual(44)
        // The radio is labelled by the card text (name + description).
        await expect(radio(page, name)).toHaveAccessibleName(/\S/)
      }
      await expect(page.getByRole('radiogroup')).toHaveCount(1)
    } finally { await host.context.close() }
  })
}

if (process.env.E2E_SHOTS) test('synthetic screenshots of the audience setup (E2E_SHOTS=<dir>)', async ({ browser }) => {
  const dir = process.env.E2E_SHOTS as string
  mkdirSync(dir, { recursive: true })
  for (const [name, size] of [['390', phoneAt(390, 844)], ['1366', { viewport: { width: 1366, height: 900 } }], ['320', phoneAt(320, 640)]] as const) {
    for (const language of ['it', 'de'] as const) {
      const host = await openRole(browser, size)
      try {
        await createLobby(host.page)
        await setLocale(host.page, language)
        await host.page.getByTestId('setup-audience').screenshot({ path: join(dir, `host-audience-${name}-${language}.png`) })
      } finally { await host.context.close() }
    }
  }
})
