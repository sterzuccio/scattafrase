import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { classify, classifyPath, JOBS, realDeps, renderOutputs, resolveChangedPaths } from '../../scripts/release/ci-changes.mjs'
import { summarize } from '../../scripts/release/ci-status.mjs'

const MANIFEST_IMAGES = ['docs/images/home.png', 'docs/images/editor.png', 'README.md', 'CHANGELOG.md', 'docs/INSTALL.md', 'docs/en/USER_GUIDE.md', 'examples/', 'app/']
const selected = (paths: string[] | null) => {
  const plan = classify(paths, { manifestIncludes: MANIFEST_IMAGES })
  return { plan, jobs: JOBS.filter((job) => (plan as Record<string, unknown>)[job] === true) }
}

describe('CI job selection by changed paths', () => {
  it('README, guides and community files only: fast path (quick checks only)', () => {
    const { plan, jobs } = selected(['CONTRIBUTING.md', 'SECURITY.md', 'docs/RELEASING.md', '.github/ISSUE_TEMPLATE/bug.yml', '.github/PULL_REQUEST_TEMPLATE.md', '.github/CODEOWNERS', '.github/dependabot.yml'])
    expect(jobs).toEqual([])
    expect(plan.mode).toBe('partial')
  })

  it('README-only and shipped guides: package job (the archive and the offline manual links change)', () => {
    expect(selected(['README.md']).jobs).toEqual(['package'])
    expect(selected(['CHANGELOG.md', 'docs/INSTALL.md', 'docs/en/USER_GUIDE.md']).jobs).toEqual(['package'])
    expect(selected(['docs/content/it/README.md']).jobs).toEqual([])
  })

  it('examples are shipped and read at runtime: wheels, games and presets run the application, phrases run dataset and package', () => {
    expect(selected(['examples/wheels/standard.json']).jobs).toEqual(['app', 'browser'])
    expect(selected(['examples/games/classic.json']).jobs).toEqual(['app', 'browser'])
    expect(selected(['examples/phrases/it/level-1.json']).jobs).toEqual(['package', 'dataset'])
    expect(selected(['examples/other/new.json']).jobs).toEqual(['app', 'browser'])
  })

  it('a documentation screenshot only: fast path; a screenshot shipped in the package: package job', () => {
    expect(selected(['docs/images/unreferenced.png']).jobs).toEqual([])
    expect(selected(['docs/images/home.png']).jobs).toEqual(['package'])
  })

  it('DATASET_MANIFEST.json only: dataset job, never the application or browser jobs', () => {
    expect(selected(['docs/content/DATASET_MANIFEST.json']).jobs).toEqual(['dataset'])
    expect(selected(['docs/content/CATEGORY_REGISTRY.json']).jobs).toEqual(['dataset'])
  })

  it('STATISTICS.json only: dataset job', () => {
    expect(selected(['docs/content/it/STATISTICS.json']).jobs).toEqual(['dataset'])
    expect(selected(['docs/content/it/README.md']).jobs).toEqual([])
  })

  it('SBOM only: sbom job', () => {
    expect(selected(['docs/sbom/scattafrase.cdx.json']).jobs).toEqual(['sbom'])
  })

  it('catalogue and example files: dataset job', () => {
    expect(selected(['examples/phrases/it/level-1.json']).jobs).toEqual(['package', 'dataset'])
    expect(selected(['examples/wheels/standard.json', 'docs/content/it/STATISTICS.json']).jobs).toEqual(['app', 'browser'])
  })

  it('code: application and browser jobs, platform jobs only for platform-sensitive files', () => {
    expect(selected(['app/pages/index.vue']).jobs).toEqual(['app', 'browser'])
    expect(selected(['server/api/health.get.ts', 'tests/unit/x.test.ts', 'nuxt.config.ts']).jobs).toEqual(['app', 'browser', 'platform'])
    expect(selected(['playwright.config.ts']).jobs).toEqual(['app', 'browser'])
  })

  it('lockfile, npm configuration, packaging and migrations: everything including platform smoke', () => {
    for (const path of ['package-lock.json', 'package.json', '.npmrc', '.nvmrc', 'packaging/release-manifest.json', 'database/migrations/0001_baseline.sql', 'bootstrap/install.sh']) {
      expect(selected([path]).jobs, path).toEqual(['app', 'browser', 'platform'])
    }
  })

  it('workflows run the full application and platform path', () => {
    expect(selected(['.github/workflows/ci.yml']).jobs).toEqual(['app', 'browser', 'platform'])
    expect(selected(['.github/workflows/release.yml']).jobs).toEqual(['app', 'browser', 'platform'])
  })

  it('release tooling and licence files: package job (pack, verify, drill)', () => {
    expect(selected(['scripts/release/ci-changes.mjs']).jobs).toEqual(['package'])
    expect(selected(['LICENSE']).jobs).toEqual(['package'])
    expect(selected(['NOTICE.md']).jobs).toEqual(['package'])
    expect(selected(['docs/THIRD_PARTY_LICENSES.md']).jobs).toEqual(['package'])
  })

  it('mixed pull request: union of the jobs, light jobs subsumed by the application job', () => {
    expect(selected(['CONTRIBUTING.md', 'docs/content/DATASET_MANIFEST.json', 'docs/sbom/scattafrase.cdx.json']).jobs).toEqual(['dataset', 'sbom'])
    expect(selected(['README.md', 'app/pages/index.vue', 'docs/content/DATASET_MANIFEST.json', 'docs/sbom/scattafrase.cdx.json']).jobs).toEqual(['app', 'browser'])
    expect(selected(['scripts/release/lib.mjs', 'docs/sbom/scattafrase.cdx.json']).jobs).toEqual(['package'])
  })

  it('anything unclassified selects the full path', () => {
    const { plan, jobs } = selected(['CONTRIBUTING.md', 'mystery/new-thing.bin'])
    expect(jobs).toEqual(['app', 'browser', 'platform'])
    expect(plan.mode).toBe('full')
    expect(plan.reason).toContain('mystery/new-thing.bin')
    expect(classifyPath('docs/unlisted-data.json')).toBeNull()
  })

  it('unknown or empty change sets select the full path', () => {
    expect(selected(null).jobs).toEqual(['app', 'browser', 'platform'])
    expect(selected([]).jobs).toEqual(['app', 'browser', 'platform'])
    expect(renderOutputs(classify(null, { unknownReason: 'first push' }))).toContain('mode=full')
  })
})

describe('changed-file resolution', () => {
  const A = 'a'.repeat(40)
  const B = 'b'.repeat(40)
  type Handler = (args: string[]) => string
  const fake = (handlers: Record<string, Handler>, ghResult?: string | Error) => ({
    git: (...args: string[]) => {
      const handler = handlers[args[0] as string]
      if (!handler) throw new Error(`unexpected git ${args.join(' ')}`)
      return handler(args)
    },
    gh: (..._args: string[]) => {
      if (ghResult instanceof Error) throw ghResult
      if (ghResult === undefined) throw new Error('no gh')
      return ghResult
    }
  })
  const healthy: Record<string, Handler> = {
    'rev-parse': () => 'false\n',
    'cat-file': () => '',
    'merge-base': () => '',
    diff: () => 'README.md\0docs/INSTALL.md\0'
  }

  it('first push (all-zero before) cannot be determined', () => {
    const result = resolveChangedPaths({ event: 'push', base: '0'.repeat(40), head: B }, fake(healthy))
    expect(result.paths).toBeNull()
    expect(classify(result.paths, { unknownReason: result.reason }).mode).toBe('full')
  })

  it('workflow_dispatch and other events run everything', () => {
    expect(resolveChangedPaths({ event: 'workflow_dispatch', base: A, head: B }, fake(healthy)).paths).toBeNull()
    expect(resolveChangedPaths({ event: 'pull_request', base: '', head: B }, fake(healthy)).paths).toBeNull()
  })

  it('pull request: uses the three-dot merge-base diff', () => {
    const seen: string[][] = []
    const deps = fake({ ...healthy, diff: (args) => (seen.push(args), 'a.md\0') })
    expect(resolveChangedPaths({ event: 'pull_request', base: A, head: B }, deps).paths).toEqual(['a.md'])
    expect(seen[0]).toContain(`${A}...${B}`)
  })

  it('git history unavailable (shallow or commit missing) without an API fallback: unknown', () => {
    expect(resolveChangedPaths({ event: 'pull_request', base: A, head: B }, fake({ ...healthy, 'rev-parse': () => 'true\n' })).paths).toBeNull()
    const missing = fake({ ...healthy, 'cat-file': () => { throw new Error('missing object') } })
    expect(resolveChangedPaths({ event: 'pull_request', base: A, head: B }, missing).paths).toBeNull()
    expect(resolveChangedPaths({ event: 'push', base: A, head: B }, missing).paths).toBeNull()
  })

  it('pull request without a merge-base falls back to the API list, including renamed paths', () => {
    const noBase = fake({ ...healthy, 'merge-base': () => { throw new Error('no merge base') } }, 'docs/content/DATASET_MANIFEST.json\nold/name.md\nnew/name.md\n')
    const result = resolveChangedPaths({ event: 'pull_request', base: A, head: B, pr: '7', repo: 'owner/repo', token: 'x' }, noBase)
    expect(result.paths).toEqual(['docs/content/DATASET_MANIFEST.json', 'old/name.md', 'new/name.md'])
    expect(result.reason).toContain('API')
  })

  it('an API failure or a possibly truncated API list runs everything', () => {
    const shallow = { ...healthy, 'rev-parse': () => 'true\n' }
    expect(resolveChangedPaths({ event: 'pull_request', base: A, head: B, pr: '7', repo: 'o/r', token: 'x' }, fake(shallow, new Error('403'))).paths).toBeNull()
    const huge = Array.from({ length: 3000 }, (_, index) => `f${index}.md`).join('\n')
    expect(resolveChangedPaths({ event: 'pull_request', base: A, head: B, pr: '7', repo: 'o/r', token: 'x' }, fake(shallow, huge)).paths).toBeNull()
  })

  it('push: a force-push (old commit not an ancestor) runs everything', () => {
    const forced = fake({ ...healthy, 'merge-base': (args) => { if (args.includes('--is-ancestor')) throw new Error('not ancestor'); return '' } })
    const result = resolveChangedPaths({ event: 'push', base: A, head: B }, forced)
    expect(result.paths).toBeNull()
    expect(result.reason).toContain('force-push')
    expect(resolveChangedPaths({ event: 'push', base: A, head: B }, fake(healthy)).paths).toEqual(['README.md', 'docs/INSTALL.md'])
  })

  describe('with a real temporary git repository', () => {
    const root = mkdtempSync(join(tmpdir(), 'ci-changes-'))
    afterAll(() => rmSync(root, { recursive: true, force: true }))
    const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: { ...process.env, ...identity } }).trim()
    const commit = (file: string, message: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), message)
      git('add', '-A')
      git('commit', '-q', '-m', message)
      return git('rev-parse', 'HEAD')
    }
    const deps = { git: (...args: string[]) => realDeps.git('-C', root, ...args), gh: realDeps.gh }

    it('three-dot diff ignores what main gained after the branch point', () => {
      git('init', '-q', '-b', 'main')
      commit('README.md', 'one')
      git('switch', '-q', '-c', 'feature')
      const head = commit('docs/content/DATASET_MANIFEST.json', 'dataset')
      git('switch', '-q', 'main')
      const mainTip = commit('app/pages/index.vue', 'main moved on')
      const result = resolveChangedPaths({ event: 'pull_request', base: mainTip, head }, deps)
      expect(result.paths).toEqual(['docs/content/DATASET_MANIFEST.json'])
      expect(classify(result.paths).dataset).toBe(true)
      expect(classify(result.paths).app).toBe(false)
    })

    it('push diff of a fast-forward', () => {
      git('switch', '-q', 'main')
      const before = git('rev-parse', 'HEAD')
      const after = commit('docs/sbom/scattafrase.cdx.json', 'sbom')
      expect(resolveChangedPaths({ event: 'push', base: before, head: after }, deps).paths).toEqual(['docs/sbom/scattafrase.cdx.json'])
    })
  })
})

describe('release workflow hardening', () => {
  it('does not restore a dependency cache in the job that builds the release assets', () => {
    const dir = existsSync(new URL('../../.github/workflows/ci.yml', import.meta.url)) ? '.github/workflows' : 'export/overlay/.github/workflows'
    const release = readFileSync(new URL(`../../${dir}/release.yml`, import.meta.url), 'utf8')
    expect(release).not.toMatch(/\n\s+cache:\s/)
    // setup-node enables an automatic npm cache by default; every use in this workflow switches it off.
    expect(release.match(/actions\/setup-node@/g)?.length).toBe(release.match(/package-manager-cache: false/g)?.length)
  })
})

describe('local test gate', () => {
  it('runs the canonical dataset validation, so an inconsistent catalogue cannot be reported as PASS', () => {
    const gate = readFileSync(new URL('../../bootstrap/scripts/test-gate.mjs', import.meta.url), 'utf8')
    expect(gate).toContain("'npm run content:validate'")
    expect(gate.indexOf('content:validate')).toBeLessThan(gate.indexOf("'npm run build'"))
  })
})

describe('CI aggregate status', () => {
  const ok = { result: 'success' }
  const skipped = { result: 'skipped' }
  type Need = { result: string; outputs?: Record<string, string> }
  const needs = (flags: Record<string, string>, results: Record<string, Need> = {}) => {
    const out: Record<string, string> = { app: 'false', browser: 'false', platform: 'false', package: 'false', dataset: 'false', sbom: 'false', mode: 'partial', ...flags }
    const jobs: Record<string, Need> = { changes: { result: 'success', outputs: out }, quick: ok }
    for (const job of JOBS) jobs[job] = out[job] === 'true' ? ok : skipped
    return { ...jobs, ...results }
  }

  it('passes when every required job succeeded and the others were legitimately skipped', () => {
    expect(summarize(needs({})).ok).toBe(true)
    expect(summarize(needs({ dataset: 'true' })).ok).toBe(true)
    expect(summarize(needs({ app: 'true', browser: 'true', platform: 'true' })).ok).toBe(true)
  })

  it('fails when a required job failed', () => {
    expect(summarize(needs({ app: 'true' }, { app: { result: 'failure' } }))).toMatchObject({ ok: false, failed: ['app=failure (required)'] })
    expect(summarize(needs({}, { quick: { result: 'failure' } })).ok).toBe(false)
  })

  it('fails when a required job was cancelled', () => {
    expect(summarize(needs({ browser: 'true' }, { browser: { result: 'cancelled' } })).failed).toEqual(['browser=cancelled (required)'])
    expect(summarize(needs({}, { changes: { result: 'cancelled', outputs: { app: 'false', browser: 'false', platform: 'false', package: 'false', dataset: 'false', sbom: 'false' } } })).ok).toBe(false)
  })

  it('fails when a required job was wrongly skipped (no misleading green)', () => {
    const result = summarize(needs({ dataset: 'true' }, { dataset: skipped }))
    expect(result.ok).toBe(false)
    expect(result.failed).toEqual(['dataset=skipped (required)'])
    expect(summarize(needs({ sbom: 'true' }, { sbom: skipped })).ok).toBe(false)
  })

  it('accepts a skipped job that the classification did not require, and a policy skip only when allowed', () => {
    expect(summarize(needs({ dataset: 'true' }, { app: skipped, browser: skipped, platform: skipped })).ok).toBe(true)
    const privateSkip = needs({ platform: 'true' }, { platform: skipped })
    expect(summarize(privateSkip).ok).toBe(false)
    expect(summarize(privateSkip, { allowedSkips: ['platform'] })).toMatchObject({ ok: true, notes: ['platform skipped by policy'] })
    expect(summarize(needs({ app: 'true' }, { app: skipped }), { allowedSkips: ['platform'] }).ok).toBe(false)
  })

  it('fails when a job that was not required still failed or was cancelled', () => {
    expect(summarize(needs({}, { sbom: { result: 'failure' } })).ok).toBe(false)
    expect(summarize(needs({}, { package: { result: 'cancelled' } })).ok).toBe(false)
  })

  it('fails when the classification produced no (or invalid) output or a job result is missing', () => {
    expect(summarize({ changes: { result: 'success', outputs: {} }, quick: ok }).ok).toBe(false)
    expect(summarize({ changes: { result: 'failure' }, quick: ok }).ok).toBe(false)
    expect(summarize(needs({ app: 'maybe' })).ok).toBe(false)
    const missing = needs({})
    delete (missing as Record<string, unknown>).dataset
    expect(summarize(missing).failed).toContain('dataset=missing')
    expect(summarize({}).ok).toBe(false)
  })
})

describe('ci.yml, release.yml and the scripts agree', () => {
  // In the distributed tree the workflows live in .github/workflows; the development repository keeps them under the export overlay.
  const workflowsDir = existsSync(new URL('../../.github/workflows/ci.yml', import.meta.url)) ? '.github/workflows' : 'export/overlay/.github/workflows'
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  const ci = read(`${workflowsDir}/ci.yml`)
  const release = read(`${workflowsDir}/release.yml`)
  const jobBlock = (text: string, name: string) => {
    const start = text.indexOf(`\n  ${name}:\n`)
    expect(start, `job ${name}`).toBeGreaterThan(-1)
    const next = text.slice(start + 1).search(/\n  [a-z-]+:\n/)
    return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next)
  }
  const jobNames = [...ci.slice(ci.indexOf('\njobs:')).matchAll(/^ {2}([a-z-]+):$/gm)].map((match) => match[1])

  it('ci-status needs every other job, and the selectable jobs are exactly the ci-changes outputs', () => {
    const needs = /needs: \[([^\]]+)\]/.exec(jobBlock(ci, 'ci-status'))?.[1]?.split(',').map((item) => item.trim()) ?? []
    expect([...needs].sort()).toEqual(jobNames.filter((name) => name !== 'ci-status').sort())
    expect(needs.filter((name) => name !== 'changes' && name !== 'quick').sort()).toEqual([...JOBS].sort())
    const outputs = [...jobBlock(ci, 'changes').matchAll(/^ {6}([a-z]+): \$\{\{ steps\.classify\.outputs\.([a-z]+) \}\}$/gm)]
    expect(outputs.map((match) => match[1]).sort()).toEqual([...JOBS].sort())
    for (const match of outputs) expect(match[1]).toBe(match[2])
  })

  it('every job `if:` reads an existing changes output and each selectable job has exactly its own flag', () => {
    for (const job of JOBS) expect(jobBlock(ci, job), job).toContain(`needs.changes.outputs.${job} == 'true'`)
    for (const match of ci.matchAll(/needs\.changes\.outputs\.([a-z]+)/g)) expect(JOBS).toContain(match[1])
    expect(jobBlock(ci, 'quick')).not.toContain('if:')
  })

  it('the platform quota policy in `if:` and ALLOWED_SKIPS agree', () => {
    expect(jobBlock(ci, 'platform')).toContain("!github.event.repository.private || github.event_name == 'workflow_dispatch'")
    expect(jobBlock(ci, 'ci-status')).toContain("(github.event.repository.private && github.event_name != 'workflow_dispatch') && 'platform' || ''")
  })

  it('the release workflow fails (not skips) when started from another ref, and every release job is gated', () => {
    expect(jobBlock(release, 'guard')).toContain('exit 1')
    expect(jobBlock(release, 'guard')).toContain('refs/heads/main')
    expect(jobBlock(release, 'build')).toContain('needs: guard')
    expect(jobBlock(release, 'build')).not.toMatch(/\n {4}if:/)
    expect(jobBlock(release, 'release')).toContain('needs: [build, macos, build-windows, test-windows, linux, docker-arm64, docker-amd64]')
    expect(jobBlock(release, 'release')).toContain("if: ${{ !cancelled() && needs.build.result == 'success' }}")
    // every optional asset job is gated by the guard and by its own boolean input, and none can create a tag or a release
    for (const job of ['macos', 'build-windows', 'linux', 'docker-arm64', 'docker-amd64']) {
      expect(jobBlock(release, job)).toContain('needs: guard')
      expect(jobBlock(release, job)).toMatch(/if: \$\{\{ inputs\.include-/)
      expect(jobBlock(release, job)).not.toMatch(/contents: write|attestations: write|gh release|gh api/)
    }
    expect(jobBlock(release, 'release')).toContain('environment: release')
  })
  describe('release workflow security', () => {
    const uses = [...release.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1])
    const guardScript = () => {
      const block = jobBlock(release, 'guard')
      return block.slice(block.indexOf('run: |\n') + 'run: |\n'.length).split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n')
    }
    const sha = 'a'.repeat(40)
    const runGuard = (env: Record<string, string>) => {
      try {
        execFileSync('bash', ['-c', guardScript()], { env: { PATH: process.env.PATH ?? '', ...env }, stdio: 'pipe' })
        return { ok: true, out: '' }
      } catch (error) {
        const e = error as { stdout?: Buffer; stderr?: Buffer }
        return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
      }
    }
    const good = { REF: 'refs/heads/main', EVENT_SHA: sha, INPUT_SHA: sha, INPUT_VERSION: '2.0.0-rc.1', INPUT_PRERELEASE: 'true' }

    it('is started by hand only, never by push, tag or pull_request_target, and has no cache', () => {
      const on = release.slice(release.indexOf('\non:'), release.indexOf('\npermissions:'))
      expect(on).toMatch(/workflow_dispatch:/)
      expect(on).not.toMatch(/\n {2}(push|pull_request|pull_request_target|schedule|release|create):/)
      expect(release).not.toContain('pull_request_target')
      expect(release).not.toMatch(/\n\s+cache:\s/)
      expect(release.match(/actions\/setup-node@/g)?.length).toBe(release.match(/package-manager-cache: false/g)?.length)
    })

    it('never checks out or runs anything chosen by an input: only the commit of the event', () => {
      const checkoutRefs = [...release.matchAll(/uses: actions\/checkout@[^\n]*\n\s+with:\n((?:\s+[a-z-]+:[^\n]*\n)+)/g)].map((m) => m[1])
      expect(checkoutRefs.length).toBe(8) // build, release, five asset jobs and the Windows native test
      for (const block of checkoutRefs) {
        expect(block).toContain('ref: ${{ github.sha }}')
        expect(block).toContain('persist-credentials: false')
        expect(block).not.toContain('inputs.')
      }
      // The sha input is read only by the guard job, which has no checkout.
      expect(jobBlock(release, 'build')).not.toContain('inputs.sha')
      expect(jobBlock(release, 'release')).not.toContain('inputs.sha')
      expect(jobBlock(release, 'guard')).not.toContain('actions/checkout')
      expect(jobBlock(release, 'guard')).toContain('INPUT_SHA: ${{ inputs.sha }}')
    })

    it('pins every action to a full commit hash and keeps write permissions to the authorised job', () => {
      for (const use of uses) expect(use, use).toMatch(/@[0-9a-f]{40}$/)
      expect(release).toMatch(/\npermissions:\n {2}contents: read\n/)
      expect(jobBlock(release, 'guard')).not.toContain('permissions:')
      expect(jobBlock(release, 'build')).not.toContain('permissions:')
      const releaseJob = jobBlock(release, 'release')
      expect(releaseJob).toContain('environment: release')
      expect(releaseJob).toContain('contents: write')
      expect(release.match(/contents: write/g)?.length).toBe(1)
    })

    it('verifies the assets before publishing and only ever drafts: annotated tag, draft, pre-release never Latest', () => {
      const build = jobBlock(release, 'build')
      expect(build.indexOf('verify-assets')).toBeGreaterThan(-1)
      const releaseJob = jobBlock(release, 'release')
      expect(releaseJob.indexOf('verify-assets')).toBeLessThan(releaseJob.indexOf('gh api "repos/${REPOSITORY}/git/tags"'))
      expect(releaseJob).toContain('-f type=commit')
      expect(releaseJob).toContain('--draft')
      expect(releaseJob).toContain('--latest=false')
      expect(releaseJob).toContain('--verify-tag')
      expect(releaseJob).not.toMatch(/--draft=false|gh release (edit|upload)/)
    })

    it('guard accepts only main, the exact event commit, a valid version and a coherent pre-release flag', () => {
      expect(runGuard(good).ok).toBe(true)
      expect(runGuard({ ...good, INPUT_VERSION: '2.0.0', INPUT_PRERELEASE: 'false' }).ok).toBe(true)
      const bad: Array<[Record<string, string>, RegExp]> = [
        [{ REF: 'refs/heads/feature' }, /refs\/heads\/main/],
        [{ REF: 'refs/tags/v1' }, /refs\/heads\/main/],
        [{ INPUT_SHA: '' }, /40-character/],
        [{ INPUT_SHA: 'abc' }, /40-character/],
        [{ INPUT_SHA: 'A'.repeat(40) }, /40-character/],
        [{ INPUT_SHA: 'b'.repeat(40) }, /not the commit this run started on/],
        [{ INPUT_VERSION: 'v2.0.0-rc.1' }, /X\.Y\.Z/],
        [{ INPUT_VERSION: '2.0' }, /X\.Y\.Z/],
        [{ INPUT_VERSION: '2.0.0-rc.1; echo x' }, /X\.Y\.Z/],
        [{ INPUT_PRERELEASE: 'false' }, /must be true/],
        [{ INPUT_VERSION: '2.0.0', INPUT_PRERELEASE: 'true' }, /must be false/]
      ]
      for (const [override, message] of bad) {
        const result = runGuard({ ...good, ...override })
        expect(result.ok, JSON.stringify(override)).toBe(false)
        expect(result.out, JSON.stringify(override)).toMatch(message)
      }
    })
  })

  it('CodeQL can be started by hand but still skips while the repository is private', () => {
    const codeql = read(`${workflowsDir}/codeql.yml`)
    expect(codeql).toMatch(/\n {2}workflow_dispatch:/)
    expect(jobBlock(codeql, 'analyze')).toContain('!github.event.repository.private')
    expect(codeql).not.toContain('pull_request_target')
  })
})
