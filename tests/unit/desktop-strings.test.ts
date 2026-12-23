import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** The launcher shows the same things in italian, english, french, spanish and german: no missing, empty or mismatched string. */

const source = readFileSync(fileURLToPath(new URL('../../desktop/macos/Launcher/Strings.swift', import.meta.url)), 'utf8')
const swift = readFileSync(fileURLToPath(new URL('../../desktop/macos/Launcher/main.swift', import.meta.url)), 'utf8') + readFileSync(fileURLToPath(new URL('../../desktop/macos/Launcher/Data.swift', import.meta.url)), 'utf8')
const unescape = (text: string) => text.replace(/\\"/g, '"').replace(/\\n/g, '\n')
const table = new Map<string, string[]>()
for (const line of source.split('\n')) {
  const match = /^\s+"([\w.-]+)": \[(.*)\],?\s*$/.exec(line)
  if (!match) continue
  const values = [...(match[2] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((item) => unescape(item[1] ?? ''))
  table.set(match[1] ?? '', values)
}

describe('launcher strings', () => {
  it('every string has the five languages, none empty', () => {
    expect(table.size).toBeGreaterThan(100)
    for (const [key, values] of table) {
      if (key.endsWith('.unused')) continue
      expect(values, key).toHaveLength(5)
      for (const value of values) expect(value.trim(), key).not.toBe('')
    }
  })

  it('placeholders match across languages and no technical code is the message', () => {
    for (const [key, values] of table) {
      const counts = new Set(values.map((value) => (value.match(/%@/g) ?? []).length))
      expect(counts.size, `${key}: placeholders differ`).toBe(1)
      for (const value of values) expect(value, key).not.toMatch(/\b(ENOENT|EACCES|SQLITE|undefined|null)\b/)
    }
  })

  it('every key used by the launcher exists', () => {
    const used = new Set<string>()
    for (const match of swift.matchAll(/\bt\("([\w.-]+)"/g)) used.add(match[1] ?? '')
    for (const key of used) expect(table.has(key), `missing string ${key}`).toBe(true)
  })

  it('every error code of the supervisor has a message', () => {
    const launch = readFileSync(fileURLToPath(new URL('../../bootstrap/scripts/desktop-launch.mjs', import.meta.url)), 'utf8')
    const cli = readFileSync(fileURLToPath(new URL('../../bootstrap/scripts/desktop-cli.mjs', import.meta.url)), 'utf8')
    const codes = new Set<string>()
    for (const match of (launch + cli).matchAll(/(?:return|DesktopError\()\s*'([a-z]+(?:-[a-z]+)+)'/g)) codes.add(match[1] ?? '')
    for (const code of codes) if (!['port-moved', 'data-dir-not-empty'].includes(code)) expect(table.has(`err.${code}`), `no message for ${code}`).toBe(true)
  })
})
