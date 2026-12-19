// Decides which CI jobs a change set needs (the single source of truth for job selection).
// ci-status.mjs re-reads the same outputs, so a required job that did not run can never look green.
//
//   env: EVENT (pull_request|push|workflow_dispatch|...), BASE, HEAD (commit hashes),
//        PR_NUMBER, REPOSITORY, GH_TOKEN (optional: changed-files API fallback), GITHUB_OUTPUT
//   outputs: app, browser, platform, package, dataset, sbom  (true|false)
//            mode (full|partial) and reason (why the plan was chosen)
//
// Rules: every path is classified by the first matching rule below; the jobs of all paths are
// united. A path that matches no rule, or a change set that cannot be determined (first push,
// force-push, shallow history, missing merge-base, API failure), selects the FULL path.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

/** @typedef {{ app: boolean, browser: boolean, platform: boolean, package: boolean, dataset: boolean, sbom: boolean, mode: string, reason: string }} Plan */
/** @type {string[]} */
export const JOBS = ['app', 'browser', 'platform', 'package', 'dataset', 'sbom']

// Job sets. `quick` (hygiene, links, metadata tests, actionlint) runs for every change and is not listed.
const NONE = []
const SBOM = ['sbom'] // sbom:check + its unit test
const DATASET = ['dataset'] // content:validate + dataset unit tests + sbom:check
const PACKAGE = ['package'] // release:pack + release:verify + release drill + sbom:check
const CODE = ['app', 'browser']
const CODE_PLATFORM = ['app', 'browser', 'platform']

/** [pattern, jobs, label]: the first match wins. */
export const RULES = [
  [/^\.github\/workflows\//, CODE_PLATFORM, 'workflow'],
  [/^\.github\/dependabot\.yml$/, NONE, 'dependabot configuration'],
  [/^\.github\/(?:ISSUE_TEMPLATE|DISCUSSION_TEMPLATE)\//, NONE, 'community template'],
  [/^\.github\/(?:CODEOWNERS|FUNDING\.yml|labels\.yml|PULL_REQUEST_TEMPLATE\.md)$/, NONE, 'community file'],
  [/^\.github\/[^/]+\.md$/, NONE, 'community document'],
  [/^docs\/sbom\//, SBOM, 'SBOM'],
  [/^docs\/content\/.*\.(?:json|csv)$/i, DATASET, 'dataset manifest, registry, statistics or ledger'],
  // Examples are shipped in the package and read at runtime (server/lib/startup.ts): wheels, games and presets are
  // loaded by the game and the browser tests, phrase catalogues are checked by the dataset job and by pack/verify.
  [/^examples\/(?:wheels|games|presets)\//, [...CODE, ...DATASET], 'runtime example definitions'],
  [/^examples\/phrases\//, [...DATASET, ...PACKAGE], 'catalogue phrase files'],
  [/^examples\//, [...CODE, ...DATASET], 'other example files'],
  [/^scripts\/content\//, DATASET, 'dataset tooling'],
  [/^scripts\/sbom\//, SBOM, 'SBOM tooling'],
  [/^scripts\/release\//, PACKAGE, 'release and CI tooling'],
  [/^(?:LICENSE|COPYING|NOTICE|THIRD_PARTY_LICENSES)(?:\.[a-z]+)?$/i, PACKAGE, 'licence file'],
  [/^docs\/(?:THIRD_PARTY_LICENSES|DEPENDENCIES)\.md$/, PACKAGE, 'licence and dependency inventory'],
  [/^packaging\//, CODE_PLATFORM, 'packaging and release manifest'],
  [/^(?:package(?:-lock)?\.json|\.npmrc|\.nvmrc)$/, CODE_PLATFORM, 'npm configuration and lockfile'],
  [/^(?:bootstrap|database)\//, CODE_PLATFORM, 'bootstrap and database schema'],
  [/^server\/lib\/ops\//, CODE_PLATFORM, 'operator tooling'],
  [/^nuxt\.config\.ts$/, CODE_PLATFORM, 'build configuration'],
  [/\.(?:md|markdown)$/i, NONE, 'Markdown'],
  [/^(?:app|server|shared|modules|i18n|public|data)\//, CODE, 'application source and runtime assets'],
  [/^(?:vitest(?:\.production)?\.config|playwright\.config)\.ts$/, CODE, 'test configuration'],
  [/^tsconfig(?:\.[\w-]+)?\.json$/, CODE, 'TypeScript configuration'],
  [/^tests\//, CODE, 'tests'],
  [/^(?:\.gitattributes|\.gitignore|\.env\.example)$/, CODE, 'repository configuration']
]

const IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/i

/**
 * Classifies one path. `manifestIncludes` are the release-manifest entries (images shipped in the package).
 * @param {string} path
 * @param {string[]} [manifestIncludes]
 */
export function classifyPath(path, manifestIncludes = []) {
  const shipped = manifestIncludes.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : entry === path))
  if (path.startsWith('docs/') && IMAGE.test(path)) {
    return shipped ? { jobs: PACKAGE, label: 'image shipped in the package' } : { jobs: NONE, label: 'documentation image' }
  }
  for (const [pattern, jobs, label] of RULES) {
    if (!pattern.test(path)) continue
    // A documentation-only class that the release manifest ships (README, CHANGELOG, guides) changes the archive
    // and the offline manual links, so pack, verify and the link tests must run.
    if (jobs.length === 0 && shipped) return { jobs: PACKAGE, label: `${label} shipped in the package` }
    return { jobs, label }
  }
  return null
}

/** @type {(reason: string) => Plan} */
const fullPlan = (reason) => ({ app: true, browser: true, platform: true, package: false, dataset: false, sbom: false, mode: 'full', reason })

/**
 * `paths` is null when the changed files cannot be determined.
 * @param {string[] | null | undefined} paths
 * @param {{ manifestIncludes?: string[], unknownReason?: string }} [options]
 * @returns {Plan}
 */
export function classify(paths, { manifestIncludes = [], unknownReason = 'changed files unknown' } = {}) {
  if (paths === null || paths === undefined) return fullPlan(unknownReason)
  if (paths.length === 0) return fullPlan('no changed files reported')
  /** @type {Record<string, any>} */
  const plan = Object.fromEntries(JOBS.map((job) => [job, false]))
  for (const path of paths) {
    const result = classifyPath(path, manifestIncludes)
    if (!result) return fullPlan(`unclassified path: ${path}`)
    for (const job of result.jobs) plan[job] = true
  }
  // The application job already runs release:pack, release:verify, the release drill, content:validate and sbom:check
  // (so the drill also runs for lockfile, npm configuration, manifest, unknown-path and full runs).
  if (plan.app) Object.assign(plan, { package: false, dataset: false, sbom: false })
  // The package job already runs sbom:check.
  if (plan.package) plan.sbom = false
  return /** @type {Plan} */ ({ ...plan, mode: 'partial', reason: 'selected by path classification' })
}

/** @typedef {{ git: (...args: string[]) => string, gh: (...args: string[]) => string }} Deps */
/** Dependencies are injectable so the tests run offline. @type {Deps} */
export const realDeps = {
  git: (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  gh: (...args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

const ZERO = /^0+$/
const HASH = /^[0-9a-f]{40}$/
const API_FILE_CAP = 3000 // the pull request files API stops listing here

const list = (text) => text.split('\0').filter(Boolean)

/**
 * Returns `{ paths, reason }`; `paths` is null when the change set cannot be determined (full run).
 * pull_request: three-dot diff (merge-base), then the GitHub API list when the history is not usable.
 * push: two-dot diff, only when the old commit is an ancestor (a force-push or unknown commit runs everything).
 * @param {{ event?: string, base?: string, head?: string, pr?: string, repo?: string, token?: string }} input
 * @param {Deps} [deps]
 * @returns {{ paths: string[] | null, reason: string }}
 */
export function resolveChangedPaths({ event, base, head, pr, repo, token }, deps = realDeps) {
  /** @type {(reason: string) => { paths: null, reason: string }} */
  const unknown = (reason) => ({ paths: null, reason })
  if (event !== 'pull_request' && event !== 'push') return unknown(`event ${event || 'unknown'} runs everything`)
  if (!HASH.test(base || '') || ZERO.test(base)) return unknown('no base commit (first push or new branch)')
  if (!HASH.test(head || '')) return unknown('no head commit')

  const gitOk = (...args) => {
    try {
      deps.git(...args)
      return true
    } catch {
      return false
    }
  }
  let shallow = true
  try {
    shallow = deps.git('rev-parse', '--is-shallow-repository').trim() === 'true'
  } catch {
    /* unknown: treat as shallow */
  }
  const haveCommits = gitOk('cat-file', '-e', `${base}^{commit}`) && gitOk('cat-file', '-e', `${head}^{commit}`)

  if (!shallow && haveCommits) {
    if (event === 'pull_request') {
      if (gitOk('merge-base', base, head)) {
        try {
          return { paths: list(deps.git('diff', '--name-only', '--no-renames', '-z', `${base}...${head}`)), reason: 'git merge-base diff' }
        } catch {
          /* fall through to the API */
        }
      }
    } else if (gitOk('merge-base', '--is-ancestor', base, head)) {
      try {
        return { paths: list(deps.git('diff', '--name-only', '--no-renames', '-z', base, head)), reason: 'git diff of the push' }
      } catch {
        return unknown('git diff failed')
      }
    } else {
      return unknown('old commit is not an ancestor (force-push or rewritten history)')
    }
  }

  if (event === 'pull_request' && pr && repo && token) {
    try {
      const out = deps.gh('api', '--paginate', `repos/${repo}/pulls/${pr}/files`, '--jq', '.[] | .filename, (.previous_filename // empty)')
      const paths = [...new Set(out.split('\n').map((line) => line.trim()).filter(Boolean))]
      if (paths.length >= API_FILE_CAP) return unknown('the changed-files API list may be truncated')
      return { paths, reason: 'GitHub API changed-files list' }
    } catch {
      return unknown('git history unavailable and the changed-files API failed')
    }
  }
  return unknown(shallow ? 'shallow history without an API fallback' : 'base or head commit missing from the history')
}

function readManifestIncludes(root) {
  const file = `${root}/packaging/release-manifest.json`
  if (!existsSync(file)) return []
  try {
    return JSON.parse(readFileSync(file, 'utf8')).include ?? []
  } catch {
    return []
  }
}

/** @param {Plan} plan */
export function renderOutputs(plan) {
  return `${[...JOBS.map((job) => `${job}=${/** @type {Record<string, any>} */ (plan)[job]}`), `mode=${plan.mode}`, `reason=${plan.reason.replace(/[\r\n]+/g, ' ')}`].join('\n')}\n`
}

if (process.argv[1]?.endsWith('ci-changes.mjs')) {
  const { paths, reason } = resolveChangedPaths({
    event: process.env.EVENT,
    base: process.env.BASE,
    head: process.env.HEAD,
    pr: process.env.PR_NUMBER,
    repo: process.env.REPOSITORY,
    token: process.env.GH_TOKEN
  })
  const plan = classify(paths, { manifestIncludes: readManifestIncludes(process.cwd()), unknownReason: reason })
  const text = renderOutputs(plan)
  console.log(text.trim().split('\n').join(' | '))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text)
}
