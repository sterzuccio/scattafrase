import { expect, type Browser, type Page } from '@playwright/test'
import { norm, officialPhrases, type OfficialPhrase } from './catalog-files'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole, type RolePage } from '../support/lobby'

export const MODES = ['classic', 'hidden_used_letters', 'reveal_rounds', 'flash', 'flash_progressive', 'timed'] as const
export type Mode = (typeof MODES)[number]
export type Audience = 'classic' | 'junior' | 'family' | 'custom'
export type Pair = readonly [language: string, difficulty: string]

export type Setup = {
  audience: Audience
  mode: Mode
  /** Classic: the first pair is the main source, the others are added ("more languages"). Others: the checked matrix cells. */
  pairs?: readonly Pair[]
  band?: '6-8' | '9-11' | '12-14' | ''
  /** Classic: legacy single category; others: category checkboxes. */
  tags?: readonly string[]
  timedPhrases?: number
}

/** Host (desktop), Board (TV) and one phone, in separate contexts; websocket frames of Board and phone are collected. */
export type Table = {
  host: RolePage
  board: RolePage
  player: RolePage
  frames: string[]
  monitor: ExternalRequestMonitor
  joinPath: string
  close(): Promise<void>
}

export const HOST_VIEW = { viewport: { width: 1366, height: 900 } }

export async function openTable(browser: Browser, baseURL: string, extra: { players?: string[] } = {}): Promise<Table> {
  const monitor = new ExternalRequestMonitor(baseURL)
  const base = { baseURL }
  const host = await openRole(browser, { ...base, ...HOST_VIEW }, monitor)
  const board = await openRole(browser, { ...base, ...TV }, monitor)
  const player = await openRole(browser, { ...base, ...PHONE }, monitor)
  const lobby = await createLobby(host.page)
  await joinAs(player.page, localPath(lobby.joinUrl), (extra.players ?? ['Ada'])[0] as string)
  await board.page.goto(localPath(lobby.boardUrl))
  const frames: string[] = []
  for (const role of [board, player]) role.page.on('websocket', (socket) => socket.on('framereceived', (frame) => frames.push(String(frame.payload))))
  return {
    host, board, player, frames, monitor, joinPath: localPath(lobby.joinUrl),
    async close() {
      expect(monitor.external).toEqual([])
      for (const role of [host, board, player]) await role.context.close()
    }
  }
}

const radio = (page: Page, name: Audience) => page.getByTestId(`audience-${name}`).locator('input[type=radio]')

/** Choose audience, sources, band, categories and mode in the Host setup (real controls only). */
export async function configure(host: Page, setup: Setup): Promise<void> {
  await radio(host, setup.audience).check()
  await expect(radio(host, setup.audience)).toBeChecked()
  if (setup.pairs?.length) {
    if (setup.audience === 'classic') {
      const [first, ...rest] = setup.pairs
      await host.getByTestId('setup-source').selectOption(`${first![0]}/${first![1]}`)
      // A pair already added in an earlier round of the same game is no longer an option of the "more languages" list.
      for (const [language, difficulty] of rest) {
        if ((await host.getByTestId('add-language').locator(`option[value="${language}/${difficulty}"]`).count()) > 0) await host.getByTestId('add-language').selectOption(`${language}/${difficulty}`)
      }
    } else {
      for (const [language, difficulty] of setup.pairs) {
        const box = host.getByTestId(`source-${language}-${difficulty}`)
        if (!(await box.isChecked())) await box.check()
      }
      const wanted = new Set(setup.pairs.map(([l, d]) => `source-${l}-${d}`))
      for (const box of await host.locator('[data-testid^="source-"]').all()) {
        if (!wanted.has((await box.getAttribute('data-testid')) as string) && (await box.isChecked())) await box.uncheck()
      }
    }
  }
  if (setup.band !== undefined && setup.audience !== 'classic') await host.getByTestId('setup-band').selectOption(setup.band)
  await host.getByTestId('setup-mode').selectOption(setup.mode)
  if (setup.tags?.length) {
    if (setup.audience === 'classic') await host.getByTestId('setup-tag').selectOption(setup.tags[0] as string)
    else for (const tag of setup.tags) await host.getByTestId(`tag-${tag}`).check()
  }
  if (setup.mode === 'timed') await host.getByTestId('setup-timed-phrases').fill(String(setup.timedPhrases ?? 1))
}

export async function start(host: Page): Promise<void> {
  await host.getByTestId('setup-start').click()
  try {
    await expect(host.getByTestId('host-round')).toHaveAttribute('data-round-status', 'active')
  } catch (error) {
    // Say why the Host did not start: the visible alerts and status lines.
    const notes = await host.locator('[role="alert"], [role="status"]').allInnerTexts()
    throw new Error(`${(error as Error).message}\nHost messages: ${notes.map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ')}`)
  }
}

/** Ends the active round without a winner (Host button + confirmation). */
export async function endRound(host: Page): Promise<void> {
  await host.getByTestId('host-end-round').click()
  await host.getByTestId('host-confirm-end-round').click()
}

const playerState = (page: Page, value: string) => expect(page.getByTestId('player-game')).toHaveAttribute('data-state', value)

/** The solution the Host sees (the server is the only source): needs the round to be active. */
export async function hostSolution(host: Page): Promise<string> {
  const text = (await host.getByTestId('host-solution').innerText()).trim()
  expect(text.length).toBeGreaterThan(0)
  return text
}

export function assertNoLeak(t: Table, solution: string): void {
  const needle = norm(solution)
  for (const frame of t.frames) expect(norm(frame)).not.toContain(needle)
}

/**
 * One complete round through the interface, in the given mode: the phone claims the answer, the Host compares it with
 * the solution on its screen and judges CORRECT; the Board and the phone show the end. Returns the solution.
 */
export async function playRound(t: Table, mode: Mode, opts: { checkEnd?: boolean; endTimedRun?: boolean } = {}): Promise<string> {
  const h = t.host.page
  const p = t.player.page
  const b = t.board.page
  const solution = await hostSolution(h)
  await expect(b.getByTestId('board-round')).toHaveAttribute('data-round-status', 'active')
  if (mode === 'reveal_rounds') {
    await expect(h.getByTestId('host-reveal')).toHaveAttribute('data-phase', 'between_cycles')
    await h.getByTestId('host-reveal-preset').and(h.locator('[data-seconds="30"]')).click()
    await h.getByTestId('host-reveal-start').click()
    await expect(p.getByTestId('player-actions')).toHaveAttribute('data-phase', 'player_turn')
  } else if (mode === 'flash' || mode === 'flash_progressive') {
    await expect(h.getByTestId('host-flash')).toHaveAttribute('data-phase', 'open')
    await playerState(p, 'buzz_open')
  } else if (mode === 'timed') {
    await expect(h.getByTestId('host-timed')).toHaveAttribute('data-phase', 'ready')
    await h.getByTestId('host-timed-start').click()
    await expect(p.getByTestId('player-timed-run')).toBeVisible()
  } else {
    await playerState(p, 'my_turn')
  }
  assertNoLeak(t, solution)
  await p.getByTestId('player-solve').click()
  const correct = { classic: 'host-judge-correct', hidden_used_letters: 'host-judge-correct', reveal_rounds: 'host-reveal-correct', flash: 'host-flash-correct', flash_progressive: 'host-flash-correct', timed: 'host-timed-correct' }[mode]
  await expect(h.getByTestId(correct)).toBeVisible()
  assertNoLeak(t, solution)
  await h.getByTestId(correct).click()
  if (mode === 'timed' && opts.endTimedRun) await endRound(h)
  if (opts.checkEnd !== false) {
    await expect(b.getByTestId('board-round')).toHaveAttribute('data-round-status', 'ended')
    if (mode !== 'timed') {
      await expect(b.getByTestId('board-winner')).toContainText('Ada')
      await expect(p.getByTestId('player-winner')).toContainText('Ada')
      await expect(h.getByTestId('host-round')).toHaveAttribute('data-round-status', 'ended')
      const board = b.getByTestId('phrase-board').first()
      await expect(board).toHaveAttribute('data-revealed', (await board.getAttribute('data-letters')) as string)
    }
  }
  return solution
}

export type Check = { language?: string; pairs?: readonly Pair[]; audience: Audience; band?: string; personal?: readonly OfficialPhrase[] }

/** Records of the REQUESTED audience/source/band that carry the displayed solution; empty = the phrase does not belong. */
export function matches(solution: string, check: Check): OfficialPhrase[] {
  const key = norm(solution)
  const inPairs = (p: OfficialPhrase) => !check.pairs?.length || check.pairs.some(([l, d]) => p.language === l && p.difficulty === d)
  return officialPhrases().filter((p) => {
    if (norm(p.text) !== key || !inPairs(p)) return false
    switch (check.audience) {
      case 'classic': return p.audience === 'classic'
      case 'junior': return p.audience === 'junior' && p.language === 'it' && (!check.band || p.ageBand === check.band)
      case 'family': return p.audience === 'junior' && p.language === 'it' && p.familyEligible && (!check.band || p.ageBand === check.band)
      default: return false
    }
  })
}

export const idsOf = (list: readonly OfficialPhrase[]): string => [...new Set(list.map((p) => p.id))].join('|')
export const catalogOf = (list: readonly OfficialPhrase[]): string => [...new Set(list.map((p) => p.catalog))].join('|')

/** The synthetic personal phrases seeded into instance B (tests/e2e/support/start-server.mjs). */
export const PERSONAL = [
  { id: 'e2e-p-it-1', text: 'UN PIATTO DI PROVA', language: 'it', difficulty: 'facile', audience: 'classic', band: null as string | null, family: false },
  { id: 'e2e-p-it-2', text: 'LA CASA DEL TEST', language: 'it', difficulty: 'facile', audience: 'junior', band: '9-11', family: true },
  { id: 'e2e-p-it-3', text: 'IL CANE DI PROVA', language: 'it', difficulty: 'facile', audience: 'junior', band: '12-14', family: false },
  { id: 'e2e-p-it-4', text: 'UNA STORIA SINTETICA', language: 'it', difficulty: 'media', audience: 'classic', band: null, family: false },
  { id: 'e2e-p-en-1', text: 'A SYNTHETIC SENTENCE', language: 'en', difficulty: 'easy', audience: 'classic', band: null, family: false }
] as const

export const ALL_IT: readonly Pair[] = [['it', 'facile'], ['it', 'media'], ['it', 'difficile']]
export const BANDS = ['', '6-8', '9-11', '12-14'] as const

/** Numbers of the Host availability line: [usable, total] (thousands separators removed). */
export async function availabilityNumbers(host: Page): Promise<{ usable: number; total: number }> {
  const status = host.getByTestId('audience-availability')
  await expect(status).toContainText(/\d/)
  await expect.poll(async () => (await status.innerText()).match(/\d[\d.]*/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  const [usable, total] = ((await status.innerText()).match(/\d[\d.]*/g) ?? []).map((n) => Number(n.replace(/\./g, '')))
  return { usable: usable as number, total: total as number }
}
