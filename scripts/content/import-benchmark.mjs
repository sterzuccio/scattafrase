#!/usr/bin/env node
// Chunked import benchmark: one size per process, synthetic records
// generated here, real official catalogs loaded (7,300 records), temporary data
// directory. Prints one JSON line: times (ms), peak RSS (MiB), staging and disk
// sizes (bytes). Usage: node scripts/content/import-benchmark.mjs <phrases> <tmpDir>
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { systemClock } from '../../shared/clock.ts'
import { createContentEditor } from '../../server/lib/content/editor-service.ts'
import { createLiveCatalogs } from '../../server/lib/content/live.ts'
import { createLogger } from '../../server/lib/logger.ts'

const count = Number(process.argv[2])
const tmpRoot = process.argv[3]
if (!Number.isInteger(count) || count < 1 || !tmpRoot) {
  console.error('usage: import-benchmark.mjs <phrases> <tmpDir>')
  process.exit(2)
}
const examples = fileURLToPath(new URL('../../examples', import.meta.url))
const dataDir = mkdtempSync(join(tmpRoot, 'bench-'))
const mib = (kb) => Math.round((kb / 1024) * 10) / 10
const sizeOf = (dir) => {
  let total = 0
  for (const entry of readdirSync(dir, { recursive: true })) {
    const stat = statSync(join(dir, String(entry)))
    if (stat.isFile()) total += stat.size
  }
  return total
}
const word = (value) => {
  let rest = value
  let out = ''
  do {
    out = 'abcdefghijklmnopqrstuvwxyz'[rest % 26] + out
    rest = Math.floor(rest / 26)
  } while (rest > 0)
  return out.padStart(3, 'a')
}

try {
  const t0 = performance.now()
  const live = createLiveCatalogs([
    { origin: 'data', dir: dataDir },
    { origin: 'examples', dir: examples }
  ])
  const editor = createContentEditor({ live, clock: systemClock, logger: createLogger({ sink: () => {} }), importMaxPhrases: Math.max(count, 20_000) })
  const loadMs = performance.now() - t0
  const rssAfterLoad = mib(process.resourceUsage().maxRSS)

  // Synthetic bundle: 1,000 phrases per group, four hints each, accented text.
  const groups = []
  for (let start = 0; start < count; start += 1000) {
    const phrases = []
    for (let index = start; index < Math.min(count, start + 1000); index += 1) {
      const w = word(index)
      phrases.push({ id: `bench-${index}`, text: `Città ${w} perché sì`, tags: ['prova'], hints: [1, 2, 3, 4].map((n) => ({ id: `h${n}`, text: `Suggerimento ${n} per ${w}`, enabled: true })), enabled: true, notes: null })
    }
    groups.push({ language: 'zz', difficulty: `bench-${groups.length}`, phrases })
  }
  const file = Buffer.from(`${JSON.stringify({ format: 'scattafrase-content', version: 1, exportedAt: new Date(0).toISOString(), phrases: groups, wheels: [] }, null, 2)}\n`, 'utf8')
  groups.length = 0
  const sha = (data) => createHash('sha256').update(data).digest('hex')
  const partBytes = 1024 * 1024
  const parts = Math.ceil(file.length / partBytes)

  const t1 = performance.now()
  const started = editor.importStart({ bytes: file.length, sha256: sha(file), parts })
  for (let index = 0; index < parts; index += 1) {
    const data = file.subarray(index * partBytes, (index + 1) * partBytes)
    editor.importPart({ importId: started.importId, index, sha256: sha(data), data: data.toString('base64') })
  }
  const uploadMs = performance.now() - t1
  const t2 = performance.now()
  const finished = editor.importFinish({ importId: started.importId })
  const finishMs = performance.now() - t2
  if (finished.state !== 'ready') throw new Error(`not ready: ${JSON.stringify(finished.analysis?.errors?.slice(0, 3))}`)
  const stagingBytes = sizeOf(join(dataDir, '.editor', 'imports'))
  const t3 = performance.now()
  const committed = editor.importCommit({ importId: started.importId, policy: 'replace' }, 'local')
  const commitMs = performance.now() - t3
  const playable = live.phrases.phrases.length
  const result = {
    phrases: count,
    hints: count * 4,
    fileBytes: file.length,
    parts,
    loadMs: Math.round(loadMs),
    uploadMs: Math.round(uploadMs),
    finishMs: Math.round(finishMs),
    commitMs: Math.round(commitMs),
    totalImportMs: Math.round(uploadMs + finishMs + commitMs),
    rssAfterLoadMiB: rssAfterLoad,
    peakRssMiB: mib(process.resourceUsage().maxRSS),
    stagingBytes,
    phrasesBytes: sizeOf(join(dataDir, 'phrases')),
    backupsBytes: sizeOf(join(dataDir, 'backups')),
    dataDirBytes: sizeOf(dataDir),
    added: committed.import.result.applied.phrasesAdded,
    playable,
    node: process.version,
    platform: `${process.platform}-${process.arch}`
  }
  console.log(JSON.stringify(result))
} finally {
  rmSync(dataDir, { recursive: true, force: true })
}
