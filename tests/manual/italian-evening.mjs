// Optional editorial qualification. Never points to an existing installation.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, devices, expect, request } from '@playwright/test'
import { PhraseFileSchema } from '../../shared/schemas/content.ts'
import { phraseFitsBoard } from '../../shared/game/phrase.ts'

const scenario = process.argv[2] ?? 'fresh'
assert(['fresh', 'reimport', 'legacy', 'custom', 'upgrade'].includes(scenario))
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const source = read('dist/content/scattafrase-content.it.json')
const levels = ['facile', 'media', 'difficile']
assert.deepEqual(source.phrases.map(g => g.difficulty).sort(), [...levels].sort())
assert.equal(source.wheels.length, 0)
const solutions = new Map()
const ids = new Set()
const clues = new Set()
const normalize = text => text.normalize('NFD').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
for (const group of source.phrases) {
  assert.equal(group.language, 'it')
  const rows = PhraseFileSchema.parse(read('examples/phrases/it/' + group.difficulty + '.json'))
  assert.deepEqual(rows, group.phrases)
  const pools = new Map()
  for (const row of rows) {
    const key = normalize(row.text)
    assert(row.enabled && phraseFitsBoard(row.text) && key && !solutions.has(key) && !ids.has(row.id), row.id)
    solutions.set(key, row)
    ids.add(row.id)
    assert.equal(row.hints.length, 4, row.id)
    for (const hint of row.hints) {
      const clue = normalize(hint.text)
      assert(hint.enabled && clue && !clues.has(clue) && !clue.includes(key), row.id)
      clues.add(clue)
    }
    for (const tag of new Set(row.tags)) pools.set(tag, (pools.get(tag) ?? 0) + 1)
  }
  assert(pools.size > 0 && Math.min(...pools.values()) >= 15)
  console.log(group.difficulty, rows.length, 'phrases,', pools.size, 'categories')
}

const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = String(probe.address().port)
await new Promise(resolve => probe.close(resolve))
const baseURL = 'http://127.0.0.1:' + port
const password = randomBytes(32).toString('hex')
const dir = mkdtempSync(join(tmpdir(), 'sf-italian-'))
const byId = bundle => new Map(bundle.phrases.flatMap(g => g.phrases.map(p => [p.id, [g.language, g.difficulty, p]])))
const expected = byId(source)
assert.equal(expected.size, 3000)
assert.equal(clues.size, 12000)
const legacy = read('tests/fixtures/legacy/phrases/it/facile.json')
for (const row of legacy) {
  const current = expected.get(row.id)[2]
  assert.equal(current.text, row.text)
  for (const hint of row.hints) assert(current.hints.some(h => h.id === hint.id))
}
const custom = { ...legacy[0], id: 'local-example', text: 'UNA CARTOLINA DA CASA', hints: [], notes: 'locale' }
const seed = scenario === 'upgrade' ? read(process.argv[3]).phrases
  : ['legacy', 'custom'].includes(scenario)
    ? [{ language: 'it', difficulty: 'facile', phrases: scenario === 'custom' ? [...legacy, custom] : legacy }]
    : []
const initial = seed.length ? byId({ phrases: seed }) : new Map(expected)
if (scenario === 'upgrade') {
  assert.equal(initial.size, 1001, 'Expected pristine V3')
  for (const [id, [, , row]] of initial) {
    assert.equal(row.hints.length, 3)
    assert.equal(expected.get(id)[2].text, row.text)
  }
}
if (scenario === 'custom') expected.set(custom.id, ['it', 'facile', custom])
for (const group of seed) {
  assert.equal(group.language, 'it')
  assert(levels.includes(group.difficulty))
  mkdirSync(join(dir, 'phrases/it'), { recursive: true })
  writeFileSync(join(dir, 'phrases/it', group.difficulty + '.json'), JSON.stringify(group.phrases))
}
const server = spawn(process.execPath, ['.output/server/index.mjs'], {
  env: {
    PATH: process.env.PATH, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: port,
    SCATTAFRASE_DATA_DIR: dir, SCATTAFRASE_DB: join(dir, 'test.sqlite'),
    SCATTAFRASE_PUBLIC_URL: baseURL, SCATTAFRASE_EDITOR_PASSWORD: password,
    NUXT_SESSION_SECRET: randomBytes(32).toString('hex')
  }, stdio: ['ignore', 'pipe', 'pipe']
})
let logs = ''
for (const stream of [server.stdout, server.stderr]) {
  stream.setEncoding('utf8')
  stream.on('data', chunk => { logs = (logs + chunk).slice(-65536) })
}
const terminated = once(server, 'close')
let browser, api
try {
  api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL } })
  await expect.poll(async () => {
    if (server.exitCode !== null) throw Error('Test server stopped')
    return api.get('/api/health', { timeout: 1000 }).then(r => r.ok()).catch(() => false)
  }, { timeout: 15000 }).toBe(true)
  const post = async (path, data) => {
    const response = await api.post('/api/editor/' + path, { data, maxRedirects: 0 })
    assert(response.ok(), path + ' HTTP ' + response.status())
    return response.json()
  }
  await post('login', { password })
  const exported = async () => byId(await (await api.get('/api/editor/export')).json())
  assert.deepEqual(await exported(), initial)
  if (scenario !== 'fresh') {
    const preview = await post('import/preview', { source })
    assert(preview.valid)
    const conflicts = [...initial.keys()].filter(id => ids.has(id)).sort()
    if (['custom', 'legacy'].includes(scenario)) assert.deepEqual(conflicts, ['it-easy-000001', 'it-easy-000002'])
    assert.deepEqual(preview.conflicts.map(c => c.id).sort(), conflicts)
    assert.deepEqual(await exported(), initial)
    await post('import/commit', { source, revision: preview.revision, strategy: 'replace', confirm: true })
    assert.deepEqual(await exported(), expected)
    console.log('PASS', scenario, conflicts.length, 'conflicts')
  }

  browser = await chromium.launch()
  const phone = { baseURL, ...devices['Pixel 7'] }
  const host = await browser.newPage(phone)
  const board = await browser.newPage({ baseURL, viewport: { width: 1280, height: 720 } })
  const control = key => host.getByTestId(key)
  const screens = [board]
  await host.goto('/host')
  await host.getByRole('button', { name: 'CREA PARTITA' }).click()
  await control('lobby-code').waitFor()
  const local = link => {
    const url = new URL(link, baseURL)
    return url.pathname + url.search
  }
  await board.goto(local(await host.getByRole('link', { name: 'Apri il Board' }).getAttribute('href')))
  for (const name of ['Mario', 'Lia', 'Ada']) {
    const player = await browser.newPage(phone)
    screens.push(player)
    await player.goto(local((await control('host-join-url').textContent()).trim()))
    await player.getByLabel('Il tuo nome').fill(name)
    await player.getByRole('button', { name: 'ENTRA' }).click()
    await player.getByTestId('player-state').waitFor()
  }
  await control('hints-toggle').click()
  await control('setup-planned').fill('15')
  const modes = ['classic', 'hidden_used_letters', 'reveal_rounds', 'flash', 'flash_progressive', 'timed']
  for (let i = 0; i < 15; i++) {
    const mode = modes[i % modes.length]
    await control('setup-mode').selectOption(mode)
    await control('setup-source').selectOption('it/' + levels[Math.floor(i / 5)])
    await control('setup-start').click()
    // During transition the previous round can still be mounted.
    await control('host-end-round').waitFor()
    await expect(board.getByTestId('board-mode')).toContainText('Manche ' + (i + 1) + '/15')
    const solution = (await control('host-solution').innerText()).trim()
    const row = solutions.get(normalize(solution))
    assert(row && row.text === solution)
    await control('host-tab-hints').click()
    for (const [k, hint] of row.hints.entries()) {
      await control('hint-next').click()
      await expect(control('host-hint').nth(k)).toHaveAttribute('data-state', 'selected')
      if (k === 0 && mode === 'timed') {
        for (const page of screens) assert(!(await page.content()).includes(hint.text))
        await control('host-tab-round').click()
        await control('host-timed-start').click()
        await control('host-tab-hints').click()
      }
      if (i === 4 && k === 1) await screens[1].reload()
      for (const page of screens) {
        await expect(page.getByTestId(page === board ? 'hint-text' : 'player-hint')).toContainText(hint.text)
        const html = await page.content()
        assert(!html.includes(solution) && !row.hints.slice(k + 1).some(h => html.includes(h.text)), row.id)
      }
    }
    await expect(control('hint-next')).toBeDisabled()
    await control('host-tab-round').click()
    await control('host-end-round').click()
    await control('host-confirm-end-round').click()
    await control('host-end-game').waitFor()
    console.log(i + 1, mode, row.id)
  }
  await control('host-end-game').click()
  await control('host-confirm-end-game').click()
  for (const page of [...screens, host]) await expect(page.getByTestId('final-result')).toContainText('Mario')
  // Stop with all roles still connected, as during an operator restart.
  server.kill('SIGTERM')
  const [code] = await terminated
  assert.equal(code, 0)
  assert.doesNotMatch(logs, /cannot load lobby state|database connection is not open/i)
  console.log('PASS · 15 rounds, 60 hints, 5 browser contexts, clean shutdown')
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  await terminated
  await Promise.allSettled([browser?.close(), api?.dispose()])
  rmSync(dir, { recursive: true, force: true })
}
