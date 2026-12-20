import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const TEXT = new Set(['.vue', '.ts', '.js', '.mjs', '.css', '.json', '.html', '.md'])
const SKIP = new Set(['node_modules', '.nuxt', '.output', 'dist', '.git', 'coverage', 'playwright-report', 'test-results'])
// Assembled at runtime so that this file does not contain the retired prefix itself.
const retired = new RegExp('(?<![A-Za-z0-9])' + ['w', 'g'].join('') + '-')

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (TEXT.has(extname(name))) out.push(path)
  }
  return out
}

describe('CSS naming', () => {
  it('application, shared, server, test and style sources use only the sf- prefix and --sf-* custom properties', () => {
    const offenders: string[] = []
    for (const dir of ['app', 'shared', 'server', 'tests', 'modules']) {
      let files: string[] = []
      try { files = walk(join(root, dir)) } catch { continue }
      for (const file of files) {
        if (retired.test(readFileSync(file, 'utf8'))) offenders.push(file.slice(root.length))
      }
    }
    expect(offenders).toEqual([])
  })
})
