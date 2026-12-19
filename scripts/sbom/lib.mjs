// CycloneDX 1.5 SBOM built deterministically from package-lock.json (no network,
// no installed tree, no timestamps, no absolute paths). npm itself cannot emit an
// SBOM from the lockfile alone (`npm sbom --package-lock-only` fails on the
// bundled wasm optional packages), and `npm sbom` of an installed tree depends
// on the platform, so this generator is the reproducible source of truth.
import { createHash } from 'node:crypto'

/** Licence metadata missing from the npm tarballs; verified by hand (docs/THIRD_PARTY_LICENSES.md). */
export const LICENSE_FALLBACKS = {
  'node_modules/tosource': { name: 'zlib-style permissive license (LICENSE file in the package, no SPDX field)', source: 'package LICENSE file' },
  'node_modules/vaul-vue': { id: 'MIT', source: 'upstream repository LICENSE (not shipped in the npm tarball)' },
  'node_modules/xmlhttprequest-ssl': { id: 'MIT', source: 'package LICENSE file and legacy licenses field' }
}

const purlOf = (name, version) => {
  const scoped = name.startsWith('@') ? `%40${name.slice(1)}` : name
  return `pkg:npm/${scoped}@${version}`
}
const nameOf = (path) => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)

function licenseEntries(entry, fallback) {
  const l = entry.license
  if (l) {
    // SPDX expressions (with OR/AND/parentheses) go to `expression`, simple ids to `license.id`.
    return /[\s()]/.test(l) ? [{ expression: l }] : [{ license: { id: l } }]
  }
  if (fallback) return [{ license: fallback.id ? { id: fallback.id } : { name: fallback.name } }]
  return []
}

function scopeOf(entry) {
  if (entry.dev) return 'dev'
  if (entry.optional || entry.devOptional) return 'optional'
  return 'prod'
}

/** Resolves a dependency name from the package at `path` the way Node does (nearest node_modules). */
function resolve(packages, path, dep) {
  let base = path
  for (;;) {
    const candidate = `${base ? `${base}/` : ''}node_modules/${dep}`
    if (packages[candidate]) return candidate
    if (!base) return undefined
    const cut = base.lastIndexOf('/node_modules/')
    base = cut === -1 ? '' : base.slice(0, cut)
  }
}

export function buildSbom(lock, options = {}) {
  const packages = lock.packages
  const root = packages['']
  const lockDigest = createHash('sha256').update(JSON.stringify(lock)).digest('hex')
  const ref = (path) => `${purlOf(nameOf(path), packages[path].version)}${path.includes('/node_modules/') ? `?path=${encodeURIComponent(path)}` : ''}`
  const paths = Object.keys(packages).filter((path) => path && packages[path].version && !packages[path].link).sort()
  const rootRef = purlOf(root.name, root.version)
  const runtime = options.runtime ? new Set(options.runtime) : undefined
  const components = paths.map((path) => {
    const entry = packages[path]
    const name = nameOf(path)
    const fallback = LICENSE_FALLBACKS[path]
    const scope = scopeOf(entry)
    const properties = [{ name: 'npm:scope', value: scope }, { name: 'npm:lockPath', value: path }]
    if (!entry.license && fallback) properties.push({ name: 'license:source', value: fallback.source })
    if (runtime) properties.push({ name: 'scattafrase:server-bundle', value: String(runtime.has(`${name}@${entry.version}`)) })
    const component = {
      type: 'library',
      'bom-ref': ref(path),
      name,
      version: entry.version,
      scope: scope === 'prod' ? 'required' : 'optional',
      purl: purlOf(name, entry.version),
      licenses: licenseEntries(entry, fallback),
      properties
    }
    if (entry.integrity?.startsWith('sha512-')) component.hashes = [{ alg: 'SHA-512', content: Buffer.from(entry.integrity.slice(7), 'base64').toString('hex') }]
    if (entry.resolved) component.externalReferences = [{ type: 'distribution', url: entry.resolved }]
    return component
  })
  const edges = (path, entry) => {
    const names = new Set([
      ...Object.keys(entry.dependencies ?? {}),
      ...Object.keys(entry.optionalDependencies ?? {}),
      ...Object.keys(entry.peerDependencies ?? {}).filter((peer) => !entry.peerDependenciesMeta?.[peer]?.optional)
    ])
    return [...names].map((dep) => resolve(packages, path, dep)).filter(Boolean).map(ref).sort()
  }
  const dependencies = [
    { ref: rootRef, dependsOn: [...new Set(edges('', { ...root, dependencies: { ...root.dependencies, ...root.devDependencies } }))].sort() },
    ...paths.map((path) => ({ ref: ref(path), dependsOn: [...new Set(edges(path, packages[path]))] }))
  ]
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${lockDigest.slice(0, 8)}-${lockDigest.slice(8, 12)}-${lockDigest.slice(12, 16)}-${lockDigest.slice(16, 20)}-${lockDigest.slice(20, 32)}`,
    version: 1,
    metadata: {
      tools: { components: [{ type: 'application', name: 'scripts/sbom/lib.mjs', version: '1' }] },
      component: { type: 'application', 'bom-ref': rootRef, name: root.name, version: root.version, purl: purlOf(root.name, root.version), licenses: [{ license: { id: 'PolyForm-Noncommercial-1.0.0' } }] },
      properties: [{ name: 'lockfile:sha256', value: createHash('sha256').update(options.lockText ?? JSON.stringify(lock)).digest('hex') }]
    },
    components,
    dependencies
  }
}

/** Cross-checks an SBOM against the lockfile it claims to describe. Returns a list of problems. */
export function checkSbom(sbom, lock) {
  const problems = []
  const packages = lock.packages
  const expected = Object.keys(packages).filter((path) => path && packages[path].version && !packages[path].link)
  if (sbom.components.length !== expected.length) problems.push(`components ${sbom.components.length} != lockfile ${expected.length}`)
  const byPath = new Map(sbom.components.map((c) => [c.properties.find((p) => p.name === 'npm:lockPath')?.value, c]))
  for (const path of expected) {
    const c = byPath.get(path)
    if (!c) { problems.push(`missing ${path}`); continue }
    if (c.version !== packages[path].version) problems.push(`version ${path}`)
    if (!c.licenses.length) problems.push(`no licence ${path}`)
    if (!c.hashes && packages[path].integrity) problems.push(`no hash ${path}`)
  }
  const text = JSON.stringify(sbom)
  if (/\/Users\/|\/home\/|[A-Za-z]:\\\\|file:\/\//.test(text)) problems.push('private path in SBOM')
  return problems
}
