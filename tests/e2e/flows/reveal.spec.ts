import { test, expect, type Page } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole } from '../support/lobby'

/**
 * Reveal Rounds "Scopri e indovina" end to end (production server,
 * Host + Board + two Players in separate contexts). Deterministic: the tag
 * `proverbi` selects the only phrase "CHI DORME NON PIGLIA PESCI"; turn
 * expiry is decided by the server timer (custom 3 s cycle where nobody acts,
 * so no click races a deadline); answers happen in 30 s cycles. Never
 * probabilistic assertions.
 */

const PHRASE = 'CHI DORME NON PIGLIA PESCI'

async function playerPhase(page: Page, value: string): Promise<void> {
  await expect(page.getByTestId('player-actions')).toHaveAttribute('data-phase', value)
}

const scoreCard = (board: Page, username: string) => board.getByTestId('score-card').filter({ has: board.getByTestId('score-card-name').getByText(username, { exact: true }) })

test('[mode:reveal_rounds][scn:round][scn:no-leak] Reveal Rounds: Host reveals, timed cycles with rotation, frozen answer, ERRATA/CORRETTA and fixed prize', async ({ browser, baseURL }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const stefano = await openRole(browser, PHONE, monitor)
  const marco = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(stefano.page, localPath(lobby.joinUrl), 'Stefano')
  await joinAs(marco.page, localPath(lobby.joinUrl), 'Marco')
  await board.page.goto(localPath(lobby.boardUrl))
  const boardFrames: string[] = []
  board.page.on('websocket', (socket) => socket.on('framereceived', (frame) => boardFrames.push(String(frame.payload))))
  const h = host.page
  const s = stefano.page
  const m = marco.page
  const status = board.page.getByTestId('board-engine-status')
  const revealed = board.page.getByTestId('phrase-board')

  // Setup: no wheel, fixed prize of the manche chosen by the Host.
  await h.getByTestId('setup-mode').selectOption('reveal_rounds')
  await expect(h.getByTestId('setup-wheel')).toHaveCount(0)
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await expect(h.getByTestId('setup-reveal-prize')).toHaveValue('1000')
  await h.getByTestId('setup-reveal-prize').fill('1500')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-guidance')).toContainText('Prepara il ciclo')
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
  await expect(h.getByTestId('host-reveal-prize')).toContainText('1.500')
  await expect(status).toHaveText('Primo giro in preparazione')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  await expect(revealed).toHaveAttribute('data-revealed', '0')

  // Host reveals before the first cycle: a letter (all its tiles), a single tile, a random letter.
  await h.getByTestId('host-reveal-letter').and(h.locator('[data-letter="C"]')).click()
  await expect(revealed).toHaveAttribute('data-revealed', '2')
  await h.getByText("Scopri una casella (numeri sull'anteprima)").click()
  await h.getByTestId('host-reveal-tile-tile').and(h.locator('[data-tile="1"]')).click()
  await h.getByTestId('host-reveal-tile-confirm').click()
  await expect(revealed).toHaveAttribute('data-revealed', '3')
  await h.getByTestId('host-reveal-random').click()
  await expect.poll(async () => Number(await revealed.getAttribute('data-revealed'))).toBeGreaterThan(3)

  // Cycle 1 with a custom 3 s timer: nobody acts, so both turns expire on the server (no client timing involved).
  await expect(h.getByTestId('host-reveal-preset').and(h.locator('[aria-checked="true"]'))).toHaveAttribute('data-seconds', '20')
  await h.getByTestId('host-reveal-custom').fill('3')
  await h.getByTestId('host-reveal-custom-apply').click()
  await expect(h.getByTestId('host-reveal-seconds')).toContainText('3 secondi')
  await h.getByTestId('host-reveal-start').click()
  await playerPhase(s, 'player_turn')
  await expect(s.getByTestId('player-reveal-turn')).toContainText('TOCCA A TE')
  await expect(status).toContainText('Giro 1 · tocca a Stefano')
  await expect(board.page.getByRole('timer')).toBeVisible()
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  // Server timer expiry: the turn passes to Marco, then the cycle completes.
  await playerPhase(m, 'player_turn')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
  await expect(status).toContainText('Fine del giro 1')
  // The next cycle never starts by itself; the previous seconds are proposed again.
  await m.waitForTimeout(1500)
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
  await expect(h.getByTestId('host-reveal-seconds')).toContainText('3 secondi')
  await expect(h.getByTestId('host-pass-turn')).toBeDisabled()
  // Between-cycles controls fit a small phone (360 px): no horizontal scroll, 44 px targets.
  await h.setViewportSize({ width: 360, height: 740 })
  expect(await h.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const letterBox = await h.getByTestId('host-reveal-letter').first().boundingBox()
  expect(letterBox?.width ?? 0).toBeGreaterThanOrEqual(44)

  // Cycle 2 (30 s): the first player rotates (Marco). His answer freezes the timer; ERRATA → Stefano with a fresh timer.
  await h.getByTestId('host-reveal-preset').and(h.locator('[data-seconds="30"]')).click()
  await h.getByTestId('host-reveal-start').click()
  await expect(h.getByTestId('host-reveal-current')).toHaveText('Marco')
  await playerPhase(m, 'player_turn')
  await expect(h.getByTestId('host-reveal-player').and(h.locator('[data-state="current"]'))).toContainText('Marco')
  await m.getByTestId('player-solve').click()
  await playerPhase(m, 'awaiting_judgement')
  await expect(m.getByTestId('player-awaiting-judgement')).toContainText('Il tempo è fermo')
  await expect(h.getByTestId('host-reveal-answering')).toBeVisible()
  await expect(h.getByTestId('host-reveal-solution')).toHaveText(PHRASE)
  await expect(board.page.getByRole('timer')).toHaveAttribute('aria-label', /in pausa/)
  await h.getByTestId('host-reveal-wrong').click()
  await playerPhase(s, 'player_turn')
  await expect(board.page.getByRole('timer')).toHaveAttribute('aria-label', /Tempo: 30 secondi|Tempo: 29 secondi/)
  // PASSA AL PROSSIMO on the last player: the cycle completes and waits for the Host.
  await h.getByTestId('host-reveal-next').click()
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
  await expect(status).toContainText('Fine del giro 2')

  // Cycle 3: Stefano opens it (rotation); his answer is judged CORRETTA.
  await h.getByTestId('host-reveal-start').click()
  await expect(h.getByTestId('host-reveal-current')).toHaveText('Stefano')
  await s.getByTestId('player-solve').click()
  await playerPhase(s, 'awaiting_judgement')
  for (const frame of boardFrames) expect(frame).not.toContain('PIGLIA')
  expect(await board.page.content()).not.toContain('PIGLIA')
  await h.getByTestId('host-reveal-correct').click()

  // Round concluded: fixed prize to the solver only, full phrase and winner shown.
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(board.page.getByTestId('board-winner')).toHaveText('Vince Stefano')
  await expect(revealed).toHaveAttribute('data-revealed', '22')
  await expect(status).toContainText('+1.500 €')
  await expect(scoreCard(board.page, 'Stefano').getByTestId('score-card-total')).toHaveText('1.500')
  await expect(scoreCard(board.page, 'Marco').getByTestId('score-card-total')).toHaveText('0')
  await expect(s.getByTestId('player-round-score')).toHaveText('1.500 €')
  await expect(m.getByTestId('player-winner')).toHaveText('Vince Stefano!')

  // Mobile layout: no horizontal scroll, large touch targets.
  for (const page of [h, s, m]) expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  expect(monitor.external).toEqual([])
  for (const role of [host, board, stefano, marco]) await role.context.close()
})
