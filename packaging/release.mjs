// ScattaFrase source release package.
//
//   npm run release:pack   [-- --commit <rev>] [--out <dir>]
//   npm run release:verify -- <dist/scattafrase-<version>.tar.gz>
//
// pack: tracked files of a clean commit (git archive), only those selected by
// packaging/release-manifest.json, re-emitted deterministically with
// RELEASE.json, safety scan (fail closed), SHA256SUMS, then verified again.
// Never creates tags or GitHub releases.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildReleaseArchive, checksumLine, parseGitArchiveTar, parseReleaseManifest, releaseArchiveName, selectReleasePaths, shipPackageJson, verifyReleaseArchive } from './release-lib.ts'

const repoRoot = resolve(import.meta.dirname, '..')

function git(repo, args, options = {}) {
  return execFileSync('git', ['-C', repo, '--literal-pathspecs', ...args], { maxBuffer: 1024 * 1024 * 1024, ...options })
}

function pack(argv) {
  const { values } = parseArgs({ args: argv, options: { commit: { type: 'string', default: 'HEAD' }, out: { type: 'string' }, repo: { type: 'string' } } })
  const repo = resolve(values.repo ?? repoRoot)
  const out = resolve(values.out ?? join(repo, 'dist'))
  const dirty = git(repo, ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()
  if (dirty) throw new Error(`Uncommitted changes to tracked files: commit them first (the package is built from a clean commit).\n${dirty}`)
  const commit = git(repo, ['rev-parse', '--verify', `${values.commit}^{commit}`], { encoding: 'utf8' }).trim()
  const sourceDateSeconds = Number(git(repo, ['show', '-s', '--format=%ct', commit], { encoding: 'utf8' }).trim())
  const manifest = parseReleaseManifest(JSON.parse(git(repo, ['show', `${commit}:packaging/release-manifest.json`], { encoding: 'utf8' })))
  const tracked = git(repo, ['ls-tree', '-r', '-z', '--name-only', commit], { encoding: 'utf8' }).split('\0').filter(Boolean)
  const selected = selectReleasePaths(tracked, manifest)
  const files = parseGitArchiveTar(git(repo, ['archive', '--format=tar', commit, '--', ...selected]))
  const packed = files.map((file) => file.path).sort()
  if (packed.length !== selected.length || packed.some((path, index) => path !== selected[index])) throw new Error('git archive did not return exactly the selected files.')
  const packageJson = files.find((file) => file.path === 'package.json')
  const appVersion = JSON.parse(packageJson.content.toString('utf8')).version
  // The archive ships a package.json without the scripts that point at files or tools the archive does not contain.
  const lockFile = files.find((file) => file.path === 'package-lock.json')
  if (!lockFile) throw new Error('package-lock.json is not tracked in the commit: it is needed to decide which scripts the package can ship.')
  const shippedPackage = shipPackageJson(packageJson.content, new Set(packed), JSON.parse(lockFile.content.toString('utf8')))
  packageJson.content = shippedPackage.content
  const { archive, info } = buildReleaseArchive({ files, appVersion, commit, sourceDateSeconds })
  const name = releaseArchiveName(appVersion)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, name), archive)
  writeFileSync(join(out, 'SHA256SUMS'), checksumLine(archive, name))
  verifyReleaseArchive(readFileSync(join(out, name)), { name, sums: readFileSync(join(out, 'SHA256SUMS'), 'utf8'), manifest })
  console.log(`Release package: ${join(out, name)}`)
  if (shippedPackage.dropped.length > 0) console.log(`  package.json del pacchetto: script non spediti rimossi: ${shippedPackage.dropped.map((item) => item.name).join(', ')}`)
  console.log(`  versione ${appVersion}, commit ${commit}, ${info.files.length} file, ${archive.length} byte`)
  console.log(`  ${checksumLine(archive, name).trim()}`)
  console.log('  Scansione di sicurezza e verifica: OK. Nessun tag né GitHub Release creati.')
}

function verify(argv) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { sums: { type: 'string' } } })
  if (!positionals[0]) throw new Error('Indicare il file .tar.gz da verificare.')
  const archivePath = resolve(positionals[0])
  const sumsPath = resolve(values.sums ?? join(dirname(archivePath), 'SHA256SUMS'))
  if (!existsSync(sumsPath)) throw new Error(`SHA256SUMS non trovato: ${sumsPath}`)
  const manifest = parseReleaseManifest(JSON.parse(readFileSync(join(repoRoot, 'packaging', 'release-manifest.json'), 'utf8')))
  const info = verifyReleaseArchive(readFileSync(archivePath), { name: basename(archivePath), sums: readFileSync(sumsPath, 'utf8'), manifest })
  console.log(`OK ${basename(archivePath)}: versione ${info.appVersion}, commit ${info.commit}, ${info.files.length} file verificati, scansione di sicurezza superata.`)
}

const [command, ...rest] = process.argv.slice(2)
try {
  if (command === 'pack') pack(rest)
  else if (command === 'verify') verify(rest)
  else {
    console.error('Uso: node packaging/release.mjs <pack|verify> [opzioni]')
    process.exitCode = 2
  }
} catch (error) {
  console.error(`ERRORE ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
