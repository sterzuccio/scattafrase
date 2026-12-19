import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * `bootstrap/install.*` and `bootstrap/start.*` run the operator CLI on a
 * fresh release package, before `npm ci` has installed any dependency. The
 * modules the CLI loads statically (and everything they load, type-only
 * imports aside) must therefore use Node.js builtins only; database, zod and
 * backup modules are loaded lazily after the install.
 */

const root = fileURLToPath(new URL('../..', import.meta.url))
const STATIC_IMPORT = /^import\s+(type\s+)?(?:[\s\S]*?\sfrom\s+)?['"]([^'"]+)['"]/gm

function staticImports(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const found: string[] = []
  for (const match of source.matchAll(STATIC_IMPORT)) if (!match[1]) found.push(match[2] as string)
  return found
}

function externalPackages(entry: string): { packages: string[]; files: string[] } {
  const packages = new Set<string>()
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const specifier of staticImports(file)) {
      if (specifier.startsWith('.')) visit(resolve(dirname(file), specifier))
      else if (!specifier.startsWith('node:')) packages.add(specifier)
    }
  }
  visit(entry)
  return { packages: [...packages], files: [...seen].map((file) => file.slice(root.length)) }
}

describe('operator CLI before npm ci (install bootstrap)', () => {
  for (const entry of ['bootstrap/scripts/scattafrase.mjs', 'bootstrap/scripts/operator-cli.mjs', 'bootstrap/scripts/verify-env.mjs']) {
    it(`${entry} loads only Node.js builtins up front`, () => {
      const { packages, files } = externalPackages(join(root, entry))
      expect(packages, `static graph: ${files.join(', ')}`).toEqual([])
    })
  }

  it('the guard sees through the import graph (a module needing better-sqlite3 is detected)', () => {
    expect(externalPackages(join(root, 'server/lib/ops/migrate.ts')).packages).toEqual(expect.arrayContaining(['better-sqlite3']))
  })

  for (const [entry, body] of [
    ['bootstrap/scripts/scattafrase.mjs', './operator-cli.mjs'],
    ['bootstrap/scripts/db.mjs', './db-cli.mjs']
  ] as const) {
    it(`${entry} is plain JavaScript that checks Node.js before loading any TypeScript`, () => {
      const source = readFileSync(join(root, entry), 'utf8')
      expect(staticImports(join(root, entry)).filter((specifier) => !specifier.startsWith('node:'))).toEqual(['./package-policy.mjs'])
      expect(source.indexOf('unsupportedNode(')).toBeLessThan(source.indexOf(`import('${body}')`))
      expect(staticImports(join(root, 'bootstrap/scripts/package-policy.mjs'))).toEqual([])
    })
  }
})

