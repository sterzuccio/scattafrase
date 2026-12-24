// Builds the experimental PORTABLE desktop packages of ScattaFrase for Linux x64 and Windows x64.
//
//   node desktop/portable/build-portable.mjs --out <dir> [--work <dir>] --target linux-x64 [--target win32-x64]
//                                            [--launcher-exe <ScattaFrase.exe>] [--label <trial name>]
//
// Runs on macOS or Linux with Node.js 24 and npm 11 (the Windows launcher is compiled separately by
// desktop/windows/build-launcher.mjs). The version comes from package.json: artifacts are named
// scattafrase-<version>-linux-x64.tar.gz and scattafrase-<version>-windows-x64.zip; --label is for trial builds only. Steps, shared by both targets:
//  1. official source package of the committed HEAD (release:pack), installed and built like the official installer
//     does (the server and client JavaScript is the same on every platform);
//  2. per target: the pinned official Node.js runtime, SHA-256 checked against desktop/runtime-pins.json and its
//     OpenPGP-signed checksum list verified (desktop/verify-node-release.mjs);
//  3. layout: runtime/, app/ (server, minimal native module for the target only), launcher, licences, BUILD.json;
//  4. archive: tar.gz with Unix permissions (Linux), ZIP (Windows); SHA256SUMS and a manifest.
// Nothing is published, tagged or uploaded.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const repo = resolve(import.meta.dirname, '..', '..')
const { values } = parseArgs({ options: { out: { type: 'string' }, work: { type: 'string' }, target: { type: 'string', multiple: true }, 'launcher-exe': { type: 'string' }, label: { type: 'string' } } })
if (!values.out) throw new Error('--out <dir> is required (outside the repository).')
const targets = values.target ?? []
if (!targets.length || targets.some((target) => !['linux-x64', 'win32-x64'].includes(target))) throw new Error('--target linux-x64 and/or win32-x64')
if (targets.includes('win32-x64') && !values['launcher-exe']) throw new Error('--launcher-exe <ScattaFrase.exe> is required for win32-x64')
const out = resolve(values.out)
const work = resolve(values.work ?? join(out, '.work'))
if (out.startsWith(repo + '/') || work.startsWith(repo + '/')) throw new Error('Output and work folders must be outside the repository.')
const TRIAL = values.label ? values.label.replace(/[^A-Za-z0-9._-]/g, '-') : null

const sh = (file, args, options = {}) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28, ...options })
const log = (line) => console.log(`> ${line}`)
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const du = (path) => Number(sh('du', ['-sk', path]).toString().split(/\s/)[0]) * 1024

const pins = JSON.parse(readFileSync(join(repo, 'desktop', 'runtime-pins.json'), 'utf8'))
const commit = sh('git', ['-C', repo, 'rev-parse', 'HEAD']).toString().trim()
const tree = sh('git', ['-C', repo, 'rev-parse', 'HEAD^{tree}']).toString().trim()
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
const LABEL = `${pkg.version}${TRIAL ? `-${TRIAL}` : ''}`
const PRERELEASE = pkg.version.includes('-')
const KIND = `${PRERELEASE ? 'pre-release sperimentale' : 'versione sperimentale'}`

if (existsSync(work) && readdirSync(work).length > 0 && !existsSync(join(work, '.scattafrase-build-work'))) throw new Error(`--work ${work} is not empty and was not created by this script.`)
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
writeFileSync(join(work, '.scattafrase-build-work'), 'created by desktop/portable/build-portable.mjs\n')
mkdirSync(out, { recursive: true })

// 1. Official source package, installed and built once.
log('Pacchetto sorgente ufficiale (release:pack)')
sh('node', [join(repo, 'packaging', 'release.mjs'), 'pack', '--out', join(work, 'pack')], { cwd: repo })
mkdirSync(join(work, 'stage'))
sh('tar', ['xzf', join(work, 'pack', `scattafrase-${pkg.version}.tar.gz`), '-C', join(work, 'stage')])
const stage = join(work, 'stage', `scattafrase-${pkg.version}`)
log('Installazione e build di produzione (installatore ufficiale)')
sh('node', [join(stage, 'bootstrap', 'scripts', 'scattafrase.mjs'), 'install', '--data-dir', join(work, 'stage-data')], { cwd: stage })
const prebuilds = readdirSync(join(stage, 'node_modules', 'better-sqlite3', 'prebuilds'))

// Inventory of the npm packages embedded with the server (names, versions, licences).
function packages(root) {
  const found = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(dir, entry.name)
      const manifest = join(path, 'package.json')
      if (existsSync(manifest)) {
        try {
          const info = JSON.parse(readFileSync(manifest, 'utf8'))
          if (info.name && info.version) found.set(`${info.name}@${info.version}`, { name: info.name, version: info.version, license: typeof info.license === 'string' ? info.license : (info.license?.type ?? 'see package') })
        } catch {
          /* not a package */
        }
      }
      if (entry.name === 'node_modules' || entry.name.startsWith('@') || existsSync(manifest)) walk(path)
    }
  }
  walk(root)
  return [...found.values()]
}

const README = {
  'linux-x64': `ScattaFrase ${LABEL} per Linux x64 — ${KIND}, non firmata (solo checksum).

IT  Apri "ScattaFrase" (o "ScattaFrase.desktop") con un doppio clic. Il pannello di controllo si apre nel browser.
    La prima volta il file manager può chiedere di consentire l'avvio ("Consenti l'avvio"/"Esegui").
    I dati restano in ~/.local/share/scattafrase-desktop (fuori da questa cartella). Serve glibc 2.28+.
EN  Double-click "ScattaFrase" (or "ScattaFrase.desktop"). The control panel opens in your browser.
FR  Double-cliquez sur « ScattaFrase ». Le panneau de contrôle s'ouvre dans le navigateur.
ES  Haz doble clic en «ScattaFrase». El panel de control se abre en el navegador.
DE  Doppelklick auf „ScattaFrase“. Das Bedienfeld öffnet sich im Browser.
`,
  'win32-x64': `ScattaFrase ${LABEL} per Windows x64 — ${KIND}, non firmata digitalmente.

IT  1. Estrai TUTTO l'archivio (tasto destro > Estrai tutto). Non avviare il programma dall'interno dello ZIP.
    2. Apri ScattaFrase.exe. Windows può mostrare "PC protetto da Windows": Ulteriori informazioni > Esegui comunque.
    3. Il pannello di controllo si apre nel browser. I dati restano in %LOCALAPPDATA%\\ScattaFrase Desktop.
EN  Extract the whole archive, then open ScattaFrase.exe. The control panel opens in your browser.
FR  Extrayez toute l'archive, puis ouvrez ScattaFrase.exe. Le panneau s'ouvre dans le navigateur.
ES  Extrae todo el archivo y abre ScattaFrase.exe. El panel se abre en el navegador.
DE  Das ganze Archiv entpacken, dann ScattaFrase.exe öffnen. Das Bedienfeld öffnet sich im Browser.
`
}

const results = []
for (const target of targets) {
  const pin = pins.node.targets[target]
  if (!pin) throw new Error(`No runtime pin for ${target}`)
  const nodeTarget = target === 'win32-x64' ? 'win32-x64' : 'linux-x64'
  if (!prebuilds.includes(`${nodeTarget}.node`)) throw new Error(`better-sqlite3 has no prebuilt binary ${nodeTarget}.node (found: ${prebuilds.join(', ')})`)
  const cache = join(work, `node-${target}`)
  mkdirSync(cache)
  const archive = join(cache, basename(pin.url))
  log(`Runtime Node.js ${pins.node.version} ${target}`)
  sh('curl', ['-sSfL', '-o', archive, pin.url])
  if (sha256(archive) !== pin.sha256) throw new Error(`SHA-256 del runtime ${target} non corrisponde al pin: ${sha256(archive)}`)
  const provenanceFile = join(work, `node-provenance-${target}.json`)
  sh('node', [join(repo, 'desktop', 'verify-node-release.mjs'), '--version', pins.node.version, '--archive', archive, '--json', provenanceFile])
  const provenance = JSON.parse(readFileSync(provenanceFile, 'utf8'))
  if (target === 'win32-x64') sh('unzip', ['-q', archive, '-d', cache])
  else sh('tar', ['xzf', archive, '-C', cache])
  const nodeRoot = join(cache, basename(pin.url).replace(/\.(tar\.gz|zip)$/, ''))

  const folderName = target === 'win32-x64' ? 'ScattaFrase' : `scattafrase-${LABEL}-linux-x64`
  const root = join(work, `pkg-${target}`, folderName)
  const appDir = join(root, 'app')
  mkdirSync(appDir, { recursive: true })
  for (const entry of ['.output', 'bootstrap', 'server', 'shared', 'database', 'examples', 'catalogs', 'package.json', 'RELEASE.json', 'LICENSE', 'NOTICE.md', 'CHANGELOG.md']) cpSync(join(stage, entry), join(appDir, entry), { recursive: true })
  // Private builds only (not in the source package): imports data of the former project name.
  if (existsSync(join(repo, 'bootstrap/scripts/desktop-legacy.mjs'))) cpSync(join(repo, 'bootstrap/scripts/desktop-legacy.mjs'), join(appDir, 'bootstrap/scripts/desktop-legacy.mjs'))
  mkdirSync(join(appDir, 'docs'))
  for (const doc of ['INSTALL.md', 'OPERATIONS.md', 'USER_GUIDE.md', 'THIRD_PARTY_LICENSES.md', 'DEPENDENCIES.md']) if (existsSync(join(stage, 'docs', doc))) cpSync(join(stage, 'docs', doc), join(appDir, 'docs', doc))
  // Native module: only the target's binary, in both places that load it.
  const keepOnly = (dir) => {
    for (const file of readdirSync(dir)) if (file.endsWith('.node') && file !== `${nodeTarget}.node`) rmSync(join(dir, file))
  }
  keepOnly(join(appDir, '.output', 'server', 'node_modules', 'better-sqlite3', 'prebuilds'))
  const minimal = join(appDir, 'node_modules')
  mkdirSync(join(minimal, 'better-sqlite3', 'prebuilds'), { recursive: true })
  for (const entry of ['lib', 'package.json', 'LICENSE']) cpSync(join(stage, 'node_modules', 'better-sqlite3', entry), join(minimal, 'better-sqlite3', entry), { recursive: true })
  cpSync(join(stage, 'node_modules', 'better-sqlite3', 'prebuilds', `${nodeTarget}.node`), join(minimal, 'better-sqlite3', 'prebuilds', `${nodeTarget}.node`))
  cpSync(join(stage, 'node_modules', 'zod'), join(minimal, 'zod'), { recursive: true })
  // No other platform's native binary anywhere in the package.
  const strays = sh('find', [appDir, '-name', '*.node', '!', '-name', `${nodeTarget}.node`]).toString().trim()
  if (strays) throw new Error(`Foreign native binaries left: ${strays}`)

  mkdirSync(join(root, 'licenses'))
  cpSync(join(nodeRoot, 'LICENSE'), join(root, 'licenses', 'NODEJS-LICENSE'))
  cpSync(join(stage, 'LICENSE'), join(root, 'licenses', 'SCATTAFRASE-LICENSE'))
  cpSync(join(stage, 'NOTICE.md'), join(root, 'licenses', 'NOTICE.md'))
  if (existsSync(join(stage, 'docs', 'THIRD_PARTY_LICENSES.md'))) cpSync(join(stage, 'docs', 'THIRD_PARTY_LICENSES.md'), join(root, 'licenses', 'THIRD_PARTY_LICENSES.md'))
  writeFileSync(join(root, target === 'win32-x64' ? 'LEGGIMI.txt' : 'LEGGIMI.txt'), target === 'win32-x64' ? README[target].replace(/\n/g, '\r\n') : README[target])

  let runtimeBinary
  if (target === 'win32-x64') {
    mkdirSync(join(root, 'runtime'))
    runtimeBinary = join(root, 'runtime', 'node.exe')
    cpSync(join(nodeRoot, 'node.exe'), runtimeBinary)
    cpSync(resolve(values['launcher-exe']), join(root, 'ScattaFrase.exe'))
  } else {
    mkdirSync(join(root, 'runtime', 'bin'), { recursive: true })
    runtimeBinary = join(root, 'runtime', 'bin', 'node')
    cpSync(join(nodeRoot, 'bin', 'node'), runtimeBinary)
    chmodSync(runtimeBinary, 0o755)
    cpSync(join(repo, 'desktop', 'linux', 'ScattaFrase'), join(root, 'ScattaFrase'))
    cpSync(join(repo, 'desktop', 'linux', 'ScattaFrase.desktop'), join(root, 'ScattaFrase.desktop'))
    chmodSync(join(root, 'ScattaFrase'), 0o755)
    chmodSync(join(root, 'ScattaFrase.desktop'), 0o755)
    // Icon for the optional menu entry (same drawing as the macOS app): the committed 256 px PNG; on macOS it can be regenerated.
    cpSync(join(repo, 'desktop', 'assets', 'scattafrase-256.png'), join(root, 'scattafrase.png'))
  }
  // Deterministic modes: directories 755, files 644, executables 755.
  sh('find', [root, '-type', 'd', '-exec', 'chmod', '755', '{}', '+'])
  sh('find', [root, '-type', 'f', '-exec', 'chmod', '644', '{}', '+'])
  for (const exec of target === 'win32-x64' ? [] : [runtimeBinary, join(root, 'ScattaFrase'), join(root, 'ScattaFrase.desktop')]) chmodSync(exec, 0o755)

  const meta = {
    product: 'ScattaFrase',
    label: `${PRERELEASE ? 'Pre-release sperimentale' : 'Versione sperimentale'} ${LABEL}${target === 'win32-x64' ? ' (launcher non firmato Authenticode)' : ' (nessuna firma, solo checksum)'}`,
    target,
    architecture: 'x64',
    embeddedServerVersion: pkg.version,
    sourceCommit: commit,
    sourceTree: tree,
    builtOn: `${process.platform}-${process.arch} (Node.js ${process.versions.node})`,
    runtime: { name: 'Node.js', version: pins.node.version, source: pin.url, sha256Archive: pin.sha256, sha256Binary: sha256(runtimeBinary), signatureVerified: provenance.ok, signer: provenance.signer, signatureLimits: provenance.limits },
    nativeModule: { name: 'better-sqlite3', binary: `${nodeTarget}.node`, sha256: sha256(join(minimal, 'better-sqlite3', 'prebuilds', `${nodeTarget}.node`)) },
    launcher: target === 'win32-x64' ? { file: 'ScattaFrase.exe', sha256: sha256(join(root, 'ScattaFrase.exe')) } : { file: 'ScattaFrase', kind: 'POSIX shell script', sha256: sha256(join(root, 'ScattaFrase')) },
    signing: target === 'win32-x64' ? { type: 'none (no Authenticode certificate)', smartScreen: 'unknown publisher warning expected' } : { type: 'none (checksums only)' },
    components: [...new Map([...packages(join(appDir, '.output', 'server', 'node_modules')), ...packages(minimal)].map((item) => [`${item.name}@${item.version}`, item])).values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  writeFileSync(join(root, 'BUILD.json'), `${JSON.stringify(meta, null, 2)}\n`)

  const base = target === 'win32-x64' ? `scattafrase-${LABEL}-windows-x64` : `scattafrase-${LABEL}-linux-x64`
  const dest = join(out, target === 'win32-x64' ? 'windows' : 'linux')
  mkdirSync(dest, { recursive: true })
  let artifact
  if (target === 'win32-x64') {
    artifact = join(dest, `${base}.zip`)
    rmSync(artifact, { force: true })
    sh('zip', ['-X', '-q', '-r', '-9', artifact, folderName], { cwd: join(work, `pkg-${target}`) })
    cpSync(join(root, 'ScattaFrase.exe'), join(dest, 'ScattaFrase.exe'))
  } else {
    artifact = join(dest, `${base}.tar.gz`)
    rmSync(artifact, { force: true })
    const bsdtar = /bsdtar/.test(sh('tar', ['--version']).toString())
    // GNU tar: --owner/--group; bsdtar (macOS): --uid/--uname and no AppleDouble/xattr entries.
    const flavour = bsdtar ? ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root', '--no-mac-metadata', '--no-xattrs'] : ['--owner=0', '--group=0', '--numeric-owner', '--sort=name']
    sh('tar', ['-czf', artifact, ...flavour, '-C', join(work, `pkg-${target}`), folderName], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  }
  const files = target === 'win32-x64' ? [artifact, join(dest, 'ScattaFrase.exe')] : [artifact]
  writeFileSync(join(dest, 'SHA256SUMS'), files.map((file) => `${sha256(file)}  ${basename(file)}\n`).join(''))
  const manifest = { ...meta, installedSizeBytes: du(root), runtimeSizeBytes: statSync(runtimeBinary).size, artifacts: files.map((file) => ({ name: basename(file), bytes: statSync(file).size, sha256: sha256(file) })) }
  writeFileSync(join(dest, 'PACKAGE_MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  results.push({ target, root, installedSizeBytes: manifest.installedSizeBytes, artifacts: manifest.artifacts })
}
console.log(JSON.stringify(results, null, 2))
