import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { createLobby, joinAs, localPath, openRole, type RolePage } from '../support/lobby'

/**
 * Responsive and i18n spot check (not the full cartesian product): for each viewport one lobby and one Classic round
 * are built, and the same pages are audited in the five interface languages. Every finding is a soft assertion
 * labelled "<viewport> <language> <page>", so one run lists all of them.
 *
 * Audit per page: no horizontal overflow, no console error or page error, no raw translation key, canonical fonts loaded,
 * the wordmark on one line, the language selector overlapping nothing.
 * E2E_SHOTS=<dir>: also writes the before/after screenshots of the three RC2 fixes (see the last test).
 */

const LANGUAGES = ['it', 'en', 'fr', 'de', 'es'] as const
const VIEWPORTS = [
  { name: '320', width: 320, height: 640, scale: 1 },
  { name: '390', width: 390, height: 844, scale: 1 },
  { name: '768', width: 768, height: 1024, scale: 1 },
  { name: '1366x768', width: 1366, height: 768, scale: 1 },
  { name: '1920x1080', width: 1920, height: 1080, scale: 1 },
  { name: '3840x2160', width: 3840, height: 2160, scale: 1 },
  { name: '195', width: 195, height: 640, scale: 1 },
  { name: '683x384 (200% zoom)', width: 683, height: 384, scale: 2 }
] as const

const { isMobile: _isMobile, ...PIXEL } = devices['Pixel 7']
const RAW_KEY = /\b(boardView|bonus|editor|errors|home|host|modes|player|setup)\.[a-zA-Z][\w.]*/

type Seen = { errors: string[] }

function watch(page: Page): Seen {
  const seen: Seen = { errors: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') seen.errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => seen.errors.push(`pageerror: ${error.message}`))
  return seen
}

async function setLanguage(page: Page, language: string): Promise<void> {
  const select = page.getByTestId('ui-locale').first()
  if ((await select.count()) === 0) return
  if ((await select.inputValue()) !== language) await select.selectOption(language)
  await expect(page.locator('html')).toHaveAttribute('lang', language)
}

async function audit(page: Page, seen: Seen, label: string): Promise<void> {
  const result = await page.evaluate(async (rawKey) => {
    await document.fonts.ready
    await Promise.all([document.fonts.load('700 1em Rajdhani'), document.fonts.load('400 1em Inter')])
    const width = document.documentElement.clientWidth
    const marks = [...document.querySelectorAll('.brand-wordmark')].filter((mark) => (mark as HTMLElement).offsetParent !== null)
    const select = document.querySelector('[data-testid="ui-locale"]') as HTMLElement | null
    const selectBox = select?.getBoundingClientRect()
    const overlaps: string[] = []
    if (select && selectBox && selectBox.width > 0) {
      for (const other of document.querySelectorAll('button, a, input, select, h1, h2, .brand-wordmark')) {
        if (other === select || other.contains(select) || select.contains(other)) continue
        const box = other.getBoundingClientRect()
        if (box.width === 0 || box.height === 0 || (other as HTMLElement).offsetParent === null) continue
        const x = Math.min(box.right, selectBox.right) - Math.max(box.left, selectBox.left)
        const y = Math.min(box.bottom, selectBox.bottom) - Math.max(box.top, selectBox.top)
        if (x > 2 && y > 2) overlaps.push(`${other.tagName}.${String((other as HTMLElement).className).slice(0, 30)} "${(other.textContent ?? '').trim().slice(0, 20)}"`)
      }
    }
    return {
      overflow: document.documentElement.scrollWidth - width,
      fonts: { rajdhani: document.fonts.check('700 1em Rajdhani'), inter: document.fonts.check('400 1em Inter') },
      rawKey: new RegExp(rawKey).exec(document.body.innerText)?.[0] ?? null,
      // Lines = distinct vertical positions of the text fragments (the gold and the light part are two boxes on one line).
      wordmarkLines: marks.map((mark) => new Set([...mark.querySelectorAll('span'), mark].flatMap((item) => [...item.getClientRects()].map((box) => Math.round(box.top / 4)))).size),
      wordmarkRight: marks.map((mark) => Math.round(mark.getBoundingClientRect().right)),
      width,
      overlaps
    }
  }, RAW_KEY.source)
  expect.soft(result.overflow, `${label}: horizontal overflow (scrollWidth - viewport)`).toBeLessThanOrEqual(0)
  expect.soft(result.fonts, `${label}: canonical fonts`).toEqual({ rajdhani: true, inter: true })
  expect.soft(result.rawKey, `${label}: raw translation key on screen`).toBeNull()
  expect.soft(result.wordmarkLines, `${label}: wordmark on one line`).toEqual(result.wordmarkLines.map(() => 1))
  for (const right of result.wordmarkRight) expect.soft(right, `${label}: wordmark inside the viewport`).toBeLessThanOrEqual(result.width)
  expect.soft(result.overlaps, `${label}: language selector overlaps`).toEqual([])
  expect.soft(seen.errors.splice(0), `${label}: console / page errors`).toEqual([])
}

async function role(browser: Browser, setup: (typeof VIEWPORTS)[number]): Promise<RolePage & { seen: Seen }> {
  const made = await openRole(browser, { ...PIXEL, viewport: { width: setup.width, height: setup.height }, deviceScaleFactor: setup.scale })
  return { ...made, seen: watch(made.page) }
}

for (const setup of VIEWPORTS) {
  test(`${setup.name}: five languages on home, join, editor, host, Board and Player`, async ({ browser }) => {
    test.setTimeout(240_000)
    const roles = [await role(browser, setup), await role(browser, setup), await role(browser, setup), await role(browser, setup)]
    const [host, board, player, other] = roles as [Awaited<ReturnType<typeof role>>, Awaited<ReturnType<typeof role>>, Awaited<ReturnType<typeof role>>, Awaited<ReturnType<typeof role>>]
    try {
      // Static pages.
      for (const language of LANGUAGES) {
        for (const path of ['/', '/join', '/contenuti']) {
          await other.page.goto(path)
          await setLanguage(other.page, language)
          await audit(other.page, other.seen, `${setup.name} ${language} ${path}`)
        }
      }

      // Lobby: Host, Board, Player.
      const lobby = await createLobby(host.page)
      await board.page.goto(localPath(lobby.boardUrl))
      await joinAs(player.page, localPath(lobby.joinUrl), 'Ada')
      for (const language of LANGUAGES) {
        for (const [name, page, seen] of [['host lobby', host.page, host.seen], ['board lobby', board.page, board.seen], ['player waiting', player.page, player.seen]] as const) {
          await setLanguage(page, language)
          await audit(page, seen, `${setup.name} ${language} ${name}`)
        }
      }

      // Round: Classic, the only phrase of the `proverbi` tag.
      await setLanguage(host.page, 'it')
      await host.page.getByTestId('setup-tag').selectOption('proverbi')
      await host.page.getByTestId('setup-start').click()
      await expect(host.page.getByTestId('host-round')).toBeVisible()
      await expect(player.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
      for (const language of LANGUAGES) {
        for (const [name, page, seen] of [['host round', host.page, host.seen], ['board round', board.page, board.seen], ['player turn', player.page, player.seen]] as const) {
          await setLanguage(page, language)
          await audit(page, seen, `${setup.name} ${language} ${name}`)
        }
      }
    } finally {
      for (const item of roles) await item.context.close()
    }
  })
}

// Registered only for evidence runs.
if (process.env.E2E_SHOTS) test('before/after screenshots of the three RC2 fixes (E2E_SHOTS=<dir>)', async ({ browser, browserName }) => {
  const dir = process.env.E2E_SHOTS as string
  mkdirSync(dir, { recursive: true })
  const narrow = VIEWPORTS[6]
  const home = await role(browser, narrow)
  const host = await role(browser, narrow)
  const wide = await openRole(browser, { viewport: { width: 1280, height: 720 } })
  const phone = await role(browser, VIEWPORTS[1])
  try {
    await home.page.goto('/')
    await home.page.screenshot({ path: join(dir, `wordmark-195-${browserName}.png`) })
    const lobby = await createLobby(host.page)
    await host.page.screenshot({ path: join(dir, `host-lobby-195-${browserName}.png`), fullPage: true })
    await joinAs(phone.page, localPath(lobby.joinUrl), 'Ada')
    await wide.page.goto(localPath(lobby.boardUrl))
    await host.page.setViewportSize({ width: 390, height: 844 })
    await host.page.getByTestId('setup-tag').selectOption('proverbi')
    await host.page.getByTestId('setup-start').click()
    await expect(phone.page.getByTestId('player-game')).toBeVisible()
    for (const language of ['it', 'en', 'fr', 'de']) {
      await setLanguage(phone.page, language)
      const label = phone.page.getByTestId('phrase-language').first()
      await expect(label).toBeVisible()
      test.info().annotations.push({ type: `phrase-language-${browserName}-${language}`, description: (await label.innerText()).trim() })
      if (language === 'it' || language === 'en') await phone.page.screenshot({ path: join(dir, `phrase-language-${language}-${browserName}.png`) })
    }
  } finally {
    for (const item of [home, host, phone, wide]) await item.context.close()
  }
})
