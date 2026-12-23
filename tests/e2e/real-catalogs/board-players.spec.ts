import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { gameIdByCode, seedRound, type SeedRoundInput } from '../../support/game-fixtures'
import { openE2eDatabase } from '../support/game-db'
import { TV, createLobby, localPath, openRole } from '../support/lobby'
import { evidenceDir } from './evidence'
import { HOST_VIEW } from './table'

/**
 * Board with 1, 2, 4, 6, 8, 12, 16 players (and 20, beyond the largest size the product is qualified for: no new
 * layout is introduced, the behaviour is only measured) on a Full HD screen. Synthetic names with accents and long
 * names; the round state is seeded in the test database. Screenshots and measurements: <evidence dir>/board/.
 */
const NAMES = ['Anna', 'Élodie', 'Zoë Müller', 'José Ángel', 'Giuseppe Rossi-Blu', 'Åsa', 'Łukasz', 'Chiara', 'Davide', 'Francesca', 'Veronica', 'Margherita', 'Niccolò', 'Beatrice', 'Ségolène', 'Ñandú', 'Luca', 'Sofia', 'Matteo', 'Giulia']
const PHRASE = 'È MEGLIO UN UOVO OGGI CHE UNA GALLINA DOMANI SENZA FRETTA'
export const SIZES = [1, 2, 4, 6, 8, 12, 16, 20] as const

async function joinByApi(request: (o: { baseURL: string }) => Promise<APIRequestContext>, baseURL: string, code: string, username: string): Promise<void> {
  const client = await request({ baseURL })
  expect((await client.post('/api/lobby/join', { data: { code, username } })).status()).toBe(200)
  await client.dispose()
}

const metrics = (page: Page) => page.evaluate(() => {
  const el = document.documentElement
  const box = (node: Element) => node.getBoundingClientRect()
  const outside = [...document.querySelectorAll('[data-testid="board-player"], [data-testid="score-card"]')].filter((n) => { const b = box(n); return b.right > innerWidth + 1 || b.bottom > innerHeight + 1 || b.left < -1 }).length
  const size = (selector: string) => Math.min(...[...document.querySelectorAll(selector)].map((n) => parseFloat(getComputedStyle(n).fontSize)))
  return { overflowX: el.scrollWidth - el.clientWidth, overflowY: el.scrollHeight - innerHeight, outside, nameFont: size('[data-testid="board-player-name"], .board-player-name, [data-testid="score-card-name"]') }
})

for (const n of SIZES) {
  test(`[board:${n}] Board with ${n} players: lobby, running round with scores and turn, final standings fit a Full HD screen`, async ({ browser, playwright, baseURL }) => {
    test.setTimeout(120_000)
    const dir = join(evidenceDir(), 'board')
    mkdirSync(dir, { recursive: true })
    const host = await openRole(browser, { baseURL: baseURL as string, ...HOST_VIEW })
    const board = await openRole(browser, { baseURL: baseURL as string, ...TV })
    try {
      const lobby = await createLobby(host.page)
      const names = NAMES.slice(0, n)
      for (const name of names) await joinByApi(playwright.request.newContext.bind(playwright.request), baseURL as string, lobby.code, name)
      await board.page.goto(localPath(lobby.boardUrl))
      await expect(board.page.getByTestId('board-player')).toHaveCount(n)
      await board.page.screenshot({ path: join(dir, `board-${n}-lobby.png`) })
      const lobbyMetrics = await metrics(board.page)
      expect(lobbyMetrics.overflowX).toBeLessThanOrEqual(1)
      if (n <= 16) expect(lobbyMetrics.outside, 'player names outside the visible screen in the lobby').toBe(0)

      // Running round: scores differ, one player is active, long Italian phrase with accents, used letters.
      const scores: NonNullable<SeedRoundInput['scores']> = {}
      names.forEach((name, i) => { scores[name] = { score: (n - i) * 1250, roundScore: (n - i) * 250 } })
      const db = openE2eDatabase()
      try {
        seedRound(db, gameIdByCode(db, lobby.code), { phrase: PHRASE, category: 'Proverbi e modi di dire', plannedRounds: 3, revealLetters: 'ONE', missedLetters: 'XK', currentPlayer: names[Math.min(1, n - 1)] as string, scores })
      } finally { db.close() }
      await board.page.reload()
      await expect(board.page.getByTestId('board-round')).toBeVisible()
      await expect(board.page.getByTestId('score-card')).toHaveCount(n)
      await expect(board.page.getByTestId('score-card-turn')).toHaveCount(1)
      for (const name of names) await expect(board.page.getByTestId('score-card-name').filter({ hasText: name }).first()).toBeVisible()
      await board.page.screenshot({ path: join(dir, `board-${n}-round.png`) })
      const roundMetrics = await metrics(board.page)
      expect(roundMetrics.overflowX).toBeLessThanOrEqual(1)
      if (n <= 16) {
        expect(roundMetrics.outside, 'score cards outside the visible screen').toBe(0)
        expect(roundMetrics.nameFont).toBeGreaterThanOrEqual(12)
      }

      // Final standings from the Host (the seeded scores are the result).
      await host.page.reload()
      await host.page.getByTestId('host-end-round').click()
      await host.page.getByTestId('host-confirm-end-round').click()
      await host.page.getByTestId('host-end-game').click()
      await host.page.getByTestId('host-confirm-end-game').click()
      await expect(board.page.getByTestId('final-result')).toBeVisible()
      await board.page.screenshot({ path: join(dir, `board-${n}-final.png`) })
      const finalMetrics = await metrics(board.page)
      expect(finalMetrics.overflowX).toBeLessThanOrEqual(1)
      if (n <= 16) expect(finalMetrics.overflowY, 'final standings taller than the screen').toBeLessThanOrEqual(1)
      test.info().annotations.push({ type: 'metrics', description: JSON.stringify({ n, lobby: lobbyMetrics, round: roundMetrics, final: finalMetrics }) })
      // eslint-disable-next-line no-console
      console.log(`[board-metrics] ${JSON.stringify({ n, lobby: lobbyMetrics, round: roundMetrics, final: finalMetrics })}`)
    } finally {
      await host.context.close()
      await board.context.close()
    }
  })
}
