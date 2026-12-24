import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { createLobby, localPath, openRole } from '../support/lobby'

/**
 * D-05 / D-06: the ScattaFrase wordmark and the pages around it must never overflow horizontally on a
 * 195 px wide window (the narrowest the owner checks) nor at 200% browser zoom on a 1366x768 screen
 * (a 683x384 CSS viewport at device scale factor 2). The wordmark is a single unbreakable word, so it
 * must shrink instead of sticking out of the page.
 */

const VIEWPORTS = [
  { name: '195 px wide', viewport: { width: 195, height: 640 }, deviceScaleFactor: 1 },
  { name: '200% zoom (683x384)', viewport: { width: 683, height: 384 }, deviceScaleFactor: 2 }
] as const

/** Page and wordmark both stay inside the visible width. */
async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const result = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const marks = [...document.querySelectorAll('.brand-wordmark')].map((mark) => {
      const box = mark.getBoundingClientRect()
      return { right: Math.round(box.right * 10) / 10, left: Math.round(box.left * 10) / 10 }
    })
    // Diagnostics only: the elements that stick out, so a failure names its cause.
    const outside = [...document.querySelectorAll('body *')].flatMap((element) => {
      const box = element.getBoundingClientRect()
      if (box.width === 0 || box.right <= width + 0.5) return []
      const testid = element.getAttribute('data-testid')
      return [`${element.tagName.toLowerCase()}${testid ? `[${testid}]` : ''}.${String(element.getAttribute('class') ?? '').split(/\s+/).slice(0, 4).join('.')} right=${Math.round(box.right * 10) / 10} "${(element.textContent ?? '').trim().slice(0, 30)}"`]
    })
    return { width, scroll: document.documentElement.scrollWidth, marks, outside: outside.slice(0, 8) }
  })
  expect(result.scroll, `${label}: page scrollWidth ${result.scroll} vs viewport ${result.width}; outside: ${result.outside.join(' | ') || 'none'}`).toBeLessThanOrEqual(result.width)
  for (const mark of result.marks) {
    expect(mark.left, `${label}: wordmark left edge`).toBeGreaterThanOrEqual(0)
    expect(mark.right, `${label}: wordmark right edge ${mark.right} vs viewport ${result.width}`).toBeLessThanOrEqual(result.width)
  }
}

async function role(browser: Browser, setup: (typeof VIEWPORTS)[number]) {
  // Mobile-less context: Firefox cannot emulate isMobile, and the width is what matters here.
  const { isMobile: _isMobile, ...phone } = devices['Pixel 7']
  return openRole(browser, { ...phone, viewport: setup.viewport, deviceScaleFactor: setup.deviceScaleFactor })
}

for (const setup of VIEWPORTS) {
  test(`wordmark and pages do not overflow horizontally at ${setup.name}: home and Board lobby`, async ({ browser }) => {
    const home = await role(browser, setup)
    const host = await role(browser, setup)
    const board = await role(browser, setup)
    try {
      await home.page.goto('/')
      await expect(home.page.locator('.brand-wordmark').first()).toBeVisible()
      await expectNoHorizontalOverflow(home.page, `home at ${setup.name}`)
      const lobby = await createLobby(host.page)
      await board.page.goto(localPath(lobby.boardUrl))
      await expect(board.page.locator('.brand-wordmark').first()).toBeVisible()
      await expectNoHorizontalOverflow(board.page, `board lobby at ${setup.name}`)
    } finally {
      for (const item of [home, host, board]) await item.context.close()
    }
  })

  // Host lobby: code, QR and links. (It shows no wordmark: the page itself must still fit.)
  test(`Host lobby does not overflow horizontally at ${setup.name}`, async ({ browser }) => {
    const host = await role(browser, setup)
    try {
      await createLobby(host.page)
      await expectNoHorizontalOverflow(host.page, `host lobby at ${setup.name}`)
    } finally {
      await host.context.close()
    }
  })
}
