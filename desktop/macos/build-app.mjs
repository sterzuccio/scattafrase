// Builds the experimental macOS (Apple Silicon) desktop package of ScattaFrase.
//
//   node desktop/macos/build-app.mjs --out <dir> [--work <dir>] [--no-dmg] [--label <text>]
//
// The version comes from package.json; artifacts are named scattafrase-<version>-macos-arm64.dmg / .zip.
// --label is for trial builds only: it is added to the file names and to the build description.
//
// Needs, on the BUILD machine only: Node.js 24 with npm 11, Xcode command line tools (swiftc, codesign,
// hdiutil, iconutil, sips, ditto). The finished application needs none of them.
//
// Steps: pack the committed HEAD with the official source packaging; install and build it exactly as the
// official installer does; download the pinned official Node.js runtime and verify its SHA-256; assemble
// ScattaFrase.app (launcher + embedded runtime + production server + minimal native modules); sign it ad hoc
// (no paid certificate); verify; produce DMG and ZIP; write checksums and the component manifest.
// Nothing is published, tagged or uploaded.
//
// Run it from a clean checkout of the commit to package (the official source package refuses a dirty tree). The
// legacy-import module is bundled only when it exists in the checkout.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const repo = resolve(import.meta.dirname, '..', '..')
const { values } = parseArgs({ options: { out: { type: 'string' }, work: { type: 'string' }, 'no-dmg': { type: 'boolean' }, label: { type: 'string' } } })
if (!values.out) throw new Error('--out <dir> is required (outside the repository).')
const out = resolve(values.out)
const work = resolve(values.work ?? join(out, '.work'))
if (out.startsWith(repo + '/') || work.startsWith(repo + '/')) throw new Error('Output and work folders must be outside the repository.')

const sh = (file, args, options = {}) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28, ...options })
const log = (line) => console.log(`> ${line}`)
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const du = (path) => Number(sh('du', ['-sk', path]).toString().split(/\s/)[0]) * 1024

const pins = JSON.parse(readFileSync(join(repo, 'desktop', 'runtime-pins.json'), 'utf8'))
const nodePin = pins.node.targets['darwin-arm64']
const commit = sh('git', ['-C', repo, 'rev-parse', 'HEAD']).toString().trim()
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
const VERSION = pkg.version
// Numeric build number for CFBundleVersion: major.minor.patch plus the pre-release number, e.g. 2.3.0-rc.1 -> 2.3.0.1
const BUILD_NUMBER = (() => {
  const match = /^(\d+\.\d+\.\d+)(?:-[A-Za-z]+\.(\d+))?/.exec(VERSION)
  return match ? (match[2] ? `${match[1]}.${match[2]}` : match[1]) : '1'
})()
const TRIAL = values.label ? values.label.replace(/[^A-Za-z0-9._-]/g, '-') : null
const NAME_STEM = `scattafrase-${VERSION}${TRIAL ? `-${TRIAL}` : ''}`
const PRERELEASE = VERSION.includes('-')
const APP = join(out, 'ScattaFrase.app')

// Only a folder this script created (marker file) or an empty/absent one may be wiped: --work is user supplied.
if (existsSync(work) && readdirSync(work).length > 0 && !existsSync(join(work, '.scattafrase-build-work'))) throw new Error(`--work ${work} is not empty and was not created by this script.`)
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
writeFileSync(join(work, '.scattafrase-build-work'), 'created by desktop/macos/build-app.mjs\n')
mkdirSync(out, { recursive: true })
rmSync(APP, { recursive: true, force: true })

// 1. Official source package of the committed HEAD, installed and built like the official installer does.
log('Pacchetto sorgente ufficiale (release:pack)')
sh('node', [join(repo, 'packaging', 'release.mjs'), 'pack', '--out', join(work, 'pack')], { cwd: repo })
const archive = join(work, 'pack', `scattafrase-${pkg.version}.tar.gz`)
mkdirSync(join(work, 'stage'))
sh('tar', ['xzf', archive, '-C', join(work, 'stage')])
const stage = join(work, 'stage', `scattafrase-${pkg.version}`)
log('Installazione e build di produzione (installatore ufficiale)')
sh('node', [join(stage, 'bootstrap', 'scripts', 'scattafrase.mjs'), 'install', '--data-dir', join(work, 'stage-data')], { cwd: stage })

// 2. Pinned official Node.js runtime.
const cache = join(work, 'node')
mkdirSync(cache)
const tarball = join(cache, basename(nodePin.url))
log(`Runtime Node.js ${pins.node.version} (${nodePin.url})`)
sh('curl', ['-sSfL', '-o', tarball, nodePin.url])
if (sha256(tarball) !== nodePin.sha256) throw new Error(`SHA-256 del runtime non corrisponde al pin: ${sha256(tarball)}`)
// Authenticity: the OpenPGP signature of the official checksum list, against the release keys of the Node.js project.
sh('node', [join(repo, 'desktop', 'verify-node-release.mjs'), '--version', pins.node.version, '--archive', tarball, '--json', join(work, 'node-provenance.json')])
const provenance = JSON.parse(readFileSync(join(work, 'node-provenance.json'), 'utf8'))
sh('tar', ['xzf', tarball, '-C', cache])
const nodeRoot = join(cache, basename(nodePin.url).replace(/\.tar\.gz$/, ''))

// 3. Bundle layout.
const contents = join(APP, 'Contents')
const resources = join(contents, 'Resources')
const appDir = join(resources, 'app')
mkdirSync(join(contents, 'MacOS'), { recursive: true })
mkdirSync(join(resources, 'runtime', 'bin'), { recursive: true })
mkdirSync(join(resources, 'licenses'), { recursive: true })
mkdirSync(appDir, { recursive: true })

for (const entry of ['.output', 'bootstrap', 'server', 'shared', 'database', 'examples', 'catalogs', 'package.json', 'RELEASE.json', 'LICENSE', 'NOTICE.md', 'CHANGELOG.md']) {
  cpSync(join(stage, entry), join(appDir, entry), { recursive: true })
}
// Private builds only: the module that imports data of the former project name is not part of the source package.
if (existsSync(join(repo, 'bootstrap/scripts/desktop-legacy.mjs'))) cpSync(join(repo, 'bootstrap/scripts/desktop-legacy.mjs'), join(appDir, 'bootstrap/scripts/desktop-legacy.mjs'))
mkdirSync(join(appDir, 'docs'))
for (const doc of ['INSTALL.md', 'OPERATIONS.md', 'USER_GUIDE.md', 'THIRD_PARTY_LICENSES.md', 'DEPENDENCIES.md']) if (existsSync(join(stage, 'docs', doc))) cpSync(join(stage, 'docs', doc), join(appDir, 'docs', doc))

// Native module: only the Apple Silicon binary, in both places that load it.
const keepArm = (dir) => {
  for (const file of readdirSync(dir)) if (file.endsWith('.node') && file !== 'darwin-arm64.node') rmSync(join(dir, file))
}
keepArm(join(appDir, '.output', 'server', 'node_modules', 'better-sqlite3', 'prebuilds'))
const minimal = join(appDir, 'node_modules')
mkdirSync(join(minimal, 'better-sqlite3', 'prebuilds'), { recursive: true })
for (const entry of ['lib', 'package.json', 'LICENSE']) cpSync(join(stage, 'node_modules', 'better-sqlite3', entry), join(minimal, 'better-sqlite3', entry), { recursive: true })
cpSync(join(stage, 'node_modules', 'better-sqlite3', 'prebuilds', 'darwin-arm64.node'), join(minimal, 'better-sqlite3', 'prebuilds', 'darwin-arm64.node'))
cpSync(join(stage, 'node_modules', 'zod'), join(minimal, 'zod'), { recursive: true })

cpSync(join(nodeRoot, 'bin', 'node'), join(resources, 'runtime', 'bin', 'node'))
chmodSync(join(resources, 'runtime', 'bin', 'node'), 0o755)
cpSync(join(nodeRoot, 'LICENSE'), join(resources, 'licenses', 'NODEJS-LICENSE'))
cpSync(join(stage, 'LICENSE'), join(resources, 'licenses', 'SCATTAFRASE-LICENSE'))
cpSync(join(stage, 'NOTICE.md'), join(resources, 'licenses', 'NOTICE.md'))
if (existsSync(join(stage, 'docs', 'THIRD_PARTY_LICENSES.md'))) cpSync(join(stage, 'docs', 'THIRD_PARTY_LICENSES.md'), join(resources, 'licenses', 'THIRD_PARTY_LICENSES.md'))

// 4. Launcher and icon.
log('Compilazione del launcher (arm64)')
sh('swiftc', ['-O', '-swift-version', '5', '-target', 'arm64-apple-macos14.0', ...['main', 'Support', 'Data', 'Strings'].map((name) => join(repo, `desktop/macos/Launcher/${name}.swift`)), '-o', join(contents, 'MacOS', 'ScattaFrase')])
const iconTool = join(work, 'make-icon')
sh('swiftc', ['-O', join(repo, 'desktop/macos/Icon/make-icon.swift'), '-o', iconTool])
const png = join(work, 'icon.png')
sh(iconTool, [png])
const iconset = join(work, 'AppIcon.iconset')
mkdirSync(iconset)
for (const [name, px] of [['icon_16x16', 16], ['icon_16x16@2x', 32], ['icon_32x32', 32], ['icon_32x32@2x', 64], ['icon_128x128', 128], ['icon_128x128@2x', 256], ['icon_256x256', 256], ['icon_256x256@2x', 512], ['icon_512x512', 512], ['icon_512x512@2x', 1024]]) {
  sh('sips', ['-z', String(px), String(px), png, '--out', join(iconset, `${name}.png`)])
}
sh('iconutil', ['-c', 'icns', iconset, '-o', join(resources, 'AppIcon.icns')])
writeFileSync(
  join(contents, 'Info.plist'),
  readFileSync(join(repo, 'desktop/macos/Info.plist.template'), 'utf8').replace(/@SHORT_VERSION@/g, VERSION).replace('@BUILD_VERSION@', BUILD_NUMBER)
)
writeFileSync(join(contents, 'PkgInfo'), 'APPL????')

// 5. Component inventory (names, versions, licences of everything embedded).
function packages(root) {
  const found = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const path = join(dir, entry.name)
      const manifest = join(path, 'package.json')
      if (existsSync(manifest)) {
        try {
          const info = JSON.parse(readFileSync(manifest, 'utf8'))
          if (info.name && info.version) found.set(`${info.name}@${info.version}`, { name: info.name, version: info.version, license: typeof info.license === 'string' ? info.license : (info.license?.type ?? 'see package'), origin: 'npm registry (package-lock.json, integrity checked by npm)' })
        } catch {
          /* not a package */
        }
      }
      if (entry.name === 'node_modules' || entry.name.startsWith('@') || existsSync(manifest)) walk(path)
    }
  }
  walk(root)
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}
const embedded = [...packages(join(appDir, '.output', 'server', 'node_modules')), ...packages(minimal)]
const unique = [...new Map(embedded.map((item) => [`${item.name}@${item.version}`, item])).values()].sort((a, b) => a.name.localeCompare(b.name))

// 6. Ad hoc signature (no certificate): the launcher and every Mach-O file, then the bundle.
log('Firma ad hoc e verifica')
const machO = sh('find', [APP, '-type', 'f', '(', '-name', '*.node', '-o', '-name', '*.dylib', ')']).toString().split('\n').filter(Boolean)
for (const file of machO) sh('codesign', ['--force', '--sign', '-', file])
sh('codesign', ['--force', '--sign', '-', join(contents, 'MacOS', 'ScattaFrase')])
// The runtime keeps the Node.js Foundation signature (Developer ID, hardened runtime, JIT entitlements): it is not re-signed.
sh('codesign', ['--force', '--sign', '-', '--preserve-metadata=identifier,entitlements', APP])
sh('codesign', ['--verify', '--strict', '--verbose=2', APP])

const meta = {
  product: 'ScattaFrase',
  label: `${PRERELEASE ? 'Pre-release sperimentale' : 'Versione sperimentale'} ${VERSION}${TRIAL ? ` (build di prova ${TRIAL})` : ''}: firma ad hoc, non notarizzata`,
  bundleIdentifier: 'io.scattafrase.desktop',
  embeddedServerVersion: pkg.version,
  sourceCommit: commit,
  architecture: 'arm64',
  minimumMacOS: '14.0',
  runtime: { name: 'Node.js', version: pins.node.version, signatureVerified: provenance.ok, signer: provenance.signer, signatureLimits: provenance.limits, source: nodePin.url, sha256Archive: nodePin.sha256, sha256Binary: sha256(join(resources, 'runtime', 'bin', 'node')) },
  signing: { type: 'ad hoc (no Developer ID)', notarized: false },
  components: unique
}
writeFileSync(join(resources, 'BUILD.json'), `${JSON.stringify(meta, null, 2)}\n`)
sh('codesign', ['--force', '--sign', '-', '--preserve-metadata=identifier,entitlements', APP])
sh('codesign', ['--verify', '--strict', '--verbose=2', APP])

// 7. Distribution formats.
const base = `${NAME_STEM}-macos-arm64`
const files = []
if (!values['no-dmg']) {
  log('DMG e ZIP')
  const dmgRoot = join(work, 'dmg')
  mkdirSync(dmgRoot)
  sh('ditto', [APP, join(dmgRoot, 'ScattaFrase.app')])
  symlinkSync('/Applications', join(dmgRoot, 'Applications'))
  const dmg = join(out, `${base}.dmg`)
  rmSync(dmg, { force: true })
  sh('hdiutil', ['create', '-volname', `ScattaFrase ${VERSION}`, '-srcfolder', dmgRoot, '-ov', '-format', 'UDZO', '-imagekey', 'zlib-level=9', dmg])
  files.push(dmg)
  const zip = join(out, `${base}.zip`)
  rmSync(zip, { force: true })
  sh('ditto', ['-c', '-k', '--keepParent', '--sequesterRsrc', APP, zip])
  files.push(zip)
  writeFileSync(join(out, 'SHA256SUMS'), files.map((file) => `${sha256(file)}  ${basename(file)}\n`).join(''))
}
const manifest = { ...meta, appSizeBytes: du(APP), runtimeSizeBytes: statSync(join(resources, 'runtime', 'bin', 'node')).size, artifacts: files.map((file) => ({ name: basename(file), bytes: statSync(file).size, sha256: sha256(file) })) }
writeFileSync(join(out, 'PACKAGE_MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(JSON.stringify({ app: APP, appSizeBytes: manifest.appSizeBytes, artifacts: manifest.artifacts }, null, 2))
