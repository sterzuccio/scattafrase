// Promotion of the Docker image archives of a PUBLISHED release to GitHub Container Registry, without rebuilding.
// Plain Node 24 ESM, no dependencies. Used by .github/workflows/ghcr-publish.yml.
//
//   node scripts/release/ghcr.mjs layout --dir <download folder> --version <X.Y.Z[-rc.N]> --revision <commit> --out <folder>
//   node scripts/release/ghcr.mjs newer --candidate <version> --current <version|none>
//   node scripts/release/ghcr.mjs classify-digest-error --file <crane stderr>
//   node scripts/release/ghcr.mjs field --file <json> --path <a/b/c>
//
// `layout` reads scattafrase-<version>-docker-amd64.tar.gz and -arm64.tar.gz (`docker save` archives in OCI layout),
// checks every blob against its digest, the platform and the labels of each image, and writes ONE OCI image layout whose
// index.json is the multi-architecture index to push. The per-architecture manifests, configurations and layers are the
// exact bytes of the archives (their digests do not change); only the index is new. The index is deterministic (no
// timestamp): the same release always gives the same index digest, so a retry is recognised as identical.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { validateVersion } from './lib.mjs'

export const REGISTRY_IMAGE = 'ghcr.io/sterzuccio/scattafrase'
export const PUBLIC_SOURCE = 'https://github.com/sterzuccio/scattafrase'
export const ARCHES = ['amd64', 'arm64']
export const OCI_INDEX = 'application/vnd.oci.image.index.v1+json'
const MANIFEST_TYPES = new Set(['application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'])
const DIGEST = /^sha256:[0-9a-f]{64}$/
const ENTRY = /^(?:oci-layout|index\.json|manifest\.json|repositories|blobs\/|blobs\/sha256\/|blobs\/sha256\/[0-9a-f]{64})$/

const sha = (data) => createHash('sha256').update(data).digest('hex')
const fail = (message) => {
  throw new Error(message)
}

/** Every entry of a `docker save` archive must be one of the files of an OCI image layout. */
export function checkArchiveListing(entries) {
  if (entries.length === 0) fail('empty archive')
  for (const entry of entries) if (!ENTRY.test(entry.replace(/^\.\//, ''))) fail(`unexpected archive entry: ${JSON.stringify(entry)}`)
  return entries.length
}

const blobPath = (dir, digest) => {
  if (!DIGEST.test(digest)) fail(`malformed digest: ${digest}`)
  return join(dir, 'blobs', 'sha256', digest.slice(7))
}
function readBlob(dir, digest) {
  const path = blobPath(dir, digest)
  if (!existsSync(path)) fail(`missing blob ${digest}`)
  const data = readFileSync(path)
  if (`sha256:${sha(data)}` !== digest) fail(`blob ${digest} does not match its digest`)
  return data
}

/**
 * Reads one extracted archive. Checks: a single image manifest (the archive may tag it twice), every blob present and
 * matching its digest, linux/<arch>, non-root user, and the OCI labels (public source, version, revision).
 */
export function inspectArchive(dir, { arch, version, revision }) {
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
  const digests = [...new Set((index.manifests ?? []).map((m) => m.digest))]
  if (digests.length !== 1) fail(`${arch}: expected one image manifest, found ${digests.length}`)
  const descriptor = index.manifests.find((m) => m.digest === digests[0])
  if (!MANIFEST_TYPES.has(descriptor.mediaType)) fail(`${arch}: unsupported manifest type ${descriptor.mediaType}`)
  const raw = readBlob(dir, descriptor.digest)
  if (descriptor.size !== undefined && descriptor.size !== raw.length) fail(`${arch}: manifest size differs from its descriptor`)
  const manifest = JSON.parse(raw.toString('utf8'))
  if (manifest.mediaType && manifest.mediaType !== descriptor.mediaType) fail(`${arch}: manifest media type differs from its descriptor`)
  const config = JSON.parse(readBlob(dir, manifest.config.digest).toString('utf8'))
  for (const layer of manifest.layers) {
    const data = readBlob(dir, layer.digest)
    if (data.length !== layer.size) fail(`${arch}: layer ${layer.digest} size differs from the manifest`)
  }
  if (config.os !== 'linux' || config.architecture !== arch) fail(`${arch}: image platform is ${config.os}/${config.architecture}`)
  const user = config.config?.User ?? ''
  if (!user || /^(0|root)(:|$)/.test(user)) fail(`${arch}: image runs as root (${JSON.stringify(user)})`)
  const labels = config.config?.Labels ?? {}
  const expected = {
    'org.opencontainers.image.source': PUBLIC_SOURCE,
    'org.opencontainers.image.version': validateVersion(version),
    'org.opencontainers.image.revision': revision,
  }
  for (const [key, value] of Object.entries(expected)) if (labels[key] !== value) fail(`${arch}: label ${key} is ${JSON.stringify(labels[key])}, expected ${JSON.stringify(value)}`)
  const diffIds = config.rootfs?.diff_ids ?? []
  if (diffIds.length !== manifest.layers.length || !diffIds.every((d) => DIGEST.test(d))) fail(`${arch}: rootfs.diff_ids do not match the layers`)
  return {
    arch,
    diffIds,
    descriptor: { mediaType: descriptor.mediaType, digest: descriptor.digest, size: raw.length },
    config: manifest.config.digest,
    layers: manifest.layers.map((l) => l.digest),
    labels,
    blobs: [descriptor.digest, manifest.config.digest, ...manifest.layers.map((l) => l.digest)],
  }
}

/** The multi-architecture index: deterministic bytes (fixed order, no timestamp), OCI annotations from the labels. */
export function buildIndex(images) {
  const byArch = new Map(images.map((image) => [image.arch, image]))
  for (const arch of ARCHES) if (!byArch.has(arch)) fail(`missing architecture ${arch}`)
  if (images.length !== ARCHES.length) fail('unexpected architectures')
  const keys = ['org.opencontainers.image.source', 'org.opencontainers.image.version', 'org.opencontainers.image.revision', 'org.opencontainers.image.licenses', 'org.opencontainers.image.title', 'org.opencontainers.image.description']
  const annotations = {}
  for (const key of keys) {
    const values = new Set(images.map((image) => image.labels[key]))
    if (values.size !== 1 || [...values][0] === undefined) fail(`label ${key} differs between architectures or is missing`)
    annotations[key] = [...values][0]
  }
  if (annotations['org.opencontainers.image.description'].length > 512) fail('description longer than 512 characters')
  const index = {
    schemaVersion: 2,
    mediaType: OCI_INDEX,
    manifests: ARCHES.map((arch) => ({ ...byArch.get(arch).descriptor, platform: { architecture: arch, os: 'linux' } })),
    annotations,
  }
  const bytes = Buffer.from(JSON.stringify(index, null, 2) + '\n', 'utf8')
  return { index, bytes, digest: `sha256:${sha(bytes)}` }
}

/**
 * Identity of an image's content that every Docker image store reports the same way: the SHA-256 of its layer diff
 * IDs joined by newlines (`docker image inspect --format '{{range .RootFS.Layers}}{{println .}}{{end}}'`). The image ID
 * cannot be used: with the containerd image store it is the digest of the index, not of the configuration.
 */
export const contentId = (diffIds) => `sha256:${sha(diffIds.join('\n'))}`

/** -1, 0, 1 between two X.Y.Z[-rc.N] versions (a release candidate precedes its stable version). */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [, x, y, z, rc] = validateVersion(v).match(/^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/)
    return [Number(x), Number(y), Number(z), rc === undefined ? Infinity : Number(rc)]
  }
  const [pa, pb] = [parse(a), parse(b)]
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1
  return 0
}

/**
 * The `rc` channel moves only forward, and only to a release candidate: 'move' when the candidate is newer than the
 * version the channel points to now (or the channel does not exist), 'same' when equal, 'refuse' otherwise.
 */
export function rcDecision(candidate, current) {
  if (!/-rc\.\d+$/.test(validateVersion(candidate))) return 'refuse'
  if (current === null || current === undefined || current === '' || current === 'none') return 'move'
  const order = compareVersions(candidate, current)
  return order > 0 ? 'move' : order === 0 ? 'same' : 'refuse'
}

/**
 * Reading a tag with a token that may push: 'absent' only for the registry's "unknown" answers. A denied read is
 * 'absent-or-denied' (a package that does not exist yet answers like that, and a push with the same token would be
 * denied too); anything else is an error and the workflow stops.
 */
export function classifyDigestError(text) {
  if (/MANIFEST_UNKNOWN|NAME_UNKNOWN|manifest unknown/.test(text)) return 'absent'
  if (/DENIED|requested access to the resource is denied/.test(text)) return 'absent-or-denied'
  return 'error'
}

function listArchive(file) {
  const result = spawnSync('tar', ['-tzf', file], { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (result.status !== 0) fail(`cannot list ${file}: ${result.stderr}`)
  return result.stdout.split('\n').filter(Boolean)
}

/** Extracts both archives, checks them and writes the layout to push. Returns the summary printed by `layout`. */
export function writeLayout({ dir, version, revision, out }) {
  validateVersion(version)
  if (!/^[0-9a-f]{40}$/.test(revision)) fail('revision must be a 40-character commit')
  const work = mkdtempSync(join(tmpdir(), 'ghcr-layout-'))
  try {
    const images = ARCHES.map((arch) => {
      const file = join(dir, `scattafrase-${version}-docker-${arch}.tar.gz`)
      if (!existsSync(file)) fail(`missing ${file}`)
      checkArchiveListing(listArchive(file))
      const target = join(work, arch)
      mkdirSync(target)
      const result = spawnSync('tar', ['-xzf', file, '-C', target], { encoding: 'utf8' })
      if (result.status !== 0) fail(`cannot extract ${file}: ${result.stderr}`)
      return { ...inspectArchive(target, { arch, version, revision }), from: target }
    })
    const { bytes, digest } = buildIndex(images)
    if (existsSync(out) && readdirSync(out).length > 0) fail(`${out} is not empty`)
    mkdirSync(join(out, 'blobs', 'sha256'), { recursive: true })
    for (const image of images) for (const blob of image.blobs) copyFileSync(blobPath(image.from, blob), blobPath(out, blob))
    writeFileSync(join(out, 'oci-layout'), '{"imageLayoutVersion":"1.0.0"}\n')
    writeFileSync(join(out, 'index.json'), bytes)
    return {
      version,
      revision,
      index: digest,
      manifests: Object.fromEntries(images.map((image) => [image.arch, { manifest: image.descriptor.digest, mediaType: image.descriptor.mediaType, config: image.config, layers: image.layers.length, contentId: contentId(image.diffIds) }])),
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [command, ...rest] = process.argv.slice(2)
  const { values } = parseArgs({ args: rest, options: { dir: { type: 'string' }, version: { type: 'string' }, revision: { type: 'string' }, out: { type: 'string' }, candidate: { type: 'string' }, current: { type: 'string' }, file: { type: 'string' }, path: { type: 'string' } } })
  if (command === 'layout') {
    console.log(JSON.stringify(writeLayout({ dir: resolve(values.dir), version: values.version, revision: values.revision, out: resolve(values.out) }), null, 2))
  } else if (command === 'newer') {
    console.log(rcDecision(values.candidate, values.current))
  } else if (command === 'field') {
    const value = values.path.split('/').reduce((node, key) => node?.[key], JSON.parse(readFileSync(values.file, 'utf8')))
    if (value === undefined || value === null || typeof value === 'object') fail(`${values.path}: no such value`)
    console.log(String(value))
  } else if (command === 'classify-digest-error') {
    console.log(classifyDigestError(readFileSync(values.file, 'utf8')))
  } else {
    console.error('usage: ghcr.mjs layout|newer|classify-digest-error [options]')
    process.exit(2)
  }
}
