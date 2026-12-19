import { test, expect } from '@playwright/test'
import { io } from 'socket.io-client'
import {
  ExternalRequestMonitor,
  PHONE,
  TV,
  boardRow,
  createLobby,
  hostRow,
  joinAs,
  localPath,
  openRole
} from '../support/lobby'

/**
 * Lobby scenario: Host + Board + 2 Players in separate browser
 * contexts against the production build.
 */
test('Host, Board and two Players: lobby lifecycle end to end', async ({ browser, baseURL }) => {
  test.setTimeout(90_000)
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const p1 = await openRole(browser, PHONE, monitor)
  const p2 = await openRole(browser, PHONE, monitor)

  // 1–3. Host creates the game explicitly and gets the lobby code.
  const lobby = await createLobby(host.page)

  // 4–6. Board opens the real lobby with QR and join URL.
  await board.page.goto(localPath(lobby.boardUrl))
  await expect(board.page.getByTestId('board-lobby')).toBeVisible()
  await expect(board.page.getByTestId('lobby-code')).toHaveAttribute('aria-label', `Codice partita ${lobby.code.split('').join(' ')}`)
  const qrValue = await board.page.getByTestId('join-qr').getAttribute('data-qr-value')
  expect(qrValue).toMatch(new RegExp(`^https?://[^/]+/join\\?code=${lobby.code}$`))
  await expect(board.page.getByTestId('board-join-url')).toContainText(`/join?code=${lobby.code}`)
  await expect(board.page.getByTestId('board-host-status')).toContainText('Host collegato')

  // 7–10. Players open the QR link, choose a username and join.
  await joinAs(p1.page, localPath(qrValue as string), 'Mario')
  await joinAs(p2.page, localPath(qrValue as string), 'Luigi')

  // 11. Host and Board see both in realtime.
  await expect(hostRow(host.page, 'Mario')).toContainText('Connesso')
  await expect(hostRow(host.page, 'Luigi')).toContainText('Connesso')
  await expect(board.page.getByTestId('board-player')).toHaveCount(2)
  await expect(board.page.getByTestId('board-player-count')).toHaveText('2')

  // 8–9 (scenario). Player 1 disconnects: Host and Board show it offline.
  await p1.page.close()
  await expect(hostRow(host.page, 'Mario')).toContainText('Disconnesso')
  await expect(boardRow(board.page, 'Mario')).toContainText('Disconnesso')

  // 10–11. Player 1 reconnects (same browser session): same player, no duplicate.
  p1.page = await p1.context.newPage()
  await p1.page.goto('/join')
  await expect(p1.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
  await expect(p1.page.getByRole('heading', { level: 1 })).toHaveText('Ciao Mario')
  await expect(hostRow(host.page, 'Mario')).toContainText('Connesso')
  await expect(host.page.getByTestId('host-player')).toHaveCount(2)
  await expect(board.page.getByTestId('board-player')).toHaveCount(2)

  // 12–13. Host renames P1; every role is updated.
  await host.page.getByRole('button', { name: 'Rinomina Mario' }).click()
  const renameDialog = host.page.getByRole('dialog', { name: 'Rinomina giocatore' })
  await renameDialog.getByLabel('Nome').fill('Super Mario')
  await renameDialog.getByRole('button', { name: 'Salva' }).click()
  await expect(renameDialog).toBeHidden()
  await expect(hostRow(host.page, 'Super Mario')).toBeVisible()
  await expect(boardRow(board.page, 'Super Mario')).toBeVisible()
  await expect(p1.page.getByRole('heading', { level: 1 })).toHaveText('Ciao Super Mario')
  await expect(p2.page.getByTestId('join-roster-player').filter({ hasText: 'Super Mario' })).toBeVisible()

  // 14–15. Host disables P1: the Player UI shows the disabled state, the Board too.
  await host.page.getByRole('button', { name: 'Disabilita Super Mario' }).click()
  await expect(p1.page.getByTestId('player-state')).toHaveAttribute('data-state', 'disabled')
  await expect(boardRow(board.page, 'Super Mario')).toContainText('Disabilitato')
  await expect(hostRow(host.page, 'Super Mario')).toContainText('Disabilitato')

  // 16. Host reactivates P1.
  await host.page.getByRole('button', { name: 'Riattiva Super Mario' }).click()
  await expect(p1.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
  await expect(boardRow(board.page, 'Super Mario')).toContainText('Connesso')

  // 17. Host eliminates P2 after confirmation.
  await host.page.getByRole('button', { name: 'Elimina Luigi' }).click()
  const confirm = host.page.getByRole('dialog', { name: 'Eliminare il giocatore?' })
  await confirm.getByRole('button', { name: 'Elimina' }).click()
  await expect(p2.page.getByTestId('player-state')).toHaveAttribute('data-state', 'eliminated')
  await expect(board.page.getByTestId('board-player')).toHaveCount(1)
  await expect(host.page.getByTestId('host-eliminated-player')).toContainText('Luigi')
  await expect(host.page.getByTestId('host-player')).toHaveCount(1)

  // 18. P2 cannot come back as an active player: neither by reloading nor by joining again.
  await p2.page.reload()
  await expect(p2.page.getByTestId('player-state')).toHaveAttribute('data-state', 'eliminated')
  await p2.page.getByRole('button', { name: "Entra in un'altra partita" }).click()
  await p2.page.getByLabel('Codice partita').fill(lobby.code)
  await p2.page.getByRole('button', { name: 'CONTINUA' }).click()
  await p2.page.getByLabel('Il tuo nome').fill('Luigi Bis')
  await p2.page.getByRole('button', { name: 'ENTRA' }).click()
  await expect(p2.page.getByTestId('player-state')).toHaveAttribute('data-state', 'eliminated')
  await expect(host.page.getByTestId('host-player')).toHaveCount(1)
  await expect(board.page.getByTestId('board-player')).toHaveCount(1)

  // Offline-first: no request left the app origin in any context.
  expect(monitor.external).toEqual([])
  for (const role of [host, board, p1, p2]) await role.context.close()
})

test('usernames are unique case-insensitively (Mario vs mario)', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const p1 = await openRole(browser, PHONE)
  const p2 = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await joinAs(p1.page, localPath(lobby.joinUrl), 'Mario')

  await p2.page.goto(localPath(lobby.joinUrl))
  await p2.page.getByLabel('Il tuo nome').fill('  mario ')
  await p2.page.getByRole('button', { name: 'ENTRA' }).click()
  await expect(p2.page.getByText('Questo nome è già usato in questa partita.')).toBeVisible()
  await expect(p2.page.getByLabel('Il tuo nome')).toHaveAttribute('aria-invalid', 'true')
  await p2.page.getByLabel('Il tuo nome').fill('Maria')
  await p2.page.getByRole('button', { name: 'ENTRA' }).click()
  await expect(p2.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
  await expect(host.page.getByTestId('host-player')).toHaveCount(2)
  for (const role of [host, p1, p2]) await role.context.close()
})

test('invalid and unknown codes are reported', async ({ browser }) => {
  const player = await openRole(browser, PHONE)
  await player.page.goto('/join?code=ZZZZZZ')
  await expect(player.page.getByText('Partita non trovata o non più disponibile.')).toBeVisible()
  await expect(player.page.getByLabel('Codice partita')).toHaveValue('ZZZZZZ')
  await player.page.getByLabel('Codice partita').fill('AB1')
  await player.page.getByRole('button', { name: 'CONTINUA' }).click()
  await expect(player.page.getByText('Il codice partita deve avere 6 caratteri.')).toBeVisible()

  await player.page.goto('/board?code=ZZZZZZ')
  await expect(player.page.getByRole('alert')).toHaveText('Partita non trovata o non più disponibile.')
  await player.context.close()
})

test('refreshing or reopening the Player page keeps the same player', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const player = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), 'Peach')

  await player.page.reload()
  await expect(player.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
  await expect(player.page.getByRole('heading', { level: 1 })).toHaveText('Ciao Peach')
  // Opening the QR link again with the same session resumes instead of joining twice.
  await player.page.goto(localPath(lobby.joinUrl))
  await expect(player.page.getByRole('heading', { level: 1 })).toHaveText('Ciao Peach')
  await expect(host.page.getByTestId('host-player')).toHaveCount(1)
  await expect(hostRow(host.page, 'Peach')).toContainText('Connesso')
  for (const role of [host, player]) await role.context.close()
})

test('a Player session cannot run Host mutations', async ({ browser, baseURL }) => {
  const host = await openRole(browser, PHONE)
  const player = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), 'Toad')
  await expect(hostRow(host.page, 'Toad')).toBeVisible()

  // The Player's own (HttpOnly) cookie, replayed by a scripted client.
  const cookies = await player.context.cookies()
  const playerCookie = cookies.find((cookie) => cookie.name === 'sf_player_session')
  expect(playerCookie?.httpOnly).toBe(true)
  expect(playerCookie?.sameSite).toBe('Lax')
  // Persistent (not a session cookie): it survives closing and reopening the browser.
  expect(playerCookie?.expires ?? -1).toBeGreaterThan(Date.now() / 1000 + 7 * 24 * 60 * 60)
  expect(await player.page.evaluate(() => document.cookie)).not.toContain('sf_player_session')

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
    for (const event of ['player:rename', 'player:disable', 'player:eliminate']) {
      const ack = await untyped.timeout(3000).emitWithAck(event, {
        gameId: snapshot.gameId,
        requestId: `e2e-forbidden-${event.replace(':', '-')}`,
        expectedRevision: snapshot.revision,
        payload: { playerId: 'any', username: 'Hacker' }
      })
      expect(ack).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    // A Player cookie cannot open the Host view either.
    const hostAttempt = io(baseURL as string, {
      transports: ['websocket'],
      reconnection: false,
      auth: { view: 'host' },
      extraHeaders: { cookie: `sf_player_session=${playerCookie?.value}` }
    })
    const refused = await new Promise<string>((resolve) => hostAttempt.once('connect_error', (error) => resolve((error as Error & { data?: { code: string } }).data?.code ?? '')))
    hostAttempt.disconnect()
    expect(refused).toBe('UNAUTHORIZED')
  } finally {
    socket.disconnect()
  }
  await expect(hostRow(host.page, 'Toad')).toContainText('Connesso')
  await expect(host.page.getByTestId('host-player')).toHaveCount(1)
  for (const role of [host, player]) await role.context.close()
})

test('QR and links never carry session tokens', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  const lobby = await createLobby(host.page)
  const hostCookie = (await host.context.cookies()).find((cookie) => cookie.name === 'sf_host_session')
  expect(hostCookie?.httpOnly).toBe(true)
  expect(hostCookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/)

  await board.page.goto(localPath(lobby.boardUrl))
  const qrValue = (await board.page.getByTestId('join-qr').getAttribute('data-qr-value')) ?? ''
  const hostQrValue = (await host.page.getByTestId('join-qr').getAttribute('data-qr-value')) ?? ''
  for (const value of [qrValue, hostQrValue, lobby.joinUrl, lobby.boardUrl]) {
    expect(value).not.toContain(hostCookie?.value)
    expect(new URL(value).searchParams.size).toBe(1)
    expect(new URL(value).searchParams.get('code')).toBe(lobby.code)
  }
  expect(await host.page.content()).not.toContain(hostCookie?.value)
  expect(await board.page.content()).not.toContain(hostCookie?.value)
  for (const role of [host, board]) await role.context.close()
})

test('Host lobby works on a phone', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  await host.page.goto('/host')
  const create = host.page.getByRole('button', { name: 'CREA PARTITA' })
  expect((await create.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await create.click()
  await expect(host.page.getByTestId('join-qr')).toBeVisible()
  // Refresh keeps the Host session and the same game.
  const code = await host.page.getByTestId('lobby-code').getAttribute('aria-label')
  await host.page.reload()
  await expect(host.page.getByTestId('lobby-code')).toHaveAttribute('aria-label', code ?? '')
  const scroll = await host.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBeLessThanOrEqual(0)

  const player = await openRole(browser, PHONE)
  await joinAs(player.page, `/join?code=${(code ?? '').replace('Codice partita', '').replace(/\s/g, '')}`, 'Yoshi')
  for (const name of ['Rinomina Yoshi', 'Disabilita Yoshi', 'Elimina Yoshi']) {
    const box = await host.page.getByRole('button', { name }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
  }
  // Keyboard: the rename dialog opens from the keyboard and returns focus control.
  await host.page.getByRole('button', { name: 'Rinomina Yoshi' }).focus()
  await host.page.keyboard.press('Enter')
  await expect(host.page.getByRole('dialog', { name: 'Rinomina giocatore' })).toBeVisible()
  await host.page.keyboard.press('Escape')
  await expect(host.page.getByRole('dialog')).toBeHidden()
  for (const role of [host, player]) await role.context.close()
})

test('Player join flow works on a phone with large touch targets', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const player = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await player.page.goto(`/join?code=${lobby.code.toLowerCase()}`)
  await expect(player.page.getByTestId('join-code')).toHaveText(lobby.code)
  const name = player.page.getByLabel('Il tuo nome')
  await expect(name).toBeFocused()
  const enter = player.page.getByRole('button', { name: 'ENTRA' })
  expect((await enter.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await name.fill('Daisy')
  await name.press('Enter')
  await expect(player.page.getByTestId('player-state')).toHaveAttribute('data-state', 'waiting')
  await expect(player.page.getByTestId('join-roster-player')).toHaveText(/Daisy\s*\(tu\)/)
  const scroll = await player.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBeLessThanOrEqual(0)
  for (const role of [host, player]) await role.context.close()
})

test('Board lobby fills a 16:9 TV screen without scrolling', async ({ browser }) => {
  const host = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  const lobby = await createLobby(host.page)
  await board.page.goto(localPath(lobby.boardUrl))
  const frame = board.page.getByTestId('board-lobby')
  await expect(frame).toBeVisible()
  const box = await frame.boundingBox()
  expect(box?.width).toBe(1920)
  expect(Math.round(box?.height ?? 0)).toBe(1080)
  const overflow = await board.page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight
  }))
  expect(overflow).toEqual({ x: 0, y: 0 })
  // TV readability: code tiles and join URL use large type; QR has a text fallback.
  const codeSize = await board.page.getByTestId('lobby-code').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
  expect(codeSize).toBeGreaterThanOrEqual(64)
  const urlSize = await board.page.getByTestId('board-join-url').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
  expect(urlSize).toBeGreaterThanOrEqual(32)
  await expect(board.page.getByTestId('join-qr')).toHaveAttribute('role', 'img')
  // Read-only: no administrative control on the Board.
  await expect(board.page.getByRole('button')).toHaveCount(1)
  await expect(board.page.getByRole('button')).toHaveAccessibleName('Attiva effetti sonori')
  for (const role of [host, board]) await role.context.close()
})
