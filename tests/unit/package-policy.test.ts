import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { findInstallScriptPolicyGaps, findLockfileRootDrift, npmPolicyProblem, parseNpmrc, unsupportedNode, unsupportedPlatform } from '../../bootstrap/scripts/package-policy.mjs'

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const npmrc = read('.npmrc')

const clone = <T>(value: T): T => structuredClone(value)

describe('lockfile root sync', () => {
  it('the committed lockfile matches package.json', () => {
    expect(findLockfileRootDrift(pkg, lock)).toEqual([])
  })

  it('detects toolchain engines drift (review finding)', () => {
    const stale = clone(lock)
    stale.packages[''].engines = { node: '>=24 <26', npm: '>=11' }
    expect(findLockfileRootDrift(pkg, stale)).toEqual([expect.stringMatching(/^engines: package\.json .*>=24\.15\.0 <25.* != package-lock\.json .*>=24 <26/)])
  })

  it('detects dependency, name and install-script flag drift', () => {
    const stale = clone(lock)
    stale.packages[''].dependencies = { ...stale.packages[''].dependencies, zod: '4.0.0' }
    stale.packages[''].name = 'other'
    delete stale.packages[''].hasInstallScript
    const drift = findLockfileRootDrift(pkg, stale)
    expect(drift).toHaveLength(3)
    expect(drift.join('\n')).toMatch(/name:[\s\S]*dependencies:[\s\S]*hasInstallScript/)
  })

  it('requires a root package entry', () => {
    expect(findLockfileRootDrift(pkg, { packages: {} })).toEqual([expect.stringMatching(/no root package entry/)])
  })
})

describe('install-script policy', () => {
  it('the repository policy is strict and covers every locked install script', () => {
    expect(parseNpmrc(npmrc)['strict-allow-scripts']).toBe('true')
    expect(findInstallScriptPolicyGaps(pkg, lock, npmrc)).toEqual([])
  })

  it('every decision is an explicit denial (no approved install scripts)', () => {
    expect(Object.values(pkg.allowScripts)).toEqual(Object.values(pkg.allowScripts).map(() => false))
  })

  it.each([
    ['missing .npmrc', ''],
    ['strict mode off', 'strict-allow-scripts=false\n'],
    ['strict mode commented out', '# strict-allow-scripts=true\n']
  ])('fails when %s', (_label, text) => {
    expect(findInstallScriptPolicyGaps(pkg, lock, text)).toEqual([expect.stringMatching(/strict-allow-scripts=true/)])
  })

  it('flags a locked package with install scripts but no decision', () => {
    const withNew = clone(lock)
    withNew.packages['node_modules/new-native'] = { version: '1.2.3', hasInstallScript: true }
    expect(findInstallScriptPolicyGaps(pkg, withNew, npmrc)).toEqual(['new-native@1.2.3 declares install scripts but has no allowScripts decision'])
  })

  it('accepts version-pinned decisions and rejects stale or non-boolean entries', () => {
    const withNew = clone(lock)
    withNew.packages['node_modules/@scope/native'] = { version: '2.0.0', hasInstallScript: true }
    const policy = { ...pkg.allowScripts, '@scope/native@2.0.0': true }
    expect(findInstallScriptPolicyGaps({ ...pkg, allowScripts: policy }, withNew, npmrc)).toEqual([])

    const stale = { ...pkg.allowScripts, 'not-installed': false, esbuild: 'no' }
    expect(findInstallScriptPolicyGaps({ ...pkg, allowScripts: stale }, lock, npmrc)).toEqual([
      'allowScripts["esbuild"] must be true or false',
      'allowScripts["not-installed"] does not match any package in package-lock.json'
    ])
  })
})

describe('supported platforms', () => {
  it('accepts 64-bit macOS, Linux (Raspberry Pi OS 64 bit included) and Windows', () => {
    for (const [platform, arch] of [['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64'], ['linux', 'arm64'], ['win32', 'x64']]) {
      expect(unsupportedPlatform(platform, arch), `${platform} ${arch}`).toBeNull()
    }
  })

  it('refuses 32-bit systems and armv7 up front (no source-build fallback)', () => {
    expect(unsupportedPlatform('linux', 'arm')).toMatch(/Raspberry Pi OS 32 bit e armv7 non sono supportati/)
    expect(unsupportedPlatform('linux', 'ia32')).toMatch(/architettura non supportata/)
    expect(unsupportedPlatform('freebsd', 'x64')).toMatch(/sistema operativo non supportato/)
  })
})

describe('toolchain before any TypeScript is loaded', () => {
  it('accepts Node.js 24.15+ on the 24 line only', () => {
    expect(unsupportedNode('24.15.0')).toBeNull()
    expect(unsupportedNode('v24.21.0')).toBeNull()
    for (const version of ['18.20.8', '20.19.1', '22.15.0', '24.14.1', '25.0.0', '26.1.0']) expect(unsupportedNode(version), version).toMatch(/Node\.js 24 LTS \(>= 24\.15\.0\) richiesto/)
  })

  it('requires an npm that knows and applies strict-allow-scripts', () => {
    expect(npmPolicyProblem({ 'strict-allow-scripts': true, 'allow-scripts': null })).toBeNull()
    expect(npmPolicyProblem({ 'ignore-scripts': false })).toMatch(/non supporta strict-allow-scripts/)
    expect(npmPolicyProblem(null)).toMatch(/non supporta strict-allow-scripts/)
    expect(npmPolicyProblem({ 'strict-allow-scripts': false })).toMatch(/non attivo/)
  })
})

