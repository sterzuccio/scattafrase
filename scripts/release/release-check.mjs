// Release checks used by .github/workflows/release.yml (fail closed, offline except the optional remote tag lookup).
//
//   node scripts/release/release-check.mjs inputs      (env VERSION, SHA, PRERELEASE)
//   node scripts/release/release-check.mjs preflight   (env VERSION, SHA; needs git history of the main branch;
//                                                         TAG_LOOKUP=gh + REPOSITORY + GH_TOKEN check remote tags through the API)
//   node scripts/release/release-check.mjs consistency (env VERSION)
//   node scripts/release/release-check.mjs assemble    (env VERSION, DIST_DIR) builds SHA256SUMS and the SBOM asset
//   node scripts/release/release-check.mjs verify-assets (env VERSION, DIST_DIR)
//   node scripts/release/release-check.mjs notes       (env VERSION, SHA, OUT)
//
// Values arrive through the environment only, never through shell interpolation.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  assetNames, buildChecksums, checkAssetNames, checkCommit, checkPrereleaseFlag, checkTagAbsent, ReleaseCheckError,
  renderNotes, validateSha, validateVersion, verifyChecksums, versionProblems
} from './lib.mjs'

// RELEASE_REPO_ROOT lets the offline tests run the checks against a temporary repository.
const root = process.env.RELEASE_REPO_ROOT ? resolve(process.env.RELEASE_REPO_ROOT) : resolve(import.meta.dirname, '..', '..')
const env = (name) => {
  const value = process.env[name]
  if (!value) throw new ReleaseCheckError(`Missing environment variable ${name}.`)
  return value
}
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
const read = (path) => readFileSync(join(root, path), 'utf8')

function gitOk(...args) {
  try {
    execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * Tags of the remote that start with v<version>. Default: `git ls-remote` (offline drills, local bare remotes).
 * In GitHub Actions the checkout has no stored credentials (persist-credentials: false), so a private repository
 * cannot be queried with git; TAG_LOOKUP=gh asks the API instead (env GH_TOKEN and REPOSITORY, never interpolated).
 */
function remoteTags(version) {
  if (process.env.TAG_LOOKUP === 'gh') {
    // Exact ref (not matching-refs, which is a prefix search and paginated): 404 means absent, anything else is an error.
    const repository = env('REPOSITORY')
    const result = spawnSync('gh', ['api', `repos/${repository}/git/ref/tags/v${version}`, '--jq', '.ref'], { encoding: 'utf8' })
    if (result.status === 0) return [`v${version}`]
    if (/HTTP 404|Not Found/.test(`${result.stderr}${result.stdout}`)) return []
    throw new ReleaseCheckError('Could not look up the remote tag through the API (not a 404): the release is not allowed to continue.')
  }
  const remoteName = process.env.REMOTE || 'origin'
  return git('ls-remote', '--tags', remoteName, `refs/tags/v${version}`).split('\n').filter(Boolean).map((line) => line.split('\t')[1]?.replace('refs/tags/', ''))
}

const commands = {
  inputs() {
    const version = validateVersion(env('VERSION'))
    validateSha(env('SHA'))
    checkPrereleaseFlag(version, process.env.PRERELEASE === 'true')
    console.log(`OK inputs: ${version}`)
  },
  preflight() {
    const version = validateVersion(env('VERSION'))
    const sha = validateSha(env('SHA'))
    if (git('status', '--porcelain', '--untracked-files=normal')) throw new ReleaseCheckError('The working tree is not clean.')
    const mainRef = process.env.MAIN_REF || 'origin/main'
    checkCommit({ sha, head: git('rev-parse', 'HEAD'), isAncestorOfMain: gitOk('merge-base', '--is-ancestor', sha, mainRef) })
    const local = git('tag', '--list', `v${version}`).split('\n').filter(Boolean)
    const remote = remoteTags(version)
    checkTagAbsent(version, [...local, ...remote])
    console.log(`OK preflight: ${sha} is on ${mainRef}, tag v${version} is free, tree clean`)
  },
  consistency() {
    const version = validateVersion(env('VERSION'))
    const sbomPath = 'docs/sbom/scattafrase.cdx.json'
    const problems = versionProblems(version, {
      pkg: JSON.parse(read('package.json')),
      lock: JSON.parse(read('package-lock.json')),
      changelog: read('CHANGELOG.md'),
      sbom: existsSync(join(root, sbomPath)) ? JSON.parse(read(sbomPath)) : undefined,
      nuxtConfig: read('nuxt.config.ts'),
      healthSource: read('server/api/health.get.ts')
    })
    if (problems.length) throw new ReleaseCheckError(`Version mismatch:\n  ${problems.join('\n  ')}`)
    console.log(`OK consistency: ${version} everywhere`)
  },
  assemble() {
    const version = validateVersion(env('VERSION'))
    const dist = resolve(env('DIST_DIR'))
    const names = assetNames(version)
    if (!existsSync(join(dist, names.archive))) throw new ReleaseCheckError(`Missing ${names.archive}; run npm run release:pack first.`)
    copyFileSync(join(root, 'docs/sbom/scattafrase.cdx.json'), join(dist, names.sbom))
    const files = { [names.archive]: readFileSync(join(dist, names.archive)), [names.sbom]: readFileSync(join(dist, names.sbom)) }
    writeFileSync(join(dist, names.sums), buildChecksums(files))
    console.log(`OK assemble: ${names.sums} lists ${Object.keys(files).join(', ')}`)
  },
  'verify-assets'() {
    const version = validateVersion(env('VERSION'))
    const dist = resolve(env('DIST_DIR'))
    const names = assetNames(version)
    checkAssetNames(version, readdirSync(dist))
    verifyChecksums(readFileSync(join(dist, names.sums), 'utf8'), {
      [names.archive]: readFileSync(join(dist, names.archive)),
      [names.sbom]: readFileSync(join(dist, names.sbom))
    })
    console.log('OK verify-assets: names and checksums match')
  },
  notes() {
    const version = validateVersion(env('VERSION'))
    const body = renderNotes(read('scripts/release/notes-template.md'), { version, sha: validateSha(env('SHA')) })
    writeFileSync(resolve(env('OUT')), body)
    console.log('OK notes written')
  }
}

const command = process.argv[2]
try {
  if (!command || !(command in commands)) throw new ReleaseCheckError(`Usage: release-check.mjs <${Object.keys(commands).join('|')}>`)
  commands[command]()
} catch (error) {
  console.error(`ERROR ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
