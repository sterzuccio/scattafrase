import { test, expect, type Page } from '@playwright/test'
import { io } from 'socket.io-client'
import { gameIdByCode, setBonus } from '../../support/game-fixtures'
import { openE2eDatabase } from '../support/game-db'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole, phoneAt } from '../support/lobby'

/**
 * Player on phones (Pixel 7) against the production server: turn and
 * waiting states, server-side blocking of out-of-turn requests, vowel credit
 * states, bonus inventory, reconnect, disabled state. The game is started by
 * the Host UI with the bundled example phrases.
 */

async function startFromHost(host: Page): Promise<void> {
  await host.getByTestId('setup-tag').selectOption('proverbi')
  await host.getByTestId('setup-start').click()
  await expect(host.getByTestId('host-round')).toBeVisible()
}

test('Players see turn/waiting states, vowel credit states and inventory; out-of-turn requests are refused', async ({ browser, baseURL }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const stefano = await openRole(browser, PHONE, monitor)
  const marco = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(stefano.page, localPath(lobby.joinUrl), 'Stefano')
  await joinAs(marco.page, localPath(lobby.joinUrl), 'Marco')
  await board.page.goto(localPath(lobby.boardUrl))

  // Realtime payloads received by a Player must never carry the solution.
  const payloads: string[] = []
  marco.page.on('websocket', (socket) => socket.on('framereceived', (frame) => payloads.push(String(frame.payload))))

  await startFromHost(host.page)
  const s = stefano.page
  const m = marco.page

  // Turn vs waiting, live (no reload), with the masked phrase.
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(s.getByTestId('player-turn-state')).toContainText('È il tuo turno!')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  await expect(m.getByTestId('player-current-turn')).toContainText('Turno di Stefano')
  await expect(m.getByTestId('player-actions')).toHaveCount(0)
  await expect(m.getByTestId('player-board').locator('[data-state="hidden"]')).toHaveCount(22)
  for (const page of [s, m]) expect(await page.content()).not.toContain('PIGLIA')

  // One primary action for the current player (spins are covered deterministically in classic.spec.ts).
  await expect(s.getByTestId('player-spin')).toBeEnabled()
  await expect(m.getByTestId('player-spin')).toHaveCount(0)

  // Vowel credit: 0 € → unaffordable (neutral, not an error).
  const vowel = s.getByTestId('player-vowel')
  await expect(vowel).toHaveAttribute('data-state', 'unaffordable')
  await expect(s.getByTestId('player-vowel-cta')).toBeDisabled()
  await expect(s.getByTestId('player-vowel-helper')).toHaveText('Credito insufficiente')
  await expect(s.getByTestId('player-vowel-cost')).toHaveText('500 €')

  // Host corrects Stefano's balance → affordable.
  await host.page.getByTestId('host-tab-players').click()
  await host.page.getByRole('button', { name: 'Correggi il punteggio di Stefano' }).click()
  await host.page.getByTestId('score-round-input').fill('600')
  await host.page.getByTestId('score-total-input').fill('600')
  await host.page.getByTestId('score-save').click()
  await expect(s.getByTestId('player-balance-change')).toContainText('Manche +600 € · Totale +600 €')
  await expect(vowel).toHaveAttribute('data-state', 'affordable')
  await expect(s.getByTestId('player-vowel-balance')).toHaveText('600 €')
  await expect(s.getByTestId('player-vowel-cta')).toHaveText(/ACQUISTA VOCALE · 500 €/)
  // The purchase is real: E is in the phrase (2 tiles), 500 € charged, same player keeps the turn.
  await s.getByTestId('player-vowel-letter').filter({ hasText: 'E' }).click()
  await s.getByTestId('player-vowel-cta').click()
  await expect(s.getByTestId('player-balance-change')).toHaveText('Manche −500 €')
  await expect(s.getByTestId('player-vowel-balance')).toHaveText('100 €')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(m.getByTestId('player-board').locator('[data-state="hidden"]')).toHaveCount(20)

  // Cost raised above the balance → unaffordable again.
  await host.page.getByTestId('host-tab-settings').click()
  await host.page.getByTestId('vowel-cost-input').fill('700')
  await host.page.getByTestId('vowel-cost-input').press('Enter')
  await expect(vowel).toHaveAttribute('data-state', 'unaffordable')
  await expect(s.getByTestId('player-vowel-cost')).toHaveText('700 €')

  // Free vowel bonus for Marco (grants belong to the engine: seeded), then the turn passes to him.
  const db = openE2eDatabase()
  try {
    setBonus(db, gameIdByCode(db, lobby.code), 'Marco', 'free_vowel', 1)
  } finally {
    db.close()
  }
  await host.page.getByTestId('host-pass-turn').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(m.getByTestId('player-vowel')).toHaveAttribute('data-state', 'free')
  await expect(m.getByTestId('player-free-vowel')).toBeVisible()
  await expect(m.getByTestId('player-vowel-cta')).toHaveText(/USA VOCALE GRATIS/)
  await expect(m.getByTestId('player-usable')).toContainText('×1')
  const freeVowel = m.getByTestId('player-bonus').and(m.locator('[data-type="free_vowel"]'))
  await expect(freeVowel).toHaveAttribute('data-available', 'true')
  await expect(freeVowel.getByTestId('player-bonus-quantity')).toHaveText('x1')
  await m.getByTestId('bonus-filter-available').click()
  await expect(m.getByTestId('player-bonus')).toHaveCount(1)
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')

  // Out of turn: Stefano's own session, replayed by a scripted client, is refused server-side.
  const cookie = (await stefano.context.cookies()).find((item) => item.name === 'sf_player_session')
  const socket = io(baseURL as string, { transports: ['websocket'], reconnection: false, auth: { view: 'player' }, extraHeaders: { cookie: `sf_player_session=${cookie?.value}` } })
  try {
    const snapshot = await new Promise<{ gameId: string; revision: number }>((resolve, reject) => {
      socket.once('game:snapshot', resolve)
      socket.once('connect_error', reject)
    })
    const untyped = socket as unknown as { timeout(ms: number): { emitWithAck(event: string, intent: unknown): Promise<{ ok: boolean; code?: string }> } }
    for (const [event, payload] of [
      ['wheel:spin-request', {}],
      ['letter:call', { letter: 'R' }],
      ['vowel:purchase', { letter: 'A', useFreeVowel: false }],
      ['solution:attempt', {}]
    ] as Array<[string, unknown]>) {
      const ack = await untyped.timeout(3000).emitWithAck(event, { gameId: snapshot.gameId, requestId: `e2e-out-of-turn-${event.replace(':', '-')}`, expectedRevision: snapshot.revision, payload })
      expect(ack).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' })
    }
  } finally {
    socket.disconnect()
  }

  // Reconnect: Marco reloads and is the same player, still in turn.
  await m.reload()
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(m.getByRole('heading', { level: 1 })).toHaveText('Ciao Marco')

  // Disabled by the Host: dedicated state, the turn passes on.
  await host.page.getByTestId('host-tab-players').click()
  await host.page.getByRole('button', { name: 'Disabilita Marco' }).click()
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'disabled')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')

  // Mobile layout and offline runtime.
  for (const page of [s, m]) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
  for (const id of ['player-spin', 'player-solve', 'player-vowel-cta']) expect((await s.getByTestId(id).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  // Small phones (360 px): still no horizontal scroll and readable tiles.
  await s.setViewportSize({ width: 360, height: 740 })
  expect(await s.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const tile = await s.getByTestId('player-board').locator('[data-testid="letter-tile"][data-state="hidden"]').first().boundingBox()
  expect(tile?.width ?? 0).toBeGreaterThanOrEqual(14)
  // Disconnected players are shown with icon + text in the in-game roster.
  await expect(s.getByTestId('player-roster-entry').filter({ hasText: 'Marco' })).toContainText(/Disabilitato|Disconnesso/)
  for (const payload of payloads) expect(payload).not.toContain('PIGLIA')
  expect(payloads.length).toBeGreaterThan(0)
  expect(monitor.external).toEqual([])
  for (const role of [host, board, stefano, marco]) await role.context.close()
})

test('Live guidance distinguishes offline, inactive, unassigned and pending judgement on narrow phones', async ({ browser }) => {
  // Both phones are created at 320x640 (a mobile context cannot be resized in every engine).
  const host = await openRole(browser, phoneAt(320, 640))
  const solo = await openRole(browser, phoneAt(320, 640))
  const h = host.page
  const p = solo.page
  try {
    const lobby = await createLobby(h)
    const guide = h.getByTestId('host-guidance')
    const pass = h.getByTestId('host-pass-turn')
    await expect(h.getByTestId('setup-start')).toBeDisabled()
    await expect(h.getByTestId('host-first-game')).toContainText('stessa rete')
    await joinAs(p, localPath(lobby.joinUrl), 'WWWWWWWWWWWWWWWWWWWW')
    await expect(h.getByTestId('host-first-game')).toContainText('collegati · 1')
    await startFromHost(h)
    await expect(guide).toContainText('Tocca a WWWWWWWWWWWWWWWWWWWW')
    await expect(guide).toBeInViewport({ ratio: 1 })
    await expect(pass).toBeDisabled()
    for (const screen of [h, p]) expect(await screen.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(await h.getByRole('tab').evaluateAll(tabs => tabs.every(t => t.scrollWidth <= t.clientWidth))).toBe(true)
    await expect(p.getByTestId('player-guidance')).toContainText('Gira la ruota')
    await p.goto('about:blank')
    await expect(guide).toContainText('Telefono disconnesso · WWWWWWWWWWWWWWWWWWWW')
    await p.goto('/join')
    await expect(guide).toContainText('Tocca a WWWWWWWWWWWWWWWWWWWW')
    await h.getByTestId('host-tab-players').click()
    await h.getByRole('button', { name: 'Disabilita WWWWWWWWWWWWWWWWWWWW' }).click()
    await expect(guide).toContainText('Nessun concorrente attivo')
    await h.getByRole('button', { name: 'Riattiva WWWWWWWWWWWWWWWWWWWW' }).click()
    await expect(pass).toContainText('Assegna turno')
    await pass.click()
    await expect(guide).toContainText('Tocca a WWWWWWWWWWWWWWWWWWWW')
    await p.getByTestId('player-solve').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    await expect(guide).toContainText('Giudica la risposta di WWWWWWWWWWWWWWWWWWWW')
    await expect(p.getByTestId('player-guidance')).toContainText('attendi il giudizio')
    await p.reload()
    await expect(p.getByTestId('player-awaiting-judgement')).toBeVisible()
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await guide.getByRole('button', { name: 'Torna alla manche' }).click()
    await h.getByTestId('host-end-round').click()
    await h.getByTestId('host-confirm-end-round').click()
    await expect(guide).toHaveCount(0)
    await expect(p.getByTestId('player-game')).toHaveAttribute('data-state', 'round_ended')
    await expect(p.getByTestId('player-winner')).toHaveCount(0)
    await expect(p.getByTestId('player-game')).not.toContainText('CHI DORME')
  } finally {
    await host.context.close()
    await solo.context.close()
  }
})

test('Revocation clears a live Host solution and Player controls on the next broadcast', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const player = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  try {
    const lobby = await createLobby(host.page)
    await joinAs(player.page, localPath(lobby.joinUrl), 'Ada')
    await startFromHost(host.page)
    await expect(host.page.getByTestId('host-solution')).toContainText('CHI DORME')
    await expect(player.page.getByTestId('player-spin')).toBeEnabled()
    await board.page.goto(localPath(lobby.boardUrl))
    const db = openE2eDatabase()
    try {
      const id = gameIdByCode(db, lobby.code)
      for (const table of ['host_sessions', 'player_sessions']) {
        expect(db.prepare('UPDATE ' + table + ' SET revoked_at = ? WHERE game_id = ?').run(new Date().toISOString(), id).changes).toBe(1)
      }
    } finally {
      db.close()
    }
    await player.page.getByTestId('player-solve').click()
    await expect(player.page.getByTestId('player-game')).toHaveCount(0)
    await expect(host.page.getByTestId('host-solution')).toHaveCount(0)
    await expect(host.page.getByRole('button', { name: 'CREA PARTITA' })).toBeVisible()
    await expect(player.page.getByText(/sessione non è più valida/)).toBeVisible()
    for (const page of [host.page, player.page, board.page]) await expect(page.locator('body')).not.toContainText('CHI DORME')
  } finally {
    for (const role of [host, player, board]) await role.context.close()
  }
})
