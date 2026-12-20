import { test, expect } from '@playwright/test'

const pages = ['/', '/board', '/host', '/join']

test('design tokens drive the page theme', async ({ page }) => {
  await page.goto('/')
  const theme = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement)
    const body = getComputedStyle(document.body)
    return {
      // The CSS minifier may lowercase hex values; compare case-insensitively.
      tokenBackground: root.getPropertyValue('--sf-color-background').trim().toUpperCase(),
      tokenGold: root.getPropertyValue('--sf-color-gold').trim().toUpperCase(),
      bodyBackground: body.backgroundColor,
      bodyColor: body.color,
      bodyFont: body.fontFamily,
      dark: document.documentElement.classList.contains('dark')
    }
  })
  expect(theme).toEqual({
    tokenBackground: '#080B16',
    tokenGold: '#F5C451',
    bodyBackground: 'rgb(8, 11, 22)',
    bodyColor: 'rgb(247, 248, 252)',
    bodyFont: expect.stringMatching(/^Inter/),
    dark: true
  })
})

test('canonical fonts load from the app origin', async ({ page, baseURL }) => {
  const fontRequests: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'font') fontRequests.push(request.url())
  })
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  const loaded = await page.evaluate(async () => {
    await Promise.all([document.fonts.load('700 1em Rajdhani'), document.fonts.load('400 1em Inter')])
    return { rajdhani: document.fonts.check('700 1em Rajdhani'), inter: document.fonts.check('400 1em Inter') }
  })
  expect(loaded).toEqual({ rajdhani: true, inter: true })
  expect(fontRequests.length).toBeGreaterThan(0)
  for (const url of fontRequests) expect(url.startsWith(baseURL as string)).toBe(true)
})

test('pages make no request outside the app origin (offline-first)', async ({ page, baseURL }) => {
  const external: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(baseURL as string) && !url.startsWith('data:')) external.push(url)
  })
  for (const path of pages) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
  }
  expect(external).toEqual([])
})

test('keyboard focus is visible on interactive controls', async ({ page }) => {
  await page.goto('/')
  const link = page.getByRole('link', { name: 'Board' })
  await link.focus()
  const outline = await link.evaluate((element) => {
    const style = getComputedStyle(element)
    return { width: Number.parseFloat(style.outlineWidth), style: style.outlineStyle }
  })
  expect(outline.style).not.toBe('none')
  expect(outline.width).toBeGreaterThanOrEqual(2)
})

test('role links meet the 44px touch target baseline', async ({ page }) => {
  await page.goto('/')
  for (const name of ['Board', 'Host', 'Join']) {
    const box = await page.getByRole('link', { name }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
  }
})

test('reduced motion preference disables transitions', async ({ page }) => {
  const durations = async () =>
    (await page.getByRole('link', { name: 'Board' }).evaluate((element) => getComputedStyle(element).transitionDuration))
      .split(',')
      .map((value) => Number.parseFloat(value))

  // Control: without the preference the control does animate.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  expect(Math.max(...(await durations()))).toBeGreaterThan(0.01)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  expect(Math.max(...(await durations()))).toBeLessThanOrEqual(0.001)
})

test('unknown pages show a generic 404 without technical details', async ({ page }) => {
  const response = await page.goto('/does-not-exist')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Pagina non trovata' })).toBeVisible()
  const html = await page.content()
  expect(html).not.toMatch(/node_modules|at [A-Za-z]+ \(|\.output\//)
})
