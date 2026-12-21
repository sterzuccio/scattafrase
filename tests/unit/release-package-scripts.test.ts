import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { analyzeShippedScripts, buildReleaseArchive, checksumLine, devOnlyBinaries, parseReleaseManifest, releaseArchiveName, selectReleasePaths, shipPackageJson, verifyReleaseArchive } from '../../packaging/release-lib.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))
const read = (path: string) => readFileSync(`${root}${path}`, 'utf8')
const manifest = parseReleaseManifest(JSON.parse(read('packaging/release-manifest.json')))
const lock = JSON.parse(read('package-lock.json'))
const tracked = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const shipped = new Set(selectReleasePaths(tracked, manifest))
const pkgBuffer = Buffer.from(read('package.json'))

describe('package.json of the release archive', () => {
  const result = shipPackageJson(pkgBuffer, shipped, lock)
  const shippedPkg = JSON.parse(result.content.toString('utf8'))
  const source = JSON.parse(read('package.json'))

  it('drops exactly the scripts that cannot work in the shipped tree, computed from the manifest', () => {
    const dropped = result.dropped.map((item) => item.name)
    for (const name of ['content:validate', 'content:stats', 'content:bundle', 'setup', 'test:gate', 'release:pack', 'sbom', 'test', 'test:e2e', 'typecheck']) expect(dropped).toContain(name)
    for (const name of ['postinstall', 'build', 'start', 'verify', 'db:migrate', 'backup', 'restore', 'check']) expect(Object.keys(shippedPkg.scripts)).toContain(name)
  })

  it('references no file that is not in the archive (build output excepted)', () => {
    for (const [name, command] of Object.entries<string>(shippedPkg.scripts)) {
      for (const token of command.split(/\s+/).filter((part) => /\.(mjs|cjs|js|ts)$/.test(part) && !part.startsWith('-'))) {
        expect(token.startsWith('.output/') || shipped.has(token), `${name}: ${token}`).toBe(true)
      }
    }
    expect(analyzeShippedScripts(shippedPkg, shipped, lock).dropped).toEqual([])
  })

  it('leaves everything except scripts untouched, so the lockfile root and npm ci stay valid', () => {
    const { scripts: _a, ...rest } = shippedPkg
    const { scripts: _b, ...sourceRest } = source
    expect(rest).toEqual(sourceRest)
    expect(shippedPkg.scripts.postinstall).toBe(source.scripts.postinstall)
  })

  it('the repository package.json keeps every script', () => {
    expect(source.scripts['content:bundle']).toBeDefined()
    expect(source.scripts['release:pack']).toBeDefined()
  })

  it('finds devDependency-only executables from the lockfile', () => {
    const bins = devOnlyBinaries(lock)
    expect(bins.has('vitest')).toBe(true)
    expect(bins.has('nuxt')).toBe(false)
  })

  it('is stable: shipping an already shipped package.json changes nothing', () => {
    expect(shipPackageJson(result.content, shipped, lock)).toEqual({ content: result.content, dropped: [] })
  })
})

describe('release verification rejects a package.json that points at a missing file', () => {
  const files = (packageJson: object) => [
    { path: 'package.json', content: Buffer.from(JSON.stringify(packageJson)), executable: false },
    { path: 'package-lock.json', content: Buffer.from(JSON.stringify({ packages: {} })), executable: false },
    { path: 'bootstrap/scripts/db.mjs', content: Buffer.from('export {}\n'), executable: false }
  ]
  const small = parseReleaseManifest({ ...manifest, include: ['package.json', 'package-lock.json', 'bootstrap/'], exclude: [], required: ['package.json', 'package-lock.json'] })
  const verify = (packageJson: object) => {
    const { archive } = buildReleaseArchive({ files: files(packageJson), appVersion: '1.2.3', commit: 'a'.repeat(40), sourceDateSeconds: 1_700_000_000 })
    const name = releaseArchiveName('1.2.3')
    return () => verifyReleaseArchive(archive, { name, sums: checksumLine(archive, name), manifest: small })
  }

  it('accepts scripts that only use shipped files', () => {
    expect(verify({ version: '1.2.3', scripts: { 'db:migrate': 'node bootstrap/scripts/db.mjs migrate' } })).not.toThrow()
  })

  it('fails when a script names a file that is not shipped', () => {
    expect(verify({ version: '1.2.3', scripts: { 'content:bundle': 'node scripts/content/catalog.mjs bundle' } })).toThrow(/content:bundle/)
  })
})
