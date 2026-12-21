import { test, expect, type Browser, type Page } from '@playwright/test'
import { gameIdByCode, setBonus } from '../../support/game-fixtures'
import { openE2eDatabase } from '../support/game-db'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole, type RolePage } from '../support/lobby'

/**
 * Classic engine end to end (production server, Host + Board + two
 * Players in separate contexts). Outcomes are deterministic without any
 * server hook: the tag `proverbi` selects the only phrase "CHI DORME NON
 * PIGLIA PESCI", and the E2E fixture wheels (tests/e2e/fixtures/wheels) leave
 * exactly one sector the server may draw (Host-deactivated or consumed bonus
 * sectors are excluded from the draw). Bonus inventories are seeded in the
 * lobby, before the game starts.
 */

const PHRASE = 'CHI DORME NON PIGLIA PESCI'

type Table = { host: RolePage; board: RolePage; stefano: RolePage; marco: RolePage; code: string; close(): Promise<void>; boardFrames: string[]; playerFrames: string[] }

async function table(browser: Browser, baseURL: string, setup: { wheel: string; deactivate?: string[]; seed?: (db: ReturnType<typeof openE2eDatabase>, gameId: string) => void }): Promise<Table> {
  const monitor = new ExternalRequestMonitor(baseURL)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const stefano = await openRole(browser, PHONE, monitor)
  const marco = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(stefano.page, localPath(lobby.joinUrl), 'Stefano')
  await joinAs(marco.page, localPath(lobby.joinUrl), 'Marco')
  await board.page.goto(localPath(lobby.boardUrl))
  if (setup.seed) {
    const db = openE2eDatabase()
    try {
      setup.seed(db, gameIdByCode(db, lobby.code))
    } finally {
      db.close()
    }
  }
  const boardFrames: string[] = []
  const playerFrames: string[] = []
  board.page.on('websocket', (socket) => socket.on('framereceived', (frame) => boardFrames.push(String(frame.payload))))
  marco.page.on('websocket', (socket) => socket.on('framereceived', (frame) => playerFrames.push(String(frame.payload))))

  const h = host.page
  await h.getByTestId('setup-tag').selectOption('proverbi')
  await h.getByTestId('setup-wheel').selectOption(setup.wheel)
  for (const type of setup.deactivate ?? []) await h.getByTestId('setup-bonus').and(h.locator(`[data-type="${type}"]`)).locator('input').uncheck()
  await h.getByTestId('setup-start').click()
  await expect(h.getByTestId('host-round')).toBeVisible()
  await expect(stefano.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  return {
    host,
    board,
    stefano,
    marco,
    code: lobby.code,
    boardFrames,
    playerFrames,
    async close() {
      expect(monitor.external).toEqual([])
      for (const role of [host, board, stefano, marco]) await role.context.close()
    }
  }
}

async function phase(page: Page, value: string): Promise<void> {
  await expect(page.getByTestId('player-actions')).toHaveAttribute('data-phase', value)
}

async function callConsonant(page: Page, letter: string): Promise<void> {
  await page.getByTestId('player-consonant').and(page.locator(`[data-letter="${letter}"]`)).click()
  await page.getByTestId('player-consonant-cta').click()
}

const scoreCard = (board: Page, username: string) => board.getByTestId('score-card').filter({ has: board.getByTestId('score-card-name').getByText(username, { exact: true }) })

test('[mode:classic][scn:round][scn:vowel][scn:no-leak] full Classic round: Host config, server spins, consonants, vowel, spoken answers judged by the Host', async ({ browser, baseURL }) => {
  // The Shield sector is deactivated for this round: the only sector the server may draw is 500 €.
  const t = await table(browser, baseURL as string, { wheel: 'e2e-bonus', deactivate: ['shield'] })
  const { host, board, stefano, marco } = t
  const s = stefano.page
  const m = marco.page
  const h = host.page

  // Locked active set: the inactive sector stays on the wheel, marked, never drawn.
  await expect(h.getByTestId('host-active-bonuses')).toContainText('nessuno')
  await expect(h.getByTestId('host-bonus-sector')).toHaveAttribute('data-state', 'inactive')
  await expect(s.getByTestId('player-wheel').getByTestId('wheel-sector').first()).toHaveAttribute('data-state', 'inactive')

  // Stefano spins: server-driven result, then only the consonant; P is there twice → 1.000 €, same player.
  await s.getByTestId('player-spin').click()
  await phase(s, 'awaiting_consonant')
  await expect(board.page.getByTestId('board-wheel')).toBeVisible()
  await expect(board.page.getByTestId('game-wheel')).toHaveAttribute('data-sector-index', '1')
  // The Board tells the result once the wheel stops.
  await expect(board.page.getByTestId('board-engine-status')).toContainText('La ruota sta girando')
  await expect(board.page.locator('figcaption')).not.toContainText('Ultimo risultato')
  await expect(board.page.getByTestId('board-engine-status')).toContainText('sceglie una consonante', { timeout: 10_000 })
  await expect(board.page.locator('figcaption')).toContainText('Ultimo risultato')
  // The phone keeps a cropped rim with the server-selected sector at the pointer.
  const geometry = await s.getByTestId('player-wheel').evaluate((box) => {
    const canvas = box.querySelector('canvas')!.getBoundingClientRect()
    const frame = box.getBoundingClientRect()
    return { ratio: canvas.width / frame.height, offset: Math.abs(canvas.x + canvas.width / 2 - frame.x - frame.width / 2) }
  })
  expect(geometry.ratio).toBeGreaterThan(3)
  expect(geometry.offset).toBeLessThan(2)
  // No turn timer in Classic.
  await expect(board.page.getByRole('timer')).toHaveCount(0)
  await expect(s.getByTestId('player-solve')).toHaveCount(0)
  await expect(s.getByTestId('player-consonant-value')).toHaveText('500 €')
  await expect(s.getByTestId('player-guidance')).toContainText('Scegli una consonante')
  await callConsonant(s, 'P')
  await phase(s, 'awaiting_action')
  await expect(s.getByTestId('player-round-score')).toHaveText('1.000 €')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '2')
  await expect(scoreCard(board.page, 'Stefano').getByTestId('score-card-round')).toContainText('1.000')

  // Consonant miss: the turn passes to Marco.
  await s.getByTestId('player-spin').click()
  await phase(s, 'awaiting_consonant')
  await callConsonant(s, 'Z')
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'waiting')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(s.getByTestId('player-round-score')).toHaveText('1.000 €')

  // Marco: C (×2) → 1.000 €, then buys I (four tiles): 500 € charged, same player.
  await m.getByTestId('player-spin').click()
  await phase(m, 'awaiting_consonant')
  await callConsonant(m, 'C')
  await phase(m, 'awaiting_action')
  await expect(m.getByTestId('player-round-score')).toHaveText('1.000 €')
  await m.getByTestId('player-vowel-letter').filter({ hasText: 'I' }).click()
  await m.getByTestId('player-vowel-cta').click()
  await expect(m.getByTestId('player-round-score')).toHaveText('500 €')
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '8')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')

  // Wrong spoken answer: the Host sees the solution beside CORRETTA / ERRATA; the turn passes.
  await m.getByTestId('player-solve').click()
  await phase(m, 'awaiting_judgement')
  await expect(m.getByTestId('player-awaiting-judgement')).toBeVisible()
  await expect(h.getByTestId('host-judgement-solution')).toHaveText(PHRASE)
  await expect(board.page.getByTestId('board-engine-status')).toContainText('risponde a voce', { timeout: 10_000 })
  await h.getByTestId('host-judge-wrong').click()
  await expect(s.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(m.getByTestId('player-round-score')).toHaveText('500 €')

  // Board and Player never received the solution while the round was active.
  for (const frame of [...t.boardFrames, ...t.playerFrames]) expect(frame).not.toContain('PIGLIA')
  for (const page of [board.page, s, m]) expect(await page.content()).not.toContain('PIGLIA')

  // Correct answer: round concluded, only the solver's round balance goes to the total, full phrase shown.
  await s.getByTestId('player-solve').click()
  await phase(s, 'awaiting_judgement')
  await h.getByTestId('host-judge-correct').click()
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(board.page.getByTestId('board-winner')).toHaveText('Vince Stefano')
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '22')
  await expect(scoreCard(board.page, 'Stefano').getByTestId('score-card-total')).toHaveText('1.000')
  await expect(scoreCard(board.page, 'Marco').getByTestId('score-card-total')).toHaveText('0')
  await expect(m.getByTestId('player-game')).toHaveAttribute('data-state', 'round_ended')
  await expect(m.getByTestId('player-winner')).toHaveText('Vince Stefano!')
  await expect(m.getByTestId('player-board').locator('[data-state="hidden"]')).toHaveCount(0)
  await expect(h.getByTestId('host-winner')).toHaveText('Stefano')
  await t.close()
})

test('bankruptcy with and without the automatic Shield', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, {
    wheel: 'e2e-bankrupt',
    seed: (db, gameId) => {
      setBonus(db, gameId, 'Stefano', 'shield', 1)
      db.prepare('UPDATE players SET score = ? WHERE game_id = ? AND username = ?').run(3000, gameId, 'Stefano')
      db.prepare('UPDATE players SET score = ? WHERE game_id = ? AND username = ?').run(2000, gameId, 'Marco')
    }
  })
  const { host, board, stefano, marco } = t
  const h = host.page
  for (const [name, round] of [['Stefano', '800'], ['Marco', '600']] as const) {
    await h.getByTestId('host-tab-players').click()
    await h.getByRole('button', { name: `Correggi il punteggio di ${name}` }).click()
    await h.getByTestId('score-round-input').fill(round)
    await h.getByTestId('score-save').click()
    await expect(h.getByTestId('score-save')).toHaveCount(0)
  }
  await expect(stefano.page.getByTestId('player-round-score')).toHaveText('800 €')
  const shield = stefano.page.getByTestId('player-bonus').and(stefano.page.locator('[data-type="shield"]'))
  await expect(shield.getByTestId('player-bonus-quantity')).toHaveText('x1')

  // Bancarotta totale with a Shield: 1 Shield consumed, nothing lost, the turn passes anyway.
  await stefano.page.getByTestId('player-spin').click()
  await expect(marco.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(shield.getByTestId('player-bonus-quantity')).toHaveText('x0')
  await expect(stefano.page.getByTestId('player-round-score')).toHaveText('800 €')
  await expect(scoreCard(board.page, 'Stefano').getByTestId('score-card-total')).toHaveText('3.000')
  await expect(stefano.page.getByTestId('player-last-event')).toContainText('Scudo')

  // Without a Shield: round balance and accumulated total both go to zero; the turn passes.
  await marco.page.getByTestId('player-spin').click()
  await expect(stefano.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await expect(marco.page.getByTestId('player-round-score')).toHaveText('0 €')
  await expect(scoreCard(board.page, 'Marco').getByTestId('score-card-total')).toHaveText('0', { timeout: 10000 })
  await expect(board.page.getByTestId('board-engine-status')).toContainText('Bancarotta totale', { timeout: 10_000 })
  await t.close()
})

test('Jolly: numbered hidden tiles on Board and phones, cancel without cost, Player tap and Host confirmation', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-money', seed: (db, gameId) => setBonus(db, gameId, 'Stefano', 'joker', 2) })
  const { host, board, stefano } = t
  const s = stefano.page
  const joker = s.getByTestId('player-bonus').and(s.locator('[data-type="joker"]'))

  await s.getByTestId('player-joker').click()
  await phase(s, 'joker_select_tile')
  // 22 hidden letter tiles numbered 1…22 on the Board (display only) and on the Player board.
  await expect(board.page.getByTestId('phrase-board').locator('[data-number]')).toHaveCount(22)
  await expect(board.page.getByTestId('phrase-board').locator('[data-number="1"]')).toHaveCount(1)
  await expect(s.getByTestId('player-joker-picker-tile')).toHaveCount(22)

  // Cancel before a valid choice: nothing consumed.
  await s.getByTestId('player-joker-cancel').click()
  await phase(s, 'awaiting_action')
  await expect(joker.getByTestId('player-bonus-quantity')).toHaveText('x2')
  await expect(board.page.getByTestId('phrase-board').locator('[data-number]')).toHaveCount(0)

  // Tile 1 is the C of CHI: both C tiles are revealed, no money, 1 Jolly, same player.
  await s.getByTestId('player-joker').click()
  await phase(s, 'joker_select_tile')
  await s.getByTestId('player-joker-picker-tile').and(s.locator('[data-tile="1"]')).click()
  await s.getByTestId('player-joker-picker-confirm').click()
  await phase(s, 'awaiting_action')
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '2')
  await expect(joker.getByTestId('player-bonus-quantity')).toHaveText('x1')
  await expect(s.getByTestId('player-round-score')).toHaveText('0 €')

  // Spoken number confirmed by the Host: tile 1 is now the H.
  await s.getByTestId('player-joker').click()
  await expect(host.page.getByTestId('host-joker')).toBeVisible()
  await host.page.getByTestId('host-joker-picker-tile').and(host.page.locator('[data-tile="1"]')).click()
  await host.page.getByTestId('host-joker-picker-confirm').click()
  await phase(s, 'awaiting_action')
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '3')
  await expect(joker.getByTestId('player-bonus-quantity')).toHaveText('x0')
  await expect(s.getByTestId('player-joker')).toHaveCount(0)
  await t.close()
})

test('Moltiplicatore x2: USA ORA arms one Double, the money spin commits it, the consonant consumes it', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-money', seed: (db, gameId) => setBonus(db, gameId, 'Stefano', 'double', 1) })
  const { board, stefano } = t
  const s = stefano.page
  const double = s.getByTestId('player-bonus').and(s.locator('[data-type="double"]'))

  await s.getByTestId('player-double').click()
  await expect(s.getByTestId('player-double-armed')).toBeVisible()
  // Armed: only the spin remains; the unit is not consumed yet.
  await expect(s.getByTestId('player-vowel')).toHaveCount(0)
  await expect(s.getByTestId('player-solve')).toHaveCount(0)
  await expect(double.getByTestId('player-bonus-quantity')).toHaveText('x1')
  await expect(board.page.getByTestId('board-engine-status')).toContainText('x2')

  await s.getByTestId('player-spin').click()
  await phase(s, 'awaiting_consonant')
  await expect(s.getByTestId('player-consonant-value')).toHaveText('2.000 €')
  // N appears twice (NON): 2 × 1.000 × 2 = 4.000 €, Double consumed, same player.
  await callConsonant(s, 'N')
  await phase(s, 'awaiting_action')
  await expect(s.getByTestId('player-round-score')).toHaveText('4.000 €')
  await expect(double.getByTestId('player-bonus-quantity')).toHaveText('x0')
  await expect(s.getByTestId('player-double-armed')).toHaveCount(0)
  await t.close()
})

test('a bonus sector already awarded in the round stays visible but is never drawn again', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-bonus' })
  const { host, stefano } = t
  const h = host.page
  await expect(h.getByTestId('host-bonus-sector')).toHaveAttribute('data-state', 'available')
  // Earlier landing on the only Shield instance of this round (fixture): the instance is consumed.
  const db = openE2eDatabase()
  try {
    const gameId = gameIdByCode(db, t.code)
    const { current_round_id: roundId } = db.prepare('SELECT current_round_id FROM games WHERE id = ?').get(gameId) as { current_round_id: string }
    db.prepare("INSERT INTO round_bonus_awards (round_id, sector_id, bonus_type, player_id, awarded_at) VALUES (?, 'b1', 'shield', NULL, ?)").run(roundId, new Date().toISOString())
  } finally {
    db.close()
  }
  await stefano.page.getByTestId('player-spin').click()
  await phase(stefano.page, 'awaiting_consonant')
  await expect(stefano.page.getByTestId('player-consonant-value')).toHaveText('500 €')
  await expect(h.getByTestId('host-bonus-sector')).toHaveAttribute('data-state', 'consumed')
  await expect(stefano.page.getByTestId('player-wheel').getByTestId('wheel-sector').first()).toHaveAttribute('data-state', 'consumed')
  const shield = stefano.page.getByTestId('player-bonus').and(stefano.page.locator('[data-type="shield"]'))
  await expect(shield.getByTestId('player-bonus-quantity')).toHaveText('x0')
  await t.close()
})

test('the Board animates the server spin in every round (event sequence restarts per round)', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-money' })
  const { host, board, stefano, marco } = t
  const s = stefano.page
  const h = host.page
  // Round 1 reaches a high event sequence: spin, N, spin, C, answer, CORRETTA.
  for (const letter of ['N', 'C']) {
    await s.getByTestId('player-spin').click()
    await phase(s, 'awaiting_consonant')
    await callConsonant(s, letter)
    await phase(s, 'awaiting_action')
  }
  await s.getByTestId('player-solve').click()
  await phase(s, 'awaiting_judgement')
  await h.getByTestId('host-judge-correct').click()
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')

  // Round 2 (other phrase: the only one not used yet), Marco opens it: his first spin is animated on the Board.
  await h.getByTestId('setup-tag').selectOption('')
  await h.getByTestId('setup-start').click()
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'active')
  await expect(marco.page.getByTestId('player-game')).toHaveAttribute('data-state', 'my_turn')
  await marco.page.getByTestId('player-spin').click()
  await expect(board.page.getByTestId('board-wheel')).toBeVisible()
  await expect(board.page.getByTestId('game-wheel')).toHaveAttribute('data-sector-index', '0')
  await expect(board.page.getByTestId('board-engine-status')).toContainText('Marco sceglie una consonante', { timeout: 10_000 })
  await t.close()
})

test('24-sector close-up stays centered on the same spin on TV and phone', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-dense' })
  try {
    const phone = t.stefano.page
    const tv = t.board.page
    await phone.setViewportSize({ width: 320, height: 640 })
    await tv.setViewportSize({ width: 1280, height: 720 })
    await expect(phone.getByTestId('wheel-sector')).toHaveCount(24)
    await phone.getByTestId('player-spin').click()
    const boardWheel = tv.getByTestId('game-wheel')
    await expect(boardWheel).toHaveAttribute('data-animating', 'true')
    const index = await boardWheel.getAttribute('data-sector-index')
    expect(Number(index)).toBeGreaterThanOrEqual(0)
    await expect(phone.getByTestId('game-wheel')).toHaveAttribute('data-sector-index', index!)
    await tv.setViewportSize({ width: 1920, height: 1080 })
    for (const page of [phone, tv]) {
      await expect.poll(() => page.getByTestId('game-wheel').evaluate((box) => {
        const canvas = box.querySelector('canvas')?.getBoundingClientRect()
        const frame = box.getBoundingClientRect()
        return !!canvas && canvas.width > 3 * frame.height && Math.abs(canvas.x + canvas.width / 2 - frame.x - frame.width / 2) < 2
      })).toBe(true)
    }
    await expect(boardWheel).toHaveAttribute('data-animating', 'false', { timeout: 10000 })
    await expect(boardWheel).toHaveAttribute('data-sector-index', index!)
  } finally {
    await t.close()
  }
})

test('Board audio is opt-in, local and silent on replay, mute and reconnect', async ({ browser, baseURL }) => {
  test.setTimeout(60_000)
  const t = await table(browser, baseURL as string, { wheel: 'e2e-money' })
  const board = t.board.page
  const phone = t.stefano.page
  await expect(phone.getByTestId('board-audio')).toHaveCount(0)
  await board.evaluate(() => {
    const original = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      document.body.dataset.sounds = String(Number(document.body.dataset.sounds ?? '0') + 1)
      return original.call(this)
    }
  })
  const sounds = () => board.evaluate(() => Number(document.body.dataset.sounds ?? '0'))
  const toggle = board.getByTestId('board-audio')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  expect(await sounds()).toBe(0)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await toggle.hover()
  await board.getByRole('slider').press('Home')
  await board.getByRole('slider').press('ArrowRight')
  const baseline = await sounds()
  expect(baseline).toBeGreaterThan(0)
  await phone.getByTestId('player-spin').click()
  await expect.poll(sounds).toBeGreaterThan(baseline)
  await expect(board.getByTestId('board-round')).toHaveAttribute('data-accent', 'land', { timeout: 10000 })
  await t.board.context.setOffline(true)
  await expect(board.getByTestId('board-wheel')).toHaveCount(0)
  await callConsonant(phone, 'P')
  await phase(phone, 'awaiting_action')
  const count = await sounds()
  await t.board.context.setOffline(false)
  await expect(board.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '2', { timeout: 15000 })
  expect(await sounds()).toBe(count)
  await expect(board.getByTestId('score-change')).toHaveCount(0)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await phone.getByTestId('player-solve').click()
  await expect(board.getByTestId('board-engine-status')).toContainText('risponde a voce')
  expect(await sounds()).toBe(count)
  await board.reload()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.hover()
  await expect(board.getByRole('slider')).toHaveValue('1')
  await t.close()
})

test('blocked audio does not prevent reduced-motion play or score feedback', async ({ browser, baseURL }) => {
  const t = await table(browser, baseURL as string, { wheel: 'e2e-money' })
  const board = t.board.page
  await board.emulateMedia({ reducedMotion: 'reduce' })
  await board.evaluate(() => { AudioContext.prototype.resume = () => Promise.reject(new Error('blocked')) })
  await board.getByTestId('board-audio').click()
  await expect(board.getByText('Audio non disponibile')).toBeVisible()
  await t.stefano.page.getByTestId('player-spin').click()
  await expect(board.getByTestId('board-engine-status')).toContainText('sceglie una consonante')
  await callConsonant(t.stefano.page, 'P')
  await expect(board.getByTestId('score-change')).toContainText('+')
  await expect(board.locator('.sf-tile-flash').first()).toHaveCSS('animation-name', 'none')
  await t.close()
})
