import { test, expect, devices, type Page } from '@playwright/test'
import { createLobby, joinAs, localPath, openRole } from '../support/lobby'

/**
 * Viewport matrix: the pages a person meets (Home, Host lobby and setup, Join, Board lobby) must fit the visible width
 * and keep their main controls reachable at every common size: small and large phones, tablet, laptop, Full HD,
 * a TV-sized window and a 1366x768 screen at 200% browser zoom (a 683x384 viewport at device scale 2).
 */
const VIEWPORTS = [
  { name: '320x640 small phone', viewport: { width: 320, height: 640 }, scale: 1 },
  { name: '360x740 phone', viewport: { width: 360, height: 740 }, scale: 1 },
  { name: '390x844 large phone', viewport: { width: 390, height: 844 }, scale: 1 },
  { name: '768x1024 tablet', viewport: { width: 768, height: 1024 }, scale: 1 },
  { name: '1366x768 laptop', viewport: { width: 1366, height: 768 }, scale: 1 },
  { name: '1920x1080 Full HD', viewport: { width: 1920, height: 1080 }, scale: 1 },
  { name: '1280x720 TV', viewport: { width: 1280, height: 720 }, scale: 1 },
  { name: '683x384 at 200% zoom', viewport: { width: 683, height: 384 }, scale: 2 }
] as const

const { isMobile: _isMobile, ...PHONE_BASE } = devices['Pixel 7']

async function fits(page: Page, label: string): Promise<void> {
  const result = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }))
  expect(result.scroll, `${label}: scrollWidth ${result.scroll} vs viewport ${result.width}`).toBeLessThanOrEqual(result.width + 1)
}

for (const setup of VIEWPORTS) {
  test(`pages fit and stay operable at ${setup.name}`, async ({ browser }) => {
    const options = { ...PHONE_BASE, viewport: setup.viewport, deviceScaleFactor: setup.scale }
    const home = await openRole(browser, options)
    const host = await openRole(browser, options)
    const player = await openRole(browser, options)
    const board = await openRole(browser, options)
    try {
      await home.page.goto('/')
      await expect(home.page.locator('.brand-wordmark').first()).toBeVisible()
      await fits(home.page, `home at ${setup.name}`)

      const lobby = await createLobby(host.page)
      await fits(host.page, `host lobby at ${setup.name}`)
      await joinAs(player.page, localPath(lobby.joinUrl), 'Ada')
      await fits(player.page, `player waiting at ${setup.name}`)
      await board.page.goto(localPath(lobby.boardUrl))
      await expect(board.page.getByTestId('board-lobby')).toBeVisible()
      await fits(board.page, `board lobby at ${setup.name}`)

      // Setup: every audience card fits, the start button can be reached and fits the width.
      await expect(host.page.getByTestId('setup-start')).toBeVisible()
      for (const audience of ['classic', 'junior', 'family'] as const) {
        const radio = host.page.getByTestId(`audience-${audience}`).locator('input[type=radio]')
        if (await radio.isEnabled()) await radio.check()
        await fits(host.page, `host setup (${audience}) at ${setup.name}`)
      }
      await host.page.getByTestId('setup-start').scrollIntoViewIfNeeded()
      const box = await host.page.getByTestId('setup-start').boundingBox()
      expect(box, 'start button box').not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(-1)
      expect(box!.x + box!.width).toBeLessThanOrEqual(setup.viewport.width + 1)
      expect(box!.height).toBeGreaterThanOrEqual(40)
    } finally {
      for (const item of [home, host, player, board]) await item.context.close()
    }
  })
}
