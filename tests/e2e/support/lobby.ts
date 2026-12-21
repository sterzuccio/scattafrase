import { devices, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'

/** Shared helpers for the multi-context lobby flows (one browser context per role/device). */

// Firefox has no mobile emulation (isMobile/page.setViewportSize on a mobile context are unsupported):
// there the phone is the same viewport and user agent without isMobile (tests/e2e/browsers.config.ts sets E2E_ENGINE).
const { isMobile: _isMobile, ...PHONE_WITHOUT_MOBILE } = devices['Pixel 7']
export const PHONE = process.env.E2E_ENGINE === 'firefox' ? PHONE_WITHOUT_MOBILE : devices['Pixel 7']
/** A phone context created directly at the given viewport (never resized afterwards: Firefox cannot resize a mobile context). */
export const phoneAt = (width: number, height: number) => ({ ...PHONE, viewport: { width, height } })
export const TV = { viewport: { width: 1920, height: 1080 } }

export type RolePage = { context: BrowserContext; page: Page }

/** Collects every request leaving the app origin, across all contexts of a test. */
export class ExternalRequestMonitor {
  readonly external: string[] = []
  constructor(private readonly baseURL: string) {}
  watch(context: BrowserContext): void {
    context.on('request', (request) => {
      const url = request.url()
      if (!url.startsWith(this.baseURL) && !url.startsWith('data:') && !url.startsWith('blob:')) this.external.push(url)
    })
  }
}

export async function openRole(browser: Browser, options: Parameters<Browser['newContext']>[0], monitor?: ExternalRequestMonitor): Promise<RolePage> {
  const context = await browser.newContext(options)
  monitor?.watch(context)
  return { context, page: await context.newPage() }
}

/** Host creates a game; returns the code and the join URL shown to the Host. */
export async function createLobby(host: Page): Promise<{ code: string; joinUrl: string; boardUrl: string }> {
  await host.goto('/host')
  await host.getByRole('button', { name: 'CREA PARTITA' }).click()
  const codeLabel = await host.getByTestId('lobby-code').getAttribute('aria-label')
  const code = (codeLabel ?? '').replace('Codice partita', '').replace(/\s/g, '')
  expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/)
  const joinUrl = (await host.getByTestId('host-join-url').textContent())?.trim() ?? ''
  const boardUrl = (await host.getByRole('link', { name: 'Apri il Board' }).getAttribute('href')) ?? ''
  return { code, joinUrl, boardUrl }
}

/** Path + query of an absolute URL, so tests reach it through the test server origin. */
export function localPath(url: string): string {
  const parsed = new URL(url)
  return `${parsed.pathname}${parsed.search}`
}

export async function joinAs(page: Page, joinPath: string, username: string): Promise<void> {
  await page.goto(joinPath)
  const name = page.getByLabel(/^(Il tuo nome|Your name)$/)
  await expect(name).toBeVisible()
  await name.fill(username)
  await page.getByRole('button', { name: /^(ENTRA|JOIN)$/ }).click()
  await expect(page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
}

export function hostRow(host: Page, username: string) {
  return host.getByTestId('host-player').filter({ has: host.getByTestId('host-player-name').getByText(username, { exact: true }) })
}

export function boardRow(board: Page, username: string) {
  return board.getByTestId('board-player').filter({ hasText: username })
}
