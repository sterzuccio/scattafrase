#!/usr/bin/env node
// Mode x scenario coverage matrix, computed from Playwright JSON reports (never typed by hand).
//
//   E2E_JSON=/tmp/chromium.json npx playwright test ...           # produces a JSON report
//   node tests/e2e/support/matrix.mjs report1.json [report2.json ...] [--cells cells.csv] [--out detail.csv]
//
// Tagging convention: a test title carries `[mode:<id>]` and `[scn:<id>]` tokens, for example
//   "[mode:classic][mode:hidden_used_letters][scn:vowel] Vowel purchase ..."
// Every (mode, scenario) pair of the tokens of a test is one covered cell of that test
// (tokens multiply: 2 modes x 2 scenarios = 4 cells). Tests without tokens are listed as untagged
// and are not part of the matrix.
//
// Detail CSV (stdout, or --out): mode,scenario,test title,project,status,target,reason
//   one row per (cell, test, project) plus one row per cell nobody covers (NOT_RUN) or that
//   cannot apply (NOT_APPLICABLE, with its reason).
// Cell CSV (--cells): mode,scenario,status,reason,tests
//   exactly MODES x SCENARIOS rows, each with one status of PASS, FAIL, PARTIAL, NOT_RUN, NOT_APPLICABLE:
//   N/A by rule; otherwise FAIL if any run failed, PASS if every run passed, PARTIAL if some ran
//   and passed while others were skipped/interrupted/flaky, NOT_RUN when nothing ran.
// The totals are printed to stderr.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const MODES = ['classic', 'hidden_used_letters', 'flash', 'flash_progressive', 'reveal_rounds', 'timed']

export const SCENARIOS = {
  round: 'a complete round driven by the Host to its conclusion',
  vowel: 'vowel purchase',
  automatic: 'automatic game (no presenter) played to the podium',
  reload: 'reload of Player, Host and Board in mid-round',
  resume: 'session resumption in a new tab of the same browser',
  offline: 'brief offline/online of a Player',
  'expiry-offline': 'a server timer expires while a client is offline',
  'double-click': 'duplicated clicks on the same control',
  'no-leak': 'no early solution exposure (DOM and websocket frames)'
}

/** Cells that cannot apply, with the reason (scenario -> mode -> reason). */
export const NOT_APPLICABLE = {
  vowel: Object.fromEntries(['flash', 'flash_progressive', 'reveal_rounds', 'timed'].map((mode) => [mode, 'the mode has no vowel purchase (only Classic and Hidden Used Letters sell vowels)'])),
  'expiry-offline': {
    classic: 'no server timer decides a Classic turn (a disconnected turn is passed by the Host)',
    hidden_used_letters: 'no server timer decides a Hidden Used Letters turn (a disconnected turn is passed by the Host)'
  }
}

const STATUS = ['PASS', 'FAIL', 'PARTIAL', 'NOT_RUN', 'NOT_APPLICABLE']

/** Maps a Playwright test status to the matrix vocabulary. */
function mapStatus(test) {
  const last = test.results.at(-1)?.status
  if (test.status === 'skipped' || last === 'skipped') return 'NOT_RUN'
  if (test.status === 'flaky') return 'PARTIAL'
  if (test.status === 'unexpected' || last === 'failed' || last === 'timedOut') return 'FAIL'
  if (last === 'interrupted') return 'NOT_RUN'
  return test.status === 'expected' || last === 'passed' ? 'PASS' : 'NOT_RUN'
}

/** Tokens `[mode:x]` / `[scn:y]` of a title; the rest is the human title. */
export function parseTags(title) {
  const modes = [...title.matchAll(/\[mode:([a-z_]+)\]/g)].map((m) => m[1])
  const scenarios = [...title.matchAll(/\[scn:([a-z-]+)\]/g)].map((m) => m[1])
  return { modes, scenarios, text: title.replace(/\[(?:mode|scn):[a-z_-]+\]\s*/g, '').trim() }
}

function* walk(suite) {
  for (const spec of suite.specs ?? []) for (const test of spec.tests) yield { title: spec.title, file: spec.file, test }
  for (const child of suite.suites ?? []) yield* walk(child)
}

export function collect(reports) {
  const runs = []
  for (const report of reports) {
    const target = report.config?.metadata?.e2eTarget ?? 'UNKNOWN'
    for (const suite of report.suites) for (const item of walk(suite)) runs.push({ title: item.title, project: item.test.projectName, status: mapStatus(item.test), target })
  }
  return runs
}

export function buildMatrix(runs) {
  for (const [scenario, byMode] of Object.entries(NOT_APPLICABLE)) {
    if (!(scenario in SCENARIOS)) throw new Error(`NOT_APPLICABLE names an unknown scenario: ${scenario}`)
    for (const mode of Object.keys(byMode)) if (!MODES.includes(mode)) throw new Error(`NOT_APPLICABLE names an unknown mode: ${mode}`)
  }
  const cells = new Map()
  for (const mode of MODES) for (const scenario of Object.keys(SCENARIOS)) cells.set(`${mode}/${scenario}`, { mode, scenario, runs: [] })
  const untagged = []
  const unknown = []
  for (const run of runs) {
    const { modes, scenarios, text } = parseTags(run.title)
    if (modes.length === 0 && scenarios.length === 0) {
      untagged.push(run)
      continue
    }
    if (modes.length === 0 || scenarios.length === 0) unknown.push(`${run.title} (needs at least one [mode:] and one [scn:])`)
    for (const mode of modes) {
      for (const scenario of scenarios) {
        const cell = cells.get(`${mode}/${scenario}`)
        if (!cell) unknown.push(`${run.title} (unknown cell ${mode}/${scenario})`)
        else cell.runs.push({ ...run, text })
      }
    }
  }
  for (const cell of cells.values()) {
    const reason = NOT_APPLICABLE[cell.scenario]?.[cell.mode]
    if (reason) {
      cell.status = 'NOT_APPLICABLE'
      cell.reason = reason
      if (cell.runs.length > 0) unknown.push(`${cell.mode}/${cell.scenario} is marked NOT_APPLICABLE but ${cell.runs.length} run(s) are tagged for it`)
      continue
    }
    const statuses = cell.runs.map((run) => run.status)
    cell.reason = ''
    if (statuses.length === 0 || statuses.every((status) => status === 'NOT_RUN')) {
      cell.status = 'NOT_RUN'
      cell.reason = 'no test tagged for this cell ran'
    } else if (statuses.includes('FAIL')) cell.status = 'FAIL'
    else if (statuses.every((status) => status === 'PASS')) cell.status = 'PASS'
    else cell.status = 'PARTIAL'
  }
  return { cells: [...cells.values()], untagged, unknown }
}

const csv = (rows) => rows.map((row) => row.map((value) => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value))).join(',')).join('\n') + '\n'

export function detailRows(cells) {
  const rows = [['mode', 'scenario', 'test title', 'project', 'status', 'target', 'reason']]
  for (const cell of cells) {
    if (cell.runs.length === 0) rows.push([cell.mode, cell.scenario, '', '', cell.status, '', cell.reason])
    for (const run of cell.runs) rows.push([cell.mode, cell.scenario, run.text, run.project, run.status, run.target, ''])
  }
  return rows
}

export function cellRows(cells) {
  const rows = [['mode', 'scenario', 'status', 'reason', 'tests']]
  for (const cell of cells) rows.push([cell.mode, cell.scenario, cell.status, cell.reason, new Set(cell.runs.map((run) => run.text)).size])
  return rows
}

function main(argv) {
  const files = []
  let out
  let cellsOut
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = argv[++i]
    else if (argv[i] === '--cells') cellsOut = argv[++i]
    else files.push(argv[i])
  }
  if (files.length === 0) {
    console.error('usage: node tests/e2e/support/matrix.mjs <report.json>... [--out detail.csv] [--cells cells.csv]')
    process.exit(2)
  }
  const { cells, untagged, unknown } = buildMatrix(collect(files.map((file) => JSON.parse(readFileSync(file, 'utf8')))))
  const detail = csv(detailRows(cells))
  if (out) writeFileSync(out, detail)
  else process.stdout.write(detail)
  if (cellsOut) writeFileSync(cellsOut, csv(cellRows(cells)))
  const counts = Object.fromEntries(STATUS.map((status) => [status, cells.filter((cell) => cell.status === status).length]))
  console.error(`cells=${cells.length} (${MODES.length} modes x ${Object.keys(SCENARIOS).length} scenarios) ${STATUS.map((status) => `${status}=${counts[status]}`).join(' ')}`)
  console.error(`untagged tests (outside the matrix): ${untagged.length}`)
  for (const problem of unknown) console.error(`TAG PROBLEM: ${problem}`)
  if (cells.length !== MODES.length * Object.keys(SCENARIOS).length || STATUS.reduce((sum, status) => sum + counts[status], 0) !== cells.length) process.exit(1)
  if (unknown.length > 0) process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
