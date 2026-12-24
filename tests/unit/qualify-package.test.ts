import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as q from '../../scripts/release/qualify-package.mjs'

/** Offline tests of the release qualification harness: pure helpers and the static shape of its workflow. */

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const workflowsDir = existsSync(new URL('../../.github/workflows/ci.yml', import.meta.url)) ? '.github/workflows' : 'export/overlay/.github/workflows'

describe('qualification harness helpers', () => {
  it('accepts only X.Y.Z and X.Y.Z-rc.N versions', () => {
    for (const ok of ['2.0.0-rc.1', '2.0.0', '10.20.30-rc.12']) expect(q.validateVersion(ok)).toBe(ok)
    for (const bad of ['v2.0.0', '2.0', '2.0.0-beta.1', '2.0.0-rc.1; echo', '../2.0.0', '', '2.0.0-rc.']) expect(() => q.validateVersion(bad)).toThrow()
    expect(() => q.validateVersion(undefined)).toThrow()
  })

  it('builds the release base URL on the distribution repository only', () => {
    expect(q.releaseBaseUrl('2.0.0-rc.1')).toBe('https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.1/')
    expect(q.assetNames('2.0.0-rc.1')).toEqual({ archive: 'scattafrase-2.0.0-rc.1.tar.gz', sbom: 'scattafrase-2.0.0-rc.1.cdx.json', sums: 'SHA256SUMS' })
  })

  it('validates download and redirect URLs', () => {
    const v = '2.0.0-rc.1'
    const first = `${q.releaseBaseUrl(v)}SHA256SUMS`
    expect(q.checkDownloadUrl(first, { first: true, version: v }).hostname).toBe('github.com')
    expect(q.checkDownloadUrl('https://release-assets.githubusercontent.com/x?y=1', { version: v }).hostname).toBe('release-assets.githubusercontent.com')
    expect(q.checkDownloadUrl('https://objects.githubusercontent.com/x', { version: v }).hostname).toBe('objects.githubusercontent.com')
    const refused = [
      [first.replace('https:', 'http:'), true],
      ['https://github.com/other/repo/releases/download/v2.0.0-rc.1/x', true],
      ['https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0/x', true],
      ['https://evil.example/x', false],
      ['https://github.com.evil.example/x', false],
      [['https://user:pw', 'github.com/x'].join('@'), false],
      ['https://github.com:8443/x', false],
      ['https://raw.githubusercontent.com/x', false],
      ['file:///etc/passwd', false],
      ['not a url', false]
    ] as const
    for (const [url, isFirst] of refused) expect(() => q.checkDownloadUrl(url, { first: isFirst, version: v }), url).toThrow()
  })

  it('parses SHA256SUMS strictly', () => {
    const a = 'a'.repeat(64)
    const b = 'b'.repeat(64)
    const sums = q.parseSums(`${a}  one.tar.gz\n${b} *two.json\n`)
    expect(sums.get('one.tar.gz')).toBe(a)
    expect(sums.get('two.json')).toBe(b)
    expect(() => q.parseSums(`${a}  ../one\n`)).toThrow()
    expect(() => q.parseSums('nothex  file\n')).toThrow()
    expect(() => q.parseSums(`${a}  x\n${b}  x\n`)).toThrow(/duplicate/)
  })

  it('keeps the pinned digests of 2.0.0-rc.1 and 2.0.0-rc.2 and refuses unknown versions unless explicitly allowed', () => {
    const pinsFile = JSON.parse(read('scripts/release/qualify-pins.json'))
    expect(q.resolvePins('2.0.0-rc.1', pinsFile)).toEqual({ archive: 'b1ee825f12e2ef57fa7f6389e1fedacd169a821c7ad85792531a69cc060643ae', sbom: '1eb7de2d771d6969abc26e95b2997b922fd4b412b5b48fd70c38d53e122feeef' })
    expect(q.resolvePins('2.0.0-rc.2', pinsFile)).toEqual({ archive: '0a898fb766845d83a82a4937f6d01beb2bb6ab6c144979050af44728a28efa0f', sbom: 'ba325c081a310d705f4ad1d205969c3fbe14836d25c67efbe20199a6c4794f64' })
    expect(() => q.resolvePins('2.0.0', pinsFile)).toThrow(/no pinned digests/)
    expect(q.resolvePins('2.0.0', pinsFile, { allowUnpinned: true })).toBeNull()
    expect(() => q.resolvePins('1.0.0', { pins: { '1.0.0': { archive: 'x', sbom: 'y' } } })).toThrow(/malformed/)
  })

  it('pins every published file of 2.3.0-rc.1: the source package, the SBOM and one digest per standalone asset', async () => {
    const lib = await import('../../scripts/release/lib.mjs')
    const pinsFile = JSON.parse(read('scripts/release/qualify-pins.json'))
    const v = '2.3.0-rc.1'
    const pinned = q.resolvePins(v, pinsFile)
    expect(pinned.archive).toBe('93f3dd7c72dc791d19073017f7637311bd26dc04a265051f55cc5d98dc157451')
    expect(pinned.sbom).toBe('cd85ebc33275ce5a5d7f5e82817a318b51fce5e76d7c92486d247cc696e32d38')
    const standalone = lib.expectedAssets(v, lib.ASSET_GROUPS).filter((n: string) => n !== 'SHA256SUMS' && n !== `scattafrase-${v}.tar.gz` && n !== `scattafrase-${v}.cdx.json`)
    expect(Object.keys(pinned.assets).sort()).toEqual([...standalone].sort())
    for (const digest of Object.values(pinned.assets)) expect(digest).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects unsafe archive entries', () => {
    const top = 'scattafrase-2.0.0-rc.1'
    expect(q.checkTarListing([`${top}/`, `${top}/package.json`, `${top}/a b/c.txt`], top)).toBe(3)
    for (const bad of ['/etc/passwd', '\\windows\\x', 'C:\\x', 'C:x', `${top}/../x`, '../x', 'other/x', `${top}x/y`, `${top}/a/../../b`]) {
      expect(() => q.checkTarListing([`${top}/ok`, bad], top), bad).toThrow(/unsafe archive entry/)
    }
    expect(() => q.checkTarListing([], top)).toThrow()
  })

  it('builds the command line of each flow, with paths that contain spaces', () => {
    const app = ['C:', 'Users', 'run er', 'app dir'].join('\\')
    const cmd = q.flowCommand('cmd', app, 'install', ['--data-dir', 'D:\\data dir'], { comspec: 'cmd.exe' })
    expect(cmd.file).toBe('cmd.exe')
    expect(cmd.options.windowsVerbatimArguments).toBe(true)
    expect(cmd.args).toHaveLength(1)
    expect(cmd.args[0]).toMatch(/^\/d \/s \/c ""/)
    expect(cmd.args[0]).toContain('install.cmd" "--data-dir" "D:\\data dir"')
    expect(cmd.args[0].endsWith('"')).toBe(true)
    const ps = q.flowCommand('ps1', app, 'start', ['--data-dir', 'x y'], { powershell: 'pwsh' })
    expect(ps.file).toBe('pwsh')
    expect(ps.args.slice(0, 5)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'])
    expect(ps.args.slice(6)).toEqual(['--data-dir', 'x y'])
    expect(q.flowCommand('sh', '/a b', 'start', ['--data-dir', '/d d']).args).toEqual(['--data-dir', '/d d'])
    expect(() => q.flowCommand('sh', '/a', 'rm')).toThrow()
    expect(() => q.flowCommand('bat', '/a', 'start')).toThrow()
    expect(q.quoteCmd('a"b')).toBe('"a""b"')
  })

  it('fingerprints only what must survive a restart', () => {
    const host = { gameId: 'g', code: 'C', revision: 7, status: 'playing', roundsPlayed: 1, serverNow: 1, players: [{ username: 'Mario', status: 'active', score: 300, roundScore: 0, connected: true, id: 'p1' }, { username: 'Luigi', status: 'active', score: 0, roundScore: 0, connected: false, id: 'p2' }], round: { ordinal: 1, mode: 'classic', status: 'ended', phraseId: 'f', usedLetters: ['B'], winner: { username: 'Mario' }, solution: 'X' } }
    const a = q.fingerprintOf(host)
    const b = q.fingerprintOf({ ...host, serverNow: 99, players: host.players.map((p) => ({ ...p, connected: !p.connected })) })
    expect(q.sameJson(a, b)).toBe(true)
    expect(a.players.map((p: { username: string }) => p.username)).toEqual(['Luigi', 'Mario'])
    expect(q.sameJson(a, q.fingerprintOf({ ...host, revision: 8 }))).toBe(false)
    expect(JSON.stringify(a)).not.toContain('solution')
  })

  it('recognises container markers', () => {
    expect(q.looksLikeContainer({ dockerenv: false, containerenv: false, cgroup: '0::/\n' })).toBe(false)
    expect(q.looksLikeContainer({ dockerenv: true, containerenv: false, cgroup: '' })).toBe(true)
    expect(q.looksLikeContainer({ dockerenv: false, containerenv: false, cgroup: '12:cpu:/docker/abc' })).toBe(true)
    expect(q.looksLikeContainer({ dockerenv: false, containerenv: true, cgroup: '' })).toBe(true)
  })
})

describe('qualify-release workflow', () => {
  const workflow = read(`${workflowsDir}/qualify-release.yml`)
  const on = workflow.slice(workflow.indexOf('\non:'), workflow.indexOf('\npermissions:'))

  it('is started by hand only and has read-only permissions, no secrets and no environment', () => {
    expect(on).toMatch(/workflow_dispatch:/)
    expect(on).not.toMatch(/\n {2}(push|pull_request|pull_request_target|schedule|release|create|workflow_run):/)
    expect(workflow).not.toContain('pull_request_target')
    expect(workflow).toMatch(/\npermissions:\n {2}contents: read\n/)
    expect(workflow.match(/permissions:/g)?.length).toBe(1)
    expect(workflow).not.toMatch(/secrets\./)
    expect(workflow).not.toMatch(/\n\s+environment:/)
    expect(workflow).not.toContain('GITHUB_TOKEN')
  })

  it('pins every action to a full commit hash already used by the other workflows', () => {
    const others = ['ci', 'release'].map((name) => read(`${workflowsDir}/${name}.yml`)).join('\n')
    const uses = [...workflow.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1])
    expect(uses.length).toBeGreaterThan(2)
    for (const use of uses) {
      expect(use, use).toMatch(/@[0-9a-f]{40}$/)
      expect(others, use).toContain(use)
    }
    expect([...new Set(uses.map((u) => u!.split('@')[0]))].sort()).toEqual(['actions/checkout', 'actions/setup-node', 'actions/upload-artifact'])
    expect(workflow.match(/actions\/setup-node@/g)?.length).toBe(workflow.match(/package-manager-cache: false/g)?.length)
    expect(workflow).not.toMatch(/\n\s+cache:\s/)
  })

  it('has a timeout on every job, a concurrency group that never cancels, and short artifact retention', () => {
    const jobs = workflow.slice(workflow.indexOf('\njobs:'))
    const names = [...jobs.matchAll(/^ {2}([a-z-]+):$/gm)].map((m) => m[1])
    expect(names).toEqual(['qualify'])
    expect(jobs.match(/timeout-minutes: \d+/g)?.length).toBe(names.length)
    expect(workflow).toContain('group: qualify-release-${{ github.ref }}')
    expect(workflow).toContain('cancel-in-progress: false')
    const retention = [...workflow.matchAll(/retention-days: (\d+)/g)].map((m) => Number(m[1]))
    expect(retention.length).toBe(workflow.match(/actions\/upload-artifact@/g)?.length)
    for (const days of retention) expect(days).toBeLessThanOrEqual(7)
    const upload = workflow.slice(workflow.indexOf('Upload results'))
    expect(upload).not.toMatch(/node_modules|\.tar\.gz|qualification data|qualification install/)
  })

  it('validates the version input and passes inputs through the environment, never into a script body', () => {
    expect(workflow).toContain('^[0-9]+\\.[0-9]+\\.[0-9]+(-rc\\.[0-9]+)?$')
    expect(workflow).toMatch(/version:\n\s+description:[^\n]*\n\s+required: true\n\s+type: string\n\s+default: '2\.0\.0-rc\.2'/)
    for (const line of workflow.split('\n')) if (/^\s+(run:|node |\[)/.test(line)) expect(line, line).not.toContain('${{')
    const runBlocks = workflow.split(/\n\s+run: /).slice(1).map((block) => block.split(/\n\s+- /)[0])
    for (const block of runBlocks) expect(block).not.toContain('${{')
  })

  it('uses standard GitHub-hosted runner labels only and covers Linux, macOS and Windows (cmd and PowerShell)', () => {
    const labels = [...workflow.matchAll(/os: ([a-z0-9.-]+)/g)].map((m) => m[1])
    expect(labels.sort()).toEqual(['macos-15-intel', 'macos-latest', 'ubuntu-24.04-arm', 'ubuntu-latest', 'windows-latest', 'windows-latest', 'windows-latest'])
    expect(workflow).not.toMatch(/runs-on: \[?\s*self-hosted/)
    expect(workflow).not.toMatch(/\n\s+container:/)
    expect(workflow).toContain('runs-on: ${{ matrix.os }}')
    for (const flow of ['flow: sh', 'flow: cmd', 'flow: ps1']) expect(workflow).toContain(flow)
    expect(workflow).toContain('--expect-non-container')
    expect(workflow).toContain("if: runner.os == 'Linux'")
  })

  it('takes the product only from the release download and the harness only from a sparse checkout', () => {
    const checkout = workflow.slice(workflow.indexOf('actions/checkout@'), workflow.indexOf('actions/setup-node@'))
    expect(checkout).toContain('persist-credentials: false')
    expect(checkout).toContain('sparse-checkout')
    expect(checkout).toContain('scripts/release/qualify-package.mjs')
    expect(checkout).not.toContain('ref:')
    expect(workflow).not.toMatch(/release\.yml|gh release|gh api|curl |wget /)
    expect(workflow).not.toMatch(/github\.com\/(?!sterzuccio\/scattafrase)/)
    expect(workflow).toContain('node-version: \'24\'')
    // The harness is the only place that knows the download URL, and it is fixed to the distribution repository.
    const harness = read('scripts/release/qualify-package.mjs')
    expect(harness).toContain("const REPOSITORY = 'sterzuccio/scattafrase'")
    expect(harness).not.toMatch(/process\.env\.(GITHUB_TOKEN|GH_TOKEN)/)
  })

  it('always cleans up, summarises and uploads', () => {
    for (const name of ['Summary', 'Stop leftover servers', 'Upload results']) {
      const start = workflow.indexOf(`- name: ${name}`)
      expect(start, name).toBeGreaterThan(-1)
      expect(workflow.slice(start, start + 200), name).toContain('if: always()')
    }
  })
})
