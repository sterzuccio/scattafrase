#!/usr/bin/env node
// Qualification harness for a PUBLISHED release package (plain Node 24 ESM, no dependencies).
// It downloads the official assets, verifies them, extracts them, and then drives the installed
// product through its documented operator scripts and its HTTP / Socket.IO contract.
// Used by .github/workflows/qualify-release.yml on GitHub-hosted runners; the product under test
// always comes from the release download, never from the checkout that provides this script.
//
// Commands (all accept --work <dir>; results are appended to <work>/out/results.jsonl):
//   env | download | extract | install | install-missing-node | serve | stop | drive | verify
//   backup-cycle | linux-lock | network-note | finish
// Flows (--flow): sh (install.sh/start.sh), cmd (install.cmd/start.cmd), ps1 (install.ps1/start.ps1).
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, createWriteStream } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { arch, hostname, platform, release, tmpdir, version as osVersion } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const WINDOWS = process.platform === 'win32'
const REPOSITORY = 'sterzuccio/scattafrase'
export const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$/
/** Hosts a release download may touch: the release URL itself and GitHub's asset storage behind its redirect. */
export const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024
const here = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------- pure helpers (unit tested)

export function validateVersion(version) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) throw new Error('version must be X.Y.Z or X.Y.Z-rc.N')
  return version
}

export const releaseBaseUrl = (version) => `https://github.com/${REPOSITORY}/releases/download/v${validateVersion(version)}/`
export const assetNames = (version) => ({ archive: `scattafrase-${version}.tar.gz`, sbom: `scattafrase-${version}.cdx.json`, sums: 'SHA256SUMS' })

/** A download URL is acceptable when it is https on an allowed host; the first hop must also be under the release base URL. */
/** @param {string} url @param {{ first?: boolean, version?: string }} [options] */
export function checkDownloadUrl(url, { first = false, version } = {}) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`invalid URL: ${url}`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`refused non-https URL: ${parsed.origin}`)
  if (parsed.username || parsed.password) throw new Error('refused URL with credentials')
  if (parsed.port && parsed.port !== '443') throw new Error(`refused URL with port ${parsed.port}`)
  if (!ALLOWED_DOWNLOAD_HOSTS.includes(parsed.hostname)) throw new Error(`refused host outside the allowed list: ${parsed.hostname}`)
  if (first && !url.startsWith(releaseBaseUrl(version))) throw new Error(`refused URL outside ${releaseBaseUrl(version)}`)
  return parsed
}

export const sha256Of = (buffer) => createHash('sha256').update(buffer).digest('hex')

/** `sha256sum` format: `<64 hex>  <name>` (a `*` before the name marks binary mode). */
export function parseSums(text) {
  const map = new Map()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^([0-9a-f]{64}) [ *]?([^\s/\\]+)$/.exec(line.trim())
    if (!match) throw new Error(`malformed SHA256SUMS line: ${line.slice(0, 80)}`)
    if (map.has(match[2])) throw new Error(`duplicate SHA256SUMS entry: ${match[2]}`)
    map.set(match[2], match[1])
  }
  return map
}

/** Pinned digests for a version; unknown versions are refused unless allowUnpinned is explicitly true. */
export function resolvePins(version, pinsFile, { allowUnpinned = false } = {}) {
  const pins = pinsFile?.pins?.[version]
  if (pins) {
    if (!/^[0-9a-f]{64}$/.test(pins.archive) || !/^[0-9a-f]{64}$/.test(pins.sbom)) throw new Error('pinned digests are malformed')
    return pins
  }
  if (!allowUnpinned) throw new Error(`version ${version} has no pinned digests; refused (set allow-unpinned only for a version the owner has approved)`)
  return null
}

/** Unsafe archive member: absolute, drive-lettered, with a parent segment or NUL, or outside the expected top folder. */
export function unsafeTarEntry(name, topFolder) {
  if (typeof name !== 'string' || name === '') return 'empty name'
  if (name.includes('\0')) return 'NUL in name'
  if (name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) return 'absolute path'
  if (name.split(/[\\/]+/).includes('..')) return 'parent segment'
  if (topFolder && name !== topFolder && !name.startsWith(`${topFolder}/`)) return 'outside the top folder'
  return null
}

export function checkTarListing(lines, topFolder) {
  const entries = lines.map((line) => line.replace(/\r$/, '')).filter((line) => line !== '')
  if (entries.length === 0) throw new Error('archive is empty')
  for (const entry of entries) {
    const problem = unsafeTarEntry(entry, topFolder)
    if (problem) throw new Error(`unsafe archive entry (${problem}): ${entry.slice(0, 120)}`)
  }
  return entries.length
}

/** Quotes one argument for cmd.exe inside a /s /c "..." line. */
export const quoteCmd = (value) => `"${String(value).replace(/"/g, '""')}"`

/** Command line for one operator script of a flow (sh, cmd, ps1). */
export function flowCommand(flow, app, action, args = [], { powershell = 'powershell', comspec = process.env.ComSpec || 'cmd.exe', bash = null } = {}) {
  if (!['install', 'start'].includes(action)) throw new Error(`unknown action ${action}`)
  const script = join(app, 'bootstrap', `${action}.${flow}`)
  if (flow === 'sh') return bash ? { file: bash, args: [script, ...args], options: {} } : { file: script, args, options: {} }
  if (flow === 'cmd') return { file: comspec, args: [`/d /s /c "${quoteCmd(script)} ${args.map(quoteCmd).join(' ')}"`], options: { windowsVerbatimArguments: true } }
  if (flow === 'ps1') return { file: powershell, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], options: {} }
  throw new Error(`unknown flow ${flow}`)
}

/** Comparable view of a Host game snapshot: what must survive a restart or a restore (no clocks, no presence). */
export function fingerprintOf(host) {
  const round = host.round ?? null
  return {
    gameId: host.gameId,
    code: host.code,
    revision: host.revision,
    status: host.status,
    roundsPlayed: host.roundsPlayed ?? null,
    players: (host.players ?? []).map((p) => ({ username: p.username, status: p.status, score: p.score ?? null, roundScore: p.roundScore ?? null })).sort((a, b) => a.username.localeCompare(b.username)),
    round: round && { ordinal: round.ordinal, mode: round.mode, status: round.status, phraseId: round.phraseId ?? null, usedLetters: round.usedLetters ?? null, winner: round.winner?.username ?? null }
  }
}

export const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Only a lock written by a running local server is `active`; the harness reads it to find the real server pid. */
export function readLock(dataDir) {
  try {
    return JSON.parse(readFileSync(join(dataDir, '.server.lock'), 'utf8'))
  } catch {
    return null
  }
}

/** Non-container assertion for a hosted Linux runner. */
export function looksLikeContainer({ dockerenv, containerenv, cgroup }) {
  return Boolean(dockerenv || containerenv || /(docker|containerd|kubepods|lxc|podman)/i.test(cgroup || ''))
}

// ---------------------------------------------------------------- results, logging

let workDir
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const outDir = () => join(workDir, 'out')
const logsDir = () => join(workDir, 'logs')

function ensureDirs() {
  for (const dir of [workDir, outDir(), logsDir()]) mkdirSync(dir, { recursive: true })
}

function record(name, status, detail = '') {
  const line = `${status.padEnd(4)} ${name}${detail ? ` - ${detail}` : ''}`
  console.log(line)
  ensureDirs()
  appendFileSync(join(outDir(), 'results.jsonl'), `${JSON.stringify({ name, status, detail: String(detail).slice(0, 400), at: new Date().toISOString() })}\n`)
  if (status === 'FAIL') process.exitCode = 1
}

const pass = (name, detail) => record(name, 'PASS', detail)
const fail = (name, detail) => record(name, 'FAIL', detail)
const info = (name, detail) => record(name, 'INFO', detail)

function logOutbound(url) {
  ensureDirs()
  appendFileSync(join(outDir(), 'outbound.log'), `${new Date().toISOString()} ${url}\n`)
}

async function step(name, fn) {
  try {
    const detail = await fn()
    pass(name, typeof detail === 'string' ? detail : '')
    return true
  } catch (error) {
    fail(name, error instanceof Error ? error.message : String(error))
    return false
  }
}

const read = (path) => readFileSync(path, 'utf8')

// ---------------------------------------------------------------- download and extract

async function fetchAllowed(url, version) {
  let current = url
  for (let hop = 0; hop < 6; hop++) {
    checkDownloadUrl(current, { first: hop === 0, version })
    logOutbound(current)
    const response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(120_000), headers: { 'user-agent': 'scattafrase-qualification' } })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new Error(`redirect without location from ${new URL(current).host}`)
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).pathname.split('/').pop()}`)
    return response
  }
  throw new Error('too many redirects')
}

async function downloadTo(url, file, version) {
  const response = await fetchAllowed(url, version)
  const length = Number(response.headers.get('content-length') ?? 0)
  if (length > MAX_DOWNLOAD_BYTES) throw new Error('asset larger than the allowed maximum')
  await pipeline(response.body, createWriteStream(file))
  const bytes = readFileSync(file)
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error('asset larger than the allowed maximum')
  return bytes
}

async function cmdDownload(values) {
  const version = validateVersion(values.version)
  const dir = resolve(values.dir ?? join(workDir, 'dl'))
  mkdirSync(dir, { recursive: true })
  const names = assetNames(version)
  const base = releaseBaseUrl(version)
  const pinsFile = JSON.parse(read(join(here, 'qualify-pins.json')))
  let pins
  try {
    pins = resolvePins(version, pinsFile, { allowUnpinned: values['allow-unpinned'] === 'true' })
  } catch (error) {
    return fail('download', error.message)
  }
  await step('download-assets', async () => {
    const sumsText = (await downloadTo(`${base}${names.sums}`, join(dir, names.sums), version)).toString('utf8')
    const sums = parseSums(sumsText)
    const downloaded = {}
    for (const [key, name] of [['archive', names.archive], ['sbom', names.sbom]]) {
      const expected = sums.get(name)
      if (!expected) throw new Error(`${name} is not listed in SHA256SUMS`)
      const actual = sha256Of(await downloadTo(`${base}${name}`, join(dir, name), version))
      if (actual !== expected) throw new Error(`${name}: digest differs from SHA256SUMS`)
      if (pins && actual !== pins[key]) throw new Error(`${name}: digest differs from the pinned value`)
      downloaded[key] = actual
    }
    writeFileSync(join(dir, 'assets.json'), JSON.stringify({ version, dir, ...names, digests: downloaded, pinned: Boolean(pins) }, null, 2))
    return `archive ${downloaded.archive.slice(0, 12)}... sbom ${downloaded.sbom.slice(0, 12)}... ${pins ? 'match the pinned digests' : 'UNPINNED (consistent with SHA256SUMS only)'}`
  })
}

function tarProgram() {
  return WINDOWS ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
}

function walk(root, visit, relative = '') {
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name
    visit(rel, entry)
    if (entry.isDirectory()) walk(root, visit, rel)
  }
}

async function cmdExtract(values) {
  const version = validateVersion(values.version)
  const dl = resolve(values.dir ?? join(workDir, 'dl'))
  const dest = resolve(values.out)
  const archive = join(dl, assetNames(version).archive)
  const top = `scattafrase-${version}`
  await step('extract-archive', () => {
    rmSync(dest, { recursive: true, force: true })
    mkdirSync(dest, { recursive: true })
    const listing = spawnSync(tarProgram(), ['-tzf', archive], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (listing.status !== 0) throw new Error(`tar -t failed: ${(listing.stderr || '').slice(0, 200)}`)
    const count = checkTarListing(listing.stdout.split('\n'), top)
    const extraction = spawnSync(tarProgram(), ['-xzf', archive, '-C', dest], { encoding: 'utf8' })
    if (extraction.status !== 0) throw new Error(`tar -x failed: ${(extraction.stderr || '').slice(0, 200)}`)
    const app = join(dest, top)
    if (!existsSync(join(app, 'RELEASE.json'))) throw new Error('RELEASE.json missing after extraction')
    walk(app, (rel, entry) => {
      if (entry.isSymbolicLink()) throw new Error(`symbolic link in the package: ${rel}`)
    })
    writeFileSync(join(dl, 'app-dir.txt'), app)
    return `${count} entries, folder "${dest}" (path contains a space: ${dest.includes(' ')})`
  })
  await step('package-manifest', () => {
    const app = read(join(dl, 'app-dir.txt'))
    const manifest = JSON.parse(read(join(app, 'RELEASE.json')))
    if (manifest.appVersion !== version) throw new Error(`RELEASE.json appVersion ${manifest.appVersion} != ${version}`)
    const listed = new Set(manifest.files.map((file) => file.path))
    for (const file of manifest.files) {
      const path = join(app, ...file.path.split('/'))
      if (!existsSync(path)) throw new Error(`missing file ${file.path}`)
      const bytes = readFileSync(path)
      if (bytes.length !== file.bytes || sha256Of(bytes) !== file.sha256) throw new Error(`digest or size differs: ${file.path}`)
    }
    const extra = []
    walk(app, (rel, entry) => {
      if (!entry.isDirectory() && rel !== 'RELEASE.json' && !listed.has(rel)) extra.push(rel)
    })
    if (extra.length) throw new Error(`files not in the manifest: ${extra.slice(0, 5).join(', ')}`)
    return `${manifest.files.length} files verified against RELEASE.json (commit ${String(manifest.commit).slice(0, 12)})`
  })
}

// ---------------------------------------------------------------- environment report

function run(file, args, options = {}) {
  return spawnSync(file, args, { encoding: 'utf8', shell: false, ...options })
}

function npmVersion() {
  const result = WINDOWS ? spawnSync('npm --version', { encoding: 'utf8', shell: true }) : run('npm', ['--version'])
  return (result.stdout || '').trim() || 'unknown'
}

function cmdEnv(values) {
  const data = {
    platform: platform(), arch: arch(), release: release(), osVersion: osVersion(), node: process.version, npm: npmVersion(),
    runnerOs: process.env.RUNNER_OS ?? null, runnerArch: process.env.RUNNER_ARCH ?? null, runnerEnvironment: process.env.RUNNER_ENVIRONMENT ?? null,
    image: process.env.ImageOS ? `${process.env.ImageOS} ${process.env.ImageVersion ?? ''}`.trim() : null, hostname: hostname()
  }
  if (process.platform === 'linux') {
    const osRelease = existsSync('/etc/os-release') ? read('/etc/os-release') : ''
    data.osRelease = /^PRETTY_NAME="?([^"\n]*)"?/m.exec(osRelease)?.[1] ?? 'unknown'
    data.uname = `${run('uname', ['-a']).stdout ?? ''}`.trim()
    data.machine = `${run('uname', ['-m']).stdout ?? ''}`.trim()
    data.bootIdPresent = existsSync('/proc/sys/kernel/random/boot_id')
    data.container = looksLikeContainer({ dockerenv: existsSync('/.dockerenv'), containerenv: existsSync('/run/.containerenv'), cgroup: existsSync('/proc/1/cgroup') ? read('/proc/1/cgroup') : '' })
  }
  if (process.platform === 'darwin') {
    data.swVers = (run('sw_vers').stdout ?? '').replace(/\s+/g, ' ').trim()
    data.machine = `${run('uname', ['-m']).stdout ?? ''}`.trim()
    data.translated = (run('sysctl', ['-n', 'sysctl.proc_translated']).stdout ?? '').trim() || 'n/a'
  }
  ensureDirs()
  writeFileSync(join(outDir(), 'environment.json'), JSON.stringify(data, null, 2))
  info('environment', JSON.stringify(data))
  if (values['expect-non-container'] === 'true') {
    if (process.platform !== 'linux') fail('non-container', 'only meaningful on Linux')
    else if (data.container) fail('non-container', 'the job runs in a container')
    else pass('non-container', 'no /.dockerenv, no /run/.containerenv, cgroup shows no container runtime')
  }
  if (process.env.RUNNER_ENVIRONMENT !== undefined) {
    if (data.runnerEnvironment === 'github-hosted') pass('github-hosted-runner', `${data.runnerOs} ${data.runnerArch}`)
    else fail('github-hosted-runner', `RUNNER_ENVIRONMENT=${data.runnerEnvironment}`)
  }
}

// ---------------------------------------------------------------- operator scripts (install, start, stop)

function appFrom(values) {
  return resolve(values.app)
}

function spawnFlow(flow, app, action, args, { env = {}, detached = false, stdio, powershell, bash } = {}) {
  const spec = flowCommand(flow, app, action, args, { powershell, bash })
  // Windows env names are case-insensitive: replace Path instead of adding a second PATH key.
  const merged = { ...process.env }
  for (const [key, value] of Object.entries(env)) {
    for (const existing of Object.keys(merged)) if (existing.toLowerCase() === key.toLowerCase()) delete merged[existing]
    merged[key] = value
  }
  return spawn(spec.file, spec.args, { cwd: app, env: merged, detached, windowsHide: true, stdio: stdio ?? ['ignore', 'pipe', 'pipe'], ...spec.options })
}

/** Runs an operator script to the end; returns exit code and the last lines of its output (full output goes to a log file). */
function runToEnd(label, flow, app, action, args, { env, powershell, bash, timeoutMs = 25 * 60_000, extraPath } = {}) {
  return new Promise((done) => {
    ensureDirs()
    const logFile = join(logsDir(), `${label}.log`)
    const log = createWriteStream(logFile)
    const child = spawnFlow(flow, app, action, args, { env: { ...env, ...(extraPath ? { PATH: extraPath } : {}) }, powershell, bash })
    let tail = ''
    const take = (chunk) => {
      log.write(chunk)
      tail = (tail + chunk).slice(-6000)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    const timer = setTimeout(() => {
      killTree(child.pid)
      tail += '\n[harness] timeout'
    }, timeoutMs)
    child.on('error', (error) => {
      tail += `\n[harness] spawn error: ${error.message}`
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      log.end()
      done({ code, tail })
    })
  })
}

function killTree(pid, signal = 'SIGTERM') {
  // Never 0, 1 or a negative id: process.kill(0) or kill(-1) would signal this harness's own group or every process.
  if (!Number.isInteger(pid) || pid <= 1) return
  try {
    if (WINDOWS) spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(signal === 'SIGKILL' ? -pid : pid, signal)
  } catch {
    // already gone
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

async function waitGone(pid, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (!alive(pid)) return true
    await sleep(250)
  }
  return !alive(pid)
}

function portFree(port) {
  return new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, () => server.close(() => done(true)))
  })
}

async function waitPortFree(port, ms = 15_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await portFree(port)) return true
    await sleep(500)
  }
  return false
}

const baseOf = (port) => `http://127.0.0.1:${port}`

async function health(port) {
  try {
    const response = await fetch(`${baseOf(port)}/api/health`, { signal: AbortSignal.timeout(3000) })
    return { status: response.status, body: await response.json() }
  } catch {
    return null
  }
}

async function waitHealthy(port, version, pid, ms = 180_000) {
  const end = Date.now() + ms
  let last = null
  while (Date.now() < end) {
    last = await health(port)
    if (last?.status === 200 && last.body?.ok === true) {
      if (last.body.version !== version) throw new Error(`health reports version ${last.body.version}, expected ${version}`)
      return last.body
    }
    if (pid && !alive(pid)) throw new Error('the start script exited before the server became healthy (see logs/server-*.log)')
    await sleep(500)
  }
  throw new Error(`server not healthy within ${ms / 1000}s: ${JSON.stringify(last)}`)
}

const pidFile = () => join(workDir, 'server.pid')

/** Starts the real start script detached, output to a log file; returns the launcher pid. */
function launchServer(flow, app, dataDir, port, tag, { powershell } = {}) {
  ensureDirs()
  const fd = openSync(join(logsDir(), `server-${tag}.log`), 'a')
  // A console-less (DETACHED_PROCESS) Windows PowerShell can exit at once without any output, so that flow is started attached
  // (its own console), with output still going to the log file; cmd.exe and the Unix shells are detached.
  const detach = !(WINDOWS && flow === 'ps1')
  const logPath = join(logsDir(), `server-${tag}.log`)
  const child = spawnFlow(flow, app, 'start', ['--data-dir', dataDir], { env: { PORT: String(port) }, detached: detach, stdio: ['ignore', fd, fd], powershell })
  child.on('error', (error) => fail(`launch-${tag}`, error.message))
  child.on('exit', (code, signal) => appendFileSync(logPath, `\n[harness] launcher exited: code ${code} signal ${signal}\n`))
  child.unref()
  closeSync(fd)
  writeFileSync(pidFile(), String(child.pid))
  return child.pid
}

async function startAndWait(flow, app, dataDir, port, version, tag, opts) {
  const pid = launchServer(flow, app, dataDir, port, tag, opts)
  const body = await waitHealthy(port, version, pid)
  return { pid, body }
}

/** Stops the server started by launchServer: Windows kills the whole tree, Unix sends SIGTERM and waits. */
async function stopServer(port, { dataDir, tag }) {
  const pid = Number(existsSync(pidFile()) ? read(pidFile()) : 0)
  if (!pid) throw new Error('no server pid recorded')
  const lockBefore = dataDir ? readLock(dataDir) : null
  let graceful = null
  if (WINDOWS) {
    killTree(pid)
    if (!(await waitGone(pid, 20_000))) throw new Error('launcher process still alive after taskkill /T /F')
    if (lockBefore?.pid && !(await waitGone(lockBefore.pid, 5_000))) {
      // PowerShell starts node through a launcher that is not always the parent in the process tree: kill the recorded server pid too.
      killTree(lockBefore.pid)
      if (!(await waitGone(lockBefore.pid, 20_000))) throw new Error('server process still alive after taskkill /T /F on the launcher and on the recorded server pid')
    }
  } else {
    process.kill(pid, 'SIGTERM')
    graceful = await waitGone(pid, 30_000)
    if (!graceful) {
      killTree(pid, 'SIGKILL')
      throw new Error('server did not stop within 30 s of SIGTERM (killed)')
    }
    if (lockBefore?.pid && lockBefore.pid !== pid && !(await waitGone(lockBefore.pid, 10_000))) throw new Error('server child still alive after SIGTERM')
  }
  if (!(await waitPortFree(port))) throw new Error(`port ${port} still in use after stop`)
  const lockAfter = dataDir ? existsSync(join(dataDir, '.server.lock')) : null
  if (graceful && lockAfter) throw new Error('SIGTERM stop left .server.lock behind (not an orderly shutdown)')
  rmSync(pidFile(), { force: true })
  return `${tag}: stopped (${WINDOWS ? 'process tree killed; no orderly signal exists on Windows' : 'SIGTERM, orderly'}), port ${port} free${lockAfter ? ', stale lock left (recovered at next start)' : ', lock released'}`
}

async function cmdInstall(values) {
  const app = appFrom(values)
  const flow = values.flow
  const data = resolve(values.data)
  const label = values.label ?? 'install'
  const result = await runToEnd(label, flow, app, 'install', ['--data-dir', data], { powershell: values.powershell })
  const finished = /Installazione completata/.test(result.tail)
  if (result.code === 0 && finished) pass(label, `exit 0, flow ${flow}, data dir "${data}"`)
  else {
    fail(label, `exit ${result.code}; last output: ${result.tail.slice(-500).replace(/\s+/g, ' ')}`)
    // Release 2.0.0-rc.1 on Windows: the health check of the installer stops its temporary server abruptly and then
    // reports a stale lock as an error although everything else succeeded. Keep the FAIL on record, then continue
    // the qualification with the documented --no-check option so that the rest of the platform is still exercised.
    if (/non ha rilasciato la directory dati/.test(result.tail)) {
      process.exitCode = 0
      const retry = await runToEnd(`${label}-no-check`, flow, app, 'install', ['--data-dir', data, '--no-check'], { powershell: values.powershell })
      if (retry.code === 0 && /Installazione completata/.test(retry.tail)) pass(`${label}-no-check`, 'retried with --no-check (documented option): installation completed')
      else fail(`${label}-no-check`, `exit ${retry.code}; last output: ${retry.tail.slice(-300).replace(/\s+/g, ' ')}`)
    }
  }
  if (values.expect === 'preserved') {
    // second run: the generated configuration must be kept byte for byte
    const kept = /Configurazione esistente mantenuta/.test(result.tail)
    if (kept) pass(`${label}-config-kept`, 'existing config.env kept')
    else fail(`${label}-config-kept`, 'second install did not report keeping config.env')
  }
}

/** Install with PATH lacking Node.js: a clear message and exit code 1 are required. */
async function cmdInstallMissingNode(values) {
  const app = appFrom(values)
  const flow = values.flow
  const scratch = mkdtempSync(join(tmpdir(), 'sf-nonode-'))
  let path
  if (WINDOWS) {
    const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    path = flow === 'ps1' ? `${system};${join(system, 'WindowsPowerShell', 'v1.0')}` : system
  } else {
    // install.sh needs dirname and the shell builtins only; give it dirname and nothing else.
    const dirnamePath = run('which', ['dirname']).stdout.trim()
    symlinkSync(dirnamePath, join(scratch, 'dirname'))
    path = scratch
  }
  const result = await runToEnd('install-missing-node', flow, app, 'install', ['--data-dir', join(scratch, 'data')], { env: {}, extraPath: path, powershell: WINDOWS && flow === 'ps1' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : values.powershell, bash: WINDOWS ? undefined : '/bin/bash', timeoutMs: 120_000 })
  rmSync(scratch, { recursive: true, force: true })
  const message = /Node\.js 24 LTS non trovato/.test(result.tail)
  if (result.code === 1 && message) pass('install-missing-node', `exit 1 with the Italian "Node.js 24 LTS non trovato" message (${flow})`)
  else fail('install-missing-node', `exit ${result.code}; output: ${result.tail.slice(-300).replace(/\s+/g, ' ')}`)
}

async function cmdServe(values) {
  const app = appFrom(values)
  const port = Number(values.port)
  const version = validateVersion(values.version)
  const tag = values.tag ?? 'a'
  await step(`start-${tag}`, async () => {
    if (!(await portFree(port))) throw new Error(`port ${port} is not free before start`)
    const { body } = await startAndWait(values.flow, app, resolve(values.data), port, version, tag, { powershell: values.powershell })
    return `healthy on ${port}: version ${body.version}, schema ${body.schemaVersion ?? '?'}`
  })
}

async function cmdStop(values) {
  const port = Number(values.port)
  if (values.tag === 'cleanup' && !existsSync(pidFile())) return info('stop-cleanup', 'no server was running, nothing to stop')
  await step(`stop-${values.tag ?? 'a'}`, () => stopServer(port, { dataDir: values.data && resolve(values.data), tag: values.tag ?? 'a' }))
}

// ---------------------------------------------------------------- HTTP and Socket.IO driver

const statePath = () => join(workDir, 'state.json')
const loadState = () => JSON.parse(read(statePath()))
const saveState = (state) => writeFileSync(statePath(), JSON.stringify(state, null, 2))

async function http(base, method, path, { cookie, body } = {}) {
  logOutbound(`${method} ${base}${path}`)
  const headers = { origin: base }
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // HTML page
  }
  const setCookie = (response.headers.getSetCookie?.() ?? []).map((line) => line.split(';')[0])
  return { status: response.status, text, json, setCookie }
}

const cookieOf = (result, name) => result.setCookie.find((pair) => pair.startsWith(`${name}=`)) ?? null

function socketClient(app) {
  return createRequire(join(app, 'package.json'))('socket.io-client').io
}

/** Connects one role; keeps every snapshot (raw JSON text too) for later checks. */
async function connectRole(io, base, role, auth, cookie) {
  const extraHeaders = { origin: base }
  if (cookie) extraHeaders.cookie = cookie
  const socket = io(base, { path: '/socket.io/', transports: ['websocket'], reconnection: false, timeout: 10_000, extraHeaders, auth })
  const client = { role, socket, last: null, raw: [] }
  for (const event of ['lobby:snapshot', 'game:snapshot', 'game:automatic', 'game:paused']) {
    socket.on(event, (snapshot) => {
      client.last = snapshot
      client.raw.push(JSON.stringify(snapshot))
    })
  }
  await new Promise((done, reject) => {
    socket.once('connect', done)
    socket.once('connect_error', (error) => reject(new Error(`${role}: connect_error ${error.data?.code ?? error.message}`)))
  })
  const end = Date.now() + 10_000
  while (!client.last && Date.now() < end) await sleep(50)
  if (!client.last) throw new Error(`${role}: no snapshot after connect`)
  return client
}

let requestCounter = 0
async function intent(host, who, event, payload, all) {
  const snapshot = who.last
  const gameId = host.last.gameId
  const envelope = { gameId, requestId: `qual-${Date.now()}-${++requestCounter}`, expectedRevision: snapshot.revision, payload }
  const ack = await who.socket.timeout(8000).emitWithAck(event, envelope)
  if (ack.ok) {
    const end = Date.now() + 8000
    while (Date.now() < end && !all.every((c) => !c.socket.connected || (c.last?.revision ?? -1) >= ack.revision)) await sleep(40)
  }
  return ack
}

async function openRoles(app, base, state) {
  const io = socketClient(app)
  const host = await connectRole(io, base, 'host', { view: 'host' }, state.hostCookie)
  const board = await connectRole(io, base, 'board', { view: 'board', code: state.code })
  const players = {}
  for (const [name, cookie] of Object.entries(state.playerCookies)) players[name] = await connectRole(io, base, `player:${name}`, { view: 'player' }, cookie)
  return { host, board, players, all: [host, board, ...Object.values(players)] }
}

const closeRoles = (roles) => roles.all.forEach((client) => client.socket.disconnect())

const CONSONANTS = 'BCDFGLMNPRSTVZHJKQWXY'.split('')

async function cmdDrive(values) {
  const app = appFrom(values)
  const port = Number(values.port)
  const base = baseOf(port)
  const version = validateVersion(values.version)
  const state = { base, version, playerCookies: {} }
  let roles
  try {
    await step('http-health-and-pages', async () => {
      const healthResult = await http(base, 'GET', '/api/health')
      if (healthResult.status !== 200 || healthResult.json?.ok !== true || healthResult.json.version !== version) throw new Error(`health: ${healthResult.status} ${healthResult.text.slice(0, 120)}`)
      for (const path of ['/', '/board', '/host', '/join', '/contenuti']) {
        const page = await http(base, 'GET', path)
        if (page.status !== 200 || !/<html/i.test(page.text)) throw new Error(`${path} answered ${page.status}`)
      }
      return `version ${healthResult.json.version}, schema ${healthResult.json.schemaVersion}; 5 pages answer 200`
    })
    const created = await http(base, 'POST', '/api/games', { body: {} })
    if (created.status !== 201) return fail('create-game', `POST /api/games -> ${created.status} ${created.text.slice(0, 120)}`)
    state.gameId = created.json.gameId
    state.code = created.json.code
    state.hostCookie = cookieOf(created, 'sf_host_session')
    if (!state.hostCookie) return fail('create-game', 'no sf_host_session cookie')
    pass('create-game', `code ${state.code}`)
    for (const name of ['Mario', 'Luigi']) {
      const joined = await http(base, 'POST', '/api/lobby/join', { body: { code: state.code, username: name } })
      const cookie = cookieOf(joined, 'sf_player_session')
      if (joined.status !== 200 || !cookie) return fail('join-players', `${name}: ${joined.status} ${joined.text.slice(0, 120)}`)
      state.playerCookies[name] = cookie
    }
    pass('join-players', '2 players joined over HTTP')
    roles = await openRoles(app, base, state)
    const { host, board, players, all } = roles
    await step('sockets-lobby', async () => {
      const mario = players.Mario.last
      if (host.last.status !== 'lobby' || board.last.status !== 'lobby' || mario.me?.username !== 'Mario') throw new Error('unexpected lobby snapshots')
      if (/sf_host_session|sf_player_session/.test(board.raw.join('') + players.Mario.raw.join(''))) throw new Error('session cookie name leaked in a snapshot')
      return `host/board/2 players connected; host sees ${host.last.players.length} players`
    })
    const source = (host.last.catalog?.sources ?? []).find((item) => item.total > 0)
    if (!source) return fail('classic-config', 'no phrase source in the Host catalog')
    const config = { mode: 'classic', language: source.language, difficulty: source.difficulty, tag: null, allowRepeat: false, plannedRounds: 1 }
    const started = await intent(host, host, 'game:start', config, all)
    if (!started.ok) return fail('classic-start', `${started.code} ${started.message ?? ''}`)
    pass('classic-start', `${source.language}/${source.difficulty}`)
    const solution = String(host.last.round.solution ?? '')
    const leakWatch = []
    let spins = 0
    let consonantCalls = 0
    const ok = await step('classic-play', async () => {
      for (let i = 0; i < 60 && consonantCalls < 1; i++) {
        const round = host.last.round
        const turn = round?.currentTurn?.username
        const actor = players[turn]
        if (!actor) throw new Error('no player of turn')
        const phase = round.engine.phase
        if (phase === 'awaiting_action') {
          const ack = await intent(host, actor, 'wheel:spin-request', {}, all)
          if (!ack.ok) throw new Error(`spin refused: ${ack.code}`)
          spins++
        } else if (phase === 'awaiting_consonant') {
          const used = new Set((round.usedLetters ?? []).map((letter) => String(letter).toUpperCase()))
          const letter = CONSONANTS.find((candidate) => !used.has(candidate))
          const ack = await intent(host, actor, 'letter:call', { letter }, all)
          if (!ack.ok) throw new Error(`letter call refused: ${ack.code}`)
          consonantCalls++
        } else throw new Error(`unexpected phase ${phase}`)
      }
      if (spins < 1 || consonantCalls < 1) throw new Error('could not complete a spin and a consonant call')
      leakWatch.push(...board.raw, ...Object.values(players).flatMap((client) => client.raw))
      return `${spins} spin(s), ${consonantCalls} consonant call(s)`
    })
    if (!ok) return
    await step('solution-not-leaked', () => {
      const needle = solution.replace(/\s+/g, ' ').toUpperCase()
      if (needle.length < 4) throw new Error('solution unavailable to the Host snapshot')
      const hits = leakWatch.filter((text) => text.toUpperCase().includes(needle) || text.toUpperCase().includes(JSON.stringify(solution).toUpperCase().slice(1, -1)))
      if (hits.length) throw new Error(`the solution text appears in ${hits.length} Board/Player snapshot(s)`)
      const hidden = (board.last.round?.phrase?.words ?? []).flat().filter((tile) => tile.kind === 'letter' && tile.letter === null).length
      if (hidden < 1) throw new Error('Board shows no hidden tiles during the active round')
      if (players.Mario.last.round?.solution !== undefined || board.last.round?.solution !== undefined) throw new Error('solution field present in Board/Player snapshot')
      return `${leakWatch.length} Board/Player snapshots checked, ${hidden} tiles still hidden`
    })
    await step('classic-solve', async () => {
      const turn = host.last.round.currentTurn.username
      const actor = players[turn]
      if (host.last.round.engine.phase !== 'awaiting_action') throw new Error(`phase ${host.last.round.engine.phase}`)
      const attempt = await intent(host, actor, 'solution:attempt', {}, all)
      if (!attempt.ok) throw new Error(`attempt refused: ${attempt.code}`)
      if (host.last.round.engine.phase !== 'awaiting_judgement') throw new Error('not awaiting judgement')
      const judged = await intent(host, host, 'solution:judge', { verdict: 'correct' }, all)
      if (!judged.ok) throw new Error(`judge refused: ${judged.code}`)
      if (host.last.round.status !== 'ended' || host.last.round.winner?.username !== turn) throw new Error('round not ended with the solver as winner')
      const full = JSON.stringify(board.last.round.phrase)
      if (/"letter":null/.test(full)) throw new Error('Board phrase still masked after a correct solution')
      return `winner ${turn}, round ended, Board shows the full phrase`
    })
    state.fingerprint = fingerprintOf(host.last)
    saveState(state)
    pass('state-recorded', `revision ${state.fingerprint.revision}, scores ${state.fingerprint.players.map((p) => `${p.username}=${p.score}`).join(' ')}`)
  } catch (error) {
    fail('drive', error instanceof Error ? error.stack?.split('\n').slice(0, 3).join(' | ') : String(error))
  } finally {
    if (roles) closeRoles(roles)
  }
}

async function cmdVerify(values) {
  const app = appFrom(values)
  const state = loadState()
  const base = baseOf(Number(values.port))
  state.base = base
  const label = values.label ?? 'verify-after-restart'
  let roles
  try {
    roles = await openRoles(app, base, state)
    const now = fingerprintOf(roles.host.last)
    const expected = values.expect === 'mutated' ? state.mutatedFingerprint : state.fingerprint
    if (sameJson(now, expected)) pass(`${label}-fingerprint`, `revision ${now.revision}, game, scores and round identical`)
    else fail(`${label}-fingerprint`, `expected ${JSON.stringify(expected)} got ${JSON.stringify(now)}`)
    const sessionHost = await http(base, 'GET', '/api/session/host', { cookie: state.hostCookie })
    const sessionPlayer = await http(base, 'GET', '/api/session/player', { cookie: state.playerCookies.Mario })
    if (sessionHost.json?.game?.code === state.code && sessionPlayer.json?.session?.code === state.code) pass(`${label}-sessions`, 'Host and Player cookies still valid, same game')
    else fail(`${label}-sessions`, `${sessionHost.status} ${sessionHost.text.slice(0, 100)} / ${sessionPlayer.status} ${sessionPlayer.text.slice(0, 100)}`)
    const lobby = await http(base, 'GET', `/api/lobby/${state.code}`)
    if (lobby.status === 200) pass(`${label}-lobby-code`, 'lobby lookup by code works')
    else fail(`${label}-lobby-code`, String(lobby.status))
  } catch (error) {
    fail(label, error.message)
  } finally {
    if (roles) closeRoles(roles)
  }
}

/** Changes a score through the Host (a real mutation the restore must revert). */
async function cmdMutate(values) {
  const app = appFrom(values)
  const state = loadState()
  const base = baseOf(Number(values.port))
  let roles
  try {
    roles = await openRoles(app, base, state)
    const { host, all } = roles
    const target = host.last.players.find((p) => p.username === 'Mario')
    const ack = await intent(host, host, 'score:adjust', { playerId: target.id, score: (target.score ?? 0) + 777, roundScore: target.roundScore ?? 0 }, all)
    if (!ack.ok) return fail('mutate', `${ack.code}`)
    state.mutatedFingerprint = fingerprintOf(host.last)
    saveState(state)
    if (sameJson(state.mutatedFingerprint, state.fingerprint)) fail('mutate', 'state did not change')
    else pass('mutate', `Mario score +777, revision ${state.fingerprint.revision} -> ${state.mutatedFingerprint.revision}`)
  } catch (error) {
    fail('mutate', error.message)
  } finally {
    if (roles) closeRoles(roles)
  }
}

// ---------------------------------------------------------------- backup, restore, Linux lock

function npmRun(app, script, args) {
  const options = { cwd: app, encoding: 'utf8', timeout: 10 * 60_000, env: process.env }
  const result = WINDOWS
    ? spawnSync(`npm run ${script} -- ${args.map(quoteCmd).join(' ')}`, { ...options, shell: true })
    : spawnSync('npm', ['run', script, '--', ...args], options)
  return { code: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

async function cmdBackupCycle(values) {
  const app = appFrom(values)
  const data = resolve(values.data)
  const port = Number(values.port)
  const version = validateVersion(values.version)
  const flow = values.flow
  const opts = { powershell: values.powershell }
  let archive = ''
  await step('backup-create', () => {
    const result = npmRun(app, 'backup', ['--data-dir', data])
    const match = /Backup completo creato: (.+)/.exec(result.out)
    if (result.code !== 0 || !match) throw new Error(`exit ${result.code}: ${result.out.slice(-300)}`)
    archive = match[1].trim()
    if (!existsSync(archive) || !existsSync(`${archive}.sha256`) && !existsSync(archive.replace(/\.tar\.gz$/, '.sha256'))) throw new Error('archive or checksum file missing')
    return `archive ${archive.split(/[\\/]/).pop()}`
  })
  if (!archive) return
  await step('backup-list', () => {
    const result = npmRun(app, 'backup:list', ['--data-dir', data])
    const id = /(\d{8}T\d{9}Z-[0-9a-f]{6})/.exec(archive)?.[1]
    if (result.code !== 0 || !id || !result.out.includes(id)) throw new Error(`exit ${result.code}: ${result.out.slice(-200)}`)
    return `listed ${id}`
  })
  await step('backup-verify', () => {
    const result = npmRun(app, 'backup:verify', [archive, '--data-dir', data])
    if (result.code !== 0 || !/^OK /m.test(result.out)) throw new Error(`exit ${result.code}: ${result.out.slice(-300)}`)
    return 'backup verified (checksum, manifest, database integrity)'
  })
  const started = await step('cycle-start-mutate', async () => {
    await startAndWait(flow, app, data, port, version, 'cycle', opts)
    return 'server started on the synthetic data dir'
  })
  if (started) {
    await cmdMutate(values)
    await cmdVerify({ ...values, expect: 'mutated', label: 'cycle-mutated-state' })
    await step('cycle-stop-1', () => stopServer(port, { dataDir: data, tag: 'cycle' }))
  } else return
  await step('restore-dry-run', () => {
    const result = npmRun(app, 'restore', [archive, '--data-dir', data])
    if (result.code !== 3 || !/--yes/.test(result.out)) throw new Error(`expected exit 3 and the --yes hint, got ${result.code}: ${result.out.slice(-200)}`)
    return 'dry run: exit 3, nothing changed'
  })
  await step('restore-apply', () => {
    const result = npmRun(app, 'restore', [archive, '--data-dir', data, '--yes'])
    if (result.code !== 0 || !/Ripristino completato/.test(result.out)) throw new Error(`exit ${result.code}: ${result.out.slice(-300)}`)
    return 'restore --yes completed; pre-restore backup saved'
  })
  if (await step('cycle-restart', async () => {
    await startAndWait(flow, app, data, port, version, 'cycle2', opts)
    return 'server started after restore'
  })) {
    await cmdVerify({ ...values, expect: 'original', label: 'restore-state' })
    await step('cycle-stop-2', () => stopServer(port, { dataDir: data, tag: 'cycle2' }))
  }
}

async function cmdLinuxLock(values) {
  if (process.platform !== 'linux') return fail('linux-lock', 'Linux only')
  const app = appFrom(values)
  const data = resolve(values.data)
  const port = Number(values.port)
  const version = validateVersion(values.version)
  const flow = 'sh'
  const bootId = read('/proc/sys/kernel/random/boot_id').trim()
  info('boot-id', `present (${bootId.slice(0, 8)}...)`)
  // The server records `<kernel boot id>/<start time of PID 1 of its PID namespace>`: the namespace record.
  let namespaceId = ''
  let serverPid = 0
  const killServer = (pid) => {
    if (!Number.isInteger(pid) || pid <= 1) throw new Error(`no server pid to stop (${pid})`)
    process.kill(pid, 'SIGKILL')
  }
  await step('lock-written-with-boot-id', async () => {
    await startAndWait(flow, app, data, port, version, 'lock1')
    const lock = readLock(data)
    const [kernel, init] = String(lock?.bootId ?? '').split('/')
    if (!lock || kernel !== bootId || !/^\d+$/.test(init ?? '') || lock.hostname !== hostname() || lock.port !== port) throw new Error(`unexpected lock ${JSON.stringify(lock)}`)
    serverPid = lock.pid
    namespaceId = lock.bootId
    return `pid ${lock.pid}, boot id matches /proc with the PID 1 record, port ${lock.port}`
  })
  await step('second-server-refused', async () => {
    const result = await runToEnd('lock-second', flow, app, 'start', ['--data-dir', data], { env: { PORT: String(port + 1) }, timeoutMs: 60_000 })
    if (result.code === 0 || !/Un server ScattaFrase sta usando questa directory dati/.test(result.tail)) throw new Error(`exit ${result.code}: ${result.tail.slice(-200)}`)
    if (await health(port + 1)) throw new Error('a second server answered on the other port')
    return `refused with exit ${result.code}; first server still healthy: ${(await health(port))?.status === 200}`
  })
  await step('kill-9-stale-lock-recovered', async () => {
    const launcher = Number(read(pidFile()))
    killServer(serverPid)
    if (launcher !== serverPid) killTree(launcher, 'SIGKILL')
    if (!(await waitGone(serverPid, 15_000))) throw new Error('server survived SIGKILL')
    await waitPortFree(port)
    if (!existsSync(join(data, '.server.lock'))) throw new Error('expected a stale lock after kill -9')
    await startAndWait(flow, app, data, port, version, 'lock2')
    const lock = readLock(data)
    if (!lock || lock.pid === serverPid) throw new Error('lock was not replaced by the new server')
    serverPid = lock.pid
    return `stale lock (dead pid) replaced; new pid ${lock.pid}`
  })
  await step('stop-after-recovery', () => stopServer(port, { dataDir: data, tag: 'lock2' }))
  // A live Node process holding a lock of another kernel boot is stale (local filesystem); the namespace record of
  // this boot makes it active, and so does a 2.0-style record of this kernel without the PID 1 part (not provable).
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', detached: true })
  sleeper.unref()
  const writeLock = (id) => writeFileSync(join(data, '.server.lock'), JSON.stringify({ pid: sleeper.pid, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: version, bootId: id }))
  try {
    await step('other-boot-id-lock-is-stale', async () => {
      writeLock('00000000-0000-4000-8000-000000000000')
      await startAndWait(flow, app, data, port, version, 'lock3')
      return 'lock with a different boot id and a live Node pid was recovered'
    })
    await step('stop-after-boot-id', () => stopServer(port, { dataDir: data, tag: 'lock3' }))
    await step('same-boot-id-live-pid-is-active', async () => {
      if (!namespaceId) throw new Error('the namespace record of this boot was not established')
      writeLock(namespaceId)
      const result = await runToEnd('lock-active', flow, app, 'start', ['--data-dir', data], { env: { PORT: String(port) }, timeoutMs: 60_000 })
      if (result.code === 0 || !/Un server ScattaFrase sta usando questa directory dati/.test(result.tail)) throw new Error(`exit ${result.code}: ${result.tail.slice(-200)}`)
      return 'lock with this boot id and a live pid was respected (start refused)'
    })
    await step('kernel-only-boot-id-live-pid-is-active', async () => {
      writeLock(bootId)
      const result = await runToEnd('lock-legacy', flow, app, 'start', ['--data-dir', data], { env: { PORT: String(port) }, timeoutMs: 60_000 })
      if (result.code === 0 || !/Un server ScattaFrase sta usando questa directory dati/.test(result.tail)) throw new Error(`exit ${result.code}: ${result.tail.slice(-200)}`)
      return 'a 2.0-style lock of this kernel with a live pid was respected (start refused)'
    })
  } finally {
    try {
      process.kill(sleeper.pid, 'SIGKILL')
    } catch {
      // gone
    }
    rmSync(join(data, '.server.lock'), { force: true })
  }
}

function cmdNetworkNote() {
  const file = join(outDir(), 'outbound.log')
  const lines = existsSync(file) ? read(file).split('\n').filter(Boolean) : []
  const hosts = new Set()
  for (const line of lines) {
    const url = /(https?:\/\/[^\s/]+)/.exec(line)?.[1]
    if (url) hosts.add(new URL(url).host)
  }
  const external = [...hosts].filter((host) => !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))
  info('network-note', `harness requests: ${lines.length}; hosts: ${[...hosts].join(', ')}; external hosts: ${external.join(', ') || 'none'}; (the product's own npm ci contacts the npm registry during install only, outside this log)`)
  const unexpected = external.filter((host) => !ALLOWED_DOWNLOAD_HOSTS.includes(host))
  if (unexpected.length) fail('network-hosts', `unexpected hosts: ${unexpected.join(', ')}`)
  else pass('network-hosts', 'the harness only contacted loopback and the release download hosts')
}

function cmdFinish(values) {
  const file = join(outDir(), 'results.jsonl')
  const rows = existsSync(file) ? read(file).split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
  const env = existsSync(join(outDir(), 'environment.json')) ? JSON.parse(read(join(outDir(), 'environment.json'))) : null
  const counts = { PASS: 0, FAIL: 0, INFO: 0 }
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1
  const summary = { job: values.job ?? null, version: values.version ?? null, flow: values.flow ?? null, result: counts.FAIL === 0 && counts.PASS > 0 ? 'PASS' : 'FAIL', counts, environment: env && { platform: env.platform, arch: env.arch, release: env.release, node: env.node, npm: env.npm, image: env.image, osRelease: env.osRelease ?? env.swVers ?? null }, steps: rows.map(({ name, status, detail }) => ({ name, status, detail })) }
  writeFileSync(join(outDir(), 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`\nQUALIFICATION ${summary.result} (${counts.PASS} pass, ${counts.FAIL} fail, ${counts.INFO} info) job=${summary.job}`)
  for (const row of rows.filter((r) => r.status === 'FAIL')) console.log(`  FAIL ${row.name}: ${row.detail}`)
  process.exitCode = summary.result === 'PASS' ? 0 : 1
}

// ---------------------------------------------------------------- main

const COMMANDS = {
  env: cmdEnv, download: cmdDownload, extract: cmdExtract, install: cmdInstall, 'install-missing-node': cmdInstallMissingNode,
  serve: cmdServe, stop: cmdStop, drive: cmdDrive, verify: cmdVerify, mutate: cmdMutate, 'backup-cycle': cmdBackupCycle,
  'linux-lock': cmdLinuxLock, 'network-note': cmdNetworkNote, finish: cmdFinish
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (!command || !Object.hasOwn(COMMANDS, command)) {
    console.error(`usage: qualify-package.mjs <${Object.keys(COMMANDS).join('|')}> [--work DIR] [--version V] [--flow sh|cmd|ps1] [--app DIR] [--data DIR] [--port N] ...`)
    process.exit(2)
  }
  const { values } = parseArgs({
    args: rest,
    strict: true,
    options: Object.fromEntries(['work', 'version', 'flow', 'app', 'data', 'port', 'dir', 'out', 'tag', 'label', 'expect', 'job', 'powershell', 'allow-unpinned', 'expect-non-container'].map((name) => [name, { type: 'string' }]))
  })
  if (values.flow !== undefined && !['sh', 'cmd', 'ps1'].includes(values.flow)) throw new Error('--flow must be sh, cmd or ps1')
  workDir = resolve(values.work ?? join(process.cwd(), 'qualification'))
  ensureDirs()
  try {
    await COMMANDS[command](values)
  } catch (error) {
    fail(command, error instanceof Error ? error.message : String(error))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
