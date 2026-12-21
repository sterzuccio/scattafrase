import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checksumLine, parseReleaseManifest, scanReleaseEntries, verifyReleaseArchive } from '../../packaging/release-lib'
import { createTarGz, readTarGz } from '../../server/lib/ops/tar'
import { useTempDirs } from '../support/temp-dir'

/** Source release package: allowlist, determinism, safety scan, verification. */

const root = fileURLToPath(new URL('../..', import.meta.url))
const temp = useTempDirs()

const MANIFEST = {
  format: 'scattafrase-release-manifest',
  version: 1,
  description: 'test',
  include: ['app/', 'bootstrap/', 'server/', 'package.json', 'package-lock.json', 'README.md'],
  exclude: ['bootstrap/dev-only.sh'],
  required: ['package.json', 'bootstrap/run.sh']
}

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
}

function write(repo: string, path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), content)
}

function fixtureRepo(manifest: object = MANIFEST): string {
  const repo = temp.create()
  git(repo, 'init', '-q', '-b', 'main')
  write(repo, '.gitattributes', '* text=auto eol=lf\n*.cmd text eol=crlf\n')
  write(repo, 'package.json', '{"name":"scattafrase","version":"1.2.3-rc.1"}\n')
  write(repo, 'package-lock.json', '{"lockfileVersion":3,"packages":{"":{"name":"scattafrase","version":"1.2.3-rc.1"}}}\n')
  write(repo, 'packaging/release-manifest.json', JSON.stringify(manifest))
  write(repo, 'README.md', '# readme\n')
  write(repo, 'app/a.ts', 'export const a = 1\n')
  write(repo, 'server/api/editor/[...path].ts', 'export default 1\n')
  write(repo, `server/${'deep/'.repeat(25)}long.ts`, 'export const deep = 1\n')
  write(repo, 'bootstrap/run.sh', '#!/bin/sh\necho run\n')
  chmodSync(join(repo, 'bootstrap/run.sh'), 0o755)
  write(repo, 'bootstrap/run.cmd', '@echo off\necho run\n')
  write(repo, 'bootstrap/dev-only.sh', 'echo dev\n')
  write(repo, 'tests/a.test.ts', 'test\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'fixture')
  // Untracked material never reaches the package.
  write(repo, '.env', 'NUXT_SESSION_SECRET=untracked-secret-value-0123456789\n')
  write(repo, 'app/untracked.ts', 'x\n')
  return repo
}

function pack(repo: string, out = join(repo, 'dist')) {
  const result = spawnSync(process.execPath, [join(root, 'packaging', 'release.mjs'), 'pack', '--repo', repo, '--out', out], { encoding: 'utf8' })
  return { status: result.status, out: `${result.stdout}${result.stderr}`, dir: out }
}

describe('release package', () => {
  it('packs only allowlisted tracked files of the commit, deterministically, with RELEASE.json and SHA256SUMS', () => {
    const repo = fixtureRepo()
    const first = pack(repo)
    expect(first.status, first.out).toBe(0)
    const archive = readFileSync(join(first.dir, 'scattafrase-1.2.3-rc.1.tar.gz'))
    expect(readFileSync(join(first.dir, 'SHA256SUMS'), 'utf8')).toBe(checksumLine(archive, 'scattafrase-1.2.3-rc.1.tar.gz'))
    const entries = readTarGz(archive)
    const paths = entries.map((entry) => entry.path)
    expect(paths).toEqual([
      'scattafrase-1.2.3-rc.1/README.md',
      'scattafrase-1.2.3-rc.1/app/a.ts',
      'scattafrase-1.2.3-rc.1/bootstrap/run.cmd',
      'scattafrase-1.2.3-rc.1/bootstrap/run.sh',
      'scattafrase-1.2.3-rc.1/package-lock.json',
      'scattafrase-1.2.3-rc.1/package.json',
      'scattafrase-1.2.3-rc.1/server/api/editor/[...path].ts',
      `scattafrase-1.2.3-rc.1/server/${'deep/'.repeat(25)}long.ts`,
      'scattafrase-1.2.3-rc.1/RELEASE.json'
    ])
    const byPath = new Map(entries.map((entry) => [entry.path.slice('scattafrase-1.2.3-rc.1/'.length), entry]))
    expect(byPath.get('bootstrap/run.cmd')?.content.toString()).toBe('@echo off\r\necho run\r\n')
    expect(byPath.get('bootstrap/run.sh')?.mode).toBe(0o755)
    expect(byPath.get('app/a.ts')?.mode).toBe(0o644)
    const info = JSON.parse(byPath.get('RELEASE.json')!.content.toString())
    expect(info).toMatchObject({ format: 'scattafrase-release', appVersion: '1.2.3-rc.1', commit: git(repo, 'rev-parse', 'HEAD').trim() })
    expect(JSON.stringify(info)).not.toContain(repo)

    // Same commit, touched files, another output directory: identical bytes.
    utimesSync(join(repo, 'app/a.ts'), new Date(), new Date())
    const second = pack(repo, join(temp.create(), 'out'))
    expect(second.status, second.out).toBe(0)
    expect(readFileSync(join(second.dir, 'scattafrase-1.2.3-rc.1.tar.gz')).equals(archive)).toBe(true)
  })

  it('refuses uncommitted tracked changes, links and unsafe content', () => {
    const dirty = fixtureRepo()
    write(dirty, 'app/a.ts', 'changed\n')
    expect(pack(dirty).out).toMatch(/Uncommitted changes to tracked files/)

    const linked = fixtureRepo()
    symlinkSync('/etc/passwd', join(linked, 'app', 'link.ts'))
    git(linked, 'add', '-A')
    git(linked, 'commit', '-q', '-m', 'link')
    expect(pack(linked).out).toMatch(/symbolic links and submodules are not packaged/)

    const leaky = fixtureRepo()
    write(leaky, 'app/config.ts', `export const cache = '/Users/someone/project/cache'\n`)
    write(leaky, 'server/.env.production', 'X=1\n')
    git(leaky, 'add', '-A')
    git(leaky, 'commit', '-q', '-m', 'leak')
    const refused = pack(leaky)
    expect(refused.status).toBe(1)
    expect(refused.out).toMatch(/app\/config\.ts: absolute local path/)
    expect(refused.out).toMatch(/server\/\.env\.production: environment file/)
  })
})

describe('release safety scan', () => {
  const file = (path: string, content = 'x') => ({ path, content: Buffer.from(content) })

  it('fails closed on forbidden files and content', () => {
    const findings = scanReleaseEntries([
      file('.env'),
      file('server/scattafrase.sqlite-wal'),
      file('data/phrases/it/facile.json'),
      file('x/backups/content/a.json'),
      file('x/.editor/meta.json'),
      file('NOTES.local.md'),
      file('docs/GUIDE_FULL.md'),
      file('.hidden-tool/settings.json'),
      file('app/.DS_Store'),
      file('__MACOSX/a'),
      file('node_modules/a/index.js'),
      file('test-results/a.png'),
      file('playwright-report/index.html'),
      file('docs/a.md', 'see C:\\Users\\ana\\file'),
      file('docs/b.md', 'path /home/someone/app'),
      file('docs/c.md', '-----BEGIN OPENSSH PRIVATE KEY-----'),
      file('docs/d.md', 'token ghp_abcdefghijklmnopqrstuvwxyz0123'),
      file('docs/e.env.md', 'NUXT_SESSION_SECRET=a-real-looking-secret-value'),
      // Review round 1: gaps of the first version of the scan.
      file('.npmrc', '//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789'),
      file('prod.env'),
      file('server/secrets.env'),
      file('app/settings.json', '{ "NUXT_SESSION_SECRET": "x8Kd93hfK2lQ0pZr7Ty" }'),
      file('server/a.ts', "const editorPassword = 'Pa55word-very-long'"),
      file('docs/f.md', 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz'),
      file('docs/g.md', 'key AIzaSyA1234567890abcdefghijklmnopqrstu'),
      file('docs/h.md', 'see /private/var/folders/xy/T/x'),
      file('docs/i.md', 'see /Volumes/Data/x'),
      file('docs/j.md', 'see /root/.npm'),
      file('docs/k.json', '{ "p": "C:\\\\Users\\\\ana" }'),
      { path: 'examples/wheels/standard.json', content: Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(16)]) },
      { path: 'examples/blob.json', content: Buffer.from([0x1f, 0x8b, 8, 0]) },
      file('Private.md'),
      file('.Hidden-Tool/settings.json'),
      file('tmp/x.json'),
      file('blob-report/a.zip'),
      file('tests/tsconfig.tsbuildinfo')
    ])
    const flagged = new Set(findings.map((finding) => finding.path))
    expect(flagged.size).toBe(36)
  })

  it('accepts ordinary source, placeholders and documentation', () => {
    expect(
      scanReleaseEntries([
        file('.env.example'),
        file('server/lib/config.ts', 'NUXT_SESSION_SECRET: optionalText,\nconst x = `NUXT_SESSION_SECRET=${secret}`'),
        file('docs/INSTALL.md', '# SCATTAFRASE_EDITOR_PASSWORD=\nSCATTAFRASE_EDITOR_PASSWORD=<la tua password>\ncd ~/scattafrase\n'),
        file('server/api/editor/[...path].ts', 'export default 1'),
        file('server/lib/session.ts', "sessionSecret = randomBytes(32).toString('base64url')\nconst sessionSecretSource = 'ephemeral-development'\npassword: z.string().min(10)"),
        file('docs/OPERATIONS.md', 'SCATTAFRASE_DATA_DIR=<directory dati> node --env-file=<directory dati>/config.env .output/server/index.mjs')
      ])
    ).toEqual([])
  })
})

describe('release verification', () => {
  it('detects altered files, checksum mismatch and files outside the manifest', () => {
    const repo = fixtureRepo()
    const packed = pack(repo)
    expect(packed.status, packed.out).toBe(0)
    const name = 'scattafrase-1.2.3-rc.1.tar.gz'
    const archive = readFileSync(join(packed.dir, name))
    const sums = readFileSync(join(packed.dir, 'SHA256SUMS'), 'utf8')
    const manifest = parseReleaseManifest(MANIFEST)
    expect(verifyReleaseArchive(archive, { name, sums, manifest }).appVersion).toBe('1.2.3-rc.1')
    expect(() => verifyReleaseArchive(archive, { name, sums: sums.replace(/^./, (c) => (c === '0' ? '1' : '0')), manifest })).toThrow(/checksum mismatch/)

    const entries = readTarGz(archive)
    const altered = createTarGz(entries.map((entry) => (entry.path.endsWith('app/a.ts') ? { ...entry, content: Buffer.from('export const a = 2\n') } : entry)), 0)
    expect(() => verifyReleaseArchive(altered, { name, sums: checksumLine(altered, name), manifest })).toThrow(/File missing or altered: app\/a\.ts/)
    const extra = createTarGz([...entries, { path: 'scattafrase-1.2.3-rc.1/app/extra.ts', content: Buffer.from('x') }], 0)
    expect(() => verifyReleaseArchive(extra, { name, sums: checksumLine(extra, name), manifest })).toThrow(/does not list exactly the archive files/)
    expect(() => verifyReleaseArchive(archive, { name: 'scattafrase-9.9.9.tar.gz', sums: checksumLine(archive, 'scattafrase-9.9.9.tar.gz'), manifest })).toThrow(/disagree/)
  })
})
