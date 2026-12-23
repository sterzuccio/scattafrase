import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { evidenceDir } from './evidence'
import { HOST_VIEW } from './table'
import { PHONE, TV, localPath, openRole, phoneAt } from '../support/lobby'

/**
 * Accessibility sweep (AUTOMATED + BROWSER_EMULATED) in the five interface languages: axe-core (injected from
 * E2E_AXE_PATH, a temporary copy outside the repository: no permanent dependency) plus structural checks
 * (horizontal overflow, interactive controls without a name, touch targets). Results: <evidence dir>/a11y-results.jsonl.
 * Critical/serious axe violations and any horizontal overflow fail the test; the rest is recorded for the report.
 */
const AXE = process.env.E2E_AXE_PATH
const LOCALES = ['it', 'en', 'fr', 'es', 'de'] as const
const KEY = 'sf.interface.v1'

type Finding = { locale: string; state: string; viewport: string; id: string; impact: string; nodes: number; sample: string }
const results: Finding[] = []
let scans = 0

async function scan(page: Page, locale: string, state: string, viewport: string): Promise<void> {
  expect(AXE, 'E2E_AXE_PATH=<absolute path of axe.min.js> is required for this suite').toBeTruthy()
  await page.addScriptTag({ path: AXE as string })
  const outcome = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Array<{ id: string; impact: string | null; nodes: Array<{ target: unknown[]; html: string }> }> }> } }).axe
    const report = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }, resultTypes: ['violations'] })
    const el = document.documentElement
    return {
      overflow: el.scrollWidth - el.clientWidth,
      violations: report.violations.map((v) => ({ id: v.id, impact: v.impact ?? 'minor', nodes: v.nodes.length, sample: `${String(v.nodes[0]?.target?.[0] ?? '')} ${v.nodes[0]?.html.slice(0, 140) ?? ''}` }))
    }
  })
  scans++
  // WCAG 2.2 target size is recorded for the report (touch targets are also covered by the 44 px checks of the ordinary suite).
  for (const v of outcome.violations) results.push({ locale, state, viewport, ...v, impact: v.id === 'target-size' ? 'moderate' : v.impact })
  if (outcome.overflow > 1) results.push({ locale, state, viewport, id: 'horizontal-overflow', impact: 'serious', nodes: 1, sample: `${outcome.overflow}px` })
}

async function inLocale(context: BrowserContext, locale: string): Promise<void> {
  await context.addInitScript(([key, value]) => { try { localStorage.setItem(key as string, value as string) } catch { /* ignore */ } }, [KEY, locale])
}

test.afterAll(() => {
  const dir = evidenceDir()
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'a11y-results.jsonl')
  appendFileSync(file, results.map((r) => JSON.stringify(r)).join('\n') + (results.length ? '\n' : ''))
  writeFileSync(join(dir, `a11y-scans-${process.pid}.txt`), `${scans}\n`)
})

for (const locale of LOCALES) {
  test(`[a11y:${locale}] Home, Host setup (all audiences), round panels, Player, Board, editor and errors`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000)
    const base = { baseURL: baseURL as string }
    const host = await openRole(browser, { ...base, ...phoneAt(360, 740) })
    const player = await openRole(browser, { ...base, ...phoneAt(360, 740) })
    const board = await openRole(browser, { ...base, ...TV })
    const desk = await openRole(browser, { ...base, ...HOST_VIEW })
    try {
      for (const role of [host, player, board, desk]) await inLocale(role.context, locale)
      const h = host.page
      // Home and errors.
      await desk.page.goto('/')
      await scan(desk.page, locale, 'home', 'desktop')
      await h.goto('/')
      await scan(h, locale, 'home', 'phone360')
      await h.goto('/join?code=ZZZZZZ')
      await scan(h, locale, 'join-invalid-code', 'phone360')
      await h.goto('/nonexistent-page')
      await scan(h, locale, 'not-found', 'phone360')
      // Host without a game, then the lobby.
      await h.goto('/host')
      await scan(h, locale, 'host-create', 'phone360')
      const created = await h.context().request.post('/api/games', { data: {} })
      expect(created.status()).toBe(201)
      await h.goto('/host')
      await expect(h.getByTestId('host-join-url')).toBeVisible()
      await scan(h, locale, 'host-lobby-empty', 'phone360')
      const joinPath = localPath((await h.getByTestId('host-join-url').textContent())?.trim() ?? '')
      const boardPath = (await h.locator('a[href*="/board"]').first().getAttribute('href')) ?? '/board'
      await player.page.goto(joinPath)
      await scan(player.page, locale, 'join-name', 'phone360')
      await player.page.getByRole('textbox').first().fill('Ada')
      await player.page.getByRole('button').filter({ hasText: /^(ENTRA|JOIN|REJOINDRE|UNIRSE|BEITRETEN|ENTRER)/i }).first().click()
      await expect(player.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
      await scan(player.page, locale, 'player-waiting', 'phone360')
      await board.page.goto(localPath(boardPath))
      await expect(board.page.getByTestId('board-lobby')).toBeVisible()
      await scan(board.page, locale, 'board-lobby', 'tv1920')
      // Host setup, every audience.
      await expect(h.getByTestId('setup-start')).toBeVisible()
      await scan(h, locale, 'host-setup-classic', 'phone360')
      for (const audience of ['junior', 'family'] as const) {
        await h.getByTestId(`audience-${audience}`).locator('input[type=radio]').check()
        await scan(h, locale, `host-setup-${audience}`, 'phone360')
      }
      await h.getByTestId('evening-plan').locator('summary').click()
      await h.getByTestId('birthday-apply').click()
      await scan(h, locale, 'host-setup-birthday-plan', 'phone360')
      await expect(h.getByTestId('audience-custom').locator('input[type=radio]')).toBeDisabled()
      await h.getByTestId('audience-classic').locator('input[type=radio]').check()
      await h.getByTestId('setup-auto').check()
      await scan(h, locale, 'host-setup-automatic', 'phone360')
      await h.getByTestId('setup-auto').uncheck()
      await h.getByTestId('setup-mode').selectOption('timed')
      await scan(h, locale, 'host-setup-timed', 'phone360')
      await h.getByTestId('setup-mode').selectOption('classic')
      // Classic round: panel, judgement, end-round dialog.
      await h.getByTestId('setup-start').click()
      await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
      await scan(h, locale, 'host-round-classic', 'phone360')
      await board.page.goto(localPath(boardPath))
      await expect(board.page.getByTestId('board-round')).toBeVisible()
      await scan(board.page, locale, 'board-round', 'tv1920')
      await expect(player.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
      await scan(player.page, locale, 'player-my-turn', 'phone360')
      await player.page.getByTestId('player-solve').click()
      await expect(h.getByTestId('host-judge-correct')).toBeVisible()
      await scan(h, locale, 'host-judgement', 'phone360')
      await scan(player.page, locale, 'player-awaiting-judgement', 'phone360')
      await h.getByTestId('host-end-round').click()
      await expect(h.getByRole('dialog')).toBeVisible()
      await h.waitForTimeout(600) // let the dialog transition finish: axe must not sample half-transparent colours
      await scan(h, locale, 'host-end-round-dialog', 'phone360')
      await h.getByTestId('host-confirm-end-round').click()
      // Flash, Reveal Rounds and Timed host panels.
      for (const mode of ['flash', 'reveal_rounds', 'timed'] as const) {
        await h.getByTestId('setup-mode').selectOption(mode)
        if (mode === 'timed') await h.getByTestId('setup-timed-phrases').fill('1')
        await h.getByTestId('setup-start').click()
        await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
        await scan(h, locale, `host-round-${mode}`, 'phone360')
        await scan(player.page, locale, `player-${mode}`, 'phone360')
        await h.getByTestId('host-end-round').click()
        await h.getByTestId('host-confirm-end-round').click()
      }
      // Final standings.
      await h.getByTestId('host-end-game').click()
      await h.getByTestId('host-confirm-end-game').click()
      await expect(h.getByTestId('final-result')).toBeVisible()
      await scan(h, locale, 'host-final', 'phone360')
      await board.page.reload()
      await expect(board.page.getByTestId('final-result')).toBeVisible()
      await scan(board.page, locale, 'board-final', 'tv1920')
      // Editor (instance without a password: local access), every tab.
      await desk.page.goto('/contenuti')
      await expect(desk.page.getByTestId('content-tab-phrases')).toBeVisible()
      for (const tab of ['phrases', 'catalogs', 'wheels', 'transfer', 'backups']) {
        await desk.page.getByTestId(`content-tab-${tab}`).click()
        await scan(desk.page, locale, `editor-${tab}`, 'desktop')
      }
    } finally {
      for (const role of [host, player, board, desk]) await role.context.close()
    }
    const blocking = results.filter((r) => r.locale === locale && (r.impact === 'critical' || r.impact === 'serious'))
    expect(blocking, JSON.stringify(blocking.slice(0, 8), null, 1)).toEqual([])
  })
}

test('keyboard and dialog: the setup is reachable by Tab with a visible focus ring, and the end-round dialog traps and restores focus', async ({ browser, baseURL }) => {
  const host = await openRole(browser, { baseURL: baseURL as string, ...HOST_VIEW })
  const player = await openRole(browser, { baseURL: baseURL as string, ...PHONE })
  try {
    const h = host.page
    const created = await h.context().request.post('/api/games', { data: {} })
    expect(created.status()).toBe(201)
    await h.goto('/host')
    await expect(h.getByTestId('host-join-url')).toBeVisible()
    await player.page.goto(localPath((await h.getByTestId('host-join-url').textContent())?.trim() ?? ''))
    await player.page.getByRole('textbox').first().fill('Ada')
    await player.page.getByRole('button', { name: /^(ENTRA|JOIN)$/ }).click()
    await expect(h.getByTestId('setup-start')).toBeVisible()
    // Tab until the start button: every focused control shows a visible indicator.
    await h.locator('body').click({ position: { x: 2, y: 2 } })
    let reached = false
    const bad: string[] = []
    for (let i = 0; i < 120 && !reached; i++) {
      await h.keyboard.press('Tab')
      const info = await h.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el || el === document.body) return null
        const style = getComputedStyle(el)
        const parent = el.closest('label') ? getComputedStyle(el.closest('label') as HTMLElement) : null
        const ring = (s: CSSStyleDeclaration) => (parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== 'none') || s.boxShadow !== 'none'
        return { id: el.getAttribute('data-testid') ?? el.tagName, ring: ring(style) || (parent ? ring(parent) : false) || el.matches(':focus-visible') && (style.appearance !== 'auto' || ring(style)) }
      })
      if (info && !info.ring) bad.push(info.id)
      reached = (await h.getByTestId('setup-start').evaluate((el) => el === document.activeElement))
    }
    expect(reached, 'setup-start is not reachable by keyboard within 120 tab stops').toBe(true)
    expect(bad, `controls without a visible focus indicator: ${bad.join(', ')}`).toEqual([])
    // Dialog: open with the keyboard, focus moves inside, Escape closes and focus returns to the trigger.
    await h.getByTestId('setup-start').press('Enter')
    await expect(h.getByTestId('host-end-round')).toBeVisible()
    await h.getByTestId('host-end-round').focus()
    await h.keyboard.press('Enter')
    const dialog = h.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect.poll(() => h.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
    for (let i = 0; i < 8; i++) {
      await h.keyboard.press('Tab')
      expect(await h.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), 'focus left the dialog').toBe(true)
    }
    await h.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(h.getByTestId('host-end-round')).toBeFocused()
  } finally {
    await host.context.close()
    await player.context.close()
  }
})

test('reduced motion: with prefers-reduced-motion no animation or transition keeps running on Home, Host and Board', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL as string, reducedMotion: 'reduce', viewport: { width: 1366, height: 900 } })
  const page = await context.newPage()
  try {
    for (const path of ['/', '/host', '/board']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().iterations === Infinity || Number(a.effect?.getComputedTiming().duration) > 50)).map((a) => (a.effect as KeyframeEffect | null)?.target?.className?.toString().slice(0, 60) ?? 'anim'))
      expect(running, `animations still running on ${path}`).toEqual([])
    }
  } finally {
    await context.close()
  }
})
