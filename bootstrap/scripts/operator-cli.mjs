// ScattaFrase operator CLI commands, loaded by scattafrase.mjs after
// the Node.js and platform check. The wrappers bootstrap/install.* and
// bootstrap/start.* and the npm scripts (backup, restore, ...) call
// scattafrase.mjs. Data directory: --data-dir, else SCATTAFRASE_DATA_DIR, else
// the per-OS default in a release installation (./data in a development
// checkout). See docs/INSTALL.md and docs/OPERATIONS.md.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { constants as osConstants, homedir, hostname, networkInterfaces, userInfo } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
// Only modules built on Node.js builtins are loaded up front: install and start
// run them before `npm ci` has installed better-sqlite3 and zod. The rest is
// loaded by runtime() once the dependencies exist (tests/unit/operator-cli-imports.test.ts).
import { lanIPv4Candidates, readInterfaces } from '../../server/lib/lobby/public-url.ts'
import { checkDedicatedDataRoot, ensureDataRoot } from '../../server/lib/ops/data-root.ts'
import {
  buildState,
  ensureConfigFile,
  permissionWarnings,
  readConfigFile,
  renderSystemdUnit,
  resolveDataDir,
  serverEnvironment,
  serverPort,
  writeBuildStamp
} from '../../server/lib/ops/operator.ts'
import { acquireServerLock, inspectServerLock } from '../../server/lib/ops/server-lock.ts'
import { VERIFICATION_LOCK_MESSAGE, launchAddresses, npmInvocation, probeBase, serverReady, settleVerificationLock } from './operator-launch.mjs'

const appDir = resolve(import.meta.dirname, '..', '..')
const version = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).version
const windows = process.platform === 'win32'

class CliError extends Error {}

let loaded
/** Database, migrations and backups: these need the installed dependencies. */
async function runtime() {
  if (loaded) return loaded
  if (!existsSync(join(appDir, 'node_modules'))) throw new CliError('Dipendenze non installate: eseguire prima bootstrap/install.')
  const [connection, migrationsModule, backup, migrate] = await Promise.all([
    import('../../server/lib/db/connection.ts'),
    import('../../server/lib/db/migrations.ts'),
    import('../../server/lib/ops/data-backup.ts'),
    import('../../server/lib/ops/migrate.ts')
  ])
  const migrations = migrationsModule.parseMigrations(migrationsModule.readMigrationDirectory(join(appDir, 'database', 'migrations')))
  const latestSchema = migrations.reduce((max, migration) => Math.max(max, migration.version), 0)
  loaded = { ...connection, ...backup, migrateWithBackup: migrate.migrateWithBackup, migrations, latestSchema }
  return loaded
}

const say = (line = '') => console.log(line)

function parse(argv, extra = {}) {
  return parseArgs({ args: argv, allowPositionals: true, strict: true, options: { 'data-dir': { type: 'string' }, ...extra } })
}

function dataDirFrom(values) {
  return resolveDataDir(appDir, values['data-dir'], { platform: process.platform, env: process.env, home: homedir(), cwd: process.cwd() })
}

function existingDataDir(values) {
  const resolved = dataDirFrom(values)
  if (!existsSync(resolved.dataDir)) throw new CliError(`Directory dati inesistente: ${resolved.dataDir}. Indicarla con --data-dir oppure installare prima (bootstrap/install).`)
  return resolved
}

function databasePathOf(resolved) {
  // A development checkout may still point the database elsewhere (.env); a release keeps it in the data directory.
  if (!resolved.release && process.env.SCATTAFRASE_DB && process.env.SCATTAFRASE_DB !== ':memory:') return resolve(appDir, process.env.SCATTAFRASE_DB)
  if (resolved.release && process.env.SCATTAFRASE_DB !== undefined) throw new CliError('SCATTAFRASE_DB non è ammesso in un\'installazione di release: il database sta nella directory dati.')
  return join(resolved.dataDir, 'scattafrase.sqlite')
}

function run(title, command, args) {
  say(`\n> ${title}`)
  // npm is resolved without `shell: true` (DEP0190): see npmInvocation.
  let invocation = { command, args }
  if (command === 'npm') {
    try {
      invocation = npmInvocation({ platform: process.platform, execPath: process.execPath, env: process.env, exists: existsSync })(args)
    } catch (error) {
      throw new CliError(`${title}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const result = spawnSync(invocation.command, invocation.args, { cwd: appDir, stdio: 'inherit' })
  if (result.status !== 0) throw new CliError(`${title}: non riuscito (codice ${result.status ?? result.signal}).`)
}

function toolchain() {
  const result = spawnSync(process.execPath, [join(appDir, 'bootstrap', 'scripts', 'verify-env.mjs')], { cwd: appDir, stdio: 'inherit' })
  if (result.status !== 0) throw new CliError('Toolchain non adatta (vedi sopra): serve Node.js 24 LTS con npm 11.')
}

function refuseWhileRunning(dataDir, action) {
  const lock = inspectServerLock(dataDir)
  if (lock.state === 'active') {
    throw new CliError(`Un server ScattaFrase sta usando questa directory dati${lock.info ? ` (pid ${lock.info.pid} su ${lock.info.hostname})` : ''}: fermarlo ${action}.`)
  }
}

function installDependencies() {
  // Runtime dependencies plus the build toolchain, never Playwright browsers; install scripts stay denied (.npmrc).
  run('Installazione dipendenze da package-lock.json (npm ci, policy install script strict)', 'npm', ['ci', '--omit=dev', '--no-fund', '--no-audit'])
}

function build() {
  run('Build di produzione (.output)', 'npm', ['run', 'build'])
  writeBuildStamp(appDir)
}

/** Creates or adopts the data directory; a release adopts only an empty or ScattaFrase folder. */
function prepareDataDir(resolved) {
  if (resolved.release) checkDedicatedDataRoot(resolved.dataDir)
  ensureDataRoot(resolved.dataDir)
  for (const warning of permissionWarnings(resolved.dataDir)) say(`  Attenzione: ${warning}`)
}

async function migrate(resolved) {
  const { openDatabase, closeDatabase, migrateWithBackup, migrations, readRestoreMarker, RestoreInProgressError } = await runtime()
  const databasePath = databasePathOf(resolved)
  const release = acquireServerLock(resolved.dataDir, version)
  try {
    // Before opening (which would create an empty database in a half-swapped directory).
    if (readRestoreMarker(resolved.dataDir)) throw new RestoreInProgressError(resolved.dataDir)
    const existed = existsSync(databasePath)
    const db = openDatabase(databasePath)
    try {
      const result = migrateWithBackup(db, { dataDir: resolved.dataDir, databasePath, databaseExisted: existed, migrations, appVersion: version })
      if (result.backup) say(`  Backup completo prima della migrazione: ${result.backup.archive}`)
      for (const migration of result.applied) say(`  Migrazione applicata: ${migration.fileName}`)
      say(`  Schema del database: ${result.currentVersion}${result.applied.length === 0 ? ' (nessuna migrazione da applicare)' : ''}`)
      return result
    } finally {
      closeDatabase(db)
    }
  } finally {
    release()
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

async function fetchHealth(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) })
    return { status: response.status, body: await response.json() }
  } catch {
    return null
  }
}

function healthy(health, latestSchema) {
  return health !== null && health.status === 200 && health.body?.ok === true && health.body.version === version && health.body.schemaVersion === latestSchema
}

/** Starts the built server on 127.0.0.1 with the real data directory, checks /api/health, stops it with SIGTERM. */
async function temporaryServerCheck(resolved) {
  const { latestSchema } = await runtime()
  const port = await freePort()
  const env = { ...serverEnvironment(process.env, resolved.dataDir, resolved.release), PORT: String(port), NITRO_PORT: String(port), HOST: '127.0.0.1', NITRO_HOST: '127.0.0.1' }
  const child = spawn(process.execPath, [join(appDir, '.output', 'server', 'index.mjs')], { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  const exited = new Promise((resolveExit) => child.on('exit', (code, signal) => resolveExit({ code, signal })))
  let health = null
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline && child.exitCode === null) {
    health = await fetchHealth(`http://127.0.0.1:${port}/api/health`)
    if (health?.status === 200 || health?.body?.status === 'error') break
    await new Promise((wait) => setTimeout(wait, 250))
  }
  if (child.exitCode === null) child.kill('SIGTERM')
  let timer
  const stop = await Promise.race([exited, new Promise((wait) => (timer = setTimeout(() => wait(null), 20_000)))])
  clearTimeout(timer)
  if (stop === null) {
    child.kill('SIGKILL')
    throw new CliError('Il server di verifica non si è fermato con SIGTERM entro 20 s.')
  }
  if (!healthy(health, latestSchema)) {
    process.stderr.write(output.split('\n').slice(-20).join('\n'))
    throw new CliError(`Verifica di salute non riuscita: ${health ? JSON.stringify(health.body) : 'nessuna risposta da /api/health'}.`)
  }
  // Windows has no orderly stop signal: child.kill() ends the process at once and its shutdown hooks never run,
  // so the lock of the (already dead) verification server stays behind (see settleVerificationLock).
  const settled = settleVerificationLock({ platform: process.platform, childPid: child.pid, inspect: () => inspectServerLock(resolved.dataDir), remove: () => rmSync(join(resolved.dataDir, '.server.lock'), { force: true }) })
  if (!settled.released) throw new CliError(VERIFICATION_LOCK_MESSAGE)
  return health.body
}

async function check(resolved) {
  const { latestSchema } = await runtime()
  const lock = inspectServerLock(resolved.dataDir)
  if (lock.state === 'active') {
    if (!lock.info) throw new CliError('Il file .server.lock della directory dati è illeggibile: se nessun server è in esecuzione, cancellarlo (docs/INSTALL.md, risoluzione dei problemi).')
    if (lock.info.hostname !== hostname()) throw new CliError('La directory dati è usata da un server su un altro computer: verificarlo da lì.')
    // Where the running server listens, as it recorded in its lock (an override of PORT/HOST at start included).
    const port = lock.info.port ?? serverPort(serverEnvironment(process.env, resolved.dataDir, resolved.release))
    const host = lock.info.host && !['0.0.0.0', '::'].includes(lock.info.host) ? lock.info.host : '127.0.0.1'
    const base = `http://${host.includes(':') ? `[${host}]` : host}:${port}`
    const health = await fetchHealth(`${base}/api/health`)
    if (!healthy(health, latestSchema)) throw new CliError(`Server in esecuzione (pid ${lock.info.pid}) ma non in salute per la versione ${version}: ${health ? JSON.stringify(health.body) : `nessuna risposta da ${base}`}.`)
    say(`OK server in esecuzione (pid ${lock.info.pid}): versione ${health.body.version}, schema ${health.body.schemaVersion}.`)
    return
  }
  if (buildState(appDir) === 'missing') throw new CliError('Build di produzione assente: eseguire bootstrap/install.')
  if (!existsSync(join(resolved.dataDir, 'config.env')) && !process.env.NUXT_SESSION_SECRET) throw new CliError(`Configurazione assente (${join(resolved.dataDir, 'config.env')}): eseguire bootstrap/install.`)
  const body = await temporaryServerCheck(resolved)
  say(`OK verifica di salute: versione ${body.version}, schema ${body.schemaVersion}, database e migrazioni ok; ${windows ? 'server di verifica arrestato' : 'arresto con SIGTERM pulito'}.`)
}

// Keep the command usable even before dependencies have been installed.
const launchLabels = {
  it: ['Host (regia)', 'Board (schermo)', 'Join (giocatori)', 'Contenuti', 'anche dalla LAN, con password', 'solo da questo computer', 'Nessun indirizzo LAN IPv4 rilevato. Gli indirizzi locali funzionano solo su questo computer.', 'limita le interfacce in ascolto', 'Avvio', 'Directory dati', 'Per giocare da altri dispositivi togliere HOST o usare HOST=0.0.0.0'],
  en: ['Host', 'Board', 'Join', 'Content', 'also on LAN with password', 'this computer only', 'No LAN IPv4 address found. Local links only work on this computer.', 'restricts listening interfaces', 'Start', 'Data folder', 'To play from other devices remove HOST or use HOST=0.0.0.0'],
  fr: ['Animateur', 'Tableau', 'Rejoindre', 'Contenus', 'aussi sur le réseau avec mot de passe', 'cet ordinateur uniquement', 'Aucune adresse IPv4 sur le réseau. Les liens locaux fonctionnent sur cet ordinateur uniquement.', 'limite les interfaces en écoute', 'Démarrer', 'Dossier des données', 'Pour jouer depuis d\'autres appareils, retirer HOST ou utiliser HOST=0.0.0.0'],
  es: ['Presentador', 'Tablero', 'Entrar', 'Contenidos', 'también en la red local con contraseña', 'solo en este equipo', 'Sin dirección IPv4 en la red. Los enlaces locales solo funcionan en este equipo.', 'limita las interfaces de escucha', 'Iniciar', 'Carpeta de datos', 'Para jugar desde otros dispositivos quite HOST o use HOST=0.0.0.0'],
  de: ['Spielleitung', 'Tafel', 'Mitspielen', 'Inhalte', 'auch im LAN mit Passwort', 'nur auf diesem Computer', 'Keine IPv4-Adresse im LAN gefunden. Lokale Links funktionieren nur auf diesem Computer.', 'beschränkt die Netzwerkschnittstellen', 'Starten', 'Datenordner', 'Zum Spielen von anderen Geräten HOST entfernen oder HOST=0.0.0.0 setzen']
}
const locale = process.env.SCATTAFRASE_CLI_LANG
const labels = Object.hasOwn(launchLabels, locale) ? launchLabels[locale] : launchLabels.it

function printAddresses(env) {
  const port = serverPort(env)
  const host = env.NITRO_HOST ?? env.HOST
  const urls = launchAddresses({ host, port, lanIp: lanIPv4Candidates(readInterfaces(networkInterfaces))[0] })
  say('')
  say(`ScattaFrase ${version}`)
  for (const [i, url] of [urls.host, urls.board, urls.join, urls.editor].entries()) {
    const access = i === 3 ? ' (' + labels[env.SCATTAFRASE_EDITOR_PASSWORD ? 4 : 5] + ')' : ''
    say('  ' + (labels[i] + ':').padEnd(19) + url + access)
  }
  if (urls.mode === 'nolan') say('  ' + labels[6])
  if (urls.mode === 'loopback') say(`  HOST=${host}: ${labels[5]}. ${labels[10]}.`)
  else if (urls.mode === 'specific') say('  HOST=' + host + ' ' + labels[7] + '.')
  say('')
}

/** True when nothing is listening on the port this server is going to use (a refusal here shows the error only, no addresses). */
function portAvailable(host, port) {
  return new Promise((resolveAvailable) => {
    const probe = createServer()
    probe.once('error', (error) => resolveAvailable(error.code !== 'EADDRINUSE'))
    probe.listen({ port, ...(host ? { host } : {}) }, () => probe.close(() => resolveAvailable(true)))
  })
}

const sleep = (ms) => new Promise((wait) => setTimeout(wait, ms))
const READY_TIMEOUT_MS = 60_000

/** Waits until the child server answers /api/health and owns the data directory lock; false when it exits first or the time runs out. */
async function waitUntilReady(child, resolved, env) {
  const base = probeBase(env.NITRO_HOST ?? env.HOST, serverPort(env))
  const check = async () => serverReady({ health: await fetchHealth(`${base}/api/health`), lock: inspectServerLock(resolved.dataDir), childPid: child.pid, childAlive: child.exitCode === null && child.signalCode === null, version })
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    if (await check()) {
      // A server that is not ours on the same port could answer first: ours would die within moments.
      await sleep(600)
      if (await check()) return true
    }
    await sleep(250)
  }
  return false
}

const commands = {
  async install(argv) {
    const { values } = parse(argv, { 'no-check': { type: 'boolean' } })
    say(`ScattaFrase ${version}: installazione in ${appDir}`)
    toolchain()
    const resolved = dataDirFrom(values)
    say(`\n> ${labels[9]}: ${resolved.dataDir}`)
    prepareDataDir(resolved)
    refuseWhileRunning(resolved.dataDir, "prima dell'installazione o dell'aggiornamento")
    const config = ensureConfigFile(resolved.dataDir)
    say(config.created ? `  Creato ${config.path} con un segreto generato localmente.` : `  Configurazione esistente mantenuta: ${config.path}`)
    readConfigFile(resolved.dataDir)
    installDependencies()
    build()
    say('\n> Database (backup completo prima di ogni migrazione)')
    await migrate(resolved)
    if (!values['no-check']) {
      say('\n> Verifica di salute (server temporaneo su 127.0.0.1)')
      await check(resolved)
    }
    say('\nInstallazione completata.')
    say(`${labels[8]}: bootstrap/start${windows ? '.cmd' : '.sh'}${values['data-dir'] ? ` --data-dir "${resolved.dataDir}"` : ''}`)
  },

  async start(argv) {
    const { values } = parse(argv)
    toolchain()
    const resolved = dataDirFrom(values)
    prepareDataDir(resolved)
    refuseWhileRunning(resolved.dataDir, 'prima di avviarne un altro')
    const config = ensureConfigFile(resolved.dataDir)
    if (config.created) say(`Creato ${config.path} con un segreto generato localmente.`)
    if (!existsSync(join(appDir, 'node_modules'))) installDependencies()
    const state = buildState(appDir)
    if (state !== 'current') {
      say(state === 'missing' ? 'Build di produzione assente: la creo ora.' : 'La build non corrisponde ai sorgenti di questa versione: la ricreo.')
      build()
    }
    const env = serverEnvironment(process.env, resolved.dataDir, resolved.release)
    say(`${labels[9]}: ${resolved.dataDir}`)
    const port = serverPort(env)
    if (!(await portAvailable(env.NITRO_HOST ?? env.HOST, port))) throw new CliError(`Porta ${port} già in uso da un altro programma (o da un altro ScattaFrase): scegliere un'altra porta con PORT=<numero>.`)
    // Foreground server; Ctrl+C / SIGTERM are forwarded for an orderly stop (database closed, lock released).
    const child = spawn(process.execPath, [join(appDir, '.output', 'server', 'index.mjs')], { cwd: appDir, env, stdio: 'inherit' })
    let forwarded = null
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        forwarded = signal
        child.kill(signal)
      })
    }
    const exited = new Promise((resolveExit) => child.on('exit', (exitCode, exitSignal) => resolveExit({ code: exitCode, signal: exitSignal })))
    // The addresses are shown only once the server is really up: a refusal (lock held, bad data directory, port in use) shows its error alone.
    void waitUntilReady(child, resolved, env).then((ready) => {
      if (ready) printAddresses(env)
      else if (child.exitCode === null && child.signalCode === null) console.error(`ATTENZIONE Il server non risponde entro ${READY_TIMEOUT_MS / 1000} s: controllare i messaggi sopra. Indirizzi non mostrati.`)
    })
    const { code, signal } = await exited
    // Killed by the stop we forwarded: a normal end. Any other signal (crash, OOM kill) is an error.
    process.exitCode = code ?? (signal === forwarded ? 0 : 128 + (osConstants.signals[signal] ?? 0))
  },

  async check(argv) {
    const { values } = parse(argv)
    await check(existingDataDir(values))
  },

  async backup(argv) {
    const { values } = parse(argv)
    const resolved = existingDataDir(values)
    const { createDataBackup } = await runtime()
    const created = createDataBackup({ dataDir: resolved.dataDir, databasePath: databasePathOf(resolved), reason: 'manual', appVersion: version })
    for (const warning of permissionWarnings(resolved.dataDir)) say(`Attenzione: ${warning}`)
    say(`Backup completo creato: ${created.archive}`)
    say(`  Checksum: ${created.checksumFile}`)
    say(`  Schema ${created.manifest.schemaVersion}, database ${created.manifest.database ? 'incluso' : 'assente'}, ${created.manifest.files.length} file di contenuto.`)
    say('  Copiare archivio e .sha256 insieme fuori da questo computer. config.env (segreti) non è incluso.')
  },

  async backups(argv) {
    const { values } = parse(argv)
    const resolved = existingDataDir(values)
    const { listDataBackups, latestSchema, DATA_BACKUPS_DIR } = await runtime()
    const list = listDataBackups(resolved.dataDir, latestSchema)
    if (list.length === 0) say(`Nessun backup in ${join(resolved.dataDir, DATA_BACKUPS_DIR)}.`)
    for (const item of list) {
      say(`${item.id}  ${item.valid ? 'ok     ' : 'NON VALIDO'}  ${item.reason ?? '-'}  app ${item.appVersion ?? '-'}  schema ${item.schemaVersion ?? '-'}  ${item.createdAt ?? ''}${item.error ? `  (${item.error})` : ''}`)
    }
  },

  async verify(argv) {
    const { values, positionals } = parse(argv)
    const resolved = existingDataDir(values)
    const { verifyDataBackup, findDataBackup, latestSchema, migrations } = await runtime()
    const archive = archiveFrom(positionals, resolved, findDataBackup)
    const verified = verifyDataBackup(archive, { latestSchema, database: { migrations, workDir: resolved.dataDir } })
    say(`OK ${basename(archive)}: ${verified.manifest.reason}, app ${verified.manifest.appVersion}, schema ${verified.manifest.schemaVersion}, database ${verified.database ? 'integro' : 'assente'}, ${verified.content.length} file di contenuto.`)
    for (const warning of verified.warnings) say(`Attenzione: ${warning}`)
  },

  async restore(argv) {
    const { values, positionals } = parse(argv, { yes: { type: 'boolean' } })
    const resolved = existingDataDir(values)
    const { verifyDataBackup, restoreDataBackup, findDataBackup, readRestoreMarker, latestSchema, migrations } = await runtime()
    const archive = archiveFrom(positionals, resolved, findDataBackup)
    refuseWhileRunning(resolved.dataDir, 'prima del ripristino')
    const verified = verifyDataBackup(archive, { latestSchema, database: { migrations, workDir: resolved.dataDir } })
    say(`Backup ${basename(archive)}: ${verified.manifest.reason} del ${verified.manifest.createdAt}, app ${verified.manifest.appVersion}, schema ${verified.manifest.schemaVersion}.`)
    say(`${labels[9]}: ${resolved.dataDir}`)
    for (const warning of verified.warnings) say(`Attenzione: ${warning}`)
    const interrupted = readRestoreMarker(resolved.dataDir)
    if (interrupted) say(`Un ripristino precedente si è interrotto${interrupted.preRestoreBackup ? `: lo stato di prima è in ${interrupted.preRestoreBackup}` : ''}. Questo ripristino lo completa.`)
    if (!values.yes) {
      say('Verifica superata. Il ripristino sostituisce database e contenuti (mai config.env): ripetere il comando con --yes per procedere.')
      process.exitCode = 3
      return
    }
    const result = restoreDataBackup({ dataDir: resolved.dataDir, databasePath: databasePathOf(resolved), archivePath: archive, appVersion: version, migrations })
    if (result.preRestoreBackup) say(`Stato precedente salvato in: ${result.preRestoreBackup.archive}`)
    if (result.keptCurrent?.length) say(`Il backup è di una versione precedente e non contiene ${result.keptCurrent.join(', ')}: sono stati mantenuti quelli attuali (cataloghi disattivati, pubblici personali, personalizzazioni).`)
    say('Ripristino completato. Avviare il server: se lo schema del backup è più vecchio, viene migrato con un nuovo backup automatico.')
  },

  async service(argv) {
    const { values } = parse(argv, { user: { type: 'string' } })
    if (process.platform !== 'linux') process.stderr.write('Nota: systemd esiste solo su Linux (incluso Raspberry Pi OS).\n')
    const resolved = dataDirFrom(values)
    process.stdout.write(renderSystemdUnit({ user: values.user ?? userInfo().username, appDir, dataDir: resolved.dataDir, nodePath: process.execPath, version }))
  }
}

function archiveFrom(positionals, resolved, findDataBackup) {
  const value = positionals[0]
  if (!value) throw new CliError('Indicare il file di backup (percorso del .tar.gz) o il suo id.')
  // An id names a backup in this data directory; anything else is a path.
  if (/^\d{8}T\d{9}Z-[0-9a-f]{6}$/.test(value)) {
    const found = findDataBackup(resolved.dataDir, value)
    if (!found) throw new CliError(`Nessun backup con id ${value} in questa directory dati (vedi npm run backup:list).`)
    return found
  }
  return isAbsolute(value) ? value : resolve(process.cwd(), value)
}

const [command, ...rest] = process.argv.slice(2)
if (!command || !Object.hasOwn(commands, command)) {
  console.error(`Uso: node bootstrap/scripts/scattafrase.mjs <${Object.keys(commands).join('|')}> [opzioni]`)
  process.exit(2)
}
try {
  await commands[command](rest)
} catch (error) {
  console.error(`ERRORE ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
