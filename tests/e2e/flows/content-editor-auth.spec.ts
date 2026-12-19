import { test, expect } from '@playwright/test'
import { PHONE, createLobby, openRole } from '../support/lobby'
import { E2E_EDITOR_PASSWORD, lockedBaseUrl } from '../support/editor-env'

/**
 * Editor login on the E2E server started with an editor
 * password: every access needs the dedicated editor session, also from the
 * server machine, and a Host session never opens the editor.
 */

test('the editor asks for its password; a Host session does not open it; ESCI ends the session', async ({ browser }) => {
  const base = lockedBaseUrl()
  const host = await openRole(browser, { ...PHONE, baseURL: base })
  await createLobby(host.page)
  // The Host browser, with its game session, is still locked out of the editor.
  await host.page.goto('/contenuti')
  await expect(host.page.getByTestId('content-login')).toBeVisible()
  const locked = await host.page.request.get('/api/editor/content')
  expect(locked.status()).toBe(401)
  expect(await locked.text()).not.toContain('phrases')

  const page = host.page
  await page.getByTestId('content-password').fill('password-sbagliata')
  await page.getByTestId('content-login-submit').click()
  await expect(page.getByTestId('content-login-error')).toHaveText('Password non corretta.')
  await expect(page.getByTestId('content-password')).toHaveValue('')

  await page.getByTestId('content-password').fill(E2E_EDITOR_PASSWORD)
  await page.getByTestId('content-password').press('Enter')
  await expect(page.getByTestId('content-tab-phrases')).toBeVisible()
  await expect(page.getByTestId('phrase-row').first()).toBeVisible()
  const cookies = await host.context.cookies()
  const editorCookie = cookies.find((cookie) => cookie.name === 'wg_editor_session')
  expect(editorCookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/editor' })
  expect(await page.content()).not.toContain(E2E_EDITOR_PASSWORD)

  await page.getByTestId('content-logout').click()
  await expect(page.getByTestId('content-login')).toBeVisible()
  expect((await page.request.get('/api/editor/content')).status()).toBe(401)
  await host.context.close()
})
