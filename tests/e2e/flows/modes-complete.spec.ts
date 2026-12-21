import { join } from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole, type RolePage } from '../support/lobby'

/**
 * Completeness flows for the six modes (real UI; no server hook). Titles carry the coverage
 * tags read by tests/e2e/support/matrix.mjs: `[mode:<id>]` and `[scn:<id>]` (see tests/e2e/README.md).
 *
 * Deterministic: the tag `proverbi` selects the only phrase "CHI DORME NON PIGLIA PESCI"; the fixture
 * wheel `e2e-bonus` (Shield deactivated) leaves one drawable sector (500 EUR); every deadline is
 * decided by the server with short windows, and no click races a deadline.
 */

const PHRASE = 'CHI DORME NON PIGLIA PESCI'
// A distinctive fragment: it must never reach a Board, a Player or a websocket frame while the round is active.
const SECRET = 'PIGLIA'

type Table = {
  host: RolePage
  board: RolePage
  stefano: RolePage
  marco: RolePage
  code: string
  joinPath: string
  frames: string[]
  monitor: ExternalRequestMonitor
  close(): Promise<void>
}

/** Host, Board and two phones in separate contexts; websocket frames of every non-Host role are collected. */
async function table(browser: Browser, baseURL: string): Promise<Table> {
  const monitor = new ExternalRequestMonitor(baseURL)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const stefano = await openRole(browser, PHONE, monitor)
  const marco = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(stefano.page, localPath(lobby.joinUrl), 'Stefano')
  await joinAs(marco.page, localPath(lobby.joinUrl), 'Marco')
  await board.page.goto(localPath(lobby.boardUrl))
  const frames: string[] = []
  for (const role of [board, stefano, marco]) role.page.on('websocket', (socket) => socket.on('framereceived', (frame) => frames.push(String(frame.payload))))
  return {
    host,
    board,
    stefano,
    marco,
    code: lobby.code,
    joinPath: localPath(lobby.joinUrl),
    frames,
    monitor,
    async close() {
      expect(monitor.external).toEqual([])
      for (const role of [host, board, stefano, marco]) await role.context.close()
    }
  }
}

const phase = (page: Page, value: string) => expect(page.getByTestId('player-actions')).toHaveAttribute('data-phase', value)
const state = (page: Page, value: string) => expect(page.getByTestId('player-game')).toHaveAttribute('data-state', value)
const revealed = (page: Page) => page.getByTestId('phrase-board').first()

/** No client may hold the solution while the round is active: DOM of every page and every received frame. */
async function expectNoSolution(t: Table, pages: Page[]): Promise<void> {
  for (const frame of t.frames) expect(frame).not.toContain(SECRET)
  for (const page of pages) expect(await page.content()).not.toContain(SECRET)
}

/**
 * Brief connectivity loss of one phone: the browser goes offline, the realtime connection
 * is reported lost, then restored and the state is resynchronised by the server.
 */
async function blip(role: RolePage, whileOffline?: () => Promise<void>): Promise<void> {
  await role.context.setOffline(true)
  await expect(role.page.getByTestId('connection-notice')).toBeVisible({ timeout: 15_000 })
  await whileOffline?.()
  await role.context.setOffline(false)
  await expect(role.page.getByTestId('connection-notice')).toHaveCount(0, { timeout: 30_000 })
}

/** A second tab of the same browser (same cookies) resumes the same player seat. */
async function resumeInNewTab(role: RolePage, t: Table, name: string): Promise<Page> {
  const tab = await role.context.newPage()
  await tab.goto(t.joinPath)
  await expect(tab.getByRole('heading', { level: 1 })).toHaveText(`Ciao ${name}`)
  return tab
}

async function startWheelMode(t: Table, mode: 'classic' | 'hidden_used_letters', duplicateRule: 'avviso' | 'perdi_turno'): Promise<void> {
  const h = t.host.page
  await h.getByTestId('setup-mode').selectOption(mode)
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('setup-wheel').selectOption('e2e-bonus')
  await h.getByTestId('setup-bonus').and(h.locator('[data-type="shield"]')).locator('input').uncheck()
  if (mode === 'hidden_used_letters') await h.getByTestId('setup-duplicate-rule').selectOption(duplicateRule)
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-round')).toBeVisible()
  await state(t.stefano.page, 'my_turn')
}

async function callConsonant(page: Page, letter: string): Promise<void> {
  await page.getByTestId('player-consonant').and(page.locator(`[data-letter="${letter}"]`)).click()
  await page.getByTestId('player-consonant-cta').click()
}

test('[mode:hidden_used_letters][scn:round][scn:vowel][scn:no-leak] Hidden Used Letters: vowel purchase, a repeated vowel is paid without a reveal, used letters stay hidden, the round is won', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const { board, stefano, marco } = t
  const s = stefano.page
  const m = marco.page
  await startWheelMode(t, 'hidden_used_letters', 'perdi_turno')
  await expect(board.page.getByTestId('board-mode')).toContainText('Lettere nascoste')
  await expect(board.page.getByTestId('vowel-cost')).toBeVisible()

  // Spin (the only drawable sector is 500 EUR) and call P (two tiles): 1.000 EUR, the same player continues.
  await s.getByTestId('player-spin').click()
  await phase(s, 'awaiting_consonant')
  await callConsonant(s, 'P')
  await phase(s, 'awaiting_action')
  await expect(s.getByTestId('player-round-score')).toHaveText('1.000 €')
  await expect(revealed(board.page)).toHaveAttribute('data-revealed', '2')

  // Vowel purchase: I (four tiles) costs the vowel price, the same player continues.
  await s.getByTestId('player-vowel-letter').filter({ hasText: 'I' }).click()
  await s.getByTestId('player-vowel-cta').click()
  await expect(s.getByTestId('player-round-score')).toHaveText('500 €')
  await expect(revealed(board.page)).toHaveAttribute('data-revealed', '6')
  await state(s, 'my_turn')

  // Used letters are never listed, on the Board or on the phones.
  for (const page of [board.page, s, m]) {
    await expect(page.getByTestId('used-letters')).toHaveCount(0)
    await expect(page.getByTestId('player-used-letters')).toHaveCount(0)
  }

  // The same vowel again (perdi_turno): paid, nothing new is revealed, the turn passes.
  await s.getByTestId('player-vowel-letter').filter({ hasText: 'I' }).click()
  await s.getByTestId('player-vowel-cta').click()
  await expect(s.getByTestId('player-round-score')).toHaveText('0 €')
  await expect(revealed(board.page)).toHaveAttribute('data-revealed', '6')
  await state(s, 'waiting')
  await state(m, 'my_turn')
  await expectNoSolution(t, [board.page, s, m])

  // Marco answers aloud; the Host judges CORRETTA: the round is concluded, used letters are still never listed.
  await m.getByTestId('player-solve').click()
  await t.host.page.getByTestId('host-judge-correct').click()
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(board.page.getByTestId('board-winner')).toHaveText('Vince Marco')
  await expect(revealed(board.page)).toHaveAttribute('data-revealed', '22')
  await t.close()
})

const WHEEL_MODES = [
  { mode: 'classic', label: 'Classic' },
  { mode: 'hidden_used_letters', label: 'Hidden Used Letters' }
] as const

for (const { mode, label } of WHEEL_MODES) {
test(`[mode:${mode}][scn:reload][scn:offline][scn:double-click][scn:resume][scn:no-leak] ${label} survives reloads, a connection blip, duplicated clicks and a reopened tab mid-turn`, async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const b = t.board.page
  await startWheelMode(t, mode, 'avviso')

  // Duplicated click on SPIN: a single spin is accepted (the wheel only waits for one consonant).
  await s.getByTestId('player-spin').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await phase(s, 'awaiting_consonant')
  await expect(b.getByTestId('board-engine-status')).toContainText('sceglie una consonante', { timeout: 10_000 })

  // Reload of every role mid-turn: same state, same player, nothing lost.
  await s.reload()
  await phase(s, 'awaiting_consonant')
  await state(s, 'my_turn')
  await b.reload()
  await expect(b.getByTestId('board-engine-status')).toContainText('sceglie una consonante', { timeout: 10_000 })
  await h.reload()
  await expect(h.getByTestId('host-round')).toBeVisible()
  await state(m, 'waiting')

  // Brief connection loss of the player whose turn it is: the server keeps the turn.
  await blip(t.stefano)
  await phase(s, 'awaiting_consonant')

  // Duplicated click on the consonant button: charged once.
  await s.getByTestId('player-consonant').and(s.locator('[data-letter="P"]')).click()
  await s.getByTestId('player-consonant-cta').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await phase(s, 'awaiting_action')
  await expect(s.getByTestId('player-round-score')).toHaveText('1.000 €')
  await expect(revealed(b)).toHaveAttribute('data-revealed', '2')

  // Reopened tab: the session cookie resumes the same seat, in the same turn, and the old tab stays consistent.
  const tab = await resumeInNewTab(t.stefano, t, 'Stefano')
  await state(tab, 'my_turn')
  await expect(tab.getByTestId('player-round-score')).toHaveText('1.000 €')
  await tab.close()

  // A letter already called: Hidden Used Letters with `avviso` refuses it without a penalty, Classic accepts the call and passes the turn.
  await s.getByTestId('player-spin').click()
  await phase(s, 'awaiting_consonant')
  await callConsonant(s, 'P')
  if (mode === 'hidden_used_letters') {
    await expect(s.getByTestId('player-round-score')).toHaveText('1.000 €')
    await state(s, 'my_turn')
    await expect(b.getByTestId('used-letters')).toHaveCount(0)
  } else {
    await state(s, 'waiting')
    await state(m, 'my_turn')
    await expect(b.getByTestId('used-letters')).toBeVisible()
  }
  await expectNoSolution(t, [b, s, m])
  await t.close()
})
}

// ---------------------------------------------------------------------------------------------
// Flash and Flash Progressive (same engine family): the Host shows, phones buzz in.

const FLASH_MODES = [
  { mode: 'flash', tiles: 4, label: 'Flash' },
  { mode: 'flash_progressive', tiles: 3, label: 'Flash Progressive' }
] as const

async function startFlash(t: Table, mode: 'flash' | 'flash_progressive', seconds: number): Promise<void> {
  const h = t.host.page
  await h.getByTestId('setup-mode').selectOption(mode)
  await h.getByTestId('setup-tag').selectOption('proverbi')
  if (mode === 'flash') await h.getByTestId('setup-flash-tiles').fill('4')
  await h.getByTestId('setup-flash-seconds').fill(String(seconds))
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'open')
  await state(t.stefano.page, 'buzz_open')
  await state(t.marco.page, 'buzz_open')
}

for (const { mode, tiles, label } of FLASH_MODES) {
  test(`[mode:${mode}][scn:reload][scn:resume][scn:double-click][scn:no-leak] ${label}: reloads and a reopened tab during a flash, duplicated buzz, no early solution`, async ({ browser, baseURL }) => {
    const t = await table(browser, baseURL as string)
    const h = t.host.page
    const s = t.stefano.page
    const m = t.marco.page
    const b = t.board.page
    // A 15 s window keeps the tiles on screen while every role reloads.
    await startFlash(t, mode, 15)
    await h.getByTestId('host-flash-show').click()
    await expect(revealed(b)).toHaveAttribute('data-revealed', String(tiles))

    await s.reload()
    await expect(s.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-revealed', String(tiles))
    await m.reload()
    await expect(m.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-revealed', String(tiles))
    await b.reload()
    await expect(revealed(b)).toHaveAttribute('data-revealed', String(tiles))
    await h.reload()
    await expect(h.getByTestId('host-flash')).toBeVisible()
    const tab = await resumeInNewTab(t.marco, t, 'Marco')
    await expect(tab.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-revealed', String(tiles))
    await tab.close()

    // Duplicated buzz: one answer in progress, the other player waits, the tiles are hidden at once.
    await s.getByTestId('player-solve').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
    await expect(s.getByTestId('player-awaiting-judgement')).toBeVisible()
    await state(m, 'waiting')
    await expect(revealed(b)).toHaveAttribute('data-revealed', '0', { timeout: 2000 })
    await expect(b.getByTestId('board-engine-status')).toContainText('Stefano risponde a voce')

    // Reload of every role while the answer waits for the Host: still the same single answer.
    await s.reload()
    await expect(s.getByTestId('player-awaiting-judgement')).toBeVisible()
    await b.reload()
    await expect(b.getByTestId('board-engine-status')).toContainText('Stefano risponde a voce')
    await h.reload()
    await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'awaiting_judgement')
    await expect(h.getByTestId('host-flash-solution')).toHaveText(PHRASE)
    await state(m, 'waiting')
    await expectNoSolution(t, [b, s, m])

    await h.getByTestId('host-flash-correct').click()
    await expect(b.getByTestId('board-winner')).toHaveText('Vince Stefano')
    await t.close()
  })

  test(`[mode:${mode}][scn:offline][scn:expiry-offline][scn:double-click] ${label}: a flash that expires while a phone is offline leaves it consistent, and a duplicated SHOW is one flash`, async ({ browser, baseURL }) => {
    const t = await table(browser, baseURL as string)
    const h = t.host.page
    const s = t.stefano.page
    const m = t.marco.page
    const b = t.board.page
    await startFlash(t, mode, 2)

    // Marco loses the connection; the flash (two clicks in a row on SHOW) happens and expires on the server meanwhile.
    await blip(t.marco, async () => {
      await h.getByTestId('host-flash-show').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
      await expect(revealed(b)).toHaveAttribute('data-revealed', String(tiles))
      await expect(revealed(b)).toHaveAttribute('data-revealed', '0', { timeout: 8000 })
    })
    // Back online: the tiles are hidden, the buzz is open, and it was a single flash.
    await expect(m.getByTestId('player-board').getByTestId('phrase-board')).toHaveAttribute('data-revealed', '0')
    await state(m, 'buzz_open')
    await expect(h.getByTestId('host-flash')).toHaveAttribute('data-count', '1')

    // The reconnected phone can buzz and the other phone is told to wait.
    await m.getByTestId('player-solve').click()
    await expect(m.getByTestId('player-awaiting-judgement')).toBeVisible()
    await state(s, 'waiting')
    await h.getByTestId('host-flash-wrong').click()
    await state(m, 'locked_out')
    await expectNoSolution(t, [b, s, m])
    await t.close()
  })
}

// ---------------------------------------------------------------------------------------------
// Reveal Rounds: server cycles with a turn timer per player.

async function startReveal(t: Table): Promise<void> {
  const h = t.host.page
  await h.getByTestId('setup-mode').selectOption('reveal_rounds')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
}

test('[mode:reveal_rounds][scn:offline][scn:expiry-offline] Reveal Rounds: both turns expire on the server while a phone is offline and it comes back consistent', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const b = t.board.page
  await startReveal(t)
  await h.getByTestId('host-reveal-custom').fill('3')
  await h.getByTestId('host-reveal-custom-apply').click()
  await expect(h.getByTestId('host-reveal-seconds')).toContainText('3 secondi')

  await blip(t.stefano, async () => {
    await h.getByTestId('host-reveal-start').click()
    // Stefano (offline) never acts: his turn and Marco's expire, then the cycle is over and waits for the Host.
    await playerPhase(m, 'player_turn')
    await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles', { timeout: 12_000 })
  })
  await expect(b.getByTestId('board-engine-status')).toContainText('Fine del giro 1')
  await state(s, 'waiting')
  await state(m, 'waiting')
  await expect(s.getByTestId('player-actions')).toHaveCount(0)
  await expect(h.getByTestId('host-reveal-seconds')).toContainText('3 secondi')

  // The next cycle never starts by itself, also after the reconnection.
  await s.waitForTimeout(1500)
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
  await expectNoSolution(t, [b, s, m])
  await t.close()
})

async function playerPhase(page: Page, value: string): Promise<void> {
  await expect(page.getByTestId('player-actions')).toHaveAttribute('data-phase', value)
}

test('[mode:reveal_rounds][scn:reload][scn:resume][scn:double-click][scn:no-leak] Reveal Rounds: reloads, a reopened tab and a duplicated answer click while a turn runs', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const b = t.board.page
  await startReveal(t)
  await h.getByTestId('host-reveal-preset').and(h.locator('[data-seconds="30"]')).click()
  await h.getByTestId('host-reveal-start').click()
  await playerPhase(s, 'player_turn')
  await expect(h.getByTestId('host-reveal-current')).toHaveText('Stefano')

  // Reload of every role during the running turn.
  await s.reload()
  await playerPhase(s, 'player_turn')
  await b.reload()
  await expect(b.getByRole('timer')).toBeVisible()
  await expect(b.getByTestId('board-engine-status')).toContainText('tocca a Stefano')
  await h.reload()
  await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'player_turn')
  await expect(h.getByTestId('host-reveal-current')).toHaveText('Stefano')
  const tab = await resumeInNewTab(t.stefano, t, 'Stefano')
  await playerPhase(tab, 'player_turn')
  await tab.close()
  await state(m, 'waiting')

  // Duplicated answer click: one answer, the timer is frozen for everybody.
  await s.getByTestId('player-solve').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await playerPhase(s, 'awaiting_judgement')
  await expect(h.getByTestId('host-reveal-answering')).toBeVisible()
  await expect(b.getByRole('timer')).toHaveAttribute('aria-label', /in pausa/)
  await s.reload()
  await expect(s.getByTestId('player-awaiting-judgement')).toContainText('Il tempo è fermo')
  await b.reload()
  await expect(b.getByRole('timer')).toHaveAttribute('aria-label', /in pausa/)
  await h.reload()
  await expect(h.getByTestId('host-reveal-solution')).toHaveText(PHRASE)
  await expectNoSolution(t, [b, s, m])

  // ERRATA: the turn passes to Marco with a fresh timer; CORRETTA concludes the round for him.
  await h.getByTestId('host-reveal-wrong').click()
  await playerPhase(m, 'player_turn')
  await m.getByTestId('player-solve').click()
  await playerPhase(m, 'awaiting_judgement')
  await h.getByTestId('host-reveal-correct').click()
  await expect(b.getByTestId('board-winner')).toHaveText('Vince Marco')
  await t.close()
})

// ---------------------------------------------------------------------------------------------
// Automatic games (no presenter): the PC Host screen conducts, the phone answers, up to the podium.

const AUTOMATIC_MODES = [
  { mode: 'hidden_used_letters', label: 'Hidden Used Letters' },
  { mode: 'reveal_rounds', label: 'Reveal Rounds' },
  { mode: 'flash', label: 'Flash' },
  { mode: 'flash_progressive', label: 'Flash Progressive' },
  { mode: 'timed', label: 'Timed' }
] as const

for (const { mode, label } of AUTOMATIC_MODES) {
  test(`[mode:${mode}][scn:automatic][scn:no-leak] ${label}: an automatic one-round game is won from the phone and ends on the podium`, async ({ browser, baseURL }) => {
    const monitor = new ExternalRequestMonitor(baseURL as string)
    const pc = await openRole(browser, TV, monitor)
    const phone = await openRole(browser, PHONE, monitor)
    try {
      const h = pc.page
      const p = phone.page
      const frames: string[] = []
      for (const page of [h, p]) page.on('websocket', (socket) => socket.on('framereceived', (frame) => frames.push(String(frame.payload))))
      const lobby = await createLobby(h)
      await joinAs(p, localPath(lobby.joinUrl), 'Ada')
      await h.getByTestId('setup-mode').selectOption(mode)
      await h.getByTestId('setup-tag').selectOption('proverbi')
      await h.getByTestId('setup-auto').check()
      // Shortest valid configurations: one phrase for the Timed run, 2 s flashes, no custom wheel.
      if (mode === 'timed') {
        await h.getByTestId('fit-timed-limit').click()
        await expect(h.getByTestId('setup-timed-phrases')).toHaveValue('1')
      }
      if (mode === 'flash' || mode === 'flash_progressive') await h.getByTestId('setup-flash-seconds').fill('2')
      await expect(h.getByTestId('setup-start')).toBeEnabled()
      await h.getByRole('heading', { name: 'Configura la partita' }).click()
      await h.keyboard.press('Alt+Enter')
      await expect(h.getByTestId('automatic-pc')).toBeVisible()

      // The phone answers when the server opens the window; the phrase never reaches clients before that.
      await p.getByTestId('player-solve').click({ timeout: 20_000 })
      for (const frame of frames) expect(frame).not.toContain(SECRET)
      await p.getByLabel('La tua soluzione').fill('chi dorme non piglia pesci')
      await p.getByText('Invia soluzione', { exact: true }).click()
      // Timed has no single winner banner: its run summary says how many phrases were solved.
      if (mode === 'timed') await expect(p.getByText('Ada: 1 frase risolta su 1', { exact: false }).first()).toBeVisible()
      else await expect(p.getByTestId('player-winner')).toBeVisible()
      // Last (only) round: the final standings follow on the PC and on the phone.
      await expect(h.getByTestId('final-result')).toContainText('Ada', { timeout: 15_000 })
      await expect(p.getByTestId('final-result')).toContainText('Ada')
      // Evidence runs (E2E_SHOTS=<dir>): the final podium of each mode.
      if (process.env.E2E_SHOTS) await h.screenshot({ path: join(process.env.E2E_SHOTS, `podium-automatic-${mode}.png`) })
      expect(monitor.external).toEqual([])
    } finally {
      await Promise.all([pc.context.close(), phone.context.close()])
    }
  })
}

// ---------------------------------------------------------------------------------------------
// Timed: a solo run on a server clock.

test('[mode:timed][scn:reload][scn:resume][scn:double-click][scn:offline][scn:expiry-offline][scn:no-leak] Timed: reloads, a reopened tab, a duplicated answer click and a server time-up while the runner is offline', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string)
  const h = t.host.page
  const s = t.stefano.page
  const m = t.marco.page
  const b = t.board.page
  await h.getByTestId('setup-mode').selectOption('timed')
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('fit-timed-limit').click()
  await h.getByTestId('setup-timed-duration').fill('30')
  // A 25 s penalty leaves a few seconds: the server clock ends the run after the wrong answer.
  await h.getByTestId('setup-timed-wrong').fill('25')
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
  await h.getByTestId('host-timed-start').click()
  await expect(s.getByTestId('player-timed-run')).toBeVisible()

  // Reload of every role during the run, then the same seat in a new tab.
  await s.reload()
  await expect(s.getByTestId('player-timed-run')).toBeVisible()
  await b.reload()
  await expect(b.getByRole('timer')).toBeVisible()
  await h.reload()
  await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'running')
  const tab = await resumeInNewTab(t.stefano, t, 'Stefano')
  await expect(tab.getByTestId('player-timed-run')).toBeVisible()
  await tab.close()
  await state(m, 'waiting')

  // Duplicated answer click: one answer, the clock stands still.
  await s.getByTestId('player-solve').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(s.getByTestId('player-awaiting-judgement')).toContainText('Il tempo è fermo')
  await expect(b.getByRole('timer')).toHaveAttribute('aria-label', /in pausa/)
  await s.reload()
  await expect(s.getByTestId('player-awaiting-judgement')).toContainText('Il tempo è fermo')
  await expectNoSolution(t, [b, s, m])

  // The runner loses the connection; the wrong answer costs 25 s and the server clock runs out meanwhile.
  await blip(t.stefano, async () => {
    await h.getByTestId('host-timed-wrong').click()
    await expect(b.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended', { timeout: 15_000 })
    await expect(b.getByTestId('board-engine-status')).toContainText('Tempo scaduto')
  })
  await expect(s.getByTestId('player-timed-run')).toHaveCount(0)
  await expect(s.getByText('Tempo scaduto').first()).toBeVisible()
  await t.close()
})
