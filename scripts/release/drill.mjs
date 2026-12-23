// Offline release drill: rehearses the whole release process in a temporary clone with a LOCAL bare
// remote, without GitHub, network, real tags, real releases or any write to the source repository.
//
//   npm run release:drill                      uses the committed HEAD of this repository
//   node scripts/release/drill.mjs [--source <repo>] [--version X.Y.Z[-rc.N]] [--keep] [--json <file>]
//
// Workflow separation rehearsed here (same order as .github/workflows/release.yml):
//   build (inputs, preflight, consistency, pack, assets, scans, notes)
//   -> verify -> gate result -> owner approval -> annotated tag -> DRAFT record -> "download" verification.
// The tag and the draft only exist after the gate passed AND the owner approved.
// Every REJECTION case must fail for its own reason (the error text is checked), never for another one.
// The stable release is rehearsed only in a second, isolated temporary clone with its own bare remote.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { parseArgs } from 'node:util'
import { assetNames, groupAssetNames, isPrerelease, tagName, validateVersion } from './lib.mjs'

const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const here = resolve(import.meta.dirname, '..', '..')

const gitIn = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=drill', '-c', 'user.email=drill@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function node(cwd, args, env = {}) {
  const result = spawnSync(process.execPath, args, { cwd, env: { ...process.env, CI: 'true', ...env }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { ok: result.status === 0, out: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

class DrillFailure extends Error {}

export function runDrill({ source = here, version: versionOverride, keep = false, log = console.log } = {}) {
  const results = []
  const record = (name, ok, detail = '') => {
    results.push({ name, ok, detail })
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`)
  }
  const sourceHead = gitIn(source, 'rev-parse', 'HEAD')
  const sourceStatusBefore = gitIn(source, 'status', '--porcelain', '--untracked-files=no')
  const sourceTagsBefore = gitIn(source, 'tag', '--list')
  const tmp = mkdtempSync(join(tmpdir(), 'release-drill-'))
  const digests = {}

  // ---------------------------------------------------------------- setup
  const makeClone = (name) => {
    const remote = join(tmp, `${name}-origin.git`)
    const work = join(tmp, `${name}-work`)
    gitIn(tmp, 'init', '--bare', '-q', '-b', 'main', remote)
    gitIn(source, 'push', '-q', remote, 'HEAD:refs/heads/main') // local path under tmp only
    gitIn(tmp, 'clone', '-q', remote, work)
    // dependencies are shared read-only through a symlink that git must ignore
    symlinkSync(join(source, 'node_modules'), join(work, 'node_modules'), 'dir')
    appendFileSync(join(work, '.git', 'info', 'exclude'), '\nnode_modules\n')
    return { remote, work, sha: gitIn(work, 'rev-parse', 'HEAD') }
  }

  // ---------------------------------------------------------------- one release pipeline
  const check = (ctx, command, env) =>
    node(ctx.work, [join(ctx.work, 'scripts/release/release-check.mjs'), command], { VERSION: ctx.version, SHA: ctx.sha, PRERELEASE: String(isPrerelease(ctx.version)), ...env })

  /** build job: returns the dist directory. Throws DrillFailure with the failing step. */
  const build = (ctx, label) => {
    // artifacts live outside the clone so the tree stays clean, like the runner workspace after upload
    const dist = join(tmp, 'artifacts', label, 'dist')
    mkdirSync(dist, { recursive: true })
    const step = (name, result) => {
      if (!result.ok) throw new DrillFailure(`${name}: ${result.out.trim().split('\n').slice(-3).join(' | ')}`)
    }
    step('inputs', check(ctx, 'inputs'))
    step('preflight', check(ctx, 'preflight'))
    step('consistency', check(ctx, 'consistency'))
    step('sbom:check', node(ctx.work, ['scripts/sbom/sbom.mjs', '--check']))
    step('release:pack', node(ctx.work, ['packaging/release.mjs', 'pack', '--out', dist]))
    step('assemble', check(ctx, 'assemble', { DIST_DIR: dist }))
    step('verify-assets', check(ctx, 'verify-assets', { DIST_DIR: dist }))
    const names = assetNames(ctx.version)
    step('release:verify', node(ctx.work, ['packaging/release.mjs', 'verify', join(dist, names.archive)]))
    const unpacked = join(tmp, 'artifacts', label, 'unpacked')
    mkdirSync(unpacked, { recursive: true })
    execFileSync('tar', ['-xzf', join(dist, names.archive), '-C', unpacked])
    step('hygiene', node(ctx.work, ['scripts/release/public-hygiene.mjs', '--root', unpacked]))
    step('notes', check(ctx, 'notes', { OUT: join(tmp, 'artifacts', label, 'RELEASE_NOTES.md') }))
    if (gitIn(ctx.work, 'status', '--porcelain', '--untracked-files=no')) throw new DrillFailure('working tree changed during the build')
    return dist
  }

  /** release job (after the gate and the owner approval): re-verify, annotated tag, DRAFT record. */
  const release = (ctx, dist, { gate = 'pass', approved = true } = {}) => {
    const events = []
    if (gate !== 'pass') throw new DrillFailure('the test gate did not pass: nothing is released')
    events.push('gate:pass')
    if (!approved) throw new DrillFailure('owner approval is missing: nothing is released')
    events.push('approval:granted')
    const pre = check(ctx, 'preflight')
    if (!pre.ok) throw new DrillFailure(`preflight: ${pre.out.trim()}`)
    const verified = check(ctx, 'verify-assets', { DIST_DIR: dist })
    if (!verified.ok) throw new DrillFailure(`verify-assets: ${verified.out.trim()}`)
    const tag = tagName(ctx.version)
    gitIn(ctx.work, 'tag', '-a', tag, ctx.sha, '-m', `ScattaFrase ${ctx.version}`)
    gitIn(ctx.work, 'push', '-q', 'origin', `refs/tags/${tag}`)
    events.push('tag')
    const names = assetNames(ctx.version)
    const draftDir = join(tmp, 'artifacts', `draft-${ctx.version}`)
    mkdirSync(draftDir, { recursive: true })
    for (const name of [names.archive, names.sums, names.sbom]) copyFileSync(join(dist, name), join(draftDir, name))
    writeFileSync(join(draftDir, 'draft.json'), `${JSON.stringify({ tag, sha: ctx.sha, draft: true, prerelease: isPrerelease(ctx.version), latest: false, assets: [names.archive, names.sums, names.sbom] }, null, 2)}\n`)
    events.push('draft')
    return { events, draftDir }
  }

  const expectReject = (name, pattern, action) => {
    try {
      const outcome = action()
      if (outcome && outcome.ok === false) {
        const ok = pattern.test(outcome.out)
        record(`reject: ${name}`, ok, ok ? 'rejected' : `rejected for another reason: ${outcome.out.trim().slice(0, 160)}`)
      } else {
        record(`reject: ${name}`, false, 'was NOT rejected')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const ok = pattern.test(message)
      record(`reject: ${name}`, ok, ok ? 'rejected' : `rejected for another reason: ${message.slice(0, 160)}`)
    }
  }

  try {
    // ------------------------------------------------------------ positive run
    const main = makeClone('main')
    const version = versionOverride ? validateVersion(versionOverride) : validateVersion(JSON.parse(readFileSync(join(main.work, 'package.json'), 'utf8')).version)
    const ctx = { ...main, version }
    const names = assetNames(version)
    record('setup: temporary clone with a local bare remote', existsSync(join(ctx.work, '.git')), `version ${version}, sha ${ctx.sha.slice(0, 12)}, on main`)

    let dist
    try {
      dist = build(ctx, 'a')
      record('build: inputs, preflight, consistency, sbom:check, pack, assets, verify, hygiene, notes', true, `${names.archive}, ${names.sums}, ${names.sbom}, notes`)
    } catch (error) {
      record('build', false, error.message)
      throw error
    }
    const notes = readFileSync(join(dist, '..', 'RELEASE_NOTES.md'), 'utf8')
    record('release notes carry the version, tag, sha and release kind', notes.includes(version) && notes.includes(tagName(version)) && notes.includes(ctx.sha), isPrerelease(version) ? 'pre-release (release candidate)' : 'stable release')

    // reproducibility on this machine and digests
    const archive = readFileSync(join(dist, names.archive))
    digests.platform = `${process.platform}-${process.arch}`
    digests.archive = names.archive
    digests.size = archive.length
    digests.compressedSha256 = sha256(archive)
    digests.decompressedTarSha256 = sha256(gunzipSync(archive))
    digests.gzipOsByte = archive[9]
    const dist2 = join(tmp, 'artifacts', 'b', 'dist')
    mkdirSync(dist2, { recursive: true })
    const again = node(ctx.work, ['packaging/release.mjs', 'pack', '--out', dist2])
    const same = again.ok && sha256(readFileSync(join(dist2, names.archive))) === digests.compressedSha256
    record('pack twice on the same machine gives the same archive', same, `sha256 ${digests.compressedSha256.slice(0, 16)}…`)
    log(`INFO  digests on ${digests.platform}: compressed ${digests.compressedSha256} | decompressed tar ${digests.decompressedTarSha256} | gzip OS byte ${digests.gzipOsByte}`)

    // ------------------------------------------------------------ rejections (tag still free)
    const wrongVersion = version.includes('-') ? version.replace(/-rc\.\d+$/, '') : `${version}-rc.1`
    for (const [label, bad] of [['2.0.0rc1', '2.0.0rc1'], ['v-prefixed version', `v${version}`], ['leading zero', '02.0.0-rc.1'], ['build metadata', `${version}+build.5`], ['rc.0', '2.0.0-rc.0']]) {
      expectReject(`invalid version (${label})`, /Version must be/, () => check({ ...ctx, version: bad }, 'inputs'))
    }
    expectReject('release candidate marked as stable', /does not match version/, () => check(ctx, 'inputs', { PRERELEASE: String(!isPrerelease(version)) }))
    expectReject(`the version flag contradicts the version (${wrongVersion} vs prerelease flag)`, /does not match version/, () => check({ ...ctx, version: wrongVersion }, 'inputs', { PRERELEASE: String(isPrerelease(version)) }))
    expectReject('wrong sha (not the checked-out commit)', /differs/, () => check({ ...ctx, sha: 'b'.repeat(40) }, 'preflight'))
    expectReject('version inconsistent with package.json', /Version mismatch/, () => check({ ...ctx, version: '9.9.9' }, 'consistency'))

    // dirty tree
    writeFileSync(join(ctx.work, 'stray.txt'), 'x')
    expectReject('dirty working tree', /not clean/, () => check(ctx, 'preflight'))
    rmSync(join(ctx.work, 'stray.txt'))

    // inconsistent SBOM in the tree
    const sbomPath = join(ctx.work, 'docs/sbom/scattafrase.cdx.json')
    const sbomOriginal = readFileSync(sbomPath, 'utf8')
    const sbomJson = JSON.parse(sbomOriginal)
    sbomJson.metadata.component.version = '0.0.1'
    writeFileSync(sbomPath, `${JSON.stringify(sbomJson, null, 2)}\n`)
    expectReject('SBOM root version inconsistent with the package', /SBOM root component version/, () => check(ctx, 'consistency'))
    writeFileSync(sbomPath, sbomOriginal)

    // commit not on main
    gitIn(ctx.work, 'switch', '-q', '-c', 'side')
    writeFileSync(join(ctx.work, 'side.txt'), 'side')
    gitIn(ctx.work, 'add', 'side.txt')
    gitIn(ctx.work, 'commit', '-q', '-m', 'side commit')
    const sideSha = gitIn(ctx.work, 'rev-parse', 'HEAD')
    expectReject('sha not on main', /ancestor/, () => check({ ...ctx, sha: sideSha }, 'preflight'))
    gitIn(ctx.work, 'switch', '-q', 'main')
    gitIn(ctx.work, 'branch', '-q', '-D', 'side')

    // assets: tampered, wrong hash, missing, private file
    const scratch = (name) => {
      const dir = join(tmp, 'artifacts', `scratch-${name}`)
      rmSync(dir, { recursive: true, force: true })
      cpSync(dist, dir, { recursive: true })
      return dir
    }
    const verifyAssets = (dir) => check(ctx, 'verify-assets', { DIST_DIR: dir })
    {
      const dir = scratch('tamper')
      const bytes = Buffer.from(readFileSync(join(dir, names.archive)))
      bytes[bytes.length - 20] ^= 0xff
      writeFileSync(join(dir, names.archive), bytes)
      expectReject('tampered archive (checksum)', /Checksum mismatch/, () => verifyAssets(dir))
      expectReject('tampered archive (release:verify)', /Release archive checksum mismatch/, () => node(ctx.work, ['packaging/release.mjs', 'verify', join(dir, names.archive), '--sums', join(dist, names.sums)]))
    }
    {
      const dir = scratch('sbom')
      const asset = JSON.parse(readFileSync(join(dir, names.sbom), 'utf8'))
      asset.metadata.component.version = '0.0.1'
      writeFileSync(join(dir, names.sbom), JSON.stringify(asset))
      expectReject('inconsistent SBOM asset (checksum)', /Checksum mismatch/, () => verifyAssets(dir))
    }
    {
      const dir = scratch('hash')
      writeFileSync(join(dir, names.sums), readFileSync(join(dir, names.sums), 'utf8').replace(/^./, (char) => (char === 'f' ? '0' : 'f')))
      expectReject('wrong hash in SHA256SUMS', /Checksum mismatch/, () => verifyAssets(dir))
    }
    for (const missing of [names.sbom, names.sums, names.archive]) {
      const dir = scratch(`missing-${missing.slice(0, 5)}`)
      rmSync(join(dir, missing))
      expectReject(`missing mandatory asset (${missing.replace(version, '<version>')})`, /Release assets must be exactly/, () => verifyAssets(dir))
    }
    {
      const unpacked = join(tmp, 'artifacts', 'unpacked-private')
      mkdirSync(unpacked, { recursive: true })
      execFileSync('tar', ['-xzf', join(dist, names.archive), '-C', unpacked])
      const top = readdirSync(unpacked)[0]
      writeFileSync(join(unpacked, top, '.env'), 'NUXT_SESSION_SECRET=do-not-ship\n')
      mkdirSync(join(unpacked, top, 'backups'), { recursive: true })
      writeFileSync(join(unpacked, top, 'backups', 'a.sqlite'), 'x')
      expectReject('private file inside the archive (hygiene scan)', /^(?=[\s\S]*FINDING [^\n]*\.env: environment file)(?=[\s\S]*FINDING [^\n]*a\.sqlite: database file)[\s\S]*PUBLIC_HYGIENE=FAIL/, () => node(ctx.work, ['scripts/release/public-hygiene.mjs', '--root', unpacked]))
    }

    // pipeline gates
    expectReject('failed gate flag: nothing tagged', /gate did not pass/, () => release(ctx, dist, { gate: 'fail' }))
    expectReject('promotion without owner approval: nothing tagged', /approval is missing/, () => release(ctx, dist, { approved: false }))
    const tagsBefore = gitIn(ctx.work, 'ls-remote', '--tags', 'origin').trim()
    record('no tag and no draft exist after the rejected releases', tagsBefore === '' && !existsSync(join(tmp, 'artifacts', `draft-${version}`)), 'remote has no tags')

    // ------------------------------------------------------------ approved release
    const released = release(ctx, dist, { gate: 'pass', approved: true })
    record('release after gate and approval: annotated tag and draft record', released.events.join('>') === 'gate:pass>approval:granted>tag>draft', released.events.join(' > '))
    const tag = tagName(version)
    const tagType = gitIn(ctx.work, 'cat-file', '-t', `refs/tags/${tag}`)
    const peeled = gitIn(ctx.work, 'rev-parse', `${tag}^{commit}`)
    const remoteTag = gitIn(ctx.work, 'ls-remote', '--tags', 'origin', `refs/tags/${tag}^{}`).split('\t')[0]
    record(`tag ${tag} is annotated, peels to the approved sha, and exists on the remote`, tagType === 'tag' && peeled === ctx.sha && remoteTag === ctx.sha, `type ${tagType}, ${peeled.slice(0, 12)}`)
    const draft = JSON.parse(readFileSync(join(released.draftDir, 'draft.json'), 'utf8'))
    record('draft record: draft=true, latest=false, prerelease flag matches the version', draft.draft === true && draft.latest === false && draft.prerelease === isPrerelease(version), `prerelease=${draft.prerelease}`)

    // "download" and verify like a user
    const download = join(tmp, 'download')
    mkdirSync(download, { recursive: true })
    for (const name of draft.assets) copyFileSync(join(released.draftDir, name), join(download, name))
    const downloaded = check(ctx, 'verify-assets', { DIST_DIR: download })
    const userCheck = node(ctx.work, ['packaging/release.mjs', 'verify', join(download, names.archive)])
    const sumsOk = readFileSync(join(download, names.sums), 'utf8').includes(`${sha256(readFileSync(join(download, names.archive)))}  ${names.archive}`)
    record('downloaded assets verify (names, SHA256SUMS, release:verify)', downloaded.ok && userCheck.ok && sumsOk)

    // optional asset groups (desktop and Docker downloads): the real files are built by their own jobs, so the drill
    // uses synthetic files with the exact names to rehearse the list, the checksums, the pruning and the refusals
    {
      const table = groupAssetNames(version)
      const groupDir = (name, groups) => {
        const dir = scratch(name)
        for (const group of groups) for (const file of table[group]) writeFileSync(join(dir, file), `synthetic ${file}`)
        return dir
      }
      const requested = 'macos,windows,linux,docker-arm64,docker-amd64'
      const full = groupDir('groups-full', Object.keys(table))
      const assembled = check(ctx, 'assemble', { DIST_DIR: full, ASSET_GROUPS: requested })
      const verified = check(ctx, 'verify-assets', { DIST_DIR: full, ASSET_GROUPS: requested })
      record('asset groups: SHA256SUMS covers the source package, the SBOM and every desktop and Docker file', assembled.ok && verified.ok, `${Object.values(table).flat().length} extra files`)
      expectReject('asset groups: group files without that group requested', /exactly/, () => check(ctx, 'verify-assets', { DIST_DIR: full, ASSET_GROUPS: 'macos' }))
      expectReject('asset groups: requested group with a missing file', /Missing asset|exactly/, () => {
        const dir = groupDir('groups-missing', ['linux'])
        return check(ctx, 'assemble', { DIST_DIR: dir, ASSET_GROUPS: 'linux,macos' })
      })
      expectReject('asset groups: unexpected extra file', /exactly/, () => {
        const dir = groupDir('groups-extra', ['linux'])
        check(ctx, 'assemble', { DIST_DIR: dir, ASSET_GROUPS: 'linux' })
        writeFileSync(join(dir, `scattafrase-${version}-setup.exe`), 'x')
        return check(ctx, 'verify-assets', { DIST_DIR: dir, ASSET_GROUPS: 'linux' })
      })
      expectReject('asset groups: desktop file tampered after SHA256SUMS', /Checksum mismatch/, () => {
        const dir = groupDir('groups-tamper', ['windows'])
        check(ctx, 'assemble', { DIST_DIR: dir, ASSET_GROUPS: 'windows' })
        writeFileSync(join(dir, table.windows[0]), 'tampered')
        return check(ctx, 'verify-assets', { DIST_DIR: dir, ASSET_GROUPS: 'windows' })
      })
      expectReject('asset groups: unknown group name', /Unknown asset group/, () => check(ctx, 'verify-assets', { DIST_DIR: full, ASSET_GROUPS: 'android' }))
      const pruneDir = groupDir('groups-prune', Object.keys(table))
      const pruned = check(ctx, 'prune', { DIST_DIR: pruneDir, ASSET_GROUPS: 'macos,linux' })
      const rebuilt = check(ctx, 'assemble', { DIST_DIR: pruneDir, ASSET_GROUPS: 'macos,linux' })
      const left = check(ctx, 'verify-assets', { DIST_DIR: pruneDir, ASSET_GROUPS: 'macos,linux' })
      record('asset groups: a group that failed its test is removed and the release is rebuilt without it', pruned.ok && rebuilt.ok && left.ok && !readdirSync(pruneDir).some((file) => file.includes('windows') || file.includes('docker')))
      const groupNotes = join(tmp, 'artifacts', 'groups-notes.md')
      const noted = check(ctx, 'notes', { OUT: groupNotes, ASSET_GROUPS: 'macos,linux' })
      const text = noted.ok ? readFileSync(groupNotes, 'utf8') : ''
      record('asset groups: the notes list only the files that are released and say what is missing', noted.ok && text.includes(table.macos[0]) && !text.includes(table.windows[0]) && !text.includes(table['docker-amd64'][0]) && /Not attached/.test(text))
    }

    // duplicate tag: remote only, then local too
    gitIn(ctx.work, 'tag', '-d', tag)
    expectReject('duplicate tag (remote only)', /already exists/, () => check(ctx, 'preflight'))
    gitIn(ctx.work, 'fetch', '-q', '--tags', 'origin')
    expectReject('duplicate tag (local and remote)', /already exists/, () => check(ctx, 'preflight'))

    // ------------------------------------------------------------ stable rehearsal in an isolated clone
    const stableVersion = version.replace(/-rc\.\d+$/, '')
    const stableCtx = { ...makeClone('stable'), version: stableVersion }
    if (stableVersion !== version) {
      const bump = (file, fn) => writeFileSync(join(stableCtx.work, file), fn(readFileSync(join(stableCtx.work, file), 'utf8')))
      bump('package.json', (text) => text.replace(`"version": "${version}"`, `"version": "${stableVersion}"`))
      bump('package-lock.json', (text) => text.replace(`"version": "${version}"`, `"version": "${stableVersion}"`).replace(`"version": "${version}"`, `"version": "${stableVersion}"`))
      bump('CHANGELOG.md', (text) => text.replace(/^## \[/m, `## [${stableVersion}] - drill\n\nStable promotion rehearsal (isolated copy).\n\n## [`))
      const regenerated = node(stableCtx.work, ['scripts/sbom/sbom.mjs'])
      gitIn(stableCtx.work, 'add', '-A')
      gitIn(stableCtx.work, 'commit', '-q', '-m', `release: ${stableVersion} (drill)`)
      gitIn(stableCtx.work, 'push', '-q', 'origin', 'HEAD:main')
      stableCtx.sha = gitIn(stableCtx.work, 'rev-parse', 'HEAD')
      record('stable: version bumped only in the isolated copy (SBOM regenerated)', regenerated.ok, `${version} -> ${stableVersion}`)
      expectReject('stable marked as pre-release', /does not match version/, () => check(stableCtx, 'inputs', { PRERELEASE: 'true' }))
      expectReject('stable without owner approval: nothing tagged', /approval is missing/, () => release(stableCtx, '', { approved: false }))
      try {
        const stableDist = build(stableCtx, 's')
        const stableRelease = release(stableCtx, stableDist, { gate: 'pass', approved: true })
        const stableDraft = JSON.parse(readFileSync(join(stableRelease.draftDir, 'draft.json'), 'utf8'))
        record(`stable ${stableVersion}: tag, archive ${assetNames(stableVersion).archive}, prerelease=false, latest=false (owner sets latest by hand)`, stableDraft.prerelease === false && stableDraft.latest === false && stableRelease.events.includes('tag'))
        const stableTags = gitIn(stableCtx.work, 'ls-remote', '--tags', 'origin').trim()
        const hasStable = (text) => text.split('\n').some((line) => line.endsWith(`\trefs/tags/v${stableVersion}`))
        record('stable tag exists only in the isolated remote, never in the rc clone', hasStable(stableTags) && !hasStable(gitIn(ctx.work, 'ls-remote', '--tags', 'origin')))
      } catch (error) {
        record('stable rehearsal', false, error.message)
      }
    } else {
      record('stable rehearsal skipped: the source version is already stable', true)
    }

    // ------------------------------------------------------------ the source repository was never touched
    const sourceStatusAfter = gitIn(source, 'status', '--porcelain', '--untracked-files=no')
    record('source repository untouched (HEAD, tracked files, tags)', gitIn(source, 'rev-parse', 'HEAD') === sourceHead && sourceStatusAfter === sourceStatusBefore && gitIn(source, 'tag', '--list') === sourceTagsBefore)
  } catch (error) {
    record('drill aborted', false, error instanceof Error ? error.message : String(error))
  } finally {
    if (!keep) rmSync(tmp, { recursive: true, force: true })
    else log(`INFO  temporary directory kept: ${tmp}`)
  }
  const failed = results.filter((item) => !item.ok)
  log(failed.length ? `RELEASE_DRILL=FAIL (${failed.length} of ${results.length})` : `RELEASE_DRILL=PASS (${results.length} checks)`)
  return { ok: failed.length === 0, results, digests }
}

if (process.argv[1]?.endsWith('drill.mjs')) {
  const { values } = parseArgs({ options: { source: { type: 'string' }, version: { type: 'string' }, keep: { type: 'boolean', default: false }, json: { type: 'string' } } })
  const result = runDrill({ source: values.source ? resolve(values.source) : here, version: values.version, keep: values.keep })
  if (values.json) writeFileSync(resolve(values.json), `${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = result.ok ? 0 : 1
}
