import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { PhraseFileSchema } from '../../shared/schemas/content.ts'
import { contentFingerprint, LINEAGE_ALGORITHM, LineageSchema } from '../../server/lib/content/lineage.ts'
import { buildOfficialLayer } from '../../server/lib/content/official.ts'

/**
 * Official catalogs tooling.
 *
 *   node scripts/content/catalogs.mjs verify
 *     SHA256SUMS, MANIFEST and the loaded counts of every official catalog.
 *   node scripts/content/catalogs.mjs manifest
 *     Rewrites catalogs/SHA256SUMS and the per-file digests of catalogs/CATALOG_MANIFEST.json.
 *   node scripts/content/catalogs.mjs lineage <CHANGE_REGISTER.csv> [RETIRED_IDS.csv]
 *     Rebuilds catalogs/LINEAGE.json: fingerprints of the official versions
 *     shipped before the current one. Classic IT from the git history of
 *     examples/phrases (every commit touching it and the release tags);
 *     international V1-R2 from the private editorial register (R2 id, text and
 *     hints before R3, R3 tag). Only truncated hashes and ids enter the
 *     repository: the register is read, never copied.
 */

const ROOT = 'catalogs'
const command = process.argv[2]
assert(['verify', 'manifest', 'lineage'].includes(command), 'usage: catalogs.mjs verify | manifest | lineage <CHANGE_REGISTER.csv> [RETIRED_IDS.csv]')

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function catalogFiles() {
  const files = []
  const visit = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) visit(path)
      else if (name !== 'SHA256SUMS') files.push(relative(ROOT, path).split('\\').join('/'))
    }
  }
  visit(ROOT)
  return files.sort()
}

/** Minimal RFC 4180 reader (quoted fields, doubled quotes, embedded newlines, BOM). */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += char
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  const [header, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '')
  return body.map((r) => Object.fromEntries(header.map((name, index) => [name, r[index] ?? ''])))
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

function itHistory() {
  const revisions = new Set(git('rev-list', '--all', '--', 'examples/phrases').split('\n').filter(Boolean))
  for (const tag of git('tag', '--list', 'v*').split('\n').filter(Boolean)) revisions.add(git('rev-list', '-n', '1', tag).trim())
  const versions = new Map()
  const sources = []
  for (const revision of [...revisions].sort()) {
    let names
    try {
      names = git('ls-tree', '--name-only', `${revision}:examples/phrases/it`).split('\n').filter((name) => name.endsWith('.json'))
    } catch {
      continue
    }
    let count = 0
    for (const name of names) {
      const parsed = PhraseFileSchema.safeParse(JSON.parse(git('show', `${revision}:examples/phrases/it/${name}`)))
      if (!parsed.success) continue
      for (const phrase of parsed.data) {
        const set = versions.get(phrase.id) ?? new Set()
        set.add(contentFingerprint(phrase))
        versions.set(phrase.id, set)
        count++
      }
    }
    sources.push(`git:${revision.slice(0, 12)}:examples/phrases/it (${count} records)`)
  }
  return { versions, sources }
}

function lineage(registerPath, retiredPath) {
  assert(registerPath, 'the path of the private CHANGE_REGISTER.csv is required')
  const official = buildOfficialLayer({ examplesDir: 'examples', catalogsDir: ROOT })
  assert.deepEqual(official.issues, [], 'official catalogs must load without issues')
  const fingerprints = {}
  const retired = {}
  const add = (id, fingerprint) => {
    const current = official.byId.get(id)
    if (current) {
      if (current.fingerprint === fingerprint) return
      fingerprints[id] = [...new Set([...(fingerprints[id] ?? []), fingerprint])].sort()
    }
  }

  const it = itHistory()
  for (const [id, set] of it.versions) {
    if (official.byId.has(id)) for (const fingerprint of set) add(id, fingerprint)
    else retired[id] = { catalog: 'classic-it', replacement: null, fingerprints: [...set].sort() }
  }

  const register = parseCsv(readFileSync(registerPath, 'utf8'))
  let international = 0
  for (const row of register) {
    if (!['en', 'es', 'fr', 'de'].includes(row.lang) || !row.R2) continue
    const hints = JSON.parse(row.hints_before || '[]')
    assert(Array.isArray(hints) && hints.every((hint) => typeof hint === 'string'), `hints_before of ${row.R2}`)
    const replacement = row.R3 || null
    const same = official.byId.get(row.R2)
    // R2 tags: the register keeps only the R3 tag; a kept id has the same tags, a retired one the register tag.
    const tags = same ? [...same.stored.tags] : [row.tag]
    const fingerprint = contentFingerprint({ text: row.before, hints: hints.map((text) => ({ text })), tags })
    international++
    if (official.byId.has(row.R2)) add(row.R2, fingerprint)
    else retired[row.R2] = { catalog: `classic-${row.lang}`, replacement, fingerprints: [fingerprint] }
  }
  if (retiredPath) {
    for (const row of parseCsv(readFileSync(retiredPath, 'utf8'))) {
      if (!row.R2) continue
      assert(retired[row.R2], `retired id ${row.R2} of RETIRED_IDS.csv is not retired by the register`)
      assert.equal(retired[row.R2].replacement, row.R3 || null)
    }
  }
  const sorted = (object) => Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]))
  const file = {
    format: 'scattafrase-lineage',
    version: 1,
    algorithm: LINEAGE_ALGORITHM,
    fingerprints: sorted(fingerprints),
    retired: sorted(retired),
    sources: [...it.sources, `edition:V1-R2 international (${international} rows, sha256 ${sha256(readFileSync(registerPath)).slice(0, 16)})`]
  }
  LineageSchema.parse(file)
  writeFileSync(join(ROOT, 'LINEAGE.json'), `${JSON.stringify(file, null, 2)}\n`)
  console.log('lineage', { ids: Object.keys(fingerprints).length, fingerprints: Object.values(fingerprints).reduce((sum, list) => sum + list.length, 0), retired: Object.keys(retired).length })
}

function manifest() {
  const files = catalogFiles().filter((file) => file !== 'CATALOG_MANIFEST.json')
  const data = JSON.parse(readFileSync(join(ROOT, 'CATALOG_MANIFEST.json'), 'utf8'))
  data.files = Object.fromEntries(files.map((file) => {
    const bytes = readFileSync(join(ROOT, file))
    return [file, { bytes: bytes.length, sha256: sha256(bytes) }]
  }))
  writeFileSync(join(ROOT, 'CATALOG_MANIFEST.json'), `${JSON.stringify(data, null, 2)}\n`)
  const lines = catalogFiles().map((file) => `${sha256(readFileSync(join(ROOT, file)))}  ${file}`)
  writeFileSync(join(ROOT, 'SHA256SUMS'), `${lines.join('\n')}\n`)
  console.log('manifest', files.length, 'files')
}

function verify() {
  const sums = readFileSync(join(ROOT, 'SHA256SUMS'), 'utf8').trim().split('\n').map((line) => line.split(/\s+/))
  assert.deepEqual(sums.map(([, file]) => file).sort(), catalogFiles())
  for (const [digest, file] of sums) assert.equal(sha256(readFileSync(join(ROOT, file))), digest, file)
  const data = JSON.parse(readFileSync(join(ROOT, 'CATALOG_MANIFEST.json'), 'utf8'))
  for (const [file, entry] of Object.entries(data.files)) assert.equal(sha256(readFileSync(join(ROOT, file))), entry.sha256, file)
  // The frozen editorial files keep the digests of the V1-R3 delivery.
  for (const [language, entry] of Object.entries(data.classic)) assert.equal(sha256(readFileSync(join(ROOT, entry.file))), entry.sha256, language)
  for (const [name, entry] of Object.entries(data.junior.files)) assert.equal(sha256(readFileSync(join(ROOT, entry.file))), entry.sha256, name)
  const official = buildOfficialLayer({ examplesDir: 'examples', catalogsDir: ROOT })
  assert.deepEqual(official.issues, [])
  const counts = Object.fromEntries(official.catalogs.map((catalog) => [catalog.id, [catalog.status, catalog.phrases, catalog.hints]]))
  assert.deepEqual(counts, {
    'classic-it': ['ok', 3000, 12000],
    'classic-en': ['ok', 1000, 4000],
    'classic-es': ['ok', 600, 2400],
    'classic-fr': ['ok', 600, 2400],
    'classic-de': ['ok', 600, 2400],
    'junior-it': ['ok', 1500, 6000]
  })
  assert.equal(official.records.filter((record) => record.familyEligible).length, 1301)
  LineageSchema.parse(JSON.parse(readFileSync(join(ROOT, 'LINEAGE.json'), 'utf8')))
  // every official tag has a label in the five interface languages; Junior Italian labels are the METADATA ones.
  const categories = JSON.parse(readFileSync(join(ROOT, 'CATEGORIES.json'), 'utf8'))
  const ui = ['it', 'en', 'fr', 'es', 'de']
  for (const record of official.records) {
    const table = record.audience === 'junior' ? categories.junior : categories.classic
    for (const tag of record.stored.tags) assert(table[tag] && ui.every((language) => typeof table[tag][language] === 'string' && table[tag][language] !== ''), `label of ${record.audience} tag ${tag}`)
  }
  for (const entry of JSON.parse(readFileSync(join(ROOT, 'junior/it/METADATA.json'), 'utf8'))) assert.equal(categories.junior[entry.category].it, entry.categoryLabel, entry.category)
  const registry = JSON.parse(readFileSync('docs/content/CATEGORY_REGISTRY.json', 'utf8')).categories
  for (const category of registry) assert.equal(categories.classic[category.id]?.it, category.names.it, category.id)
  console.log('catalogs verified', counts, 'categories', Object.keys(categories.classic).length, '+', Object.keys(categories.junior).length)
}

if (command === 'lineage') lineage(process.argv[3], process.argv[4])
else if (command === 'manifest') manifest()
else verify()
