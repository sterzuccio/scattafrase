// ScattaFrase desktop "app host" for Windows and Linux (macOS keeps its native launcher).
//
//   node bootstrap/scripts/desktop-app.mjs [--data-dir DIR] [--launcher windows|linux|none] [--lang it|en|fr|es|de] [--no-browser]
//
// It is a launcher written in JavaScript that speaks the SAME contract as the macOS launcher: it starts the supervisor
// (`desktop-cli.mjs serve`), reads its JSON events, sends it commands on stdin and runs the data commands
// (`backups`, `backup-create`, `backup-verify`, `restore-backup`, `detect-source`, `import-source`, `diagnostics`) as
// separate processes. Its user interface is a local control panel in the default browser, served ONLY on 127.0.0.1:
// - a random port and a random 256-bit key; the key reaches the browser in the URL fragment (never sent over HTTP),
//   is exchanged once per browser for an HttpOnly SameSite=Strict cookie, and the fragment is removed from history;
// - every request must carry Host 127.0.0.1:<port> (DNS rebinding), every state change the same Origin and JSON;
// - strict Content-Security-Policy, no inline script, no external resource.
// The native Windows launcher (ScattaFrase.exe) talks to this process on stdin/stdout:
//   stdout: {"event":"panel","url"} {"event":"handoff","url"} {"event":"state","state","playing","code"}
//           {"event":"open-path","path"} {"event":"fatal","code"} {"event":"exit"}
//   stdin:  {"cmd":"open-panel"} {"cmd":"quit"} (end of stdin = quit)
// On Linux the browser and folders are opened with xdg-open (or gio) by absolute path, never through a shell.
import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, closeSync, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopDataDir, desktopEntry, instanceId, PANEL_MARKER, panelGuard, runtimeFolder, sanitizeDetail, sanitizePreference } from './desktop-launch.mjs'
import { qrSvg } from './desktop-qr.mjs'

const here = import.meta.dirname
const appDir = resolve(here, '..', '..')
const packageRoot = dirname(appDir)
const CLI = join(here, 'desktop-cli.mjs')
const PANEL_DIR = join(here, 'desktop-panel')
const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
const home = homedir()
const sleep = (ms) => new Promise((wait) => setTimeout(wait, ms))
const LANGS = new Set(['it', 'en', 'fr', 'es', 'de'])
const MAX_UPLOAD = 2 * 1024 * 1024 * 1024
const MAX_JSON = 64 * 1024

function emit(event) {
  try {
    process.stdout.write(`${JSON.stringify(event)}\n`)
  } catch {
    // stdout gone (the launcher died): the stop below takes care of the rest.
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers live in desktop-launch.mjs (unit tested).

// ---------------------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2)
if (argv[0] === 'app') argv.shift()
const { values } = parseArgs({
  args: argv,
  strict: true,
  options: { 'data-dir': { type: 'string' }, launcher: { type: 'string' }, lang: { type: 'string' }, 'no-browser': { type: 'boolean' } }
})
const launcher = ['windows', 'linux', 'none'].includes(values.launcher ?? '') ? values.launcher : process.platform === 'linux' ? 'linux' : 'none'
const lang = LANGS.has(values.lang ?? '') ? values.lang : null
const dataDir = resolve(values['data-dir'] ?? desktopDataDir({ platform: process.platform, env: process.env, home }))
const dataArgs = values['data-dir'] ? ['--data-dir', dataDir] : []
const runDir = runtimeFolder({ platform: process.platform, env: process.env, home, temp: tmpdir() })
const id = instanceId(dataDir)
const lockFile = join(runDir, `app-${id}.lock`)
const infoFile = join(runDir, `app-${id}.json`)
// Uploads go to a disk-backed per-user folder, never the small XDG_RUNTIME_DIR tmpfs.
const uploadDir = join(process.platform === 'linux' ? join(home, '.cache', 'scattafrase-desktop') : runDir, `upload-${id}`)
const logFile = join(runDir, `app-${id}.log`)

function log(line) {
  try {
    if (existsSync(logFile) && statSync(logFile).size > 512 * 1024) writeFileSync(logFile, '', { mode: 0o600 })
    writeFileSync(logFile, `${new Date().toISOString()} ${sanitizeDetail(line, { home, max: 2000 })}\n`, { flag: 'a', mode: 0o600 })
  } catch {
    // best effort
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

/** Single instance per data folder: an exclusive lock file with our pid; a dead owner's lock is reclaimed. */
function takeInstanceLock() {
  mkdirSync(runDir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(runDir, 0o700)
  } catch {
    // Windows ACLs: %TEMP% is already private
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = openSync(lockFile, 'wx', 0o600)
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const owner = Number(readFileSync(lockFile, 'utf8').trim())
      if (Number.isInteger(owner) && owner > 0 && owner !== process.pid && alive(owner)) return false
      try {
        unlinkSync(lockFile)
      } catch {
        // someone else reclaimed it: try again
      }
    }
  }
  return false
}

async function existingPanel() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const info = JSON.parse(readFileSync(infoFile, 'utf8'))
      if (Number.isInteger(info.port) && /^[0-9a-f]{64}$/.test(info.secret) && alive(info.pid)) {
        const base = `http://127.0.0.1:${info.port}`
        const headers = { [PANEL_MARKER]: '1' }
        const ping = await fetch(`${base}/api/ping`, { headers, signal: AbortSignal.timeout(1500) })
        const body = await ping.json().catch(() => null)
        if (body?.instance === id) {
          const handoff = await fetch(`${base}/api/handoff`, {
            method: 'POST',
            headers: { ...headers, origin: base, 'content-type': 'application/json' },
            body: JSON.stringify({ secret: info.secret }),
            signal: AbortSignal.timeout(3000)
          })
          const answer = await handoff.json().catch(() => null)
          if (handoff.status === 200 && typeof answer?.url === 'string' && answer.url.startsWith(`${base}/#k=`)) return answer.url
        }
      }
    } catch {
      // not ready yet
    }
    await sleep(250)
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// Opening things on the desktop (never a shell, never a PATH search for Windows tools).

function firstExisting(list) {
  return list.find((file) => {
    try {
      return statSync(file).isFile()
    } catch {
      return false
    }
  })
}

function linuxOpener() {
  const xdg = firstExisting(['/usr/bin/xdg-open', '/usr/local/bin/xdg-open', '/bin/xdg-open'])
  if (xdg) return { file: xdg, args: [] }
  const gio = firstExisting(['/usr/bin/gio', '/bin/gio'])
  return gio ? { file: gio, args: ['open'] } : null
}

function openDetached(file, args) {
  return new Promise((done) => {
    let settled = false
    let child = null
    let timer = null
    const finish = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // Only now may the opener outlive us (it may stay with the browser it started).
      child?.unref()
      done(ok)
    }
    try {
      child = spawn(file, args, { detached: true, stdio: 'ignore', shell: false, windowsHide: true })
      child.on('error', () => finish(false))
      child.on('exit', (code) => finish(code === 0))
      // xdg-open may stay with the browser it started: no answer within 8 s means it worked.
      timer = setTimeout(() => finish(true), 8_000)
    } catch {
      finish(false)
    }
  })
}

function linuxDialog(text) {
  const zenity = firstExisting(['/usr/bin/zenity'])
  if (zenity) return void openDetached(zenity, ['--info', '--no-wrap', '--title=ScattaFrase', `--text=${text}`])
  const kdialog = firstExisting(['/usr/bin/kdialog'])
  if (kdialog) return void openDetached(kdialog, ['--title', 'ScattaFrase', '--msgbox', text])
  const notify = firstExisting(['/usr/bin/notify-send'])
  if (notify) return void openDetached(notify, ['ScattaFrase', text])
  const xmessage = firstExisting(['/usr/bin/xmessage'])
  if (xmessage) openDetached(xmessage, [text])
}

let noBrowser = false
async function openUrl(url) {
  if (values['no-browser']) return true
  if (launcher === 'windows') return true // the native launcher opens it with ShellExecuteW
  if (process.platform === 'darwin') return openDetached('/usr/bin/open', [url])
  const opener = linuxOpener()
  const ok = opener ? await openDetached(opener.file, [...opener.args, url]) : false
  if (!ok) {
    noBrowser = true
    log('no browser could be opened')
    linuxDialog(`ScattaFrase è pronto, ma non è stato possibile aprire il browser.\nApri questo indirizzo in un browser di questo computer:\n${url}`)
  }
  return ok
}

async function openFolder(path) {
  if (!existsSync(path) || !statSync(path).isDirectory()) return false
  if (launcher === 'windows') {
    emit({ event: 'open-path', path })
    return true
  }
  if (process.platform === 'darwin') return openDetached('/usr/bin/open', [path])
  const opener = linuxOpener()
  return opener ? openDetached(opener.file, [...opener.args, path]) : false
}

// ---------------------------------------------------------------------------------------------------------------
// The supervisor and the data commands (the contract of docs/DESKTOP.md).

/** Runs a one-shot data command and returns its JSON events. */
function runCli(args, { timeoutMs = 10 * 60_000 } = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args, ...dataArgs], { cwd: appDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: process.env })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (out.length < 4 * 1024 * 1024) out += chunk
    })
    child.stderr.resume()
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      const events = out
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => {
          try {
            return JSON.parse(line)
          } catch {
            return null
          }
        })
        .filter(Boolean)
      done({ code, events, text: out })
    })
  })
}

const state = {
  phase: 'starting', // starting | import-offer | ready | restoring | stopping | error | stopped
  error: null, // { code, detail }
  ready: null, // last ready event
  network: null,
  game: { resumable: false, playing: false },
  source: null,
  warnings: [],
  busy: null
}
let supervisor = null
let quitting = false

function publishState() {
  emit({ event: 'state', state: state.phase === 'import-offer' ? 'starting' : state.phase, playing: state.game.playing, code: state.error?.code ?? null })
}

function setPhase(phase, error = null) {
  state.phase = phase
  state.error = error
  publishState()
}

function startSupervisor() {
  if (supervisor || quitting) return
  setPhase('starting')
  state.ready = null
  const child = spawn(process.execPath, [CLI, 'serve', ...dataArgs], { cwd: appDir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: process.env })
  supervisor = { child, exited: false, stopped: false, exit: null }
  supervisor.exit = new Promise((done) => child.on('exit', (code) => done(code)))
  child.stdin.on('error', () => {})
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => log(`supervisor stderr: ${chunk}`))
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    if (buffer.length > 1_000_000) buffer = ''
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      onSupervisorEvent(event)
    }
  })
  const own = supervisor
  child.on('exit', (code) => {
    own.exited = true
    if (supervisor === own) supervisor = null
    log(`supervisor exited ${code}`)
    if (!quitting && !own.stopped && state.phase !== 'error') setPhase('error', { code: 'server-exited', detail: `codice ${code}` })
  })
}

function onSupervisorEvent(event) {
  switch (event.event) {
    case 'phase':
      if (state.phase !== 'restoring') setPhase('starting')
      break
    case 'ready':
      state.ready = event
      state.network = { localNet: event.localNet, urls: event.urls }
      setPhase('ready')
      break
    case 'network':
      state.network = { localNet: event.localNet, urls: event.urls }
      break
    case 'game':
      state.game = { resumable: Boolean(event.resumable), playing: Boolean(event.playing) }
      publishState()
      break
    case 'warning':
      state.warnings = [...state.warnings.slice(-4), String(event.code ?? 'warning')]
      break
    case 'error':
      log(`supervisor error ${event.code}`)
      setPhase('error', { code: String(event.code ?? 'unknown'), detail: sanitizeDetail(event.detail ?? '', { home }) })
      break
    default:
      break
  }
}

function sendToSupervisor(command) {
  if (!supervisor || supervisor.exited) return false
  try {
    supervisor.child.stdin.write(`${JSON.stringify(command)}\n`)
    return true
  } catch {
    return false
  }
}

/** Ordered stop: end of stdin is the supervisor's stop request on every platform (it stops the server first). */
async function stopSupervisor() {
  const current = supervisor
  if (!current || current.exited) return
  current.stopped = true
  try {
    current.child.stdin.end()
  } catch {
    // already closed
  }
  if (process.platform !== 'win32') current.child.kill('SIGTERM')
  const finished = await Promise.race([current.exit.then(() => true), sleep(30_000).then(() => false)])
  if (!finished) current.child.kill('SIGKILL')
  await current.exit
}

// ---------------------------------------------------------------------------------------------------------------
// First run: offer a COPY of the source distribution's data (never automatic, never a move).

async function firstRun() {
  const detected = (await runCli(['detect-source'])).events.find((event) => event.event === 'source')
  if (detected?.found && !detected.desktopHasData && !detected.sameFolder) {
    state.source = { pathDisplay: detected.pathDisplay, lockActive: Boolean(detected.lockActive) }
    setPhase('import-offer')
    return
  }
  startSupervisor()
}

// ---------------------------------------------------------------------------------------------------------------
// Panel HTTP server.

/**
 * Panel keys are single use and short lived: each one opens one browser session and is then useless, wherever the
 * URL may linger (browser command line, history, a dialog). A second start asks for a fresh one with the instance
 * secret, which only lives in the 0600 info file of this user.
 */
const KEY_TTL_MS = 5 * 60_000
const keys = new Map()
const instanceSecret = randomBytes(32).toString('hex')
function mintKey() {
  const fresh = randomBytes(32).toString('hex')
  keys.set(fresh, Date.now() + KEY_TTL_MS)
  while (keys.size > 8) keys.delete(keys.keys().next().value)
  return fresh
}
function consumeKey(candidate) {
  for (const [known, expires] of keys) {
    if (timingSafeEqual(Buffer.from(known, 'hex'), candidate)) {
      keys.delete(known)
      return expires > Date.now()
    }
  }
  return false
}
const sessions = new Set()
let panelPort = 0

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/panel.js': ['panel.js', 'text/javascript; charset=utf-8'],
  '/panel.css': ['panel.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml']
}
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY'
}

function cookieSession(header) {
  for (const part of String(header ?? '').split(';')) {
    const [name, value] = part.trim().split('=')
    if (name === 'sf_panel' && /^[0-9a-f]{64}$/.test(value ?? '')) return value
  }
  return null
}

function hasSession(request) {
  const token = cookieSession(request.headers.cookie)
  return Boolean(token && sessions.has(createHash('sha256').update(token).digest('hex')))
}

function send(response, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  response.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, ...extra })
  response.end(payload)
}

function readJson(request) {
  return new Promise((done, reject) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      text += chunk
      if (text.length > MAX_JSON) {
        reject(new Error('too-large'))
        request.destroy()
      }
    })
    request.on('end', () => {
      try {
        done(text ? JSON.parse(text) : {})
      } catch {
        reject(new Error('bad-json'))
      }
    })
    request.on('error', reject)
  })
}

/** The addresses the panel shows: Host, Board and editor on this computer; QR codes on the chosen network. */
function snapshot() {
  const port = state.ready?.port
  const local = port ? { host: `http://localhost:${port}/host`, board: `http://localhost:${port}/board`, editor: `http://localhost:${port}/contenuti` } : null
  const net = state.network
  return {
    version,
    platform: process.platform,
    launcher,
    lang,
    phase: state.phase,
    busy: state.busy,
    error: state.error,
    warnings: state.warnings,
    game: state.game,
    source: state.source,
    adopted: Boolean(state.ready?.adopted),
    port: port ?? null,
    local,
    lan: net ? { available: Boolean(net.localNet?.available), ip: net.localNet?.ip ?? null, mode: net.localNet?.mode ?? null, preference: net.localNet?.preference ?? 'auto', preferenceMissing: Boolean(net.localNet?.preferenceMissing), interfaces: (net.localNet?.interfaces ?? []).map(({ name, address, kind, autoEligible, selected }) => ({ name, address, kind, autoEligible, selected })), join: net.urls?.lan ? net.urls.join : null, host: net.urls?.lan ? net.urls.host : null } : null,
    dataDir: sanitizeDetail(dataDir, { home, max: 300 }),
    noBrowser,
    desktopEntry: launcher === 'linux' ? { available: true, installed: existsSync(desktopEntryPath()) } : { available: false }
  }
}

function desktopEntryPath() {
  const base = process.env.XDG_DATA_HOME && isAbsolute(process.env.XDG_DATA_HOME) ? process.env.XDG_DATA_HOME : join(home, '.local', 'share')
  return join(base, 'applications', 'scattafrase-desktop.desktop')
}

const BACKUP_ID = /^\d{8}T\d{9}Z-[0-9a-f]{6}$/
const UPLOAD_ID = /^[0-9a-f]{32}$/
const BUSY_ERROR = { error: 'busy' }

async function withBusy(label, response, work) {
  if (state.busy) return send(response, 409, BUSY_ERROR)
  state.busy = label
  try {
    return await work()
  } finally {
    state.busy = null
  }
}

const UPLOAD_NAME = /^[^\\/\u0000-\u001f:*?"<>|]{1,200}\.tar\.gz(\.sha256)?$/

function uploadedArchive(upload) {
  if (typeof upload !== 'string' || !UPLOAD_ID.test(upload)) return null
  const dir = join(uploadDir, upload)
  try {
    const archives = readdirSync(dir).filter((name) => name.endsWith('.tar.gz'))
    return archives.length === 1 ? join(dir, archives[0]) : null
  } catch {
    return null
  }
}

function archiveArgs(body) {
  if (typeof body.id === 'string' && BACKUP_ID.test(body.id)) return ['--id', body.id]
  const file = uploadedArchive(body.upload)
  return file ? ['--archive', file] : null
}

const lastOf = (events, name) => [...events].reverse().find((event) => event.event === name) ?? null
const errorOf = (events) => {
  const error = lastOf(events, 'error')
  return error ? { code: String(error.code ?? 'unknown'), detail: sanitizeDetail(error.detail ?? '', { home }) } : { code: 'unknown', detail: '' }
}

async function restore(body, response) {
  const args = archiveArgs(body)
  if (!args || body.confirm !== true) return send(response, 400, { error: 'bad-request' })
  return withBusy('restore', response, async () => {
    // Verify first, while the game still runs: a bad archive must not stop anything.
    const check = await runCli(['backup-verify', ...args])
    if (!lastOf(check.events, 'backup-verified')) return send(response, 422, { error: errorOf(check.events) })
    setPhase('restoring')
    await stopSupervisor()
    const result = await runCli(['restore-backup', ...args, '--yes'])
    const restored = lastOf(result.events, 'restored')
    startSupervisor()
    if (!restored) return send(response, 422, { error: errorOf(result.events) })
    return send(response, 200, { restored })
  })
}

/**
 * A backup chosen in the browser: the archive and its `.sha256` file, each sent as one request with its original name
 * (the checksum file names the archive). Stored in a private folder of this session; verified before any use.
 */
async function receiveUpload(request, response, url) {
  const name = url.searchParams.get('name') ?? ''
  if (!UPLOAD_NAME.test(name) || name.startsWith('.')) return send(response, 400, { error: 'bad-name' })
  const length = Number(request.headers['content-length'] ?? -1)
  if (!Number.isInteger(length) || length <= 0 || length > MAX_UPLOAD) return send(response, 413, { error: 'too-large' })
  let upload = url.searchParams.get('upload')
  if (upload !== null && (!UPLOAD_ID.test(upload) || !existsSync(join(uploadDir, upload)))) return send(response, 400, { error: 'bad-upload' })
  upload ??= randomBytes(16).toString('hex')
  const dir = join(uploadDir, upload)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, name)
  const partial = join(dir, `.${randomBytes(6).toString('hex')}.part`)
  let received = 0
  const sink = createWriteStream(partial, { mode: 0o600 })
  request.on('data', (chunk) => {
    received += chunk.length
    if (received > length) request.destroy()
  })
  request.pipe(sink)
  let failure = null
  await new Promise((done) => {
    sink.on('close', done)
    sink.on('error', (error) => {
      failure = error
      request.unpipe(sink)
      request.resume()
      sink.destroy()
    })
    request.on('error', () => sink.destroy())
    request.on('aborted', () => sink.destroy())
  })
  if (failure) {
    rmSync(partial, { force: true })
    log(`upload write failed ${failure.code ?? failure.message}`)
    return send(response, failure.code === 'ENOSPC' ? 507 : 500, { error: failure.code === 'ENOSPC' ? 'disk-full' : 'upload-failed' })
  }
  if (received !== length) {
    rmSync(partial, { force: true })
    return send(response, 400, { error: 'incomplete' })
  }
  renameSync(partial, file)
  return send(response, 200, { upload })
}

async function route(request, response) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const path = url.pathname
  const method = request.method ?? 'GET'
  const denied = panelGuard({ method, host: request.headers.host, origin: request.headers.origin, contentType: request.headers['content-type'], path, port: panelPort, hasSession: hasSession(request) || path === '/api/ping' || path === '/api/handoff', marker: request.headers[PANEL_MARKER] })
  if (denied) return send(response, denied, { error: 'denied' })

  if (method === 'GET' && Object.hasOwn(STATIC, path)) {
    const [file, type] = STATIC[path]
    return send(response, 200, readFileSync(join(PANEL_DIR, file)), type)
  }
  if (method === 'GET' && path === '/api/ping') return send(response, 200, { instance: id })
  if (method === 'POST' && path === '/api/handoff') {
    const body = await readJson(request).catch(() => ({}))
    const candidate = typeof body.secret === 'string' && /^[0-9a-f]{64}$/.test(body.secret) ? Buffer.from(body.secret, 'hex') : null
    if (!candidate || !timingSafeEqual(candidate, Buffer.from(instanceSecret, 'hex'))) return send(response, 403, { error: 'denied' })
    return send(response, 200, { url: panelUrl() })
  }
  if (method === 'POST' && path === '/api/session') {
    const body = await readJson(request).catch(() => ({}))
    const candidate = typeof body.key === 'string' && /^[0-9a-f]{64}$/.test(body.key) ? Buffer.from(body.key, 'hex') : null
    if (!candidate || !consumeKey(candidate)) return send(response, 403, { error: 'denied' })
    const token = randomBytes(32).toString('hex')
    sessions.add(createHash('sha256').update(token).digest('hex'))
    while (sessions.size > 16) sessions.delete(sessions.values().next().value)
    return send(response, 200, { ok: true }, undefined, { 'Set-Cookie': `sf_panel=${token}; HttpOnly; SameSite=Strict; Path=/` })
  }
  if (method === 'GET' && path === '/api/state') return send(response, 200, snapshot())
  if (method === 'GET' && path === '/api/qr') {
    const target = url.searchParams.get('target') === 'host' ? 'host' : 'join'
    const address = state.network?.urls?.lan ? state.network.urls[target] : null
    if (!address) return send(response, 404, { error: 'no-lan' })
    return send(response, 200, qrSvg(address, { label: address }), 'image/svg+xml')
  }
  if (method === 'GET' && path === '/api/diagnostics') {
    const result = await runCli(['diagnostics'])
    return send(response, 200, { text: sanitizeDetail(result.text, { home, max: 8000 }) })
  }
  if (method === 'GET' && path === '/api/backups') {
    const result = await runCli(['backups'])
    const list = lastOf(result.events, 'backups')
    return list ? send(response, 200, { items: list.items }) : send(response, 422, { error: errorOf(result.events) })
  }
  if (method === 'POST' && path === '/api/backups/upload') return receiveUpload(request, response, url)

  const body = method === 'POST' ? await readJson(request).catch(() => null) : null
  if (method === 'POST' && body === null) return send(response, 400, { error: 'bad-json' })
  switch (`${method} ${path}`) {
    case 'POST /api/backups/create':
      return withBusy('backup', response, async () => {
        const result = await runCli(['backup-create'])
        const created = lastOf(result.events, 'backup-created')
        return created ? send(response, 200, { created }) : send(response, 422, { error: errorOf(result.events) })
      })
    case 'POST /api/backups/verify': {
      const args = archiveArgs(body)
      if (!args) return send(response, 400, { error: 'bad-request' })
      const result = await runCli(['backup-verify', ...args])
      const verified = lastOf(result.events, 'backup-verified')
      return verified ? send(response, 200, { verified }) : send(response, 422, { error: errorOf(result.events) })
    }
    case 'POST /api/backups/restore':
      return restore(body, response)
    case 'POST /api/network': {
      const name = sanitizePreference(body.interface)
      if (!sendToSupervisor({ cmd: 'select-network', interface: name })) return send(response, 409, { error: 'not-running' })
      await sleep(400)
      return send(response, 200, snapshot())
    }
    case 'POST /api/network/refresh':
      sendToSupervisor({ cmd: 'refresh-network' })
      await sleep(400)
      return send(response, 200, snapshot())
    case 'POST /api/open-folder': {
      const target = body.which === 'backups' ? join(dataDir, 'backups', 'data') : dataDir
      return send(response, 200, { ok: await openFolder(target) })
    }
    case 'POST /api/import':
      if (state.phase !== 'import-offer') return send(response, 409, { error: 'not-offered' })
      if (body.decision === 'import') {
        return withBusy('import', response, async () => {
          const result = await runCli(['import-source'])
          const imported = lastOf(result.events, 'imported')
          state.source = null
          startSupervisor()
          return imported ? send(response, 200, { imported }) : send(response, 422, { error: errorOf(result.events) })
        })
      }
      state.source = null
      startSupervisor()
      return send(response, 200, { ok: true })
    case 'POST /api/retry':
      if (state.phase !== 'error') return send(response, 409, { error: 'not-in-error' })
      await stopSupervisor()
      startSupervisor()
      return send(response, 200, { ok: true })
    case 'POST /api/desktop-entry': {
      if (launcher !== 'linux') return send(response, 404, { error: 'not-available' })
      const file = desktopEntryPath()
      if (body.install === true) {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, desktopEntry({ launcher: join(packageRoot, 'ScattaFrase'), icon: join(packageRoot, 'scattafrase.png') }), { mode: 0o644 })
      } else rmSync(file, { force: true })
      return send(response, 200, snapshot())
    }
    case 'POST /api/quit':
      send(response, 200, { ok: true })
      void quit()
      return undefined
    default:
      return send(response, 404, { error: 'not-found' })
  }
}

const server = createServer((request, response) => {
  route(request, response).catch((error) => {
    log(`panel error ${error?.message ?? error}`)
    if (!response.headersSent) send(response, 500, { error: 'internal' })
  })
})
server.requestTimeout = 0 // uploads of large backups
server.headersTimeout = 20_000

async function quit() {
  if (quitting) return
  quitting = true
  setPhase('stopping')
  await stopSupervisor()
  setPhase('stopped')
  cleanupFiles()
  emit({ event: 'exit' })
  server.close()
  setTimeout(() => process.exit(0), 300).unref()
}

function cleanupFiles() {
  try {
    if (JSON.parse(readFileSync(infoFile, 'utf8')).pid === process.pid) unlinkSync(infoFile)
  } catch {
    // not ours or gone
  }
  try {
    if (Number(readFileSync(lockFile, 'utf8').trim()) === process.pid) unlinkSync(lockFile)
  } catch {
    // gone
  }
  rmSync(uploadDir, { recursive: true, force: true })
}

const panelUrl = () => `http://127.0.0.1:${panelPort}/#k=${mintKey()}`

// ---------------------------------------------------------------------------------------------------------------
// Start.

if (!takeInstanceLock()) {
  const url = await existingPanel()
  if (url) {
    emit({ event: 'handoff', url })
    await openUrl(url)
    process.exit(0)
  }
  // No instance answers for 10 s: the lock outlived its owner and its pid now belongs to another program (Windows
  // reuses pids quickly; a session ended before cleanup). Reclaim it once; a real owner would have answered.
  log('instance lock without a reachable owner: reclaimed')
  try {
    unlinkSync(lockFile)
    rmSync(infoFile, { force: true })
  } catch {
    // gone already
  }
  if (!takeInstanceLock()) {
    emit({ event: 'fatal', code: 'instance-unreachable' })
    process.exit(1)
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void quit())
process.on('uncaughtException', (error) => {
  log(`uncaught ${error?.stack ?? error}`)
  void quit()
})
if (launcher === 'windows') {
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    buffer += chunk
    if (buffer.length > 65_536) buffer = ''
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      try {
        const command = JSON.parse(line)
        if (command?.cmd === 'open-panel') emit({ event: 'panel', url: panelUrl() })
        else if (command?.cmd === 'quit') void quit()
      } catch {
        // not a command
      }
    }
  })
  process.stdin.on('end', () => void quit())
  process.stdin.on('error', () => void quit())
}

try {
  await new Promise((done, reject) => {
    server.once('error', reject)
    server.listen({ host: '127.0.0.1', port: 0 }, done)
  })
} catch (error) {
  log(`panel listen failed ${error?.message}`)
  cleanupFiles()
  emit({ event: 'fatal', code: 'panel-unavailable' })
  process.exit(1)
}
panelPort = server.address().port
writeFileSync(`${infoFile}.tmp`, JSON.stringify({ pid: process.pid, port: panelPort, secret: instanceSecret }), { mode: 0o600 })
renameSync(`${infoFile}.tmp`, infoFile)
// Uploads of an earlier session that ended badly.
rmSync(uploadDir, { recursive: true, force: true })
log(`panel on 127.0.0.1:${panelPort}, launcher ${launcher}`)
emit({ event: 'panel', url: panelUrl() })
publishState()
void firstRun()
await openUrl(panelUrl())
