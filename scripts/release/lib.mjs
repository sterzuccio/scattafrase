// Pure helpers for the manual release process (no network, no git writes).
// The release workflow calls them through scripts/release/release-check.mjs;
// tests/unit/release-scripts.test.ts exercises them offline.
import { createHash } from 'node:crypto'

const NUM = '(0|[1-9]\\d*)'
export const VERSION_PATTERN = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:-rc\\.(?:[1-9]\\d*))?$`)
export const SHA_PATTERN = /^[0-9a-f]{40}$/

export class ReleaseCheckError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ReleaseCheckError'
  }
}

/** SemVer `X.Y.Z` (stable) or `X.Y.Z-rc.N` (release candidate); anything else fails. */
export function validateVersion(version) {
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new ReleaseCheckError('Version must be X.Y.Z or X.Y.Z-rc.N (SemVer, no leading zeros, no "v" prefix).')
  }
  return version
}

export const isPrerelease = (version) => version.includes('-')
export const tagName = (version) => `v${validateVersion(version)}`

export function validateSha(sha) {
  if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) throw new ReleaseCheckError('sha must be a full 40-character lower-case commit hash.')
  return sha
}

/** The prerelease input must agree with the version: -rc.N is a prerelease, X.Y.Z is stable. */
export function checkPrereleaseFlag(version, prerelease) {
  const expected = isPrerelease(version)
  if (Boolean(prerelease) !== expected) {
    throw new ReleaseCheckError(`prerelease=${Boolean(prerelease)} does not match version ${version} (expected prerelease=${expected}).`)
  }
}

export const assetNames = (version) => ({
  archive: `scattafrase-${version}.tar.gz`,
  sums: 'SHA256SUMS',
  sbom: `scattafrase-${version}.cdx.json`
})

export const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** Fails when the tag already exists locally or on the remote. */
export function checkTagAbsent(version, existingTags) {
  const tag = tagName(version)
  if (existingTags.includes(tag)) throw new ReleaseCheckError(`Tag ${tag} already exists: releases are never overwritten.`)
}

/** The approved commit must be the checked-out commit and an ancestor of the main branch. */
export function checkCommit({ sha, head, isAncestorOfMain }) {
  validateSha(sha)
  if (head !== sha) throw new ReleaseCheckError('The checked-out commit differs from the approved sha.')
  if (!isAncestorOfMain) throw new ReleaseCheckError('The approved sha is not an ancestor of the main branch.')
}

/** Every place that carries the version must agree. Returns a list of problems (empty = consistent). */
export function versionProblems(version, sources) {
  const problems = []
  const { pkg, lock, changelog, sbom, nuxtConfig, healthSource } = sources
  if (pkg?.version !== version) problems.push(`package.json version is ${pkg?.version}`)
  if (lock?.version !== version) problems.push(`package-lock.json version is ${lock?.version}`)
  if (lock?.packages?.['']?.version !== version) problems.push(`package-lock.json root package version is ${lock?.packages?.['']?.version}`)
  const first = /^## \[([^\]]+)\]/m.exec(changelog ?? '')
  if (first?.[1] !== version) problems.push(`top CHANGELOG entry is ${first?.[1] ?? 'missing'}`)
  if (sbom !== undefined && sbom?.metadata?.component?.version !== version) problems.push(`SBOM root component version is ${sbom?.metadata?.component?.version}`)
  if (nuxtConfig !== undefined && !/appVersion:\s*pkg\.version/.test(nuxtConfig)) problems.push('the runtime version is not read from package.json (nuxt.config.ts)')
  if (healthSource !== undefined && !/public\.appVersion/.test(healthSource)) problems.push('/api/health does not expose the runtime version')
  return problems
}

/** Parses `SHA256SUMS` (`<hash>  <name>` lines); rejects malformed lines and duplicates. */
export function parseChecksums(text) {
  const map = new Map()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const match = /^([0-9a-f]{64}) {2}([^/\\\s]+)$/.exec(line)
    if (!match) throw new ReleaseCheckError('SHA256SUMS contains a malformed line.')
    if (map.has(match[2])) throw new ReleaseCheckError(`SHA256SUMS lists ${match[2]} twice.`)
    map.set(match[2], match[1])
  }
  return map
}

/** Builds the release SHA256SUMS for the given named buffers (stable order). */
export function buildChecksums(files) {
  return `${Object.keys(files).sort().map((name) => `${sha256(files[name])}  ${name}`).join('\n')}\n`
}

/** Verifies that SHA256SUMS lists exactly the given files with the right hashes. */
export function verifyChecksums(sumsText, files) {
  const sums = parseChecksums(sumsText)
  for (const [name, data] of Object.entries(files)) {
    const expected = sums.get(name)
    if (!expected) throw new ReleaseCheckError(`SHA256SUMS has no entry for ${name}.`)
    if (expected !== sha256(data)) throw new ReleaseCheckError(`Checksum mismatch for ${name}.`)
  }
  for (const name of sums.keys()) if (!(name in files)) throw new ReleaseCheckError(`SHA256SUMS lists an unexpected file: ${name}.`)
}

/** Release asset names must match the version and prerelease/stable naming exactly. */
export function checkAssetNames(version, names) {
  const expected = Object.values(assetNames(version)).sort()
  const actual = [...names].sort()
  if (expected.length !== actual.length || expected.some((name, index) => name !== actual[index])) {
    throw new ReleaseCheckError(`Release assets must be exactly: ${expected.join(', ')}.`)
  }
}

/** Fills {{version}}, {{tag}}, {{sha}}, {{archive}}, {{sbom}}, {{kind}} placeholders; unknown placeholders fail. */
export function renderNotes(template, { version, sha }) {
  const names = assetNames(version)
  const values = { version, tag: tagName(version), sha, archive: names.archive, sbom: names.sbom, kind: isPrerelease(version) ? 'pre-release (release candidate)' : 'stable release' }
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new ReleaseCheckError(`Unknown placeholder in the release notes template: ${key}`)
    return values[key]
  })
}
