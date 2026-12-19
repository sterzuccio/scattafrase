import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import * as lib from '../../scripts/release/lib.mjs'
import { scanFiles } from '../../scripts/release/public-hygiene.mjs'

/** Offline tests of the release process helpers: no network, no push, no tag on any real repository. */

const SHA = 'a'.repeat(40)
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
