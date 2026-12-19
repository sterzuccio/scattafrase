import { test, expect } from '@playwright/test'

test('home exposes primary roles', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Caccia alla Frase' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Board' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Host' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Join' })).toBeVisible()
})

// Replaced the early placeholders with the real lobby views.
const roles = [
  { link: 'Board', path: '/board', heading: 'Board' },
  { link: 'Host', path: '/host', heading: 'Host' },
  { link: 'Join', path: '/join', heading: 'Entra nella partita' }
]

for (const role of roles) {
  test(`${role.link} view opens from the home page`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: role.link }).click()
    await expect(page).toHaveURL(new RegExp(`${role.path}$`))
    await expect(page.getByRole('main')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: role.heading })).toBeVisible()
  })

  test(`${role.link} view renders on direct navigation (SSR)`, async ({ page }) => {
    const response = await page.goto(role.path)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: role.heading })).toBeVisible()
  })
}

test('health endpoint responds', async ({ request }) => {
  const response = await request.get('/api/health')
  expect(response.ok()).toBeTruthy()
  expect((await response.json()).ok).toBe(true)
})
