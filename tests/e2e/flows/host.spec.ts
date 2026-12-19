import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { io } from 'socket.io-client'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole } from '../support/lobby'

/**
 * Host control plane on a phone (Pixel 7) against the production
 * server, with the Board on a TV context following in realtime. Phrases come
 * from the bundled examples (the E2E data directory has none).
 */

async function joinByApi(playwright: { request: { newContext(options: { baseURL: string }): Promise<APIRequestContext> } }, baseURL: string, code: string, names: string[]) {
  for (const username of names) {
    const context = await playwright.request.newContext({ baseURL })
    expect((await context.post('/api/lobby/join', { data: { code, username } })).status()).toBe(200)
    await context.dispose()
  }
}

const feedback = (host: Page) => host.getByTestId('host-feedback')

test('Host configures, starts and drives the game from the phone; the Board follows', async ({ browser, baseURL, playwright }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const lobby = await createLobby(host.page)
  await joinByApi(playwright, baseURL as string, lobby.code, ['Stefano', 'Marco', 'Giulia'])
  await board.page.goto(localPath(lobby.boardUrl))
  await expect(board.page.getByTestId('board-player')).toHaveCount(3)
  const h = host.page

  // Lobby settings: vowel cost (stepper + direct input) and the persistent hint toggle.
  await expect(h.getByTestId('vowel-cost-input')).toHaveValue('500')
  await h.getByRole('button', { name: 'Aumenta il costo vocale' }).click()
  await expect(h.getByTestId('vowel-cost-input')).toHaveValue('600')
  await expect(feedback(h)).toHaveText('Costo vocale impostato a 600 €.')
  await h.getByTestId('vowel-cost-input').fill('750')
  await h.getByTestId('vowel-cost-input').press('Enter')
  await expect(feedback(h)).toHaveText('Costo vocale impostato a 750 €.')
  // Empty input reverts (never 0 €); Italian thousands are understood.
  await h.getByTestId('vowel-cost-input').fill('')
  await h.getByTestId('vowel-cost-input').blur()
  await expect(h.getByTestId('vowel-cost-input')).toHaveValue('750')
  await h.getByTestId('vowel-cost-input').fill('1.000')
  await h.getByTestId('vowel-cost-input').press('Enter')
  await expect(feedback(h)).toHaveText('Costo vocale impostato a 1.000 €.')
  // Undo is available in the lobby too.
  await expect(h.getByTestId('host-lobby-undo')).toHaveText(/Annulla: Costo vocale 1\.000 € → 750 €/)
  await h.getByTestId('host-lobby-undo').click()
  await expect(h.getByTestId('vowel-cost-input')).toHaveValue('750')
  await h.getByTestId('hints-toggle').click()
  await expect(h.getByTestId('hints-toggle')).toHaveAttribute('aria-checked', 'true')

  // Start: examples, category "proverbi" (one phrase with three hints), three planned rounds.
  await expect(h.getByTestId('setup-source')).toContainText('IT · facile')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('setup-planned').fill('3')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-round')).toBeVisible()
  await expect(h.getByTestId('host-solution')).toHaveText('CHI DORME NON PIGLIA PESCI')
  await expect(h.getByTestId('host-current-turn')).toContainText('Stefano')
  await expect(h.getByTestId('host-board-preview').locator('[data-state="hidden"]')).toHaveCount(22)

  // The mounted Board switches live; never the solution.
  await expect(board.page.getByTestId('board-round')).toBeVisible()
  await expect(board.page.getByTestId('board-mode')).toContainText('Manche 1/3')
  await expect(board.page.getByTestId('board-category')).toContainText('Proverbi')
  await expect(board.page.getByTestId('vowel-cost')).toContainText('750 €')
  await expect(board.page.getByTestId('current-turn-name')).toHaveText('Stefano')
  expect(await board.page.content()).not.toContain('PIGLIA')

  // Hints: random (unused first), manual, exhaustion, explicit reuse, confirmation for a used one.
  await h.getByTestId('host-tab-hints').click()
  const hints = h.getByTestId('host-hint')
  await expect(hints).toHaveCount(3)
  await expect(h.getByTestId('hints-available')).toHaveText('Suggerimenti disponibili (3/3)')
  await h.getByTestId('hint-next').click()
  await expect(hints.first()).toHaveAttribute('data-state', 'selected')
  await h.getByTestId('hint-random').click()
  // The number of selected hints remains one while the server is replying.
  await expect(hints.first()).toHaveAttribute('data-state', 'used')
  await expect(h.locator('[data-testid="host-hint"][data-state="selected"]')).toHaveCount(1)
  const randomText = (await h.locator('[data-testid="host-hint"][data-state="selected"]').innerText()).split('\n')[0]?.trim() ?? ''
  await expect(board.page.getByTestId('hint-text')).toHaveText(randomText)
  await expect(h.locator('[data-testid="host-hint"][data-state="used"]')).toHaveCount(1)
  await h.locator('[data-testid="host-hint"][data-state="new"]').first().click()
  await expect(h.getByTestId('hints-exhausted')).toBeVisible()
  await expect(h.getByTestId('hint-next')).toBeDisabled()
  await expect(h.getByTestId('hint-random')).toBeDisabled()
  await expect(h.getByTestId('hints-available')).toHaveText('Suggerimenti disponibili (0/3)')
  await h.getByTestId('hint-allow-reuse').click()
  await expect(feedback(h)).toHaveText('Riuso consentito: suggerimento mostrato.')
  await h.locator('[data-testid="host-hint"][data-state="used"]').first().click()
  await expect(h.getByRole('dialog', { name: 'Suggerimento già usato' })).toBeVisible()
  await h.getByTestId('hint-confirm-reuse').click()
  await expect(feedback(h)).toHaveText('Suggerimento mostrato di nuovo.')
  // OFF hides it on the Board; the choice persists.
  await h.getByTestId('hints-toggle').click()
  await expect(board.page.getByTestId('hint-panel')).toHaveAttribute('data-state', 'off')

  // Settings + undo shell from the one-hand command bar.
  await h.getByTestId('host-tab-settings').click()
  await h.getByRole('button', { name: 'Aumenta il costo vocale' }).click()
  await expect(board.page.getByTestId('vowel-cost')).toContainText('850 €')
  await expect(h.getByTestId('host-undo-label')).toHaveText('Annulla: Costo vocale 850 € → 750 €')
  await h.getByTestId('host-undo').click()
  await expect(board.page.getByTestId('vowel-cost')).toContainText('750 €')
  await expect(h.getByTestId('vowel-cost-input')).toHaveValue('750')

  // Turn passing and undo.
  await h.getByTestId('host-pass-turn').click()
  await expect(board.page.getByTestId('current-turn-name')).toHaveText('Marco')
  await h.getByTestId('host-undo').click()
  await expect(board.page.getByTestId('current-turn-name')).toHaveText('Stefano')

  // Score correction from the players tab.
  await h.getByTestId('host-tab-players').click()
  await h.getByRole('button', { name: 'Correggi il punteggio di Giulia' }).click()
  await h.getByTestId('score-round-input').fill('300')
  await h.getByTestId('score-total-input').fill('1000')
  await h.getByTestId('score-save').click()
  const giulia = board.page.getByTestId('score-card').filter({ hasText: 'Giulia' })
  await expect(giulia.getByTestId('score-card-round')).toHaveText('300')
  await expect(giulia.getByTestId('score-card-total')).toHaveText('1.000')

  // End the round (confirmed), then the anti-repetition prompt for the next one.
  await h.getByTestId('host-tab-round').click()
  await h.getByTestId('host-end-round').click()
  await h.getByTestId('host-confirm-end-round').click()
  await expect(board.page.getByTestId('board-round-ended')).toBeVisible()
  await expect(h.getByTestId('host-setup')).toContainText('Prossima manche (2)')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('phrases-exhausted')).toBeVisible()
  await h.getByTestId('allow-repeat').click()
  await expect(board.page.getByTestId('board-mode')).toContainText('Manche 2/3')
  await expect(h.getByTestId('host-current-turn')).toContainText('Marco')

  // Mobile layout: no horizontal scroll, large command bar targets.
  expect(await h.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  for (const id of ['host-undo', 'host-pass-turn']) expect((await h.getByTestId(id).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  expect(monitor.external).toEqual([])
  for (const role of [host, board]) await role.context.close()
})

test('Host control-plane intents are refused for a Player session (server-side)', async ({ browser, baseURL }) => {
  const host = await openRole(browser, PHONE)
  const player = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), 'Toad')
  const playerCookie = (await player.context.cookies()).find((cookie) => cookie.name === 'sf_player_session')
  const socket = io(baseURL as string, {
    transports: ['websocket'],
    reconnection: false,
    auth: { view: 'player' },
    extraHeaders: { cookie: `sf_player_session=${playerCookie?.value}` }
  })
  try {
    const snapshot = await new Promise<{ gameId: string; revision: number }>((resolve, reject) => {
      socket.once('lobby:snapshot', resolve)
      socket.once('connect_error', reject)
    })
    const untyped = socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<{ ok: boolean; code?: string }> } }
    const attempts: Array<[string, unknown]> = [
      ['game:start', { mode: 'classic', language: 'it', difficulty: 'facile', tag: null, allowRepeat: false, plannedRounds: null }],
      ['vowel:set-cost', { cost: 0 }],
      ['hint:toggle', { enabled: true }],
      ['score:adjust', { playerId: 'any', score: 99999, roundScore: 99999 }],
      ['action:undo', {}]
    ]
    for (const [event, payload] of attempts) {
      const ack = await untyped.timeout(3000).emitWithAck(event, {
        gameId: snapshot.gameId,
        requestId: `e2e-forbidden-${event.replace(':', '-')}`,
        expectedRevision: snapshot.revision,
        payload
      })
      expect(ack).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
  } finally {
    socket.disconnect()
  }
  // Nothing changed: still in the lobby with the default cost and hints OFF.
  await expect(host.page.getByTestId('vowel-cost-input')).toHaveValue('500')
  await expect(host.page.getByTestId('hints-toggle')).toHaveAttribute('aria-checked', 'false')
  await expect(host.page.getByTestId('setup-start')).toBeVisible()
  for (const role of [host, player]) await role.context.close()
})
