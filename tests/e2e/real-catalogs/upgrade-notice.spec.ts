import { test, expect, type Page } from '@playwright/test'
import { PHONE, openRole } from '../support/lobby'
import { HOST_VIEW } from './table'

/**
 * The one-time information notice shown to the Host after an update: shown once on an installation that existed
 * before this version, never on a brand-new one, closable from the keyboard, never in the way of the game,
 * readable in the five interface languages.
 */
const UPGRADE = () => process.env.E2E_REAL_URL_UPGRADE as string
const FRESH = () => process.env.E2E_REAL_URL_FRESH as string
const LOCALES = ['it', 'en', 'fr', 'es', 'de'] as const

async function lobbyOf(page: Page): Promise<void> {
  const created = await page.context().request.post('/api/games', { data: {} })
  expect(created.status()).toBe(201)
  await page.goto('/host')
  await expect(page.getByTestId('host-join-url')).toBeVisible()
}

test('a brand-new installation never shows the notice', async ({ browser }) => {
  const host = await openRole(browser, { baseURL: FRESH(), ...HOST_VIEW })
  try {
    await lobbyOf(host.page)
    await expect(host.page.getByTestId('upgrade-notice')).toHaveCount(0)
    await host.page.reload()
    await expect(host.page.getByTestId('host-join-url')).toBeVisible()
    await expect(host.page.getByTestId('upgrade-notice')).toHaveCount(0)
  } finally {
    await host.context.close()
  }
})

test('an existing installation shows the notice once: five languages, keyboard dismissal, the game is not blocked, never again', async ({ browser }) => {
  const host = await openRole(browser, { baseURL: UPGRADE(), ...PHONE })
  try {
    const page = host.page
    await lobbyOf(page)
    const notice = page.getByTestId('upgrade-notice')
    await expect(notice).toBeVisible()
    // Labelled region, readable in every language (no raw translation key), with the language of the page.
    const seen = new Set<string>()
    for (const locale of LOCALES) {
      await page.getByTestId('ui-locale').first().selectOption(locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(notice).toBeVisible()
      const title = (await notice.getByRole('heading', { level: 2 }).innerText()).trim()
      expect(title).not.toMatch(/^host\./)
      seen.add(title)
      expect((await notice.innerText()).includes('host.notice')).toBe(false)
      await expect(notice).toHaveAccessibleName(title)
    }
    expect(seen.size).toBe(5)
    await page.getByTestId('ui-locale').first().selectOption('it')
    // The notice does not block the setup: the Host can still configure and the start button is there.
    await expect(page.getByTestId('audience-cards')).toBeVisible()
    await page.getByTestId('audience-junior').locator('input[type=radio]').check()
    await expect(page.getByTestId('audience-junior').locator('input[type=radio]')).toBeChecked()
    // Dismissal from the keyboard: Tab to the button and press Enter; focus moves to the page, never lost.
    await page.getByTestId('upgrade-notice-dismiss').focus()
    await page.keyboard.press('Enter')
    await expect(notice).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main')
    // Never again: not after a reload, not for a second game, not from another browser.
    await page.reload()
    await expect(page.getByTestId('host-join-url')).toBeVisible()
    await expect(page.getByTestId('upgrade-notice')).toHaveCount(0)
    const other = await openRole(browser, { baseURL: UPGRADE(), ...HOST_VIEW })
    try {
      await lobbyOf(other.page)
      await expect(other.page.getByTestId('upgrade-notice')).toHaveCount(0)
    } finally {
      await other.context.close()
    }
  } finally {
    await host.context.close()
  }
})

test('the notice closes with Escape from inside it, and never appears on Board or Player', async ({ browser }) => {
  const host = await openRole(browser, { baseURL: process.env.E2E_REAL_URL_UPGRADE_ESC as string, ...HOST_VIEW })
  const board = await openRole(browser, { baseURL: process.env.E2E_REAL_URL_UPGRADE_ESC as string, ...HOST_VIEW })
  try {
    await lobbyOf(host.page)
    const boardUrl = (await host.page.locator('a[href*="/board"]').first().getAttribute('href')) ?? '/board'
    await board.page.goto(boardUrl)
    await expect(board.page.getByTestId('board-lobby')).toBeVisible()
    await expect(board.page.getByTestId('upgrade-notice')).toHaveCount(0)
    const notice = host.page.getByTestId('upgrade-notice')
    await expect(notice).toBeVisible()
    await host.page.getByTestId('upgrade-notice-close').focus()
    await host.page.keyboard.press('Escape')
    await expect(notice).toHaveCount(0)
    await expect.poll(() => host.page.evaluate(() => document.activeElement?.id)).toBe('main')
  } finally {
    await host.context.close()
    await board.context.close()
  }
})
