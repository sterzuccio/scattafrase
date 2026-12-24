// ScattaFrase desktop supervisor. Started by the desktop launcher with the embedded
// Node.js (never from a terminal in ordinary use). It prepares the data directory,
// starts the existing production server, reports its life as JSON lines and stops it
// in order. It adds no game logic, no second server and no database of its own; the
// protocol is documented in desktop-launch.mjs and docs/DESKTOP.md.
//
//   node bootstrap/scripts/desktop-cli.mjs serve [--data-dir DIR] [--port N]
//   node bootstrap/scripts/desktop-cli.mjs detect-source
//   node bootstrap/scripts/desktop-cli.mjs import-source --from DIR [--data-dir DIR]
//   node bootstrap/scripts/desktop-cli.mjs status [--data-dir DIR]
//   node bootstrap/scripts/desktop-cli.mjs diagnostics [--data-dir DIR]
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { readInterfaces } from '../../server/lib/lobby/public-url.ts'
import { checkDedicatedDataRoot, ensureDataRoot, validateDataRoot } from '../../server/lib/ops/data-root.ts'
import { buildState, ensureConfigFile, readConfigFile, serverEnvironment, serverPort, resolveDataDir } from '../../server/lib/ops/operator.ts'
import { acquireServerLock, inspectServerLock } from '../../server/lib/ops/server-lock.ts'
import {
  DESKTOP_PORT_FIRST,
  chooseInterface,
  choosePort,
  classifyError,
  classifyInterfaces,
  compatibleInstance,
  desktopDataDir,
  diagnosticsText,
  gameState,
  linuxHardwareLabels,
  networkUrls,
  parseDefaultInterface,
  parseHardwarePorts,
  parseLinuxDefaultRoute,
  parseWindowsDefaultRoute,
  serverChildEnvironment,
  sanitizeDetail,
  sanitizePreference,
  sourceDataDirs
} from './desktop-launch.mjs'
import { isLoopbackHost, probeBase, serverReady } from './operator-launch.mjs'

const appDir = resolve(import.meta.dirname, '..', '..')
const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
const home = homedir()
const host = { platform: process.platform, env: process.env, home }
const sleep = (ms) => new Promise((wait) => setTimeout(wait, ms))

let emergencyStop = () => process.exit(1)
function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`)
}
// The launcher is gone or something unexpected happened: stop the server we started instead of leaving it behind.
process.stdout.on('error', () => emergencyStop())
process.on('uncaughtException', () => emergencyStop())
process.on('unhandledRejection', () => emergencyStop())

function parse(argv, extra = {}) {
  return parseArgs({ args: argv, allowPositionals: true, strict: true, options: { 'data-dir': { type: 'string' }, ...extra } })
}

class DesktopError extends Error {
  constructor(code, detail) {
    super(detail ?? code)
    this.code = code
  }
}

function fail(error) {
  const code = error instanceof DesktopError ? error.code : classifyError(error)
  const detail = sanitizeDetail(error instanceof Error ? error.message : String(error), { home })
  emit({ event: 'error', code, detail })
  return code
}

function resolveData(values) {
  const argument = values['data-dir']
  const candidate = argument ?? desktopDataDir(host)
  return resolveDataDir(appDir, candidate, { platform: process.platform, env: process.env, home, cwd: process.cwd() })
}

async function fetchHealth(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
    return { status: response.status, body: await response.json() }
  } catch {
    return null
  }
}

/** A port is free only when every address the server could bind answers: a service on 0.0.0.0 does not stop a bind on :: (macOS). */
function bindFree(port, host) {
  return new Promise((done) => {
    const probe = createServer()
    probe.once('error', (error) => done(error.code === 'EAFNOSUPPORT' || error.code === 'EADDRNOTAVAIL'))
    probe.listen({ port, host }, () => probe.close(() => done(true)))
  })
}

async function portFree(port) {
  for (const host of ['127.0.0.1', '0.0.0.0', '::']) if (!(await bindFree(port, host))) return false
  return true
}

const NETWORK_FILE = 'desktop-network.json'
/** What the server reads: the interface the supervisor resolved (the user's choice, or the automatic one), so both always agree. */
const EFFECTIVE_FILE = 'desktop-network-effective.json'
let lastEffective = ''
let hardwarePortsCache = { at: 0, value: {} }
let defaultRouteCache = { key: '', at: 0, value: null }

function readPreference(dataDir) {
  try {
    return sanitizePreference(JSON.parse(readFileSync(join(dataDir, NETWORK_FILE), 'utf8')).interface)
  } catch {
    return 'auto'
  }
}

function writePreference(dataDir, name) {
  const value = sanitizePreference(name)
  const tmp = join(dataDir, `${NETWORK_FILE}.tmp`)
  writeFileSync(tmp, `${JSON.stringify({ interface: value })}\n`, { mode: 0o600 })
  renameSync(tmp, join(dataDir, NETWORK_FILE))
  return value
}

function writeEffective(dataDir, name) {
  const content = `${JSON.stringify({ interface: sanitizePreference(name) })}\n`
  if (content === lastEffective) return
  try {
    const tmp = join(dataDir, `${EFFECTIVE_FILE}.tmp`)
    writeFileSync(tmp, content, { mode: 0o600 })
    renameSync(tmp, join(dataDir, EFFECTIVE_FILE))
    lastEffective = content
  } catch {
    // A full or read-only disk must not stop the game: the server then advertises its own automatic choice.
  }
}

/** Linux: what /sys/class/net says about each adapter (read only; a missing sysfs means no facts, names decide). */
function linuxFacts(names) {
  const facts = {}
  for (const name of names) {
    if (!/^[A-Za-z0-9._-]{1,15}$/.test(name)) continue
    const base = join('/sys/class/net', name)
    if (!existsSync(base)) continue
    let tun = false
    try {
      tun = existsSync(join(base, 'tun_flags')) || /DEVTYPE=wireguard/.test(readFileSync(join(base, 'uevent'), 'utf8'))
    } catch {
      // no uevent: decided by the other facts
    }
    facts[name] = { wireless: existsSync(join(base, 'wireless')) || existsSync(join(base, 'phy80211')), device: existsSync(join(base, 'device')), tun }
  }
  return facts
}

/** Windows system tools are called by absolute path from %SystemRoot%, never through a shell or a PATH search. */
function windowsTool(name) {
  const root = process.env.SystemRoot && /^[A-Za-z]:\\/.test(process.env.SystemRoot) ? process.env.SystemRoot : 'C:\\Windows'
  return join(root, 'System32', name)
}

function hardwarePorts(names = []) {
  if (process.platform === 'linux') return linuxHardwareLabels(linuxFacts(names))
  if (process.platform !== 'darwin') return {}
  if (Date.now() - hardwarePortsCache.at > 60_000) {
    const result = spawnSync('/usr/sbin/networksetup', ['-listallhardwareports'], { encoding: 'utf8', timeout: 3_000 })
    hardwarePortsCache = { at: Date.now(), value: result.status === 0 ? parseHardwarePorts(result.stdout) : {} }
  }
  return hardwarePortsCache.value
}

function defaultInterface(key, interfaces = {}) {
  if (!['darwin', 'linux', 'win32'].includes(process.platform)) return null
  if (defaultRouteCache.key !== key || Date.now() - defaultRouteCache.at > 15_000) {
    let value = null
    if (process.platform === 'darwin') {
      const result = spawnSync('/sbin/route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: 3_000 })
      value = result.status === 0 ? parseDefaultInterface(result.stdout) : null
    } else if (process.platform === 'linux') {
      try {
        value = parseLinuxDefaultRoute(readFileSync('/proc/net/route', 'utf8'))
      } catch {
        value = null
      }
    } else {
      const result = spawnSync(windowsTool('ROUTE.EXE'), ['print', '-4', '0.0.0.0'], { encoding: 'utf8', timeout: 3_000, windowsHide: true, shell: false })
      const address = result.status === 0 ? parseWindowsDefaultRoute(result.stdout) : null
      value = address ? (Object.entries(interfaces).find(([, entries]) => (entries ?? []).some((entry) => entry.address === address))?.[0] ?? null) : null
    }
    defaultRouteCache = { key, at: Date.now(), value }
  }
  return defaultRouteCache.value
}

/**
 * What the launcher shows and advertises: every IPv4 candidate, the selected one (automatic or chosen by the user)
 * and the URLs on it. A loopback-only server advertises nothing outside this Mac; an explicit HOST address is shown as is.
 */
/** Tests only: SCATTAFRASE_TEST_INTERFACES=<json file> replaces the machine's interfaces ({ interfaces, hardwarePorts, defaultInterface }), re-read at every poll. */
function injectedNetwork() {
  const file = process.env.SCATTAFRASE_TEST_INTERFACES
  if (!file) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { interfaces: {}, hardwarePorts: {}, defaultInterface: null }
  }
}

function addressesFor(port, bindHost, dataDir) {
  const injected = injectedNetwork()
  // A container advertises no interface of its own (see SCATTAFRASE_ADVERTISE_LAN in server/lib/startup.ts).
  const interfaces = process.env.SCATTAFRASE_ADVERTISE_LAN === '0' ? {} : (injected?.interfaces ?? readInterfaces(networkInterfaces))
  const names = Object.keys(interfaces)
  const candidates = classifyInterfaces({ interfaces, hardwarePorts: injected ? (injected.hardwarePorts ?? {}) : hardwarePorts(names), defaultInterface: injected ? (injected.defaultInterface ?? null) : defaultInterface(JSON.stringify(names.sort()), interfaces) })
  const preference = dataDir ? readPreference(dataDir) : 'auto'
  const choice = chooseInterface(candidates, preference)
  const loopbackOnly = isLoopbackHost(bindHost ?? '')
  const specific = !loopbackOnly && typeof bindHost === 'string' && bindHost !== '' && !['0.0.0.0', '::'].includes(bindHost) ? bindHost : null
  const address = loopbackOnly ? null : (specific ?? choice.selected?.address ?? null)
  const urls = address ? networkUrls({ address, port }) : networkUrls({ address: 'localhost', port })
  if (dataDir && !loopbackOnly && !specific) writeEffective(dataDir, choice.selected?.name ?? 'auto')
  const list = candidates.map((candidate) => ({ name: candidate.name, address: candidate.address, kind: candidate.kind, port: candidate.port, isDefault: candidate.isDefault, autoEligible: candidate.autoEligible, selected: !specific && !loopbackOnly && candidate.name === choice.selected?.name }))
  return {
    urls: { ...urls, mode: loopbackOnly ? 'loopback' : specific ? 'specific' : address ? 'lan' : 'nolan', lan: Boolean(address) },
    localNet: { available: Boolean(address), ip: address, selected: specific ? null : (choice.selected?.name ?? null), mode: loopbackOnly ? 'loopback' : specific ? 'fixed' : choice.mode, preference, preferenceMissing: choice.preferenceMissing, interfaces: list }
  }
}

/** Commands from the launcher on stdin (one JSON object per line). Unknown commands are ignored. */
let commandTarget = null
/** Reads the launcher's commands from stdin. Registered once; a later call only points it at another server (see `adoptRunning`). */
function listenCommands(target) {
  const first = commandTarget === null
  commandTarget = target
  if (!first) return
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    buffer += chunk
    if (buffer.length > 65_536) buffer = '' // nothing legitimate is that long without a newline
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      try {
        const command = JSON.parse(line)
        const { dataDir, port, bindHost } = commandTarget
        if (command?.cmd === 'select-network') {
          try {
            writePreference(dataDir, command.interface)
          } catch {
            emit({ event: 'warning', code: 'network-preference-not-saved' })
          }
          emit({ event: 'network', ...addressesFor(port, bindHost, dataDir) })
        } else if (command?.cmd === 'refresh-network') emit({ event: 'network', ...addressesFor(port, bindHost, dataDir) })
      } catch {
        /* not a command */
      }
    }
  })
}

let latestSchemaCache
async function latestSchema() {
  if (latestSchemaCache !== undefined) return latestSchemaCache
  const migrations = await import('../../server/lib/db/migrations.ts')
  const list = migrations.parseMigrations(migrations.readMigrationDirectory(join(appDir, 'database', 'migrations')))
  latestSchemaCache = { migrations: list, latest: list.reduce((max, migration) => Math.max(max, migration.version), 0) }
  return latestSchemaCache
}

/** Opens the database read only and tells whether a game can be resumed. Never writes. */
async function readGameState(dataDir) {
  const path = join(dataDir, 'scattafrase.sqlite')
  if (!existsSync(path)) return { resumable: false, playing: false }
  try {
    const { default: Database } = await import('better-sqlite3')
    const db = new Database(path, { readonly: true, fileMustExist: true })
    try {
      return gameState(db.prepare('SELECT status, ended_at FROM games').all())
    } finally {
      db.close()
    }
  } catch {
    return { resumable: false, playing: false }
  }
}

/** Creates or adopts the data directory, the configuration and the schema (full backup before any migration). */
async function prepare(resolved) {
  emit({ event: 'phase', phase: 'prepare' })
  checkDedicatedDataRoot(resolved.dataDir)
  ensureDataRoot(resolved.dataDir)
  ensureConfigFile(resolved.dataDir)
  readConfigFile(resolved.dataDir)
  if (buildState(appDir) !== 'current') throw new DesktopError('missing-files', 'Build di produzione assente o non coerente con questa versione.')
  emit({ event: 'phase', phase: 'migrate' })
  const { openDatabase, closeDatabase } = await import('../../server/lib/db/connection.ts')
  const { migrateWithBackup } = await import('../../server/lib/ops/migrate.ts')
  const { readRestoreMarker, RestoreInProgressError } = await import('../../server/lib/ops/data-backup.ts')
  const { migrations } = await latestSchema()
  const databasePath = join(resolved.dataDir, 'scattafrase.sqlite')
  const release = acquireServerLock(resolved.dataDir, version)
  try {
    if (readRestoreMarker(resolved.dataDir)) throw new RestoreInProgressError(resolved.dataDir)
    const existed = existsSync(databasePath)
    const db = openDatabase(databasePath)
    try {
      const result = migrateWithBackup(db, { dataDir: resolved.dataDir, databasePath, databaseExisted: existed, migrations, appVersion: version })
      if (result.backup) emit({ event: 'backup', reason: 'pre-migration', applied: result.applied.length })
    } finally {
      closeDatabase(db)
    }
  } finally {
    release()
  }
}

const LOG_LIMIT = 80
const tail = []
function remember(chunk, logFile) {
  const text = String(chunk)
  for (const line of text.split('\n')) if (line.trim()) tail.push(line)
  while (tail.length > LOG_LIMIT) tail.shift()
  try {
    appendFileSync(logFile, text)
  } catch {
    // The log is a convenience: a full disk must not stop the game.
  }
}

function prepareLog(dataDir) {
  const dir = join(dataDir, 'logs')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'server.log')
  try {
    if (existsSync(file) && statSync(file).size > 1_000_000) writeFileSync(file, '')
  } catch {
    // ignore
  }
  return file
}

async function attachToRunning(resolved, lock) {
  const { latest } = await latestSchema()
  // The lock file is data on disk: only a numeric port and a loopback or wildcard host are ever contacted.
  const lockedPort = Number(lock.info.port)
  const port = Number.isInteger(lockedPort) && lockedPort > 0 && lockedPort < 65_536 ? lockedPort : serverPort(serverEnvironment(process.env, resolved.dataDir, true))
  const bindHost = typeof lock.info.host === 'string' && (isLoopbackHost(lock.info.host) || ['0.0.0.0', '::'].includes(lock.info.host)) ? lock.info.host : undefined
  const base = probeBase(bindHost && !['0.0.0.0', '::'].includes(bindHost) ? bindHost : '127.0.0.1', port)
  // The other supervisor may still be starting its server: wait for it while its lock stays active.
  let health = null
  for (let attempt = 0; attempt < 60; attempt += 1) {
    health = await fetchHealth(`${base}/api/health`)
    if (compatibleInstance({ lock, health, version, schemaVersion: latest })) break
    if (health?.status === 200 || inspectServerLock(resolved.dataDir).state !== 'active') break
    await sleep(500)
  }
  if (!compatibleInstance({ lock, health, version, schemaVersion: latest })) {
    throw new DesktopError('in-use', `La cartella dati è già usata da un altro server (pid ${lock.info?.pid ?? '?'}) non compatibile con questa versione.`)
  }
  const ready = { event: 'ready', adopted: true, pid: lock.info.pid, port, ...addressesFor(port, bindHost, resolved.dataDir), dataDir: resolved.dataDir, version }
  emit(ready)
  return { port, bindHost, pid: lock.info.pid }
}

/** Joins the server another supervisor already runs on this data directory (second launch, or a lost start-up race). */
async function adoptRunning(resolved, lock, detached) {
  const attached = await attachToRunning(resolved, lock)
  const { latest } = await latestSchema()
  void latest
  let alive = true
  const watch = async () => {
    while (alive) {
      const health = await fetchHealth(`${probeBase(attached.bindHost && !['0.0.0.0', '::'].includes(attached.bindHost) ? attached.bindHost : '127.0.0.1', attached.port)}/api/health`)
      if (health?.status !== 200) {
        alive = false
        emit({ event: 'error', code: 'server-exited', detail: 'Il server condiviso si è fermato.' })
        process.exit(0)
      }
      await sleep(2_000)
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0))
  if (!detached) {
    process.stdin.on('end', () => process.exit(0))
    listenCommands({ dataDir: resolved.dataDir, port: attached.port, bindHost: attached.bindHost })
    process.stdin.resume()
  }
  void watch()
  await monitor({ resolved, port: attached.port, bindHost: attached.bindHost, isAlive: () => alive })
}

async function monitor({ resolved, port, bindHost, isAlive }) {
  let lastGame = ''
  let lastNet = ''
  while (isAlive()) {
    const game = await readGameState(resolved.dataDir)
    const key = JSON.stringify(game)
    if (key !== lastGame) {
      lastGame = key
      emit({ event: 'game', ...game })
    }
    const net = addressesFor(port, bindHost, resolved.dataDir)
    const netKey = JSON.stringify(net)
    if (netKey !== lastNet) {
      if (lastNet !== '') emit({ event: 'network', ...net })
      lastNet = netKey
    }
    await sleep(1_500)
  }
}

async function serve(argv) {
  // --detached: no launcher on stdin (a container, a service): stop only on SIGTERM/SIGINT, never on end of stdin.
  const { values } = parse(argv, { port: { type: 'string' }, detached: { type: 'boolean' } })
  const detached = values.detached === true
  let resolved
  try {
    resolved = resolveData(values)
    // Single instance: another supervisor (or the source distribution) may already run on this data directory.
    for (let attempt = 0; ; attempt += 1) {
      const lock = inspectServerLock(resolved.dataDir)
      if (lock.state === 'active') {
        // The owner has taken the data directory (its endpoint answers) but its lock file is not there yet, or cannot be
        // read: nothing to attach to. Look again for a few seconds, then refuse with the stable `in-use` code.
        if (!lock.info) {
          if (attempt < 20) {
            await sleep(500)
            continue
          }
          throw new DesktopError('in-use', 'La cartella dati è già usata da un altro server il cui blocco non è leggibile.')
        }
        await adoptRunning(resolved, lock, detached)
        return
      }
      try {
        await prepare(resolved)
        break
      } catch (error) {
        // Another supervisor is migrating at this very moment: look again instead of failing.
        if (classifyError(error) === 'in-use' && attempt < 20) {
          await sleep(500)
          continue
        }
        throw error
      }
    }
  } catch (error) {
    fail(error)
    process.exitCode = 1
    return
  }

  // Test hooks and QA multipliers set in the launcher's environment never reach a packaged server.
  const env = serverChildEnvironment(serverEnvironment(process.env, resolved.dataDir, resolved.release), { release: resolved.release })
  const requested = values.port ?? env.NITRO_PORT ?? env.PORT
  const preferred = requested === undefined ? DESKTOP_PORT_FIRST : Number(requested)
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65_535) {
    fail(new DesktopError('config-invalid', `Porta non valida: ${requested}`))
    process.exitCode = 1
    return
  }
  const port = await choosePort(preferred, portFree)
  if (port === null) {
    fail(new DesktopError('port-unavailable', `Nessuna porta libera a partire da ${preferred}.`))
    process.exitCode = 1
    return
  }
  if (port !== preferred) emit({ event: 'warning', code: 'port-moved', from: preferred, to: port })
  env.PORT = String(port)
  env.NITRO_PORT = String(port)
  env.SCATTAFRASE_NETWORK_PREFERENCE_FILE = join(resolved.dataDir, EFFECTIVE_FILE)
  env.SCATTAFRASE_SUPERVISED_STDIN = '1'
  const bindHost = env.NITRO_HOST ?? env.HOST

  emit({ event: 'phase', phase: 'start' })
  const logFile = prepareLog(resolved.dataDir)
  // stdin is a pipe the server watches: closing it is the ordered stop on Windows (no SIGTERM there) and, everywhere,
  // the stop that still happens when this supervisor dies without a word.
  const child = spawn(process.execPath, [join(import.meta.dirname, 'desktop-server.mjs')], { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  child.stdin.on('error', () => {})
  child.stdout.on('data', (chunk) => remember(chunk, logFile))
  child.stderr.on('data', (chunk) => remember(chunk, logFile))
  let stopping = false
  let exited = false
  const exit = new Promise((done) =>
    child.on('exit', (code, signal) => {
      exited = true
      done({ code, signal })
    })
  )
  const stop = async () => {
    if (stopping) return
    stopping = true
    if (!exited) {
      if (process.platform === 'win32') child.stdin.end()
      else child.kill('SIGTERM')
    }
    let timer
    const result = await Promise.race([exit, new Promise((wait) => (timer = setTimeout(() => wait(null), 20_000)))])
    clearTimeout(timer)
    if (result === null && !exited) child.kill('SIGKILL')
  }
  emergencyStop = () => void stop().then(() => process.exit(1))
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void stop())
  // The launcher is gone (crash, force quit): do not leave a server behind.
  if (!detached) {
    process.stdin.on('end', () => void stop())
    process.stdin.on('error', () => void stop())
    listenCommands({ dataDir: resolved.dataDir, port, bindHost })
    process.stdin.resume()
  }

  const probeHost = probeBase(bindHost, port)
  const check = async () => serverReady({ health: await fetchHealth(`${probeHost}/api/health`), lock: inspectServerLock(resolved.dataDir), childPid: child.pid, childAlive: !exited, version })
  const deadline = Date.now() + 90_000
  let ready = false
  while (Date.now() < deadline && !exited && !stopping) {
    if (await check()) {
      await sleep(600)
      if (await check()) {
        ready = true
        break
      }
    }
    await sleep(250)
  }
  if (ready) {
    emit({ event: 'ready', adopted: false, pid: child.pid, port, ...addressesFor(port, bindHost, resolved.dataDir), dataDir: resolved.dataDir, version })
    monitor({ resolved, port, bindHost, isAlive: () => !exited && !stopping }).catch(() => void stop())
  } else if (!exited && !stopping) {
    emit({ event: 'error', code: 'start-timeout', detail: sanitizeDetail(tail.join('\n'), { home }) })
    await stop()
  }
  const { code, signal } = await exit
  if (!ready && !stopping) {
    // Lost a race with another supervisor that holds the lock: join it rather than fail.
    const lock = inspectServerLock(resolved.dataDir)
    if (lock.state === 'active' && lock.info?.pid !== child.pid) {
      if (lock.info) {
        try {
          // The commands of the launcher (stdin) are re-pointed at the server that won: this supervisor now simply joins it.
          await adoptRunning(resolved, lock, detached)
        } catch (error) {
          fail(error)
          process.exitCode = 1
        }
        return
      }
      process.exitCode = 0
      emit({ event: 'error', code: 'in-use', detail: 'Un altro ScattaFrase sta già usando questa cartella dati.' })
      return
    }
  }
  if (!stopping) emit({ event: 'error', code: 'server-exited', detail: sanitizeDetail(`codice ${code ?? signal}\n${tail.slice(-12).join('\n')}`, { home }) })
  emit({ event: 'stopped', code: code ?? (signal ? 128 : 0), signal: signal ?? null, requested: stopping })
  process.exitCode = stopping || code === 0 ? 0 : 1
}

/** Non destructive look at the folder of the source distribution. */
// Private builds only: layout of the releases of the former name (bootstrap/scripts/desktop-legacy.mjs does not exist in public trees).
const legacy = await import('./desktop-legacy.mjs').catch(() => null)
const hasData = (dir) => ['config.env', 'scattafrase.sqlite'].some((name) => existsSync(join(dir, name))) || Boolean(legacy?.hasLegacyData(dir))
const sourceCandidates = () => [...sourceDataDirs(host), ...(legacy?.legacyDataDirs(host) ?? [])]

function detectSource() {
  const dir = sourceCandidates().find(hasData) ?? sourceCandidates()[0]
  const found = hasData(dir)
  const desktop = desktopDataDir(host)
  const sameFolder = (() => {
    try {
      return existsSync(desktop) && statSync(desktop).ino === statSync(dir).ino && statSync(desktop).dev === statSync(dir).dev
    } catch {
      return false
    }
  })()
  const desktopHasData = existsSync(join(desktop, 'config.env')) || existsSync(join(desktop, 'scattafrase.sqlite'))
  emit({ event: 'source', found, pathDisplay: sanitizeDetail(dir, { home }), desktopHasData, sameFolder, lockActive: found && inspectServerLock(dir).state === 'active' })
}

/** Same file system object (device and inode): independent of letter case, Unicode forms and symbolic links. */
function sameObject(a, b) {
  return a.dev === b.dev && a.ino === b.ino
}

/** The deepest existing ancestor of `path` (itself when it exists). */
function existingAncestor(path) {
  let current = resolve(path)
  while (!existsSync(current)) {
    const parent = dirname(current)
    if (parent === current) return current
    current = parent
  }
  return current
}

/**
 * Do source and destination overlap (equal, or one inside the other)? Decided on device and inode of every ancestor,
 * so a different letter case on a case-insensitive volume (macOS, Windows), another Unicode form or a symbolic link
 * cannot hide an overlap. Nothing is created to answer.
 */
function overlapping(from, target) {
  const source = statSync(from)
  // Destination equal to, or inside, the source: some existing ancestor of the destination is the source.
  for (let current = existingAncestor(target); ; current = dirname(current)) {
    if (sameObject(statSync(current), source)) return true
    if (dirname(current) === current) break
  }
  // Source inside the destination: some ancestor of the source is the (existing) destination.
  if (existsSync(target)) {
    const destination = statSync(target)
    for (let current = from; ; current = dirname(current)) {
      if (sameObject(statSync(current), destination)) return true
      if (dirname(current) === current) break
    }
  }
  return false
}

/** Marker of a staging folder made by an import of this program, with the process that made it. */
const STAGING_MARKER = '.scattafrase-import-staging'

function processGone(pid) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

/**
 * Staging folders left by an interrupted import (power cut, forced quit) hold a copy of the configuration with its
 * secrets. Removed only when provably ours and abandoned: a real folder (not a link) of this user, next to this
 * destination, carrying our marker written by a process of this host that no longer exists. Anything else is kept.
 */
function removeAbandonedStaging(dataDir) {
  const parent = dirname(dataDir)
  const prefix = `${basename(dataDir)}.import-tmp-`
  let removed = 0
  let kept = 0
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(prefix)) continue
    const path = join(parent, name)
    try {
      const info = lstatSync(path)
      if (!info.isDirectory() || (typeof process.getuid === 'function' && info.uid !== process.getuid())) {
        kept++
        continue
      }
      const marker = JSON.parse(readFileSync(join(path, STAGING_MARKER), 'utf8'))
      if (marker?.hostname === hostname() && Number.isInteger(marker?.pid) && marker.pid !== process.pid && processGone(marker.pid)) {
        rmSync(path, { recursive: true, force: true })
        removed++
      } else kept++
    } catch {
      kept++ // no readable marker: not provably ours
    }
  }
  return { removed, kept }
}

/** Copies a source data directory into the (empty) desktop directory. The source is only read. */
async function importSource(argv) {
  const { values } = parse(argv, { from: { type: 'string' } })
  try {
    const from = realpathSync.native(resolve(values.from ?? sourceCandidates().find(hasData) ?? sourceCandidates()[0]))
    const resolved = resolveData(values)
    // Every check comes before anything is created (the destination may be inside the source under another name).
    if (overlapping(from, resolved.dataDir)) throw new DesktopError('data-dir-invalid', 'Origine e destinazione coincidono o sono una dentro l\'altra: usa cartelle separate.')
    try {
      validateDataRoot(resolved.dataDir, from)
    } catch (error) {
      throw new DesktopError('data-dir-invalid', error instanceof Error ? error.message : String(error))
    }
    if (!hasData(from)) throw new DesktopError('missing-files', 'La cartella di origine non contiene dati di ScattaFrase.')
    if (inspectServerLock(from).state === 'active') throw new DesktopError('in-use', "Un server sta usando la cartella di origine: fermarlo prima dell'importazione.")
    if (existsSync(join(resolved.dataDir, 'scattafrase.sqlite')) || existsSync(join(resolved.dataDir, 'config.env'))) throw new DesktopError('data-dir-not-empty', 'La cartella dati del desktop contiene già dati: nessuna sovrascrittura.')
    if (existsSync(resolved.dataDir)) {
      if (!statSync(resolved.dataDir).isDirectory()) throw new DesktopError('data-dir-invalid', 'La destinazione esiste ma non è una cartella.')
      if (readdirSync(resolved.dataDir).length > 0) throw new DesktopError('data-dir-not-empty', 'La cartella di destinazione non è vuota: scegline una vuota o nuova. Nessun file è stato copiato.')
    }
    // Staged copy: the desktop folder only ever receives a complete, checked copy.
    const parent = dirname(resolved.dataDir)
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    const leftovers = removeAbandonedStaging(resolved.dataDir)
    const staging = mkdtempSync(`${resolved.dataDir}.import-tmp-`)
    try {
      writeFileSync(join(staging, STAGING_MARKER), `${JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString() })}\n`, { mode: 0o600 })
      const skip = new Set(['.server.lock', '.server.sock', '.server.lock.reclaim', '.restore-in-progress', STAGING_MARKER])
      // Node 24 rejects an existing destination with errorOnExist. Keep
      // the private staging root and copy each child into a fresh path.
      const entries = readdirSync(from).filter((name) => !skip.has(name))
      for (const name of entries) cpSync(join(from, name), join(staging, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
        // Symbolic links are never followed or copied: the copy must not write through to the source.
        filter: (source) => !lstatSync(source).isSymbolicLink() && !skip.has(basename(source)) && !/\.restore-(staging|previous)-[0-9a-f]{12}$/.test(source)
      })
      var converted = legacy?.convertLegacyLayout(staging) ?? false
      // The copy must open and be intact before it is used.
      const { default: Database } = await import('better-sqlite3')
      const databasePath = join(staging, 'scattafrase.sqlite')
      var integrity = 'assente'
      if (existsSync(databasePath)) {
        const db = new Database(databasePath, { readonly: true })
        try {
          integrity = db.pragma('integrity_check', { simple: true })
        } finally {
          db.close()
        }
        if (integrity !== 'ok') throw new DesktopError('db-corrupt', `Controllo di integrità della copia: ${integrity}`)
      }
      unlinkSync(join(staging, STAGING_MARKER))
      if (existsSync(resolved.dataDir)) rmdirSync(resolved.dataDir) // an empty folder only (checked above); fails otherwise
      renameSync(staging, resolved.dataDir)
    } catch (error) {
      rmSync(staging, { recursive: true, force: true })
      throw error
    }
    emit({ event: 'imported', integrity, legacy: converted, entries: readdirSync(resolved.dataDir).length, staleStagingRemoved: leftovers.removed, stagingKept: leftovers.kept })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

async function status(argv) {
  const { values } = parse(argv)
  try {
    const resolved = resolveData(values)
    const lock = inspectServerLock(resolved.dataDir)
    const game = await readGameState(resolved.dataDir)
    emit({ event: 'status', state: lock.state, pid: lock.info?.pid ?? null, port: lock.info?.port ?? null, version, dataDir: resolved.dataDir, ...game })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

async function diagnostics(argv) {
  const { values } = parse(argv)
  let resolved
  try {
    resolved = resolveData(values)
  } catch (error) {
    fail(error)
    process.exitCode = 1
    return
  }
  const lock = inspectServerLock(resolved.dataDir)
  let log = []
  try {
    log = readFileSync(join(resolved.dataDir, 'logs', 'server.log'), 'utf8').split('\n').filter(Boolean).slice(-40)
  } catch {
    // no log yet
  }
  const { latest } = await latestSchema()
  const net = addressesFor(lock.info?.port ?? DESKTOP_PORT_FIRST, undefined, resolved.dataDir)
  process.stdout.write(
    diagnosticsText(
      { version, platform: process.platform, arch: process.arch, node: process.versions.node, dataDir: resolved.dataDir, state: lock.state === 'active' ? 'in esecuzione' : 'fermo', port: lock.info?.port, schema: latest, localNet: net.localNet.available, log },
      { home }
    )
  )
}

// ---- Data management for the launcher (graphical backup and restore). The tools are the existing ones
// (data-backup.ts): same archive format, same verification, same atomic restore with a safety copy.

const BACKUP_LIST_LIMIT = 100

async function dataTools(values) {
  const resolved = resolveData(values)
  const backup = await import('../../server/lib/ops/data-backup.ts')
  const { migrations, latest } = await latestSchema()
  return { resolved, backup, migrations, latest, databasePath: join(resolved.dataDir, 'scattafrase.sqlite') }
}

function archiveOf(tools, values) {
  if (values.id) {
    if (!/^\d{8}T\d{9}Z-[0-9a-f]{6}$/.test(values.id)) throw new DesktopError('backup-invalid', 'Identificativo del backup non valido.')
    const found = tools.backup.findDataBackup(tools.resolved.dataDir, values.id)
    if (!found) throw new DesktopError('backup-invalid', 'Backup non trovato.')
    return found
  }
  if (values.archive) {
    if (!isAbsolute(values.archive) || /[\u0000-\u001f]/.test(values.archive)) throw new DesktopError('backup-invalid', 'Percorso del backup non valido.')
    return values.archive
  }
  throw new DesktopError('backup-invalid', 'Indicare un backup.')
}

const summary = (verified) => ({
  reason: verified.manifest.reason,
  createdAt: verified.manifest.createdAt,
  appVersion: verified.manifest.appVersion,
  schemaVersion: verified.manifest.schemaVersion,
  files: verified.content.length,
  database: Boolean(verified.database),
  warnings: verified.warnings.map((warning) => sanitizeDetail(warning, { home }))
})

async function backupsList(argv) {
  const { values } = parse(argv)
  try {
    const tools = await dataTools(values)
    const items = tools.backup.listDataBackups(tools.resolved.dataDir, tools.latest).slice(0, BACKUP_LIST_LIMIT).map((item) => ({
      id: item.id,
      valid: item.valid,
      reason: item.reason ?? null,
      appVersion: item.appVersion ?? null,
      schemaVersion: item.schemaVersion ?? null,
      createdAt: item.createdAt ?? null,
      error: item.error ? sanitizeDetail(item.error, { home }) : null
    }))
    emit({ event: 'backups', items, folder: join(tools.resolved.dataDir, tools.backup.DATA_BACKUPS_DIR) })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

async function backupCreate(argv) {
  const { values } = parse(argv)
  try {
    const tools = await dataTools(values)
    ensureDataRoot(tools.resolved.dataDir)
    const created = tools.backup.createDataBackup({ dataDir: tools.resolved.dataDir, databasePath: tools.databasePath, reason: 'manual', appVersion: version })
    emit({ event: 'backup-created', id: created.manifest.id, files: created.manifest.files.length, database: Boolean(created.manifest.database) })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

async function backupVerify(argv) {
  const { values } = parse(argv, { id: { type: 'string' }, archive: { type: 'string' } })
  try {
    const tools = await dataTools(values)
    const verified = tools.backup.verifyDataBackup(archiveOf(tools, values), { latestSchema: tools.latest, database: { migrations: tools.migrations, workDir: tools.resolved.dataDir } })
    emit({ event: 'backup-verified', ...summary(verified) })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

/** Restores a backup. Refuses while any server uses the data folder: the launcher stops its own server first. */
async function restoreBackup(argv) {
  const { values } = parse(argv, { id: { type: 'string' }, archive: { type: 'string' }, yes: { type: 'boolean' } })
  try {
    const tools = await dataTools(values)
    const archive = archiveOf(tools, values)
    if (inspectServerLock(tools.resolved.dataDir).state === 'active') throw new DesktopError('in-use', 'Un server sta usando la cartella dati: fermarlo prima del ripristino.')
    emit({ event: 'phase', phase: 'verify' })
    const verified = tools.backup.verifyDataBackup(archive, { latestSchema: tools.latest, database: { migrations: tools.migrations, workDir: tools.resolved.dataDir } })
    if (!values.yes) {
      emit({ event: 'backup-verified', ...summary(verified) })
      return
    }
    emit({ event: 'phase', phase: 'restore' })
    const result = tools.backup.restoreDataBackup({ dataDir: tools.resolved.dataDir, databasePath: tools.databasePath, archivePath: archive, appVersion: version, migrations: tools.migrations })
    emit({ event: 'restored', ...summary(verified), safetyBackup: result.preRestoreBackup ? basename(result.preRestoreBackup.archive) : null, keptCurrent: result.keptCurrent ?? [] })
  } catch (error) {
    fail(error)
    process.exitCode = 1
  }
}

const commands = { serve, 'detect-source': async () => detectSource(), 'import-source': importSource, status, diagnostics, backups: backupsList, 'backup-create': backupCreate, 'backup-verify': backupVerify, 'restore-backup': restoreBackup }
const [command, ...rest] = process.argv.slice(2)
if (!command || !Object.hasOwn(commands, command)) {
  console.error(`Uso: node bootstrap/scripts/desktop-cli.mjs <${Object.keys(commands).join('|')}> [opzioni]`)
  process.exit(2)
}
await commands[command](rest)
// The launcher's stdin listener must not keep the process alive once the work is over.
process.exit(process.exitCode ?? 0)
