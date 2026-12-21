import { test, expect, type Browser, type Page } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole, type RolePage } from '../support/lobby'

/**
 * Time modes end to end (production server, Host + Board + two
 * Players in separate contexts).: buzz-in Flash
 * with Host-paced replays of the same tiles and lockouts until the next
 * flash; Flash Progressive steps with cumulative tiles and decreasing
 * prizes; Timed solo runs with an overall server clock, automatic reveals,
 * frozen judgement, penalties, skip and summary.
 *
 * Deterministic without server hooks: flashed tiles are random but counted
 * (data-revealed), the phrase is chosen by the `proverbi` tag (the only
 * example phrase CHI DORME NON PIGLIA PESCI) or read from the Host solution
 * card; every deadline is decided by the server with short windows.
 */

const PHRASE = 'CHI DORME NON PIGLIA PESCI'
const scoreCard = (board: Page, username: string) => board.getByTestId('score-card').filter({ has: board.getByTestId('score-card-name').getByText(username, { exact: true }) })
const noHorizontalScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

type Table = { host: RolePage; board: RolePage; calm: RolePage; stefano: RolePage; marco: RolePage; frames: string[]; monitor: ExternalRequestMonitor }

/** Host, a 16:9 Board, a second Board with reduced motion, and two phones. */
async function table(browser: Browser, baseURL: string): Promise<Table> {
  const monitor = new ExternalRequestMonitor(baseURL)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const calm = await openRole(browser, { ...TV, reducedMotion: 'reduce' }, monitor)
  const stefano = await openRole(browser, PHONE, monitor)
  const marco = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(stefano.page, localPath(lobby.joinUrl), 'Stefano')
  await joinAs(marco.page, localPath(lobby.joinUrl), 'Marco')
  await board.page.goto(localPath(lobby.boardUrl))
  await calm.page.goto(localPath(lobby.boardUrl))
  const frames: string[] = []
  board.page.on('websocket', (socket) => socket.on('framereceived', (frame) => frames.push(String(frame.payload))))
  return { host, board, calm, stefano, marco, frames, monitor }
}

async function close(t: Table): Promise<void> {
  expect(t.monitor.external).toEqual([])
  for (const role of [t.host, t.board, t.calm, t.stefano, t.marco]) await role.context.close()
}

test('[mode:flash][scn:round][scn:no-leak] Flash: Host-paced replays of the same tiles, buzz-in, lockout until the next flash, prize to the solver', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const phrase = t.board.page.getByTestId('phrase-board')
  const calmPhrase = t.calm.page.getByTestId('phrase-board')

  await h.getByTestId('setup-mode').selectOption('flash')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await expect(h.getByTestId('setup-flash-tiles')).toHaveValue('5')
  await expect(h.getByTestId('setup-flash-seconds')).toHaveValue('3')
  await expect(h.getByTestId('setup-flash-prize')).toHaveValue('1000')
  await h.getByTestId('setup-flash-tiles').fill('4')
  await h.getByTestId('setup-flash-seconds').fill('5')
  await h.getByTestId('setup-flash-prize').fill('2000')
  await h.setViewportSize({ width: 360, height: 740 })
  await noHorizontalScroll(h)
  await h.getByTestId('setup-start').click()

  // Nobody is in turn: both phones may buzz; the Board shows the FLASH panel and the prize.
  await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'open')
  await expect(t.board.page.getByTestId('board-flash-prize')).toContainText('2.000')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'buzz_open')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'buzz_open')
  await expect(h.getByTestId('host-pass-turn')).toBeDisabled()
  await expect(phrase).toHaveAttribute('data-revealed', '0')

  // MOSTRA FLASH: the same 4 tiles on Board, reduced-motion Board and phones, hidden again at the server deadline.
  await h.getByTestId('host-flash-show').click()
  await expect(phrase).toHaveAttribute('data-revealed', '4')
  await expect(calmPhrase).toHaveAttribute('data-revealed', '4')
  await expect(s.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-revealed', '4')
  await expect(t.board.page.getByRole('timer')).toBeVisible()
  const firstFlash = await phrase.innerText()
  await expect(phrase).toHaveAttribute('data-revealed', '0', { timeout: 8000 })
  await expect(calmPhrase).toHaveAttribute('data-revealed', '0')
  await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'open')

  // Stefano buzzes first: Marco must wait; ERRATA locks Stefano out until the next flash.
  await s.getByTestId('player-solve').click()
  await expect(s.getByTestId('player-awaiting-judgement')).toBeVisible()
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  await expect(h.getByTestId('host-flash-solution')).toHaveText(PHRASE)
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Stefano risponde a voce')
  await h.getByTestId('host-flash-wrong').click()
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'locked_out')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'buzz_open')
  await expect(h.getByTestId('host-flash-locked')).toContainText('Stefano')

  // RIPETI FLASH: same tiles, lockouts reset. Marco buzzes during the 5 s flash: it is hidden at once, long before its deadline.
  await h.getByTestId('host-flash-show').click()
  await expect(phrase).toHaveAttribute('data-revealed', '4')
  expect(await phrase.innerText()).toBe(firstFlash)
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'buzz_open')
  await m.getByTestId('player-solve').click()
  await expect(phrase).toHaveAttribute('data-revealed', '0', { timeout: 1500 })
  await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'awaiting_judgement')
  for (const frame of t.frames) expect(frame).not.toContain('PIGLIA')
  expect(await t.board.page.content()).not.toContain('PIGLIA')
  await h.getByTestId('host-flash-correct').click()

  // Concluded: prize to Marco only, full phrase and winner on the Board.
  await expect(t.board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(t.board.page.getByTestId('board-winner')).toHaveText('Vince Marco')
  await expect(phrase).toHaveAttribute('data-revealed', '22')
  await expect(scoreCard(t.board.page, 'Marco').getByTestId('score-card-total')).toHaveText('2.000')
  await expect(scoreCard(t.board.page, 'Stefano').getByTestId('score-card-total')).toHaveText('0')
  await expect(m.getByTestId('player-round-score')).toHaveText('2.000 €')
  for (const page of [h, s, m]) await noHorizontalScroll(page)
  await close(t)
})

test('[mode:flash_progressive][scn:round] Flash Progressive: Host-paced steps with cumulative tiles, decreasing prize, lockout until the next step', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const phrase = t.board.page.getByTestId('phrase-board')
  const steps = t.board.page.getByTestId('board-flash-step')

  await h.getByTestId('setup-mode').selectOption('flash_progressive')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await expect(h.getByTestId('setup-flash-step')).toHaveCount(3)
  await expect(h.getByTestId('setup-step-prize-1')).toHaveValue('5000')
  await expect(h.getByTestId('setup-step-prize-3')).toHaveValue('1500')
  // A growing prize is refused before the intent.
  await h.getByTestId('setup-step-prize-2').fill('6000')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('setup-time-mode-error')).toContainText('non possono crescere')
  await h.getByTestId('setup-step-prize-2').fill('3000')
  await h.getByTestId('setup-flash-seconds').fill('2')
  await h.getByTestId('setup-start').click()

  await expect(steps).toHaveCount(3)
  // Before the Host activates step 1 no step is current and the current prize is 0 € everywhere.
  for (const index of [0, 1, 2]) await expect(steps.nth(index)).toHaveAttribute('data-state', 'next')
  await expect(t.board.page.getByTestId('board-flash-prize')).toHaveText(/Premio corrente\s*0 €/)
  await expect(h.getByTestId('host-flash-prize')).toHaveText('Premio corrente 0 €')
  await expect(s.getByTestId('player-buzz')).toContainText('Premio: 0 €')
  await h.getByTestId('host-flash-show').click()
  await expect(steps.nth(0)).toHaveAttribute('data-state', 'current')
  await expect(t.board.page.getByTestId('board-flash-prize')).toHaveText(/Premio corrente\s*5\.000 €/)
  await expect(h.getByTestId('host-flash-prize')).toHaveText('Premio corrente 5.000 €')
  await expect(phrase).toHaveAttribute('data-revealed', '3')
  await expect(phrase).toHaveAttribute('data-revealed', '0')
  // No automatic step: the Board waits for the Host.
  await s.waitForTimeout(2500)
  await expect(h.getByTestId('host-flash')).toHaveAttribute('data-count', '1')
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Flash 1 di 3')

  await s.getByTestId('player-solve').click()
  await h.getByTestId('host-flash-wrong').click()
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'locked_out')

  // FLASH SUCCESSIVO: steps 1+2 cumulative (5 tiles), Stefano may answer again, prize 3.000 €.
  await h.getByTestId('host-flash-show').click()
  await expect(phrase).toHaveAttribute('data-revealed', '5')
  await expect(steps.nth(1)).toHaveAttribute('data-state', 'current')
  await expect(t.board.page.getByTestId('board-flash-prize')).toHaveText(/Premio corrente\s*3\.000 €/)
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'buzz_open')
  await expect(phrase).toHaveAttribute('data-revealed', '0')
  await m.getByTestId('player-solve').click()
  await h.getByTestId('host-flash-correct').click()
  await expect(t.board.page.getByTestId('board-winner')).toHaveText('Vince Marco')
  await expect(scoreCard(t.board.page, 'Marco').getByTestId('score-card-total')).toHaveText('3.000')
  await close(t)
})

test('[mode:timed][scn:round][scn:no-leak] Timed: solo run with AVVIA TEMPO, automatic reveals, frozen answer, skip, summary and the server time-up', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const phrase = t.board.page.getByTestId('phrase-board')
  const timer = t.board.page.getByRole('timer')

  await h.getByTestId('setup-mode').selectOption('timed')
  const availability = h.getByTestId('host-phrase-count')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await expect(availability).toContainText('1 su 1')
  await expect(availability).toContainText('ne servono 5')
  await expect(availability).toContainText('al massimo 1 frase')
  await h.getByTestId('fit-timed-limit').click()
  await expect(h.getByTestId('setup-timed-phrases')).toHaveValue('1')
  await expect(h.getByTestId('fit-timed-limit')).toHaveCount(0)
  await h.getByTestId('setup-timed-phrases').fill('5')
  await h.getByTestId('setup-tag').selectOption('')
  await expect(availability).toContainText('2 su 2')
  await expect(h.getByTestId('setup-timed-duration')).toHaveValue('90')
  await expect(h.getByTestId('setup-timed-bonus')).toHaveValue('0')
  await expect(h.getByTestId('setup-timed-skip-penalty')).toHaveValue('5')
  await h.getByTestId('setup-timed-duration').fill('30')
  await h.getByTestId('setup-timed-phrases').fill('2')
  await expect(availability).not.toContainText('ne servono')
  await h.getByTestId('setup-timed-reveal').fill('2')
  await h.getByTestId('setup-timed-wrong').fill('3')
  await h.getByTestId('setup-start').click()

  // Ready: Stefano runs (manche 1), the clock does not start by itself; Board and phones get no phrase, structure or category yet.
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
  await expect(t.board.page.getByTestId('board-timed-prestart')).toBeVisible()
  await expect(phrase).toHaveAttribute('data-letters', '0')
  await expect(t.board.page.getByTestId('board-category')).toHaveCount(0)
  await expect(s.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-letters', '0')
  const runPhrase = (await h.getByTestId('host-solution').textContent())?.trim() ?? ''
  expect(runPhrase.length).toBeGreaterThan(3)
  for (const frame of t.frames) expect(frame).not.toContain(runPhrase)
  await expect(s.getByTestId('player-timed-ready')).toContainText('CORRI TU!')
  await expect(m.getByTestId('player-current-turn')).toContainText('Corre Stefano')
  await m.waitForTimeout(1200)
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
  await expect(h.getByTestId('host-guidance')).toContainText('Avvia tempo')
  await h.getByTestId('host-timed-start').click()
  await expect(h.getByTestId('host-guidance')).toContainText('Tempo in corso')
  await expect(h.getByTestId('host-pass-turn')).toBeDisabled()
  await expect(s.getByTestId('player-timed-run')).toBeVisible()
  await expect(timer).toBeVisible()
  await expect(t.board.page.getByTestId('board-category')).toBeVisible()
  await expect.poll(async () => Number(await phrase.getAttribute('data-letters'))).toBeGreaterThan(0)
  // Automatic reveal every 2 s, decided by the server.
  await expect.poll(async () => Number(await phrase.getAttribute('data-revealed')), { timeout: 5000 }).toBeGreaterThan(0)

  // VOGLIO RISPONDERE freezes the clock; ERRATA resumes it, same phrase.
  await s.getByTestId('player-solve').click()
  await expect(s.getByTestId('player-awaiting-judgement')).toContainText('Il tempo è fermo')
  await expect(timer).toHaveAttribute('aria-label', /in pausa/)
  const frozen = await phrase.getAttribute('data-revealed')
  await s.waitForTimeout(2500)
  await expect(phrase).toHaveAttribute('data-revealed', frozen ?? '')
  await h.getByTestId('host-timed-wrong').click()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'running')
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phrase', '1')

  // PASSA FRASE: the skipped phrase is never disclosed to Board and Players.
  const skipped = (await h.getByTestId('host-timed-solution').textContent())?.trim() ?? ''
  expect(skipped.length).toBeGreaterThan(3)
  await s.getByTestId('player-skip').click()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phrase', '2')
  await expect(phrase).toHaveAttribute('data-revealed', '0')
  const second = (await h.getByTestId('host-timed-solution').textContent())?.trim() ?? ''

  // Direct Host CORRETTA on the last phrase: points at once, run over at the phrase limit, summary.
  await expect(h.getByTestId('host-timed-correct')).toBeEnabled()
  await h.getByTestId('host-timed-correct').click()
  await expect(t.board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Stefano: 1 frase risolta su 2, +1.000 €')
  await expect(t.board.page.getByTestId('board-timed-solved')).toHaveText(`Risolta: ${second}`)
  await expect(scoreCard(t.board.page, 'Stefano').getByTestId('score-card-total')).toHaveText('1.000')
  for (const frame of t.frames) expect(frame).not.toContain(skipped)
  expect(await t.board.page.content()).not.toContain(skipped)
  expect(await m.content()).not.toContain(skipped)

  // Manche 2 (repeats allowed: the two example phrases are used): Marco runs; a 25 s penalty leaves a few seconds and the server clock ends the run.
  await h.getByTestId('setup-timed-wrong').fill('25')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('phrases-exhausted')).toBeVisible()
  await h.getByTestId('allow-repeat').click()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
  await expect(m.getByTestId('player-timed-ready')).toBeVisible()
  await h.getByTestId('host-timed-start').click()
  await expect(h.getByTestId('host-timed-wrong')).toBeEnabled()
  await h.getByTestId('host-timed-wrong').click()
  await expect(t.board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended', { timeout: 8000 })
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Tempo scaduto')
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Marco: 0 frasi risolte su 1')

  // Manche 3 ended by the Host before AVVIA TEMPO: never started, so nothing about its phrase appears, and no "starts with the clock" line next to "Manche conclusa".
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('phrases-exhausted')).toBeVisible()
  await h.getByTestId('allow-repeat').click()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
  await h.getByTestId('host-end-round').click()
  await h.getByTestId('host-confirm-end-round').click()
  await expect(t.board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(t.board.page.getByTestId('board-timed-prestart')).toHaveCount(0)
  await expect(t.board.page.getByTestId('board-category')).toHaveCount(0)
  await expect(phrase).toHaveAttribute('data-letters', '0')
  for (const page of [h, s, m]) await noHorizontalScroll(page)
  await close(t)
})

test('Flash Progressive: last step with nobody left to buzz offers a confirmed end, never a phantom step', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  await h.getByTestId('setup-mode').selectOption('flash_progressive')
  await h.getByTestId('setup-start').click()
  for (let step = 0; step < 3; step++) await h.getByTestId('host-flash-show').click()
  for (const role of [t.stefano, t.marco]) {
    await expect(h.getByTestId('host-flash-exhausted')).toHaveCount(0)
    await role.page.getByTestId('player-solve').click()
    await h.getByTestId('host-flash-wrong').click()
    await expect(role.page.getByTestId('player-turn-state')).toContainText('Nessun altro tentativo')
  }
  await expect(h.getByTestId('host-flash-exhausted')).toContainText('Termina manche')
  await expect(h.getByTestId('host-guidance')).toContainText('Tutti esclusi')
  await expect(h.getByTestId('host-current-turn')).not.toContainText('aperta a tutti')
  await expect(t.board.page.getByTestId('board-engine-status')).toContainText('Tentativi esauriti')
  await h.reload()
  await expect(h.getByTestId('host-flash-exhausted')).toBeVisible()
  await h.getByTestId('host-end-round').click()
  await h.getByTestId('host-confirm-end-round').click()
  await expect(h.getByTestId('setup-start')).toBeVisible()
  await expect(t.board.page.getByTestId('board-winner')).toHaveCount(0)
  await close(t)
})
