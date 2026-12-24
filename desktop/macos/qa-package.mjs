// Checks the FINISHED archives, not the build folder: checksums, DMG layout, an app copied out of the mounted DMG, an app
// extracted from the ZIP, file-by-file equality with the built app, signature, content audit (nothing private or development-only),
// and a clean start of each extracted copy.
//
//   node desktop/macos/qa-package.mjs --dir <build output dir with the DMG, ZIP and SHA256SUMS> --out <dir> [--keep <dir>]
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { dir: { type: 'string' }, out: { type: 'string' }, keep: { type: 'string' } } })
const DIR = resolve(values.dir)
const OUT = resolve(values.out)
mkdirSync(OUT, { recursive: true })
const ROOT = values.keep ? resolve(values.keep) : mkdtempSync(join(tmpdir(), 'scattafrase-pkg-'))
mkdirSync(ROOT, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const sh = (file, args) => execFileSync(file, args, { maxBuffer: 1 << 28 }).toString()
// grep without a shell: exit 1 means no match; anything else is an error. At most five files are reported.
const grepFiles = (args) => {
  const result = spawnSync('grep', args, { maxBuffer: 1 << 28, encoding: 'utf8' })
  if (result.status !== 0 && result.status !== 1) throw new Error(`grep failed (${result.status}): ${result.stderr}`)
  return result.stdout.split('\n').filter(Boolean).slice(0, 5)
}
const rows = []
const record = (id, scenario, ok, detail = '') => {
  rows.push({ id, scenario, result: ok ? 'PASS' : 'FAIL', detail: String(detail).replace(/[\n,"]+/g, ' ; ') })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${scenario}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`)
}
const names = readdirSync(DIR)
const dmg = join(DIR, names.find((n) => n.endsWith('.dmg')))
const zip = join(DIR, names.find((n) => n.endsWith('.zip')))
const builtApp = join(DIR, 'ScattaFrase.app')
// Regular files only (as find -type f), sorted by relative path, each with its SHA-256: no shell involved.
const fileList = (app) => readdirSync(app, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(app, join(entry.parentPath, entry.name)))
  .sort()
  .map((path) => `${sha(join(app, path))}  ./${path}`)
  .join('\n')
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

// 1. checksums
const sums = readFileSync(join(DIR, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean).map((l) => l.split(/\s+/))
record('P01', 'SHA256SUMS di DMG e ZIP', sums.length === 2 && sums.every(([digest, name]) => sha(join(DIR, name)) === digest), sums.map(([d, n]) => `${n} ${d.slice(0, 12)}…`).join('; '))

// 2. DMG: mount read only, list, copy the app out, detach
const mount = join(ROOT, 'mount')
mkdirSync(mount, { recursive: true })
sh('hdiutil', ['attach', '-nobrowse', '-readonly', '-noverify', '-mountpoint', mount, dmg])
let dmgApp
try {
  const top = readdirSync(mount).sort()
  record('P02', 'contenuto del DMG montato: app + collegamento ad Applicazioni', top.includes('ScattaFrase.app') && top.includes('Applications'), top.join(', '))
  dmgApp = join(ROOT, 'copia-da-dmg', 'ScattaFrase.app')
  mkdirSync(join(ROOT, 'copia-da-dmg'), { recursive: true })
  sh('ditto', [join(mount, 'ScattaFrase.app'), dmgApp])
} finally {
  sh('hdiutil', ['detach', mount, '-force'])
}

// 3. ZIP: extract separately
const zipDir = join(ROOT, 'copia-da-zip')
mkdirSync(zipDir, { recursive: true })
sh('ditto', ['-x', '-k', zip, zipDir])
const zipApp = join(zipDir, 'ScattaFrase.app')

// 4. file-by-file equality and signatures
const reference = fileList(builtApp)
record('P03', 'app estratta dal DMG identica file per file all\'app costruita', fileList(dmgApp) === reference, `${reference.split('\n').filter(Boolean).length} file`)
record('P04', 'app estratta dallo ZIP identica file per file all\'app costruita', fileList(zipApp) === reference, '')
for (const [id, app, label] of [['P05', dmgApp, 'DMG'], ['P06', zipApp, 'ZIP']]) {
  let ok = true, detail = ''
  try {
    sh('codesign', ['--verify', '--deep', '--strict', app])
    detail = `codesign OK; ${sh('lipo', ['-archs', join(app, 'Contents/MacOS/ScattaFrase')]).trim()}`
  } catch (error) {
    ok = false
    detail = String(error.message).slice(0, 120)
  }
  record(id, `firma e architettura della copia da ${label}`, ok, detail)
}

// 5. content audit
const audit = (app) => {
  const problems = []
  const all = sh('find', [app, '-not', '-type', 'd']).split('\n').filter(Boolean)
  const forbidden = [/\/\.git(\/|$)/, /\.env($|\.)/, /\/[a-z]+-memory\//, /\/Resources\/app\/(?!(?:NOTICE|CHANGELOG)\.md$)[A-Z_]+\.md$/, /\/Resources\/app\/(tests?|development|export|[a-z]+-memory|docs\/development-log)\//, /\/(playwright|@playwright)(-core)?\//, /\/\.DS_Store$/, /\.sqlite(-wal|-shm)?$/, /\/config\.env$/, /\.log$/, /\.swift$/, /\/node_modules\/(vitest|typescript|@playwright|vue-tsc)\//]
  for (const file of all) for (const pattern of forbidden) if (pattern.test(file)) problems.push(file.replace(app, '').slice(0, 80))
  const home = homedir()
  const personal = grepFiles(['-rIl', '--exclude=*.node', '-F', '-e', home, app])
  if (personal.length) problems.push(`percorsi personali in: ${personal.map((f) => f.replace(app, '')).join(', ')}`)
  const secrets = grepFiles(['-rIlE', '--exclude=*.node', '-e', '(NUXT_SESSION_SECRET=[A-Za-z0-9_-]{20,}|BEGIN (RSA |EC )?PRIVATE KEY)', app])
  if (secrets.length) problems.push(`possibili segreti in: ${secrets.join(', ')}`)
  return problems
}
const problems = audit(dmgApp)
record('P07', 'verifica del contenuto: nessun dato personale, segreto, database, log, test, istruzioni agentiche o strumenti di sviluppo', problems.length === 0, problems.join(' | ') || `${sh('find', [dmgApp, '-not', '-type', 'd']).split('\n').filter(Boolean).length} file controllati`)
const meta = JSON.parse(readFileSync(join(dmgApp, 'Contents/Resources/BUILD.json'), 'utf8'))
record('P08', 'BUILD.json: identificata come build sperimentale, firma ad hoc, non notarizzata, runtime con firma OpenPGP verificata', meta.label.includes('sperimentale') && meta.signing.notarized === false && meta.runtime.signatureVerified === true && meta.runtime.version === '24.21.0', `${meta.label}; ${meta.runtime.signer?.owner}`)

// 6. clean start of each extracted copy (no Node in PATH, new data folder, loopback)
let port = 4600
for (const [id, app, label] of [['P09', dmgApp, 'DMG'], ['P10', zipApp, 'ZIP']]) {
  const dir = join(ROOT, `dati-${label}`)
  const p = port++
  const report = join(ROOT, `report-${label}.json`)
  const child = spawn(join(app, 'Contents/MacOS/ScattaFrase'), [], { cwd: '/', env: { HOME: homedir(), PATH: '/usr/bin:/bin', SCATTAFRASE_DATA_DIR: dir, PORT: String(p), SCATTAFRASE_SELFTEST: report, SCATTAFRASE_OPEN_LOG: join(ROOT, `urls-${label}`) }, stdio: 'ignore' })
  await new Promise((done) => child.on('exit', done))
  const r = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : {}
  const server = existsSync(join(dir, '.server.lock'))
  record(id, `avvio pulito della copia estratta da ${label}: launcher pronto, QR valido, uscita senza residui`, r.status?.length > 0 && r.failed === false && r.qrDecoded === r.joinURL && !server, `${r.status}; QR ${r.qrDecoded ? 'ok' : 'assente'}; lock residuo ${server}`)
}
writeFileSync(join(OUT, 'PACKAGE_QA.csv'), `id,scenario,result,detail\n${rows.map((r) => [r.id, r.scenario, r.result, r.detail].map((c) => `"${String(c).replaceAll('"', "'")}"`).join(',')).join('\n')}\n`)
console.log(JSON.stringify({ dmgCopy: dmgApp, zipCopy: zipApp }))
if (!values.keep) rmSync(ROOT, { recursive: true, force: true })
process.exit(rows.every((r) => r.result === 'PASS') ? 0 : 1)
