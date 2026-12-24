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

/**
 * Optional asset groups of a release. The source package, SHA256SUMS and the SBOM are always present; every other
 * file belongs to exactly one group and is attached only when its group was requested AND qualified. The list is
 * explicit: any file that is not named here is refused (releases 2.0.0-rc.1 and 2.0.0-rc.2 have no groups).
 */
export const ASSET_GROUPS = ['macos', 'windows', 'linux', 'docker-arm64', 'docker-amd64']

export const groupAssetNames = (version) => {
  validateVersion(version)
  const base = `scattafrase-${version}`
  return {
    macos: [`${base}-macos-arm64.dmg`, `${base}-macos-arm64.zip`],
    windows: [`${base}-windows-x64.zip`],
    linux: [`${base}-linux-x64.tar.gz`],
    'docker-arm64': [`${base}-docker-arm64.tar.gz`],
    'docker-amd64': [`${base}-docker-amd64.tar.gz`]
  }
}

/** Parses a comma separated group list ("macos,linux"); unknown or repeated names fail; the result is in canonical order. */
export function parseGroups(text) {
  const names = String(text ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  for (const name of names) if (!ASSET_GROUPS.includes(name)) throw new ReleaseCheckError(`Unknown asset group: ${name}.`)
  if (new Set(names).size !== names.length) throw new ReleaseCheckError('An asset group is listed twice.')
  return ASSET_GROUPS.filter((name) => names.includes(name))
}

/** Every file of a release for the given groups (source package, SHA256SUMS and SBOM always included). */
export function expectedAssets(version, groups = []) {
  const table = groupAssetNames(version)
  return [...Object.values(assetNames(version)), ...parseGroups(groups.join(',')).flatMap((group) => table[group])]
}

/**
 * Which requested groups go into the release: only those whose jobs all succeeded. `results` maps a group to the
 * combined result of its jobs ("success", "failure", "skipped", "cancelled"). Anything else is left out and reported.
 */
export function resolveGroups(requested, results) {
  const wanted = parseGroups(requested.join(','))
  const included = wanted.filter((group) => results[group] === 'success')
  const dropped = wanted.filter((group) => !included.includes(group)).map((group) => ({ group, result: results[group] ?? 'missing' }))
  return { included, dropped }
}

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

/** Release asset names must match the version, the requested groups and the prerelease/stable naming exactly. */
export function checkAssetNames(version, names, groups = []) {
  const expected = expectedAssets(version, groups).sort()
  const actual = [...names].sort()
  if (expected.length !== actual.length || expected.some((name, index) => name !== actual[index])) {
    throw new ReleaseCheckError(`Release assets must be exactly: ${expected.join(', ')}.`)
  }
}

const GROUP_INFO = {
  source: { en: 'Source package: any system with Node.js 24 LTS (Windows, macOS, Linux, Raspberry Pi)', it: 'Pacchetto sorgente: qualsiasi sistema con Node.js 24 LTS (Windows, macOS, Linux, Raspberry Pi)' },
  macos: { en: 'macOS Apple Silicon app (DMG or ZIP): no Node.js needed, not signed or notarized', it: 'App per macOS Apple Silicon (DMG o ZIP): senza Node.js, non firmata né notarizzata' },
  windows: { en: 'Windows x64 portable ZIP: no Node.js needed, not signed', it: 'ZIP portatile per Windows x64: senza Node.js, non firmato' },
  linux: { en: 'Linux x64 portable tar.gz: no Node.js needed', it: 'tar.gz portatile per Linux x64: senza Node.js' },
  'docker-arm64': { en: 'Docker image archive for arm64 (Raspberry Pi 4/5 64-bit, ARM NAS, Apple Silicon): loaded locally, no registry', it: 'Archivio immagine Docker arm64 (Raspberry Pi 4/5 a 64 bit, NAS ARM, Apple Silicon): si carica in locale, senza registro' },
  'docker-amd64': { en: 'Docker image archive for amd64 (PC, mini PC, NAS x86-64): loaded locally, no registry', it: 'Archivio immagine Docker amd64 (PC, mini PC, NAS x86-64): si carica in locale, senza registro' }
}

/** Markdown for the notes: the attached files, the bilingual "which download" table and the exclusion statement. */
export function describeAssets(version, groups = []) {
  const selected = parseGroups(groups.join(','))
  const table = groupAssetNames(version)
  const names = assetNames(version)
  const assets = [
    `- \`${names.archive}\` (source package / pacchetto sorgente)`,
    ...selected.flatMap((group) => table[group].map((file) => `- \`${file}\``)),
    `- \`${names.sums}\` (SHA-256 of every file above / SHA-256 di ogni file)`,
    `- \`${names.sbom}\` (CycloneDX SBOM)`
  ].join('\n')
  const rows = ['source', ...selected].map((group) => `| ${GROUP_INFO[group].en} | ${GROUP_INFO[group].it} |`)
  const choose = `| Choose / Scegli | |\n|---|---|\n${rows.join('\n')}`
  const excludedGroups = ASSET_GROUPS.filter((group) => !selected.includes(group))
  const excluded = excludedGroups.length
    ? `**Not attached to this release / Non allegati a questa release:** ${excludedGroups.map((group) => group).join(', ')}. ${excludedGroups.length === ASSET_GROUPS.length ? 'Only the source package is available. / È disponibile solo il pacchetto sorgente.' : 'They were not requested or did not pass qualification; use the source package or another download. / Non sono stati richiesti o non hanno superato la qualificazione: usa il pacchetto sorgente o un altro download.'}`
    : ''
  return { assets, choose, excluded }
}

/** Fills {{version}}, {{tag}}, {{sha}}, {{archive}}, {{sbom}}, {{sums}}, {{kind}}, {{assets}}, {{choose}}, {{excluded}}; unknown placeholders fail. */
export function renderNotes(template, { version, sha, groups = [] }) {
  const names = assetNames(version)
  const described = describeAssets(version, groups)
  const values = {
    version, tag: tagName(version), sha, archive: names.archive, sbom: names.sbom, sums: names.sums, kind: isPrerelease(version) ? 'pre-release (release candidate)' : 'stable release',
    assets: described.assets, choose: described.choose, excluded: described.excluded
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new ReleaseCheckError(`Unknown placeholder in the release notes template: ${key}`)
    return values[key]
  })
}
