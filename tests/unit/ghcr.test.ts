import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import * as g from '../../scripts/release/ghcr.mjs'

const root = resolve(import.meta.dirname, '../..')
const REV = 'c'.repeat(40)
const V = '2.3.0-rc.1'
const work = mkdtempSync(join(tmpdir(), 'ghcr-test-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const hex = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
function blob(dir: string, data: Buffer | string) {
  const digest = hex(data)
  mkdirSync(join(dir, 'blobs', 'sha256'), { recursive: true })
  writeFileSync(join(dir, 'blobs', 'sha256', digest), data)
  return `sha256:${digest}`
}
const labels = (overrides: Record<string, string> = {}) => ({
  'org.opencontainers.image.source': 'https://github.com/sterzuccio/scattafrase',
  'org.opencontainers.image.version': V,
  'org.opencontainers.image.revision': REV,
  'org.opencontainers.image.licenses': 'PolyForm-Noncommercial-1.0.0',
  'org.opencontainers.image.title': 'ScattaFrase',
  'org.opencontainers.image.description': 'ScattaFrase test image',
  ...overrides,
})
/** A minimal `docker save` layout: one manifest tagged twice, one config, one layer. */
function fakeArchive(name: string, { arch = 'amd64', user = '1000:1000', label = {}, oci = false, extraManifest = false } = {}) {
  const dir = join(work, name)
  const layer = Buffer.from(`layer-${name}`)
  const layerDigest = blob(dir, layer)
  const config = blob(dir, JSON.stringify({ architecture: arch, os: 'linux', config: { User: user, Labels: labels(label) }, rootfs: { type: 'layers', diff_ids: [`sha256:${hex(`diff-${name}`)}`] } }))
  const mediaType = oci ? 'application/vnd.oci.image.manifest.v1+json' : 'application/vnd.docker.distribution.manifest.v2+json'
  const manifest = JSON.stringify({ schemaVersion: 2, mediaType, config: { mediaType: 'application/json', digest: config, size: 1 }, layers: [{ mediaType: 'x', digest: layerDigest, size: layer.length }] })
  const digest = blob(dir, manifest)
  const manifests = [{ mediaType, digest, size: manifest.length }, { mediaType, digest, size: manifest.length }]
  if (extraManifest) manifests.push({ mediaType, digest: blob(dir, `${manifest} `), size: manifest.length + 1 })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 2, manifests }))
  return { dir, digest, config }
}

describe('GHCR promotion of the release archives', () => {
  it('accepts only the entries of an OCI image layout in an archive', () => {
    expect(g.checkArchiveListing(['oci-layout', 'index.json', 'manifest.json', 'blobs/', 'blobs/sha256/', `blobs/sha256/${'a'.repeat(64)}`])).toBe(6)
    for (const bad of ['../x', '/etc/passwd', 'blobs/sha256/../../x', 'app/server.js', `blobs/sha256/${'a'.repeat(63)}`, '.env']) {
      expect(() => g.checkArchiveListing(['index.json', bad]), bad).toThrow(/unexpected archive entry/)
    }
    expect(() => g.checkArchiveListing([])).toThrow()
  })

  it('reads an archive and keeps the manifest, config and layer digests', () => {
    const a = fakeArchive('ok-amd64')
    const image = g.inspectArchive(a.dir, { arch: 'amd64', version: V, revision: REV })
    expect(image.descriptor.digest).toBe(a.digest)
    expect(image.config).toBe(a.config)
    expect(image.blobs).toHaveLength(3)
  })

  it('refuses a wrong platform, root user, wrong labels, a changed blob and two different images', () => {
    expect(() => g.inspectArchive(fakeArchive('arch', { arch: 'arm64' }).dir, { arch: 'amd64', version: V, revision: REV })).toThrow(/platform/)
    expect(() => g.inspectArchive(fakeArchive('root', { user: '0:0' }).dir, { arch: 'amd64', version: V, revision: REV })).toThrow(/root/)
    expect(() => g.inspectArchive(fakeArchive('src', { label: { 'org.opencontainers.image.source': 'https://github.com/someone/private' } }).dir, { arch: 'amd64', version: V, revision: REV })).toThrow(/source/)
    expect(() => g.inspectArchive(fakeArchive('rev').dir, { arch: 'amd64', version: V, revision: 'b'.repeat(40) })).toThrow(/revision/)
    expect(() => g.inspectArchive(fakeArchive('two', { extraManifest: true }).dir, { arch: 'amd64', version: V, revision: REV })).toThrow(/one image manifest/)
    const changed = fakeArchive('changed')
    const layerFile = JSON.parse(readFileSync(join(changed.dir, 'blobs', 'sha256', changed.digest.slice(7)), 'utf8')).layers[0].digest.slice(7)
    writeFileSync(join(changed.dir, 'blobs', 'sha256', layerFile), 'tampered')
    expect(() => g.inspectArchive(changed.dir, { arch: 'amd64', version: V, revision: REV })).toThrow(/does not match its digest/)
  })

  it('builds a deterministic index with both platforms and the OCI annotations, and nothing else', () => {
    const amd = g.inspectArchive(fakeArchive('i-amd64').dir, { arch: 'amd64', version: V, revision: REV })
    const arm = g.inspectArchive(fakeArchive('i-arm64', { arch: 'arm64', oci: true }).dir, { arch: 'arm64', version: V, revision: REV })
    const first = g.buildIndex([arm, amd])
    const second = g.buildIndex([amd, arm])
    expect(first.digest).toBe(second.digest)
    expect(first.digest).toBe(`sha256:${hex(first.bytes)}`)
    expect(first.index.mediaType).toBe('application/vnd.oci.image.index.v1+json')
    expect(first.index.manifests.map((m: { platform: { architecture: string } }) => m.platform.architecture)).toEqual(['amd64', 'arm64'])
    const annotations = first.index.annotations as Record<string, string>
    expect(annotations['org.opencontainers.image.source']).toBe('https://github.com/sterzuccio/scattafrase')
    expect(annotations['org.opencontainers.image.revision']).toBe(REV)
    expect(JSON.stringify(first.index)).not.toMatch(/created|latest/)
    expect(() => g.buildIndex([amd])).toThrow(/arm64/)
    const otherDescription = g.inspectArchive(fakeArchive('d-arm64', { arch: 'arm64', label: { 'org.opencontainers.image.description': 'different' } }).dir, { arch: 'arm64', version: V, revision: REV })
    expect(() => g.buildIndex([amd, otherDescription])).toThrow(/differs between architectures/)
  })

  it('identifies the image content by its layer diff IDs, as docker image inspect lists them', () => {
    const a = fakeArchive('content-amd64')
    const image = g.inspectArchive(a.dir, { arch: 'amd64', version: V, revision: REV })
    expect(g.contentId(image.diffIds)).toBe(`sha256:${hex(image.diffIds.join('\n'))}`)
    expect(g.contentId(['sha256:' + 'a'.repeat(64), 'sha256:' + 'b'.repeat(64)])).toBe(`sha256:${hex(`sha256:${'a'.repeat(64)}\nsha256:${'b'.repeat(64)}`)}`)
  })

  it('moves the rc channel only forward and only to a release candidate', () => {
    expect(g.rcDecision('2.3.0-rc.1', 'none')).toBe('move')
    expect(g.rcDecision('2.3.0-rc.2', '2.3.0-rc.1')).toBe('move')
    expect(g.rcDecision('2.4.0-rc.1', '2.3.0-rc.9')).toBe('move')
    expect(g.rcDecision('2.3.0-rc.1', '2.3.0-rc.1')).toBe('same')
    expect(g.rcDecision('2.3.0-rc.1', '2.3.0-rc.2')).toBe('refuse')
    expect(g.rcDecision('2.3.0-rc.10', '2.3.0-rc.9')).toBe('move')
    expect(g.rcDecision('2.3.0', 'none')).toBe('refuse')
    expect(g.compareVersions('2.3.0-rc.1', '2.3.0')).toBe(-1)
    expect(() => g.rcDecision('latest', 'none')).toThrow()
  })

  it('treats only the registry "unknown" answers as an absent tag', () => {
    expect(g.classifyDigestError('GET https://ghcr.io/v2/x/manifests/1: MANIFEST_UNKNOWN: manifest unknown')).toBe('absent')
    expect(g.classifyDigestError('NAME_UNKNOWN: repository name not known to registry')).toBe('absent')
    expect(g.classifyDigestError('DENIED: requested access to the resource is denied')).toBe('absent-or-denied')
    expect(g.classifyDigestError('dial tcp: i/o timeout')).toBe('error')
    expect(g.classifyDigestError('UNAUTHORIZED: authentication required')).toBe('error')
  })
})

describe('GHCR workflow and official Compose file', () => {
  const overlay = join(root, 'export/overlay/.github/workflows/ghcr-publish.yml')
  const text = readFileSync(existsSync(overlay) ? overlay : join(root, '.github/workflows/ghcr-publish.yml'), 'utf8')
  const workflow = text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')
  const jobs = Object.fromEntries(workflow.split(/\n(?=  [a-z0-9-]+:\n)/).slice(1).map((job) => [job.slice(0, job.indexOf(':')).trim(), job]))

  it('pins every action to a commit and uses standard runners only', () => {
    for (const match of workflow.matchAll(/uses: ([^\s]+)/g)) expect(match[1], match[1]).toMatch(/@[0-9a-f]{40}$/)
    for (const match of workflow.matchAll(/runs-on: ([^\n]+)/g)) expect(match[1], match[1]).toMatch(/^(ubuntu-latest|ubuntu-24\.04-arm|\$\{\{ matrix\.os \}\})$/)
    expect(workflow).not.toMatch(/self-hosted|docker\.io|hub\.docker|secrets\.[A-Z_]+|PAT\b/)
  })

  it('gives packages: write only to the two approved jobs and starts from no permissions', () => {
    expect(workflow).toMatch(/\npermissions: \{\}\n/)
    const writers = Object.entries(jobs).filter(([, text]) => text.includes('packages: write')).map(([name]) => name).sort()
    expect(writers).toEqual(['publish', 'rc'])
    for (const name of writers) expect(jobs[name]).toContain('environment: release')
    expect(jobs.qualify).toContain('packages: read')
    expect(jobs.plan).not.toMatch(/^\s+(packages|id-token|attestations):/m)
    expect(jobs.plan).toMatch(/permissions:\n\s+contents: read\n/)
    expect(workflow).toMatch(/GITHUB_REPOSITORY_ID}" = 1503548906/)
    expect(workflow).toMatch(/refs\/heads\/main/)
  })

  it('never creates latest or any alias other than the version and rc', () => {
    expect(workflow).not.toMatch(/:latest|tag [^\n]*latest|\bstable\b/)
    const tagged = [...workflow.matchAll(/crane\}?"? tag [^\n]*? (\S+)$/gm)].map((m) => m[1])
    expect(tagged).toEqual(['rc'])
    expect(workflow).toContain('push --index "${RUNNER_TEMP}/layout" "${IMAGE}:${VERSION}"')
    const tagsCheck = readFileSync(join(root, 'scripts/release/ghcr-tags.sh'), 'utf8')
    expect(tagsCheck).toContain("grep -Ev '^([0-9]+\\.[0-9]+\\.[0-9]+(-rc\\.[0-9]+)?|rc|sha256-[0-9a-f]{64}(\\.(att|sig|sbom))?)$'")
  })

  it('moves rc only after the native container test of both architectures', () => {
    expect(jobs.rc).toMatch(/needs: \[plan, qualify\]/)
    expect(jobs.rc).toContain("needs.qualify.result == 'success'")
    expect(jobs.rc).toContain('ghcr.mjs newer')
    expect(jobs.qualify).toContain('ubuntu-24.04-arm')
    expect(jobs.qualify).toContain('docker/qa-docker.mjs')
  })

  it('logs in to the registry only for the attestation upload and always logs out', () => {
    const publish = jobs.publish ?? ''
    const login = publish.indexOf('docker login ghcr.io')
    expect(login).toBeGreaterThan(publish.indexOf('Push (write-once)'))
    expect(login).toBeLessThan(publish.indexOf('attest-build-provenance'))
    expect(publish).toMatch(/- name: Log out\n\s+if: always\(\)\n\s+run: docker logout ghcr\.io/)
    expect(publish.lastIndexOf('docker logout ghcr.io')).toBeGreaterThan(publish.indexOf('attest-sbom'))
  })

  it('skips the publish job only when the tag and both attestations already exist, and checks layers instead of the image ID', () => {
    expect(jobs.plan).toContain('--predicate-type "${type}"')
    expect(jobs.plan).toContain('https://slsa.dev/provenance/v1 https://cyclonedx.org/bom')
    expect(jobs.plan).toContain('--signer-workflow "${GITHUB_REPOSITORY}/.github/workflows/ghcr-publish.yml"')
    expect(jobs.qualify).toContain('{{range .RootFS.Layers}}{{println .}}{{end}}')
    expect(jobs.qualify).not.toContain('{{.Id}}')
  })

  it('pins crane by checksum', () => {
    const install = readFileSync(join(root, 'scripts/release/ghcr-crane.sh'), 'utf8')
    expect(install).toContain('sha256sum --check --strict')
    expect(workflow).toMatch(/CRANE_SHA256_AMD64: [0-9a-f]{64}\n/)
  })

  it('ships a self-contained Compose file pinned to an explicit version with the hardening of the local one', () => {
    const ghcr = readFileSync(join(root, 'docker/compose.ghcr.yaml'), 'utf8')
    const local = readFileSync(join(root, 'docker/compose.yaml'), 'utf8')
    expect(ghcr).toMatch(/image: \$\{SCATTAFRASE_IMAGE:-ghcr\.io\/sterzuccio\/scattafrase:\d+\.\d+\.\d+(-rc\.\d+)?\}\n/)
    expect(ghcr).not.toMatch(/:latest|privileged|docker\.sock|network_mode|extends:|env_file:|\.\/docker\//)
    for (const line of ['read_only: true', 'cap_drop: [ALL]', 'no-new-privileges:true', 'init: true', 'hostname: scattafrase', 'scattafrase-data:/data', 'name: scattafrase', 'mem_limit: 768m', 'pids_limit: 256']) {
      expect(ghcr, line).toContain(line)
      expect(local, line).toContain(line)
    }
    expect(ghcr).toContain('SCATTAFRASE_PUBLIC_URL: ${SCATTAFRASE_PUBLIC_URL:?')
    expect(local).toContain('pull_policy: never')
  })
})
