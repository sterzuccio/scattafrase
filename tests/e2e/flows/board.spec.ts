import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { gameIdByCode, seedRound, updateRound, type SeedRoundInput } from '../../support/game-fixtures'
import { openE2eDatabase } from '../support/game-db'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole } from '../support/lobby'

/**
 * Board: in-game presentation on the production server. The round
 * state is seeded in the server's SQLite file (the engines that write it
 * are not driven here); the Board reloads to receive the new snapshot.
 */

const PHRASE = 'RITORNO AL FUTURO'
const HINTS = [
  { id: 'h1', text: 'Un viaggio nel tempo cambia il destino dei protagonisti.' },
  { id: 'h2', text: 'Una macchina del tempo molto famosa.' }
]

async function joinByApi(playwright: { request: { newContext(options: { baseURL: string }): Promise<APIRequestContext> } }, baseURL: string, code: string, names: string[]) {
  for (const username of names) {
    const context = await playwright.request.newContext({ baseURL })
    const response = await context.post('/api/lobby/join', { data: { code, username } })
    expect(response.status()).toBe(200)
    await context.dispose()
  }
}

/** Every payload the page receives from the realtime endpoint (polling bodies and WebSocket frames). */
function captureRealtime(page: Page): string[] {
  const payloads: string[] = []
  page.on('websocket', (socket) => socket.on('framereceived', (frame) => payloads.push(String(frame.payload))))
  page.on('response', async (response) => {
    if (response.url().includes('/socket.io/')) payloads.push(await response.text().catch(() => ''))
  })
  return payloads
}

async function seed(code: string, input: SeedRoundInput): Promise<void> {
  const db = openE2eDatabase()
  try {
    seedRound(db, gameIdByCode(db, code), input)
  } finally {
    db.close()
  }
}

async function update(code: string, change: Parameters<typeof updateRound>[2]): Promise<void> {
  const db = openE2eDatabase()
  try {
    updateRound(db, gameIdByCode(db, code), change)
  } finally {
    db.close()
  }
}

const CLASSIC: SeedRoundInput = {
  phrase: PHRASE,
  category: 'Cinema e film',
  plannedRounds: 3,
  hints: HINTS,
  selectedHintId: 'h1',
  showHints: true,
  revealLetters: 'OR',
  missedLetters: 'S',
  currentPlayer: 'Marco',
  scores: { Stefano: { score: 3450, roundScore: 2450 }, Marco: { score: 1200, roundScore: 1200 }, Giulia: { score: 900, roundScore: 900 }, Luca: {} }
}

test('Board shows a masked Classic round with turn, timer, hint and scores', async ({ browser, baseURL, playwright }) => {
  const monitor = new ExternalRequestMonitor(baseURL as string)
  const host = await openRole(browser, PHONE, monitor)
  const board = await openRole(browser, TV, monitor)
  const player = await openRole(browser, PHONE, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), 'Stefano')
  await joinByApi(playwright, baseURL as string, lobby.code, ['Marco', 'Giulia', 'Luca'])

  // Lobby still works on /board.
  await board.page.goto(localPath(lobby.boardUrl))
  await expect(board.page.getByTestId('board-lobby')).toBeVisible()
  await expect(board.page.getByTestId('board-player')).toHaveCount(4)

  const payloads = captureRealtime(board.page)
  await seed(lobby.code, { ...CLASSIC, timer: { durationMs: 30_000, endsAtMs: Date.now() + 25_000 } })
  await board.page.reload()

  const round = board.page.getByTestId('board-round')
  await expect(round).toBeVisible()
  await expect(board.page.getByTestId('board-lobby')).toHaveCount(0)
  await expect(board.page.getByTestId('board-mode')).toContainText('Classic')
  await expect(board.page.getByTestId('board-mode')).toContainText('Manche 1/3')
  await expect(board.page.getByTestId('board-category')).toContainText('Cinema e film')

  // Phrase: 15 letters, O and R revealed, every other tile carries no letter.
  const phrase = board.page.getByTestId('phrase-board')
  await expect(phrase).toHaveAttribute('data-letters', '15')
  await expect(phrase).toHaveAttribute('data-revealed', '6')
  await expect(phrase.locator('[data-testid="letter-tile"][data-state="revealed"]')).toHaveCount(6)
  await expect(phrase.locator('[data-testid="letter-tile"][data-state="hidden"]')).toHaveCount(9)
  const revealed = await phrase.locator('[data-testid="letter-tile"][data-state="revealed"]').allTextContents()
  expect([...new Set(revealed.map((text) => text.trim()))].sort()).toEqual(['O', 'R'])
  for (const text of await phrase.locator('[data-testid="letter-tile"][data-state="hidden"]').allTextContents()) expect(text.trim()).toBe('?')
  await expect(board.page.getByTestId('used-letters')).toContainText('Lettere usate')
  await expect(board.page.getByTestId('used-letters')).toContainText('S')

  // Turn, scores, timer, hint and vowel cost.
  await expect(board.page.getByTestId('current-turn-name')).toHaveText('Marco')
  const cards = board.page.getByTestId('score-card')
  await expect(cards).toHaveCount(4)
  const marco = cards.filter({ hasText: 'Marco' })
  await expect(marco).toHaveAttribute('data-current', 'true')
  await expect(marco).toContainText('Turno attivo')
  await expect(cards.filter({ hasText: 'Stefano' }).getByTestId('score-card-round')).toHaveText('2.450')
  await expect(cards.filter({ hasText: 'Stefano' }).getByTestId('score-card-total')).toHaveText('3.450')
  await expect(cards.filter({ hasText: 'Giulia' })).toContainText('Disconnesso')
  const timer = board.page.getByTestId('game-timer')
  await expect(timer).toHaveAttribute('role', 'timer')
  await expect(timer).toHaveAttribute('data-status', 'running')
  const seconds = Number(await board.page.getByTestId('game-timer-value').textContent())
  expect(seconds).toBeGreaterThan(15)
  expect(seconds).toBeLessThanOrEqual(25)
  await expect(board.page.getByTestId('hint-panel')).toHaveAttribute('data-state', 'on')
  await expect(board.page.getByTestId('hint-text')).toHaveText(HINTS[0]?.text ?? '')
  await expect(board.page.getByTestId('vowel-cost')).toContainText('500 €')

  // No solution anywhere: DOM, accessible text, realtime payloads.
  const html = await board.page.content()
  for (const secret of [PHRASE, 'RITORNO', 'FUTURO', HINTS[1]?.text ?? '']) expect(html).not.toContain(secret)
  await expect(phrase).toContainText('6 lettere scoperte su 15')
  expect(payloads.length).toBeGreaterThan(0)
  for (const payload of payloads) {
    for (const secret of ['RITORNO', 'FUTURO', HINTS[1]?.text ?? '', 'fixture-phrase']) expect(payload).not.toContain(secret)
  }

  // Read-only Board, offline.
  await expect(board.page.getByRole('button')).toHaveCount(1)
  await expect(board.page.getByRole('button')).toHaveAccessibleName('Attiva effetti sonori')
  expect(monitor.external).toEqual([])
  for (const role of [host, board, player]) await role.context.close()
})

test('Board switches live from the lobby to the round and flashes new reveals (no reload)', async ({ browser, baseURL, playwright }) => {
  const host = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  const player = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), 'Stefano')
  await joinByApi(playwright, baseURL as string, lobby.code, ['Marco'])
  await board.page.goto(localPath(lobby.boardUrl))
  await expect(board.page.getByTestId('board-lobby')).toBeVisible()

  // A presence change makes the server broadcast: the mounted Board receives game:snapshot.
  await seed(lobby.code, { ...CLASSIC, scores: {}, timer: { durationMs: 30_000, endsAtMs: Date.now() + 28_000 } })
  await player.page.reload()
  await expect(board.page.getByTestId('board-round')).toBeVisible()
  await expect(board.page.getByTestId('board-lobby')).toHaveCount(0)
  const phrase = board.page.getByTestId('phrase-board')
  await expect(phrase).toHaveAttribute('data-revealed', '6')
  await expect(phrase.locator('[data-state="flash"]')).toHaveCount(0)

  // The display-only countdown runs from the server clock.
  const first = Number(await board.page.getByTestId('game-timer-value').textContent())
  await expect.poll(async () => Number(await board.page.getByTestId('game-timer-value').textContent())).toBeLessThan(first)

  await update(lobby.code, { revealLetters: 'U' })
  await player.page.reload()
  await expect(phrase).toHaveAttribute('data-revealed', '8')
  await expect(phrase.locator('[data-state="flash"]')).toHaveCount(2)
  await expect(phrase.locator('[data-state="flash"]')).toHaveCount(0)
  await expect(phrase.locator('[data-testid="letter-tile"][data-state="revealed"]')).toHaveCount(8)
  for (const role of [host, board, player]) await role.context.close()
})

test('Board hint panel follows the persistent hint toggle (ON, OFF, ON without selection)', async ({ browser, baseURL, playwright }) => {
  const host = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  const lobby = await createLobby(host.page)
  await joinByApi(playwright, baseURL as string, lobby.code, ['Stefano', 'Marco'])
  await seed(lobby.code, { ...CLASSIC, scores: {} })
  await board.page.goto(localPath(lobby.boardUrl))
  const panel = board.page.getByTestId('hint-panel')
  await expect(panel).toHaveAttribute('data-state', 'on')
  await expect(board.page.getByTestId('hint-text')).toHaveText(HINTS[0]?.text ?? '')

  await update(lobby.code, { showHints: false })
  await board.page.reload()
  await expect(panel).toHaveAttribute('data-state', 'off')
  await expect(board.page.getByTestId('hint-text')).toHaveCount(0)
  expect(await board.page.content()).not.toContain(HINTS[0]?.text ?? '')
  // The vowel cost stays visible, independent of the hint toggle.
  await expect(board.page.getByTestId('vowel-cost')).toContainText('500 €')

  await update(lobby.code, { showHints: true, selectedHintId: null })
  await board.page.reload()
  await expect(panel).toHaveAttribute('data-state', 'empty')
  await expect(board.page.getByTestId('hint-text')).toHaveCount(0)

  await update(lobby.code, { selectedHintId: 'h2' })
  await board.page.reload()
  await expect(panel).toHaveAttribute('data-state', 'on')
  await expect(board.page.getByTestId('hint-text')).toHaveText(HINTS[1]?.text ?? '')
  for (const role of [host, board]) await role.context.close()
})

test('Board round states: final countdown, hidden used letters, solved round, between rounds', async ({ browser, baseURL, playwright }) => {
  const host = await openRole(browser, PHONE)
  const board = await openRole(browser, TV)
  const lobby = await createLobby(host.page)
  await joinByApi(playwright, baseURL as string, lobby.code, ['Stefano', 'Marco'])

  await seed(lobby.code, { ...CLASSIC, scores: {}, mode: 'hidden_used_letters', timer: { durationMs: 20_000, endsAtMs: Date.now() + 4_000 } })
  await board.page.goto(localPath(lobby.boardUrl))
  const timer = board.page.getByTestId('game-timer')
  await expect(timer).toHaveAttribute('data-tone', 'danger')
  await expect(timer).toHaveAttribute('data-final', 'true')
  await expect(board.page.getByTestId('board-mode')).toContainText('Lettere nascoste')
  await expect(board.page.getByTestId('used-letters')).toHaveCount(0)
  await expect(board.page.getByTestId('vowel-cost')).toBeVisible()

  await seed(lobby.code, { ...CLASSIC, scores: {}, mode: 'reveal_rounds', status: 'ended', revealAll: true, timer: { durationMs: 15_000, remainingMs: 9_000 } })
  await board.page.reload()
  await expect(board.page.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
  await expect(board.page.getByTestId('board-round-ended')).toHaveText('Manche conclusa')
  await expect(board.page.getByTestId('phrase-board').locator('[data-state="hidden"]')).toHaveCount(0)
  await expect(board.page.getByTestId('phrase-board')).toHaveAttribute('data-revealed', '15')
  await expect(board.page.getByTestId('vowel-cost')).toHaveCount(0)
  await expect(timer).toHaveAttribute('data-status', 'paused')
  await expect(board.page.getByTestId('game-timer-value')).toHaveText('9')
  await expect(board.page.getByTestId('score-card').and(board.page.locator('[data-current="true"]'))).toHaveCount(0)

  await update(lobby.code, { clearRound: true })
  await board.page.reload()
  await expect(board.page.getByTestId('board-between-rounds')).toBeVisible()
  await expect(board.page.getByTestId('score-card')).toHaveCount(2)
  for (const role of [host, board]) await role.context.close()
})

test('Board round stays TV readable at 720p, 1080p and 4K with a long phrase, eight players and long amounts', async ({ browser, baseURL, playwright }) => {
  const host = await openRole(browser, PHONE)
  const lobby = await createLobby(host.page)
  const names = ['Alessandra', 'Bartolomeo', 'Costantino', 'Domitilla', 'Ermenegildo', 'Filomena', 'Gianmarco', 'Ildebranda']
  await joinByApi(playwright, baseURL as string, lobby.code, names)
  await seed(lobby.code, {
    phrase: 'CHI DORME NON PIGLIA PESCI MA CHI VA PIANO VA SANO E LONTANO',
    category: 'Proverbi e modi di dire',
    hints: HINTS,
    selectedHintId: 'h1',
    showHints: true,
    revealLetters: 'AEIO',
    currentPlayer: 'Ermenegildo',
    scores: Object.fromEntries(
      names.map((name, index) => [name, { score: 10_000 + index * 1_111, roundScore: index === 0 ? 123_456 : index === 1 ? -12_345 : 12_345 }])
    ),
    timer: { durationMs: 30_000, endsAtMs: Date.now() + 60_000 }
  })

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 3840, height: 2160 }
  ]) {
    const board = await openRole(browser, { viewport })
    await board.page.goto(localPath(lobby.boardUrl))
    const frame = board.page.getByTestId('board-round')
    await expect(frame).toBeVisible()
    const box = await frame.boundingBox()
    expect(Math.round(box?.width ?? 0)).toBe(viewport.width)
    expect(Math.round(box?.height ?? 0)).toBe(viewport.height)
    const overflow = await board.page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight
    }))
    expect(overflow).toEqual({ x: 0, y: 0 })

    // Every tile, card, the hint and the turn banner are fully inside the frame.
    const outside = await board.page.evaluate(() => {
      const frameBox = document.querySelector('[data-testid="board-round"]')?.getBoundingClientRect()
      if (!frameBox) return ['no frame']
      const selectors = ['[data-testid="letter-tile"]', '[data-testid="score-card"]', '[data-testid="hint-panel"]', '[data-testid="current-turn"]', '[data-testid="game-timer"]']
      return selectors.flatMap((selector) =>
        Array.from(document.querySelectorAll(selector)).flatMap((element) => {
          const rect = element.getBoundingClientRect()
          const inside = rect.left >= frameBox.left - 0.5 && rect.right <= frameBox.right + 0.5 && rect.top >= frameBox.top - 0.5 && rect.bottom <= frameBox.bottom + 0.5
          return inside ? [] : [selector]
        })
      )
    })
    expect(outside).toEqual([])
    await expect(board.page.getByTestId('score-card')).toHaveCount(8)
    // Long amounts fit their card (no text overflow).
    const overflowing = await board.page.getByTestId('score-card-round').evaluateAll((elements) =>
      elements.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.textContent)
    )
    expect(overflowing).toEqual([])
    await expect(board.page.getByTestId('score-card-round').first()).toHaveText('123.456')

    // TV readability: sizes scale with the screen; minimums are checked at 1080p.
    if (viewport.width === 1920) {
      const size = (testId: string) =>
        board.page.getByTestId(testId).first().evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
      const tileFont = await board.page
        .locator('[data-testid="letter-tile"][data-state="revealed"]')
        .first()
        .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
      expect(tileFont).toBeGreaterThanOrEqual(48)
      // Third card: 12.345 (the first two hold longer amounts that shrink to fit).
      const score = await board.page.getByTestId('score-card-round').nth(2).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
      expect(score).toBeGreaterThanOrEqual(40)
      expect(await size('score-card-name')).toBeGreaterThanOrEqual(20)
      expect(await size('hint-text')).toBeGreaterThanOrEqual(26)
      expect(await size('current-turn-name')).toBeGreaterThanOrEqual(30)
      expect(await size('game-timer-value')).toBeGreaterThanOrEqual(40)
    }
    await board.context.close()
  }
  await host.context.close()
})
