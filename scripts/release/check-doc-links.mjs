// Checks that relative Markdown links and images in tracked .md files point to existing files.
// External links, anchors and mailto links are ignored (no network).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const base = resolve(import.meta.dirname, '..', '..')
const files = execFileSync('git', ['-C', base, 'ls-files', '-z', '*.md'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const broken = []
for (const file of files) {
  const text = readFileSync(join(base, file), 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1].split('#')[0].split('?')[0]
    if (!target || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(match[1])) continue
    let decoded = target
    try { decoded = decodeURIComponent(target) } catch { /* keep raw */ }
    const resolved = decoded.startsWith('/') ? join(base, decoded) : join(dirname(join(base, file)), decoded)
    if (!existsSync(resolved)) broken.push(`${file}: ${match[1]}`)
  }
}
for (const entry of broken) console.error(`BROKEN ${entry}`)
console.log(`DOC_LINKS=${broken.length === 0 ? 'PASS' : 'FAIL'} (${files.length} files)`)
process.exitCode = broken.length === 0 ? 0 : 1
