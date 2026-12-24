import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import * as lib from '../../scripts/release/lib.mjs'
import { scanFiles } from '../../scripts/release/public-hygiene.mjs'

/** Offline tests of the release process helpers: no network, no push, no tag on any real repository. */

const SHA = 'a'.repeat(40)
const root0 = fileURLToPath(new URL('../..', import.meta.url))
const checker = fileURLToPath(new URL('../../scripts/release/release-check.mjs', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'release-scripts-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
const run = (root: string, command: string, env: Record<string, string>) => spawnSync(process.execPath, [checker, command], { env: { ...process.env, RELEASE_REPO_ROOT: root, ...env }, encoding: 'utf8' })

describe('release versions and names', () => {
  it('accepts stable and release candidate versions only', () => {
    for (const ok of ['1.0.0', '2.10.3', '1.0.0-rc.1', '0.9.0-rc.12', '2.0.0-rc.1', '2.0.0']) expect(lib.validateVersion(ok)).toBe(ok)
    for (const bad of ['2.0.0rc1', 'v2.0.0-rc.1', '2.0.0-rc.01', '2.0.0-rc.1+build.5', '2.0.0-RC.1', 'v1.0.0', '1.0', '01.0.0', '1.0.0-beta.1', '1.0.0-rc.0', '1.0.0-rc', '1.0.0+build', '1.0.0 ', '', '1.0.0\n--force']) expect(() => lib.validateVersion(bad)).toThrow()
  })

  it('names assets and tags by version and keeps rc and stable apart', () => {
    expect(lib.tagName('1.0.0-rc.1')).toBe('v1.0.0-rc.1')
    expect(lib.assetNames('1.0.0-rc.1')).toEqual({ archive: 'scattafrase-1.0.0-rc.1.tar.gz', sums: 'SHA256SUMS', sbom: 'scattafrase-1.0.0-rc.1.cdx.json' })
    expect(() => lib.checkPrereleaseFlag('1.0.0-rc.1', false)).toThrow()
    expect(() => lib.checkPrereleaseFlag('1.0.0', true)).toThrow()
    expect(() => lib.checkPrereleaseFlag('1.0.0-rc.1', true)).not.toThrow()
    expect(() => lib.checkPrereleaseFlag('1.0.0', false)).not.toThrow()
    expect(() => lib.checkAssetNames('1.0.0', ['scattafrase-1.0.0-rc.1.tar.gz', 'SHA256SUMS', 'scattafrase-1.0.0-rc.1.cdx.json'])).toThrow()
  })
})

describe('release gates', () => {
  it('rejects a duplicate tag', () => {
    expect(() => lib.checkTagAbsent('1.0.0', ['v0.9.0', 'v1.0.0'])).toThrow(/already exists/)
    expect(() => lib.checkTagAbsent('1.0.1', ['v1.0.0'])).not.toThrow()
  })

  it('rejects a different sha or a commit outside main', () => {
    expect(() => lib.checkCommit({ sha: SHA, head: 'b'.repeat(40), isAncestorOfMain: true })).toThrow(/differs/)
    expect(() => lib.checkCommit({ sha: SHA, head: SHA, isAncestorOfMain: false })).toThrow(/ancestor/)
    expect(() => lib.checkCommit({ sha: 'abc', head: 'abc', isAncestorOfMain: true })).toThrow(/40/)
    expect(() => lib.checkCommit({ sha: SHA, head: SHA, isAncestorOfMain: true })).not.toThrow()
  })

  it('reports every place where the version disagrees', () => {
    const consistent = {
      pkg: { version: '1.0.0' }, lock: { version: '1.0.0', packages: { '': { version: '1.0.0' } } }, changelog: '# Changelog\n\n## [1.0.0] - 2026\n', sbom: { metadata: { component: { version: '1.0.0' } } },
      nuxtConfig: 'appVersion: pkg.version', healthSource: 'version: useRuntimeConfig(event).public.appVersion'
    }
    expect(lib.versionProblems('1.0.0', consistent)).toEqual([])
    expect(lib.versionProblems('1.0.1', consistent)).toHaveLength(5)
    expect(lib.versionProblems('1.0.0', { ...consistent, changelog: '## [0.9.0]\n' })).toHaveLength(1)
    expect(lib.versionProblems('1.0.0', { ...consistent, nuxtConfig: "appVersion: '1.0.0'" })).toHaveLength(1)
  })

  it('verifies checksums and rejects a wrong or extra entry', () => {
    const files = { 'a.tar.gz': Buffer.from('archive'), 'a.cdx.json': Buffer.from('sbom') }
    const sums = lib.buildChecksums(files)
    expect(() => lib.verifyChecksums(sums, files)).not.toThrow()
    expect(() => lib.verifyChecksums(sums, { ...files, 'a.tar.gz': Buffer.from('tampered') })).toThrow(/mismatch/)
    expect(() => lib.verifyChecksums(sums.replace(/^./, (c: string) => (c === 'f' ? '0' : 'f')), files)).toThrow(/mismatch/)
    expect(() => lib.verifyChecksums(sums, { 'a.tar.gz': files['a.tar.gz'] })).toThrow(/unexpected/)
    expect(() => lib.verifyChecksums('not a checksum line\n', files)).toThrow(/malformed/)
    expect(() => lib.verifyChecksums(`${sums}${sums}`, files)).toThrow(/twice/)
  })

  it('renders the notes template and fails on unknown placeholders', () => {
    const template = readFileSync(fileURLToPath(new URL('../../scripts/release/notes-template.md', import.meta.url)), 'utf8')
    const text = lib.renderNotes(template, { version: '1.0.0-rc.1', sha: SHA })
    expect(text).toContain('scattafrase-1.0.0-rc.1.tar.gz')
    expect(text).toContain('pre-release (release candidate)')
    expect(text).toContain('not the official package')
    expect(text).not.toContain('{{')
    expect(() => lib.renderNotes('{{nope}}', { version: '1.0.0', sha: SHA })).toThrow()
  })
})

describe('public hygiene scan', () => {
  const file = (path: string, text: string) => ({ path, content: Buffer.from(text) })

  it('flags environment files, databases, backups and keys by name', () => {
    expect(scanFiles([file('.env', 'A=b'), file('data/config.env', 'A=b'), file('x/game.sqlite', ''), file('backups/a.tar.gz', ''), file('deploy/id_rsa', '')])).toHaveLength(5)
    expect(scanFiles([file('.env.example', 'NUXT_SESSION_SECRET=change-me-with-a-long-random-value\n')])).toEqual([])
    expect(scanFiles([file('database/schema.sql', 'CREATE TABLE a (b INTEGER);')])).toEqual([])
  })

  it('flags tokens, private keys and local paths without echoing them', () => {
    const token = `ghp_${'A1b2'.repeat(6)}`
    const found = scanFiles([file('a.ts', `const t = '${token}'`), file('b.md', 'see /Users/someone/project'), file('c.txt', `-----BEGIN ${'PRIVATE'} KEY-----`)])
    expect(found).toHaveLength(3)
    expect(JSON.stringify(found)).not.toContain(token)
    expect(scanFiles([file('d.md', 'https://example.org/home/page and /home/node/app')])).toEqual([])
  })
})

describe('public hygiene scan: public identifiers', () => {
  it('does not treat a Windows assembly publicKeyToken as a secret but still flags real ones', () => {
    const manifest = '<assemblyIdentity name="Microsoft.Windows.Common-Controls" version="6.0.0.0" publicKeyToken="6595b64144ccf1df" language="*"/>'
    expect(scanFiles([{ path: 'desktop/windows/launcher/app.manifest', content: Buffer.from(manifest) }])).toEqual([])
    expect(scanFiles([{ path: 'app/x.ts', content: Buffer.from(`const apiToken = 'abcd1234efgh5678ijkl'`) }])).toHaveLength(1)
  })
})

describe('release preflight against a temporary repository with a local bare remote', () => {
  const origin = join(temp, 'origin.git')
  const work = join(temp, 'work')
  mkdirSync(work)
  git(temp, 'init', '--bare', '-b', 'main', origin)
  git(work, 'init', '-b', 'main')
  git(work, 'remote', 'add', 'origin', origin)
  writeFileSync(join(work, 'a.txt'), 'one')
  git(work, 'add', '.')
  git(work, 'commit', '-m', 'one')
  git(work, 'push', 'origin', 'main')
  const approved = git(work, 'rev-parse', 'HEAD')
  const env = { VERSION: '1.0.0', SHA: approved }

  it('passes for the tip of main with a free tag', () => {
    const result = run(work, 'preflight', env)
    expect(result.status, result.stderr).toBe(0)
  })

  it('fails for an existing local tag, an existing remote tag, a dirty tree and a different sha', () => {
    git(work, 'tag', '-a', 'v1.0.0', '-m', 'x')
    expect(run(work, 'preflight', env).status).toBe(1)
    git(work, 'push', 'origin', 'v1.0.0')
    git(work, 'tag', '-d', 'v1.0.0')
    const remoteOnly = run(work, 'preflight', env)
    expect(remoteOnly.status).toBe(1)
    expect(remoteOnly.stderr).toContain('already exists')
    writeFileSync(join(work, 'dirty.txt'), 'x')
    expect(run(work, 'preflight', { ...env, VERSION: '1.0.1' }).stderr).toContain('not clean')
    rmSync(join(work, 'dirty.txt'))
    expect(run(work, 'preflight', { ...env, VERSION: '1.0.1', SHA: 'b'.repeat(40) }).stderr).toContain('differs')
  })

  it('fails for a commit that is not on main', () => {
    git(work, 'checkout', '-b', 'side')
    writeFileSync(join(work, 'b.txt'), 'two')
    git(work, 'add', '.')
    git(work, 'commit', '-m', 'two')
    const sha = git(work, 'rev-parse', 'HEAD')
    const result = run(work, 'preflight', { VERSION: '1.0.2', SHA: sha })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('ancestor')
    git(work, 'checkout', 'main')
  })
})

describe('optional asset groups (desktop and Docker downloads)', () => {
  const V = '2.3.0-rc.1'
  type Group = 'macos' | 'windows' | 'linux' | 'docker-arm64' | 'docker-amd64'
  const ALL: Group[] = ['macos', 'windows', 'linux', 'docker-arm64', 'docker-amd64']
  const dist = (names: string[]) => {
    const dir = mkdtempSync(join(temp, 'dist-'))
    for (const name of names) writeFileSync(join(dir, name), `content of ${name}`)
    return dir
  }
  const base: [string, string] = [`scattafrase-${V}.tar.gz`, `scattafrase-${V}.cdx.json`]
  const groupFiles = lib.groupAssetNames(V) as Record<Group, string[]>
  const linuxFile = groupFiles.linux[0] as string
  const withGroups = (groups: Group[]) => [...base, ...groups.flatMap((group) => groupFiles[group])]
  const env = (dir: string, extra: Record<string, string> = {}) => ({ VERSION: V, SHA, DIST_DIR: dir, ...extra })

  it('names the exact files of the 2.3.0-rc.1 downloads', () => {
    expect(groupFiles).toEqual({
      macos: [`scattafrase-${V}-macos-arm64.dmg`, `scattafrase-${V}-macos-arm64.zip`],
      windows: [`scattafrase-${V}-windows-x64.zip`],
      linux: [`scattafrase-${V}-linux-x64.tar.gz`],
      'docker-arm64': [`scattafrase-${V}-docker-arm64.tar.gz`],
      'docker-amd64': [`scattafrase-${V}-docker-amd64.tar.gz`]
    })
    expect(lib.expectedAssets(V, [])).toEqual([`scattafrase-${V}.tar.gz`, 'SHA256SUMS', `scattafrase-${V}.cdx.json`])
    expect(lib.expectedAssets(V, ALL)).toHaveLength(3 + 6)
  })

  it('keeps the historical releases (no groups) verifiable with their own names', () => {
    for (const old of ['2.0.0-rc.1', '2.0.0-rc.2']) {
      expect(() => lib.checkAssetNames(old, [`scattafrase-${old}.tar.gz`, 'SHA256SUMS', `scattafrase-${old}.cdx.json`])).not.toThrow()
    }
  })

  it('parses group lists strictly', () => {
    expect(lib.parseGroups('')).toEqual([])
    expect(lib.parseGroups('linux, macos')).toEqual(['macos', 'linux'])
    expect(() => lib.parseGroups('macos,macos')).toThrow(/twice/)
    expect(() => lib.parseGroups('macos,android')).toThrow(/Unknown asset group/)
  })

  it('refuses a missing, an extra and a renamed file', () => {
    const names = [...withGroups(['macos', 'linux']), 'SHA256SUMS']
    expect(() => lib.checkAssetNames(V, names, ['macos', 'linux'])).not.toThrow()
    expect(() => lib.checkAssetNames(V, names.filter((name) => !name.endsWith('.dmg')), ['macos', 'linux'])).toThrow(/exactly/)
    expect(() => lib.checkAssetNames(V, [...names, `scattafrase-${V}-windows-x64.zip`], ['macos', 'linux'])).toThrow(/exactly/)
    expect(() => lib.checkAssetNames(V, [...names, 'notes.txt'], ['macos', 'linux'])).toThrow(/exactly/)
    expect(() => lib.checkAssetNames(V, names.map((name) => name.replace('x64', 'x86')), ['macos', 'linux'])).toThrow(/exactly/)
  })

  it('releases only the requested groups whose jobs all succeeded', () => {
    const resolved = lib.resolveGroups(['macos', 'windows', 'linux'], { macos: 'success', windows: 'failure', linux: 'skipped', 'docker-arm64': 'success' })
    expect(resolved.included).toEqual(['macos'])
    expect(resolved.dropped).toEqual([{ group: 'windows', result: 'failure' }, { group: 'linux', result: 'skipped' }])
    expect(lib.resolveGroups(['linux'], {}).dropped).toEqual([{ group: 'linux', result: 'missing' }])
  })

  it('assembles, verifies, prunes and cross-checks through the release-check commands', () => {
    const dir = dist(withGroups(ALL))
    const digests = mkdtempSync(join(temp, 'digests-'))
    const groups = 'macos,windows,linux,docker-arm64,docker-amd64'
    const sums = (file: string, ...names: string[]) => spawnSync(process.execPath, [checker, 'digest', join(digests, file), ...names.map((name) => join(dir, name))], { encoding: 'utf8' })
    expect(sums('source.sums', ...base).status).toBe(0)
    for (const group of ALL) expect(sums(`${group}.sums`, ...groupFiles[group]).status, group).toBe(0)
    expect(run(temp, 'cross-check', env(dir, { DIGESTS_DIR: digests, ASSET_GROUPS: groups })).status).toBe(0)
    expect(run(temp, 'assemble', env(dir, { ASSET_GROUPS: groups })).status).toBe(0)
    const sumsText = readFileSync(join(dir, 'SHA256SUMS'), 'utf8')
    for (const name of withGroups(ALL)) expect(sumsText).toContain(`  ${name}\n`)
    expect(run(temp, 'verify-assets', env(dir, { ASSET_GROUPS: groups })).status).toBe(0)

    // a group that failed its test is removed, and the rest is rebuilt without it
    const pruned = run(temp, 'prune', env(dir, { ASSET_GROUPS: 'macos,linux,docker-arm64,docker-amd64' }))
    expect(pruned.status, pruned.stderr).toBe(0)
    expect(run(temp, 'assemble', env(dir, { ASSET_GROUPS: 'macos,linux,docker-arm64,docker-amd64' })).status).toBe(0)
    expect(readFileSync(join(dir, 'SHA256SUMS'), 'utf8')).not.toContain('windows')
    expect(run(temp, 'verify-assets', env(dir, { ASSET_GROUPS: 'macos,linux,docker-arm64,docker-amd64' })).status).toBe(0)
    // the same directory is not valid for the full list any more
    expect(run(temp, 'verify-assets', env(dir, { ASSET_GROUPS: groups })).stderr).toContain('exactly')
  })

  it('rejects a file changed after its job, an unexpected file and a wrong checksum', () => {
    const dir = dist(withGroups(['linux']))
    const digests = mkdtempSync(join(temp, 'digests-'))
    spawnSync(process.execPath, [checker, 'digest', join(digests, 'all.sums'), ...[...base, ...groupFiles.linux].map((name) => join(dir, name))])
    const groups = { ASSET_GROUPS: 'linux' }
    expect(run(temp, 'cross-check', env(dir, { DIGESTS_DIR: digests, ...groups })).status).toBe(0)
    writeFileSync(join(dir, linuxFile), 'tampered after the build job')
    const changed = run(temp, 'cross-check', env(dir, { DIGESTS_DIR: digests, ...groups }))
    expect(changed.status).toBe(1)
    expect(changed.stderr).toContain('changed between the build job and the release job')
    writeFileSync(join(dir, linuxFile), `content of ${linuxFile}`)
    expect(run(temp, 'assemble', env(dir, groups)).status).toBe(0)
    writeFileSync(join(dir, 'extra-installer.exe'), 'x')
    expect(run(temp, 'verify-assets', env(dir, groups)).stderr).toContain('exactly')
    rmSync(join(dir, 'extra-installer.exe'))
    writeFileSync(join(dir, base[1]), 'sbom changed')
    expect(run(temp, 'verify-assets', env(dir, groups)).stderr).toContain('Checksum mismatch')
    expect(run(temp, 'assemble', env(dir, { ASSET_GROUPS: 'macos' })).stderr).toContain('Missing asset')
  })

  it('writes the 2.3.0-rc.1 notes with only the groups that are released', () => {
    const out = join(temp, 'notes.md')
    const some = run(root0, 'notes', { VERSION: V, SHA, OUT: out, ASSET_GROUPS: 'macos,linux' })
    expect(some.status, some.stderr).toBe(0)
    const text = readFileSync(out, 'utf8')
    expect(text).not.toMatch(/^# /)
    expect(text).toContain(`scattafrase-${V}-macos-arm64.dmg`)
    expect(text).toContain(`scattafrase-${V}-linux-x64.tar.gz`)
    expect(text).not.toContain(`scattafrase-${V}-windows-x64.zip`)
    expect(text).not.toContain(`scattafrase-${V}-docker-arm64.tar.gz`)
    expect(text).toContain('Not attached to this release')
    expect(text).toContain('7,300 phrases')
    expect(text).toContain('29,200 hints')
    expect(text).toContain('PolyForm Noncommercial')
    expect(text).toContain('not signed and not notarized')
    expect(text).toContain('Junior and Family are Italian only')
    expect(text).not.toContain('{{')
    const title = run(root0, 'title', { VERSION: V })
    expect(title.stdout.trim()).toBe(`ScattaFrase v${V} — Multilingual catalogs, Junior & Family`)
    const all = run(root0, 'notes', { VERSION: V, SHA, OUT: out, ASSET_GROUPS: 'macos,windows,linux,docker-arm64,docker-amd64' })
    expect(all.status).toBe(0)
    expect(readFileSync(out, 'utf8')).not.toContain('Not attached to this release')
  })
})

describe('standalone asset verification (qualification of a published release)', () => {
  const V = '2.3.0-rc.1'
  const name = `scattafrase-${V}-linux-x64.tar.gz`
  const data = Buffer.from('package bytes')
  const sums = lib.buildChecksums({ [name]: data, [`scattafrase-${V}.tar.gz`]: Buffer.from('src') })
  it('accepts a listed file with a matching pin, or unpinned only when allowed', async () => {
    const { verifyStandalone } = await import('../../scripts/release/qualify-standalone.mjs')
    const pins = { pins: { [V]: { assets: { [name]: lib.sha256(data) } } } }
    expect(verifyStandalone({ version: V, files: { [name]: data }, sumsText: sums, pins })[0]).toContain('pinned digest')
    expect(() => verifyStandalone({ version: V, files: { [name]: data }, sumsText: sums, pins: { pins: {} } })).toThrow(/no pinned digest/)
    expect(verifyStandalone({ version: V, files: { [name]: data }, sumsText: sums, pins: { pins: {} }, allowUnpinned: true })[0]).toContain('UNPINNED')
  })
  it('refuses a changed file, a wrong pin and a file the release does not authorise', async () => {
    const { verifyStandalone } = await import('../../scripts/release/qualify-standalone.mjs')
    expect(() => verifyStandalone({ version: V, files: { [name]: Buffer.from('other') }, sumsText: sums, pins: {}, allowUnpinned: true })).toThrow(/differs from SHA256SUMS/)
    expect(() => verifyStandalone({ version: V, files: { [name]: data }, sumsText: sums, pins: { pins: { [V]: { assets: { [name]: 'a'.repeat(64) } } } } })).toThrow(/pinned value/)
    expect(() => verifyStandalone({ version: V, files: { 'installer.exe': data }, sumsText: sums, pins: {}, allowUnpinned: true })).toThrow(/not an asset/)
  })
})

describe('release and standalone workflows', () => {
  // Development tree: the public workflows live in the export overlay; public tree: in .github/workflows.
  const overlay = join(root0, 'export/overlay/.github/workflows')
  const dir = existsSync(join(overlay, 'release.yml')) ? overlay : join(root0, '.github/workflows')
  const release = readFileSync(join(dir, 'release.yml'), 'utf8')
  const standalone = readFileSync(join(dir, 'qualify-standalone.yml'), 'utf8')
  it('pin every action to a commit, use standard runners and never push or log in to a registry', () => {
    for (const text of [release, standalone]) {
      for (const match of text.matchAll(/uses: ([^\s]+)/g)) expect(match[1], match[1]).toMatch(/@[0-9a-f]{40}$/)
      expect(text).not.toMatch(/docker (push|login)|buildx build[^\n]*--push|ghcr\.io|self-hosted|docker\.io\/library/)
      for (const match of text.matchAll(/runs-on: ([^\n]+)/g)) expect(match[1], match[1]).toMatch(/^(ubuntu-latest|ubuntu-24\.04-arm|macos-14|windows-latest|\$\{\{ matrix\.os \}\})$/)
    }
  })
  it('attests only inside the approved release job and builds optional groups with read-only tokens', () => {
    expect(release.match(/attest-build-provenance/g)).toHaveLength(1)
    expect(release).toContain('environment: release')
    expect((release.match(/contents: write/g) ?? []).length).toBe(1)
    expect(standalone).not.toMatch(/contents: write|attestations: write|environment:/)
  })
  it('defines OUT_DIR in every job that writes to it', () => {
    const jobs = release.split(/\n(?=  [a-z0-9-]+:\n)/).slice(1)
    const writers = jobs.filter((job) => job.includes('$OUT_DIR') || job.includes('env.OUT_DIR'))
    expect(writers.length).toBeGreaterThanOrEqual(5)
    for (const job of writers) {
      const name = job.slice(0, job.indexOf(':')).trim()
      const defined = job.indexOf('echo "OUT_DIR=')
      expect(defined, name).toBeGreaterThan(-1)
      expect(defined, name).toBeLessThan(job.indexOf('$OUT_DIR'))
    }
  })
})
