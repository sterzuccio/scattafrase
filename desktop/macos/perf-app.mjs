// Measures start-up, memory and idle CPU of the built application on this machine (loopback, synthetic data).
//   node desktop/macos/perf-app.mjs --app <ScattaFrase.app> --out <PERFORMANCE_REPORT.md>
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { app: { type: 'string' }, out: { type: 'string' } } })
const APP = resolve(values.app)
const LAUNCHER = join(APP, 'Contents/MacOS/ScattaFrase')
const ROOT = mkdtempSync(join(tmpdir(), 'scattafrase-perf-'))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const now = () => performance.now()
const env = (dir, port) => ({ HOME: homedir(), PATH: '/usr/bin:/bin', SCATTAFRASE_DATA_DIR: dir, PORT: String(port), SCATTAFRASE_OPEN_LOG: join(ROOT, 'urls') })
const health = async (port) => {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })
    return r.status === 200
  } catch {
    return false
  }
}
const until = async (fn, ms = 90_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(40)
  }
  return false
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const lock = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, '.server.lock'), 'utf8'))
  } catch {
    return null
  }
}
const ps = (pid, field) => execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)]).toString().trim()
const cpuSeconds = (pid) => {
  const [m, s] = ps(pid, 'cputime').split(':')
  return Number(m) * 60 + Number(s.replace(',', '.'))
}
const du = (path) => Number(execFileSync('du', ['-sk', path]).toString().split(/\s/)[0]) * 1024
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const ms = (x) => `${Math.round(x)} ms`

const results = { cold: [], warm: [], lobby: [], shutdown: [], reopen: [] }
let idle
let port = 3900
for (let run = 0; run < 3; run += 1) {
  const dir = join(ROOT, `cold${run}`) // brand new data directory: first start on a clean profile
  const p = port++
  const t0 = now()
  const child = spawn(LAUNCHER, [], { env: env(dir, p), stdio: 'ignore' })
  await until(() => health(p))
  results.cold.push(now() - t0)
  const t1 = now()
  const created = await fetch(`http://127.0.0.1:${p}/api/games`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${p}` }, body: '{}' })
  results.lobby.push(results.cold[run] + (now() - t1))
  if (created.status !== 201) throw new Error(`lobby not created: ${created.status}`)
  // Second opening: another launcher on the same data directory while the first is running; it joins the running game.
  // The launcher's self test writes its report 1.5 s after the game is ready, which is subtracted.
  const report2 = join(ROOT, `second${run}.json`)
  const t2 = now()
  const second = spawn(LAUNCHER, [], { env: { ...env(dir, p + 50), SCATTAFRASE_OPEN_LOG: join(ROOT, 'urls2'), SCATTAFRASE_SELFTEST: report2 }, stdio: 'ignore' })
  const serverPid = lock(dir).pid
  await until(() => existsSync(report2), 20_000)
  results.reopen.push(now() - t2 - 1500)
  await until(() => !alive(second.pid), 20_000)
  if (run === 0) {
    await sleep(8000) // let the system settle, then sample memory and idle CPU
    const launcherRss = Number(ps(child.pid, 'rss')) * 1024
    const serverRss = Number(ps(serverPid, 'rss')) * 1024
    const supervisorPid = Number(ps(serverPid, 'ppid'))
    const supervisorRss = Number(ps(supervisorPid, 'rss')) * 1024
    const before = [cpuSeconds(child.pid), cpuSeconds(serverPid), cpuSeconds(supervisorPid)]
    await sleep(20_000)
    const after = [cpuSeconds(child.pid), cpuSeconds(serverPid), cpuSeconds(supervisorPid)]
    idle = { launcherRss, serverRss, supervisorRss, cpu: after.map((v, i) => ((v - before[i]) / 20) * 100), dataBytes: du(dir) }
  }
  const t3 = now()
  child.kill('SIGTERM')
  await until(() => !alive(child.pid) && !alive(serverPid), 40_000)
  results.shutdown.push(now() - t3)
}
for (let run = 0; run < 3; run += 1) {
  const dir = join(ROOT, 'cold0') // existing data: warm start
  const p = port++
  const t0 = now()
  const child = spawn(LAUNCHER, [], { env: env(dir, p), stdio: 'ignore' })
  await until(() => health(p))
  results.warm.push(now() - t0)
  const serverPid = lock(dir).pid
  child.kill('SIGTERM')
  await until(() => !alive(child.pid) && !alive(serverPid), 40_000)
}
// Perceived times, through a real browser: A process start → launcher window, B server ready, C launcher usable (self test),
// D game page on screen in the browser, E first lobby usable (the Host page's "create" button pressed, the lobby with its code shown).
const ui = { windowShown: [], ready: [], usable: [], page: [], lobby: [] }
const { chromium } = await import('@playwright/test')
for (let run = 0; run < 3; run += 1) {
  const dir = join(ROOT, `ui${run}`)
  const p = port++
  const report = join(ROOT, `ui${run}.json`)
  const t0 = now()
  const child = spawn(LAUNCHER, [], { env: { ...env(dir, p), SCATTAFRASE_SCRIPT: join(ROOT, 'stay.script') }, stdio: 'ignore' })
  writeFileSync(join(ROOT, 'stay.script'), 'wait:40\nquit\n')
  await until(() => health(p))
  ui.ready.push(now() - t0)
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 420, height: 900 } })).newPage()
  const tPage = now()
  await page.goto(`http://localhost:${p}/host`)
  await page.getByRole('button', { name: /CREA PARTITA|CREATE GAME/i }).waitFor()
  ui.page.push(now() - t0)
  await page.getByRole('button', { name: /CREA PARTITA|CREATE GAME/i }).click()
  await page.getByTestId('host-join-url').waitFor()
  ui.lobby.push(now() - t0)
  void tPage
  await browser.close()
  child.kill('SIGTERM')
  await until(() => !alive(child.pid), 40_000)
  // The self test report of a separate run gives the launcher's own marks (window shown, usable).
  const self = spawn(LAUNCHER, [], { env: { ...env(join(ROOT, `ui${run}s`), port++), SCATTAFRASE_SELFTEST: report }, stdio: 'ignore' })
  await new Promise((done) => self.on('exit', done))
  const marks = JSON.parse(readFileSync(report, 'utf8')).timingsMs
  ui.windowShown.push(marks.windowShown)
  ui.usable.push(marks.usable - 1500)
}

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`
const stat = (xs) => `${xs.map(ms).join(' / ')} (mediana ${ms(median(xs))})`
const sizes = ['dmg', 'zip'].map((ext) => {
  try {
    return `${ext.toUpperCase()}: ${mb(Number(execFileSync('stat', ['-f', '%z', join(resolve(APP, '..'), `scattafrase-${JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).version}-macos-arm64.${ext}`)]).toString()))}`
  } catch {
    return `${ext.toUpperCase()}: n.d.`
  }
})
const report = `# Prestazioni, ScattaFrase macOS arm64

Misurate sul Mac in prova (Apple M4, 10 core, 32 GB, macOS 27.2.1), loopback, dati sintetici, ambiente pulito (nessun Node.js nel PATH). Il Mac condiviso aveva altri carichi in esecuzione: i valori sono indicativi.
Metodo: cronometro dal lancio del binario del launcher fino a quando \`/api/health\` risponde 200 (avvio a freddo = cartella dati nuova, avvio a caldo = cartella dati esistente); tre ripetizioni ciascuno.

| Misura | Valore |
|---|---|
| Avvio a freddo fino alla readiness | ${stat(results.cold)} |
| Avvio a caldo fino alla readiness | ${stat(results.warm)} |
| Solo creazione HTTP della lobby (non rappresenta l'esperienza utente) | ${stat(results.lobby)} |
| Seconda apertura (secondo launcher sullo stesso gioco, fino a «gioco pronto») | ${stat(results.reopen)} |
| Arresto ordinato (SIGTERM al launcher, fino all'uscita di launcher e server) | ${stat(results.shutdown)} |
| RAM launcher (RSS, 10 s dopo la readiness) | ${mb(idle.launcherRss)} |
| RAM supervisore (Node.js) | ${mb(idle.supervisorRss)} |
| RAM server (Node.js) | ${mb(idle.serverRss)} |
| CPU a riposo (media su 20 s: launcher / server / supervisore) | ${idle.cpu.map((v) => `${v.toFixed(2)}%`).join(' / ')} |
| Dati dopo il primo avvio | ${mb(idle.dataBytes)} |
| Applicazione estratta | ${mb(du(APP))} |
| Runtime Node.js incorporato | ${mb(Number(execFileSync('stat', ['-f', '%z', join(APP, 'Contents/Resources/runtime/bin/node')]).toString()))} |
| Archivi | ${sizes.join('; ')} |
| A. Dal lancio del processo alla finestra del launcher | ${stat(ui.windowShown)} |
| B. Fino al server pronto (health) | ${stat(ui.ready)} |
| C. Fino al launcher utilizzabile (pulsanti attivi, QR) | ${stat(ui.usable)} |
| D. Fino alla pagina del Presentatore mostrata dal browser (Chromium) | ${stat(ui.page)} |
| E. Fino alla lobby realmente utilizzabile tramite interfaccia (premuto «Crea partita», codice e indirizzo visibili) | ${stat(ui.lobby)} |

Obiettivo di #74: prima lobby entro due minuti dal primo avvio su macchina pulita: ${median(ui.lobby) < 120_000 ? 'RAGGIUNTO' : 'NON RAGGIUNTO'} (mediana ${ms(median(ui.lobby))}, misurata tramite interfaccia e non con la sola creazione HTTP).
Le richieste di conferma di macOS (firewall per le connessioni in arrivo, Gatekeeper) non sono incluse perché il binario è lanciato da riga di comando: vedi LIMITAZIONI-NOTE.md.
`
writeFileSync(values.out, report)
console.log(report)
rmSync(ROOT, { recursive: true, force: true })
