import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { PhraseFileSchema } from '../../shared/schemas/content.ts'
import { normalizeSpecial } from '../../shared/game/languages.ts'
import { phraseFitsBoard } from '../../shared/game/phrase.ts'
import { canonicalAnswer } from '../../server/lib/game/automatic.ts'
import { buildBundle, parseImportSource } from '../../server/lib/content/bundle.ts'
import { EDITOR_IMPORT_BODY_LIMIT_BYTES } from '../../server/lib/editor/http.ts'
import { loadPhraseCatalog } from '../../server/lib/content/phrases.ts'

const command = process.argv[2]
assert(['validate', 'stats', 'bundle'].includes(command))
const root = 'examples/phrases'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const manifest = read('docs/content/DATASET_MANIFEST.json')
const tags = new Set(read('docs/content/CATEGORY_REGISTRY.json').categories.map(c => c.id))
const live = loadPhraseCatalog([{ origin: 'examples', dir: 'examples' }])
assert.deepEqual(live.issues, [])
const ids = new Set()
const languages = readdirSync(root).sort()
assert.deepEqual(languages, Object.keys(manifest.datasets).sort())
for (const language of languages) {
  const spec = manifest.datasets[language]
  const solutions = new Set(), clues = new Set()
  const key = text => canonicalAnswer(text, language)
  const files = {}, counts = {}, pools = {}
  let disabled = 0
  const groups = readdirSync(root + '/' + language).sort().map(file => {
    assert(file.endsWith('.json'))
    const difficulty = file.slice(0, -5)
    const path = [root, language, file].join('/')
    const bytes = readFileSync(path)
    files[path] = createHash('sha256').update(bytes).digest('hex')
    const phrases = PhraseFileSchema.parse(JSON.parse(bytes.toString('utf8')))
    counts[difficulty] = 0
    for (const p of phrases) {
      assert(!ids.has(p.id), p.id)
      ids.add(p.id)
      if (!p.enabled) { disabled++; continue }
      const answer = key(p.text)
      assert(answer && !solutions.has(answer), p.id)
      solutions.add(answer)
      assert.equal(key(p.text.toLowerCase()), answer)
      assert(phraseFitsBoard(normalizeSpecial(p.text, language)), p.id)
      counts[difficulty]++
      for (const tag of new Set(p.tags)) {
        assert(tags.has(tag), tag)
        const pool = pools[tag] ??= {}
        pool[difficulty] = (pool[difficulty] ?? 0) + 1
      }
      assert.equal(p.hints.length, spec.hintsPerPhrase, p.id)
      for (const hint of p.hints) {
        const clue = key(hint.text)
        assert(hint.enabled && clue && !clues.has(clue) && !clue.includes(answer), p.id + '/' + hint.id)
        clues.add(clue)
      }
    }
    return { language, difficulty, phrases }
  })
  const stats = { files, counts, active: solutions.size, disabled, hints: clues.size, categories: Object.keys(pools).length }
  const short = []
  for (const [tag, pool] of Object.entries(pools)) {
    for (const level of Object.keys(counts)) {
      const n = pool[level] ?? 0
      assert(n >= spec.minimumPool, tag + '/' + level)
      if (n < 20) short.push({ tag, level, n })
    }
  }
  const source = buildBundle(groups, [], Date.parse(spec.updated))
  const parsed = parseImportSource(JSON.parse(JSON.stringify(source)), {})
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(parsed.phraseGroups, groups)
  assert.deepEqual(parsed.wheels, [])
  const size = Buffer.byteLength(JSON.stringify({ source, strategy: 'replace', confirm: true, revision: '0'.repeat(64) }))
  assert(size <= EDITOR_IMPORT_BODY_LIMIT_BYTES, 'Split oversized catalog before import')
  const report = { ...stats, pools, short, commitBytes: size }
  const reportPath = 'docs/content/' + language + '/STATISTICS.json'
  if (command === 'stats') {
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
  } else {
    assert.deepEqual(spec.statistics, stats)
    assert.deepEqual(read(reportPath), report)
    if (command === 'bundle') {
      mkdirSync('dist/content', { recursive: true })
      writeFileSync('dist/content/scattafrase-content.' + language + '.json', JSON.stringify(source) + '\n')
    }
  }
  console.log(language, stats, 'short pools', short.length, 'commit bytes', size)
}
