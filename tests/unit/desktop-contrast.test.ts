import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** WCAG contrast of the colour pairs the launcher actually draws (palette of shared/design-tokens.json). */

const source = readFileSync(fileURLToPath(new URL('../../desktop/macos/Launcher/Support.swift', import.meta.url)), 'utf8')
const tokens = (JSON.parse(readFileSync(fileURLToPath(new URL('../../shared/design-tokens.json', import.meta.url)), 'utf8')) as { color: Record<string, { value: string }> }).color
const palette = new Map<string, number>()
for (const match of source.matchAll(/\b(c[A-Z]\w+) = hex\(0x([0-9A-Fa-f]{6})\)/g)) palette.set(match[1] ?? '', parseInt(match[2] ?? '0', 16))
const channel = (value: number) => {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const luminance = (rgb: number) => 0.2126 * channel((rgb >> 16) & 255) + 0.7152 * channel((rgb >> 8) & 255) + 0.0722 * channel(rgb & 255)
const ratio = (a: number, b: number) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}
const colour = (name: string) => palette.get(name) ?? Number.NaN

describe('launcher colours', () => {
  it('come from the design tokens', () => {
    const wanted: Record<string, string> = { cBackground: 'background', cSurface: 'surface1', cText: 'textPrimary', cTextSecondary: 'textSecondary', cGold: 'gold', cCyan: 'cyan', cDanger: 'danger' }
    for (const [name, token] of Object.entries(wanted)) expect(colour(name), name).toBe(parseInt((tokens[token]?.value ?? '').slice(1), 16))
  })

  it('meet WCAG AA (4.5:1) for text, 3:1 for large text and indicators', () => {
    const pairs: Array<[string, number, number, number]> = [
      ['main text on background', colour('cText'), colour('cBackground'), 7],
      ['secondary text on background', colour('cTextSecondary'), colour('cBackground'), 4.5],
      ['address (cyan) on background', colour('cCyan'), colour('cBackground'), 4.5],
      ['primary button ink on gold', 0x1a1204, colour('cGold'), 7],
      ['button text on secondary surface', colour('cText'), colour('cSurface2'), 7],
      ['wordmark gold on background', colour('cGold'), colour('cBackground'), 7],
      ['status dot red on background (indicator)', colour('cDanger'), colour('cBackground'), 3],
      ['status dot green on background (indicator)', colour('cSuccess'), colour('cBackground'), 3]
    ]
    for (const [name, foreground, background, minimum] of pairs) expect(ratio(foreground, background), name).toBeGreaterThanOrEqual(minimum)
  })
})
