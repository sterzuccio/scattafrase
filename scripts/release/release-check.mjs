// Release checks used by .github/workflows/release.yml (fail closed, offline except the optional remote tag lookup).
//
//   node scripts/release/release-check.mjs inputs      (env VERSION, SHA, PRERELEASE)
//   node scripts/release/release-check.mjs preflight   (env VERSION, SHA; needs git history of the main branch;
//                                                         TAG_LOOKUP=gh + REPOSITORY + GH_TOKEN check remote tags through the API)
//   node scripts/release/release-check.mjs consistency (env VERSION)
//   node scripts/release/release-check.mjs assemble    (env VERSION, DIST_DIR, ASSET_GROUPS) builds SHA256SUMS and the SBOM asset
//   node scripts/release/release-check.mjs verify-assets (env VERSION, DIST_DIR, ASSET_GROUPS)
//   node scripts/release/release-check.mjs groups      (env REQUESTED_GROUPS, GROUP_RESULTS="group=result,...") prints the groups to release
//   node scripts/release/release-check.mjs digest <out.sums> <file...>   records the SHA-256 of the files a build job produced
//   node scripts/release/release-check.mjs cross-check (env VERSION, DIST_DIR, DIGESTS_DIR, ASSET_GROUPS) every asset must match the digest its own job recorded
//   node scripts/release/release-check.mjs prune       (env VERSION, DIST_DIR, ASSET_GROUPS) deletes the files of groups that are not released
//   node scripts/release/release-check.mjs title       (env VERSION) prints the release title (first heading of the notes)
//   node scripts/release/release-check.mjs notes       (env VERSION, SHA, OUT, ASSET_GROUPS)
//
// ASSET_GROUPS is a comma list of the optional asset groups (macos, windows, linux, docker-arm64, docker-amd64); empty = source only.
// Every file of the release is named in advance (lib.mjs): a missing, extra or renamed file fails the check.
//
// Values arrive through the environment only, never through shell interpolation.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  assetNames, buildChecksums, checkAssetNames, checkCommit, checkPrereleaseFlag, checkTagAbsent, expectedAssets, groupAssetNames, parseChecksums, parseGroups, ReleaseCheckError,
  renderNotes, resolveGroups, sha256, validateSha, validateVersion, verifyChecksums, versionProblems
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

/** A release may carry its own notes (scripts/release/notes/<version>.md); otherwise the generic template is used. */
function notesTemplate(version) {
  const own = join('scripts/release/notes', `${version}.md`)
  return read(existsSync(join(root, own)) ? own : 'scripts/release/notes-template.md')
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
    const groups = parseGroups(process.env.ASSET_GROUPS)
    const names = assetNames(version)
    if (!existsSync(join(dist, names.archive))) throw new ReleaseCheckError(`Missing ${names.archive}; run npm run release:pack first.`)
    if (!existsSync(join(dist, names.sbom))) copyFileSync(join(root, 'docs/sbom/scattafrase.cdx.json'), join(dist, names.sbom))
    const files = {}
    for (const name of expectedAssets(version, groups)) {
      if (name === names.sums) continue
      if (!existsSync(join(dist, name))) throw new ReleaseCheckError(`Missing asset ${name}.`)
      files[name] = readFileSync(join(dist, name))
    }
    writeFileSync(join(dist, names.sums), buildChecksums(files))
    console.log(`OK assemble: ${names.sums} lists ${Object.keys(files).join(', ')}`)
  },
  'verify-assets'() {
    const version = validateVersion(env('VERSION'))
    const dist = resolve(env('DIST_DIR'))
    const groups = parseGroups(process.env.ASSET_GROUPS)
    const names = assetNames(version)
    checkAssetNames(version, readdirSync(dist), groups)
    const files = {}
    for (const name of expectedAssets(version, groups)) if (name !== names.sums) files[name] = readFileSync(join(dist, name))
    verifyChecksums(readFileSync(join(dist, names.sums), 'utf8'), files)
    console.log(`OK verify-assets: names and checksums match (${Object.keys(files).length} files + ${names.sums})`)
  },
  groups() {
    const requested = parseGroups(process.env.REQUESTED_GROUPS)
    const results = {}
    for (const entry of (process.env.GROUP_RESULTS ?? '').split(',').filter(Boolean)) {
      const [group, result] = entry.split('=')
      results[group] = result
    }
    const { included, dropped } = resolveGroups(requested, results)
    for (const item of dropped) console.error(`::warning::Asset group ${item.group} is left out of the release (jobs: ${item.result}).`)
    console.log(included.join(','))
  },
  digest() {
    const [out, ...files] = process.argv.slice(3)
    if (!out || files.length === 0) throw new ReleaseCheckError('Usage: release-check.mjs digest <out.sums> <file...>')
    const data = Object.fromEntries(files.map((file) => [basename(file), readFileSync(file)]))
    writeFileSync(resolve(out), buildChecksums(data))
    console.log(`OK digest: ${Object.keys(data).join(', ')}`)
  },
  'cross-check'() {
    const version = validateVersion(env('VERSION'))
    const dist = resolve(env('DIST_DIR'))
    const digests = resolve(env('DIGESTS_DIR'))
    const groups = parseGroups(process.env.ASSET_GROUPS)
    const recorded = new Map()
    for (const file of readdirSync(digests).filter((name) => name.endsWith('.sums'))) {
      for (const [name, hash] of parseChecksums(readFileSync(join(digests, file), 'utf8'))) {
        if (recorded.has(name)) throw new ReleaseCheckError(`${name} was recorded by two jobs.`)
        recorded.set(name, hash)
      }
    }
    const expected = expectedAssets(version, groups).filter((name) => name !== assetNames(version).sums)
    for (const name of expected) {
      const hash = recorded.get(name)
      if (!hash) throw new ReleaseCheckError(`${name} has no digest recorded by a build job.`)
      if (!existsSync(join(dist, name))) throw new ReleaseCheckError(`${name} was built but is missing from the release assets.`)
      if (sha256(readFileSync(join(dist, name))) !== hash) throw new ReleaseCheckError(`${name} changed between the build job and the release job.`)
    }
    console.log(`OK cross-check: ${expected.length} assets match the digests of their build jobs`)
  },
  prune() {
    // Removes the files of groups that are not part of this release (a group that built but failed its test, for example).
    const version = validateVersion(env('VERSION'))
    const dist = resolve(env('DIST_DIR'))
    const groups = parseGroups(process.env.ASSET_GROUPS)
    const table = groupAssetNames(version)
    const removed = []
    for (const group of Object.keys(table).filter((name) => !groups.includes(name))) {
      for (const file of table[group]) if (existsSync(join(dist, file))) { rmSync(join(dist, file)); removed.push(file) }
    }
    console.log(`OK prune: ${removed.length ? `removed ${removed.join(', ')}` : 'nothing to remove'}`)
  },
  title() {
    // The release title is the first heading of the notes ("# ..."), which is then removed from the notes body.
    const version = validateVersion(env('VERSION'))
    const first = notesTemplate(version).split('\n')[0]
    console.log(/^# (.+)$/.exec(first)?.[1].replace(/\{\{version\}\}/g, version) ?? `ScattaFrase v${version}`)
  },
  notes() {
    const version = validateVersion(env('VERSION'))
    const groups = parseGroups(process.env.ASSET_GROUPS)
    const template = notesTemplate(version)
    const body = renderNotes(template, { version, sha: validateSha(env('SHA')), groups })
    writeFileSync(resolve(env('OUT')), body.replace(/^# .+\n+/, ''))
    console.log(`OK notes written (${groups.length ? groups.join(', ') : 'source only'})`)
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
