// Native smoke test of an EXTRACTED desktop package (Linux x64, Windows x64, or the macOS app's Contents/Resources folder). Test tooling: not shipped.
//
//   node desktop/qa/package-smoke.mjs --package <extracted folder (macOS: ScattaFrase.app/Contents/Resources)> [--work <dir>] [--out <results.json>] [--exe <ScattaFrase.exe>]
//
// What it proves, on the machine it runs on (a GitHub-hosted runner, a clean VM, a container):
//   - the package starts with ITS OWN Node.js runtime while no `node` is reachable through PATH (PATH is rebuilt
//     without any folder that contains node or npm; the check is made on the very environment the package gets);
//   - the package may live in, and use data folders in, paths with spaces and accents;
//   - the app host answers on its panel, the game server answers on /api/health with the package version;
//   - pages, catalogs and a real game (room, Board, Host, players, a round) work (scripts/release/qualify-package.mjs drive);
//   - backup, verify and restore through the panel, then an ordered stop with no process left behind;
//   - a second start on the same data folder finds the game and the sessions unchanged (verify);
//   - Windows only, with --exe: the native launcher starts the runtime and the game, and stopping the launcher stops the tree.
// The test client (this script, the Socket.IO driver) uses the Node.js of the machine, like a browser would: only the
// PACKAGE is started without it. Needs a checkout of the repository with its dependencies installed (--app, default: this checkout).
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { package: { type: 'string' }, work: { type: 'string' }, out: { type: 'string' }, exe: { type: 'string' }, app: { type: 'string' }, version: { type: 'string' } } })
if (!values.package) throw new Error('--package <extracted folder> is required')
const WINDOWS = process.platform === 'win32'
const PKG = resolve(values.package)
const REPO = resolve(values.app ?? join(import.meta.dirname, '..', '..'))
const EXPECTED = values.version ?? JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version
const WORK = resolve(values.work ?? join(process.cwd(), 'package-smoke'))
const DATA = join(WORK, 'dati di prova àè')
const RUNTIME = WINDOWS ? join(PKG, 'runtime', 'node.exe') : join(PKG, 'runtime', 'bin', 'node')
const APP_HOST = join(PKG, 'app', 'bootstrap', 'scripts', 'desktop-app.mjs')
const QA_DIR = join(REPO, 'desktop', 'qa')
const results = []
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function record(id, ok, detail = '') {
  results.push({ id, result: ok ? 'PASS' : 'FAIL', detail: String(detail).slice(0, 500) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` - ${String(detail).slice(0, 220)}` : ''}`)
}
async function step(id, fn) {
  try {
    record(id, true, (await fn()) ?? '')
  } catch (error) {
    record(id, false, error instanceof Error ? error.message : String(error))
  }
}
const ensure = (condition, message) => {
  if (!condition) throw new Error(message)
}

rmSync(WORK, { recursive: true, force: true })
mkdirSync(DATA, { recursive: true })
mkdirSync(join(WORK, 'run'), { recursive: true, mode: 0o700 })

// ---- environment WITHOUT node: PATH rebuilt from the folders that hold neither node nor npm.
const names = WINDOWS ? ['node.exe', 'node.cmd', 'npm.cmd', 'npm.exe', 'npx.cmd'] : ['node', 'nodejs', 'npm', 'npx']
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
const keptPath = (process.env[pathKey] ?? '').split(delimiter).filter((dir) => dir && !names.some((name) => existsSync(join(dir, name))))
const nodeReachable = (env) => (env[pathKey] ?? '').split(delimiter).some((dir) => dir && names.some((name) => existsSync(join(dir, name))))
function packageEnv(port) {
  const env = { ...process.env, [pathKey]: keptPath.join(delimiter), PORT: String(port) }
  for (const key of Object.keys(env)) if (/^(NODE_|NPM_|NPX_|npm_)/i.test(key) || key === 'NODE') delete env[key]
  delete env.NITRO_PORT
  // The package never sees the real home folder: no data of an installed copy can be detected, offered or touched.
  const home = join(WORK, 'home')
  mkdirSync(home, { recursive: true })
  if (WINDOWS) Object.assign(env, { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') })
  else Object.assign(env, { HOME: home, XDG_RUNTIME_DIR: join(WORK, 'run') })
  for (const dir of WINDOWS ? [env.APPDATA, env.LOCALAPPDATA] : []) mkdirSync(dir, { recursive: true })
  return env
}

/** A port that is free on loopback, all IPv4 and IPv6 (the supervisor's own rule), below the ephemeral ranges. */
async function freePort() {
  const listens = (port, host) => new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, host, () => server.close(() => done(true)))
  })
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const port = 38000 + Math.floor(Math.random() * 2000)
    if ((await listens(port, '127.0.0.1')) && (await listens(port, '0.0.0.0')) && (await listens(port, '::'))) return port
  }
  throw new Error('no free port found')
}
const health = async (port) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) })
    return response.status === 200 ? await response.json() : null
  } catch {
    return null
  }
}
async function until(fn, ms, label) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await fn()
    if (value) return value
    await sleep(500)
  }
  throw new Error(`timeout waiting for ${label}`)
}
function tool(script, args, options = {}) {
  const result = spawnSync(process.execPath, [join(REPO, script), ...args], { encoding: 'utf8', maxBuffer: 1 << 26, ...options })
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** The app host of the package: its own runtime, its own folder as working directory, stdin kept open. */
function startHost(port) {
  const launcher = WINDOWS ? 'windows' : process.platform === 'linux' ? 'linux' : 'none'
  const env = packageEnv(port)
  const child = spawn(RUNTIME, [APP_HOST, '--launcher', launcher, '--data-dir', DATA, '--no-browser', '--lang', 'it'], { cwd: join(PKG, 'app'), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const host = { child, events: [], stderr: '', exited: false, env }
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      try {
        host.events.push(JSON.parse(line))
      } catch {
        // not an event
      }
    }
  })
  child.stderr.on('data', (chunk) => (host.stderr += chunk))
  child.once('exit', () => (host.exited = true))
  host.panelUrl = () => host.events.find((event) => event.event === 'panel')?.url
  return host
}
async function stopHost(host, ms = 40_000) {
  host.child.stdin.end()
  await until(() => host.exited, ms, 'the app host to exit').catch(() => host.child.kill())
}

// ---- 1. the package itself
await step('layout', () => {
  ensure(existsSync(RUNTIME) && existsSync(APP_HOST), 'runtime or app host missing')
  const build = JSON.parse(readFileSync(join(PKG, 'BUILD.json'), 'utf8'))
  ensure(build.embeddedServerVersion === EXPECTED, `BUILD.json version ${build.embeddedServerVersion}, expected ${EXPECTED}`)
  ensure(build.runtime?.signatureVerified === true, 'runtime provenance not verified in BUILD.json')
  const catalogs = readdirSync(join(PKG, 'app', 'catalogs'))
  ensure(catalogs.length > 0, 'catalogs folder empty')
  for (const file of ['LICENSE', 'NOTICE.md']) ensure(existsSync(join(PKG, 'licenses', file === 'LICENSE' ? 'SCATTAFRASE-LICENSE' : file)), `licence file ${file} missing`)
  return `${build.target ?? process.platform} v${build.embeddedServerVersion}, runtime ${build.runtime.version}, ${catalogs.length} catalog entries, path "${PKG}"`
})
await step('runtime-runs-without-node-in-path', () => {
  const env = packageEnv(0)
  ensure(!nodeReachable(env), 'a node executable is still reachable through PATH')
  const probe = spawnSync(WINDOWS ? 'where.exe' : 'sh', WINDOWS ? ['node'] : ['-c', 'command -v node'], { env, encoding: 'utf8' })
  ensure(probe.status !== 0 && !String(probe.stdout).trim(), `node resolved in the package environment: ${probe.stdout}`)
  const own = spawnSync(RUNTIME, ['-p', 'process.version'], { env, encoding: 'utf8' })
  ensure(own.status === 0, `embedded runtime failed: ${own.stderr}`)
  return `PATH without node (${keptPath.length} folders); embedded runtime ${own.stdout.trim()}`
})

// ---- 2. first start: panel, game, pages, a real game, backup/restore, ordered stop
const port = await freePort()
let host = startHost(port)
let phase = 'first start'
try {
  await step('first-start-panel', async () => {
    await until(() => host.panelUrl() || host.exited, 90_000, 'the panel event')
    ensure(host.panelUrl(), `app host exited early: ${host.stderr.slice(-300)}`)
    ensure(/^http:\/\/127\.0\.0\.1:\d+\/#k=[0-9a-f]{64}$/.test(host.panelUrl()), 'panel URL is not loopback with the key in the fragment')
    return 'panel on loopback'
  })
  await step('first-start-game-health', async () => {
    const body = await until(() => health(port), 120_000, `/api/health on port ${port}`)
    ensure(body.ok === true, JSON.stringify(body))
    ensure(body.version === EXPECTED, `health version ${body.version}, expected ${EXPECTED}`)
    return `version ${body.version}, schema ${body.schemaVersion}`
  })
  phase = 'game'
  await step('pages-catalogs-and-game', () => {
    const work = join(WORK, 'drive')
    const run = tool('scripts/release/qualify-package.mjs', ['drive', '--work', work, '--app', REPO, '--port', String(port), '--version', EXPECTED])
    const failed = run.out.split('\n').filter((line) => /\bFAIL\b/i.test(line))
    ensure(run.code === 0 && !failed.length, `drive exit ${run.code}: ${failed.slice(0, 3).join(' | ') || run.out.slice(-300)}`)
    return `${(run.out.match(/\bPASS\b/g) ?? []).length} driver checks passed`
  })
  phase = 'panel'
  await step('panel-backup-restore-and-quit', () => {
    const run = spawnSync(RUNTIME, [join(QA_DIR, 'panel-qa.mjs'), '--url', host.panelUrl(), '--restore', '--quit', '--out', join(WORK, 'panel-qa.json')], { env: packageEnv(port), encoding: 'utf8', timeout: 600_000 })
    const summary = JSON.parse(readFileSync(join(WORK, 'panel-qa.json'), 'utf8'))
    ensure(run.status === 0 && summary.fail === 0, `panel-qa ${summary.pass} pass / ${summary.fail} fail: ${summary.results.filter((r) => r.result === 'FAIL').map((r) => `${r.check}: ${r.detail}`).join(' | ')}`)
    return `${summary.pass} panel checks (security boundary, QR, backup, verify, restore, ordered quit)`
  })
  await step('stopped-cleanly', async () => {
    await until(() => host.exited, 40_000, 'the app host to exit after quit')
    ensure(!(await health(port)), 'the game server still answers after quit')
    return `exit code ${host.child.exitCode}`
  })

  // ---- 3. second start on the same data folder
  phase = 'second start'
  host = startHost(port)
  await step('second-start-health', async () => {
    await until(() => host.panelUrl() || host.exited, 90_000, 'the panel event (second start)')
    const body = await until(() => health(port), 120_000, 'health (second start)')
    ensure(body.ok === true && body.version === EXPECTED, JSON.stringify(body))
    return 'same data folder, same port'
  })
  await step('state-and-sessions-persisted', () => {
    const run = tool('scripts/release/qualify-package.mjs', ['verify', '--work', join(WORK, 'drive'), '--app', REPO, '--port', String(port), '--version', EXPECTED, '--label', 'after-restart'])
    const failed = run.out.split('\n').filter((line) => /\bFAIL\b/i.test(line))
    ensure(run.code === 0 && !failed.length, `verify exit ${run.code}: ${failed.slice(0, 3).join(' | ') || run.out.slice(-300)}`)
    return 'game, scores, Host and Player sessions identical after stop and restart (and after a backup restore)'
  })
  await step('second-start-quit', () => {
    const run = spawnSync(RUNTIME, [join(QA_DIR, 'panel-qa.mjs'), '--url', host.panelUrl(), '--quit', '--out', join(WORK, 'panel-qa-2.json')], { env: packageEnv(port), encoding: 'utf8', timeout: 600_000 })
    ensure(run.status === 0, `panel-qa exit ${run.status}: ${run.stdout.slice(-300)}`)
    return 'ordered quit'
  })
  await until(() => host.exited, 40_000, 'second host exit').catch(() => host.child.kill())
} catch (error) {
  record(`aborted-during-${phase.replace(/ /g, '-')}`, false, error instanceof Error ? error.message : String(error))
} finally {
  if (!host.exited) await stopHost(host).catch(() => host.child.kill())
}

// ---- 4. Windows: the native launcher itself
if (values.exe) {
  const exe = resolve(values.exe)
  const exePort = await freePort()
  const exeData = join(WORK, 'dati exe àè')
  mkdirSync(exeData, { recursive: true })
  const env = { ...packageEnv(exePort), SCATTAFRASE_DATA_DIR: exeData }
  const child = spawn(exe, [], { cwd: PKG, env, stdio: 'ignore', windowsHide: true })
  await step('exe-starts-runtime-and-game', async () => {
    const body = await until(() => health(exePort), 120_000, 'the game started by ScattaFrase.exe')
    ensure(body.version === EXPECTED, `health version ${body.version}`)
    return `ScattaFrase.exe (pid ${child.pid}) started the package runtime; game on port ${exePort}`
  })
  await step('exe-stop-stops-the-tree', async () => {
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8' })
    await until(async () => !(await health(exePort)), 60_000, 'the game to stop after the launcher was killed')
    return 'killing the launcher stopped the whole tree (Job Object)'
  })
}

const summary = { package: PKG, platform: `${process.platform}-${process.arch}`, expectedVersion: EXPECTED, pass: results.filter((r) => r.result === 'PASS').length, fail: results.filter((r) => r.result === 'FAIL').length, results }
if (values.out) writeFileSync(resolve(values.out), `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify({ pass: summary.pass, fail: summary.fail }))
process.exit(summary.fail ? 1 : 0)
