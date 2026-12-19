import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { designTokenVariables, designTokensToCss, parseDesignTokens } from '../../shared/design-tokens'

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')
const canonical = JSON.parse(read('shared/design-tokens.json')) as unknown

describe('design tokens', () => {
  it('canonical tokens are valid and loadable', () => {
    expect(() => parseDesignTokens(canonical)).not.toThrow()
  })


  it('exposes every canonical value as a --wg-* CSS variable', () => {
    const variables = new Map(designTokenVariables(parseDesignTokens(canonical)))
    expect(variables.get('--wg-color-background')).toBe('#080B16')
    expect(variables.get('--wg-color-text-primary')).toBe('#F7F8FC')
    expect(variables.get('--wg-font-display')).toBe('Rajdhani, Arial Narrow, sans-serif')
    expect(variables.get('--wg-font-ui')).toBe('Inter, system-ui, sans-serif')
    expect(variables.get('--wg-radius-md')).toBe('14px')
    expect(variables.get('--wg-space-2xl')).toBe('48px')
    expect(variables.get('--wg-motion-wheel-min')).toBe('4000ms')
    expect(variables.size).toBe(12 + 2 + 3 + 6 + 5)
  })

  it('renders a :root block', () => {
    const css = designTokensToCss(parseDesignTokens(canonical))
    expect(css).toMatch(/^\/\* Generated from shared\/design-tokens\.json/)
    expect(css).toContain(':root {\n  --wg-color-background: #080B16;')
  })

  it('rejects malformed or unsafe token values', () => {
    const broken = structuredClone(canonical) as { color: { gold: { value: string } } }
    broken.color.gold.value = 'red; } body { display: none'
    expect(() => parseDesignTokens(broken)).toThrow(/Invalid design tokens: color\.gold\.value/)
  })

  it('main.css only references defined --wg-* variables (no drift)', () => {
    const css = read('app/assets/css/main.css')
    const defined = new Set(designTokenVariables(parseDesignTokens(canonical)).map(([name]) => name))
    for (const [, name] of css.matchAll(/(--wg-[a-z0-9-]+)\s*:/g)) defined.add(name as string)
    const referenced = [...css.matchAll(/var\((--wg-[a-z0-9-]+)\)/g)].map(([, name]) => name as string)
    expect(referenced.length).toBeGreaterThan(0)
    expect(referenced.filter((name) => !defined.has(name))).toEqual([])
  })

  it('main.css does not hard-code canonical palette values', () => {
    const css = read('app/assets/css/main.css')
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([])
  })
})

