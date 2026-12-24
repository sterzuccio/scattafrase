import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** One version source, consistent everywhere it is exposed. */

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')
const pkg = JSON.parse(read('package.json')) as { version: string }
const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version?: string }> }

describe('release metadata', () => {
  it('uses the release version as the single source', () => {
    expect(pkg.version).toBe('2.3.0-rc.1')
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)
    expect(lock.version).toBe(pkg.version)
    expect(lock.packages['']?.version).toBe(pkg.version)
  })

  it('reads the exposed app version from package.json, never a literal', () => {
    const config = read('nuxt.config.ts')
    expect(config).toContain('appVersion: pkg.version')
    expect(config).toMatch(/telemetry: false/)
  })

  it('has a changelog entry for the current version first', () => {
    const changelog = read('CHANGELOG.md')
    const first = /^## \[([^\]]+)\]/m.exec(changelog)
    expect(first?.[1]).toBe(pkg.version)
  })

  it('keeps the distributed changelog (export overlay) in step with the version', () => {
    // The development repository ships a different public CHANGELOG through the export overlay; both must lead with the current version.
    if (!existsSync(fileURLToPath(new URL('../../export/overlay/CHANGELOG.md', import.meta.url)))) return
    const first = /^## \[([^\]]+)\]/m.exec(read('export/overlay/CHANGELOG.md'))
    expect(first?.[1]).toBe(pkg.version)
  })

  it('names the copyright holder (no placeholder left)', () => {
    for (const file of ['NOTICE.md', 'README.md']) {
      const text = read(file)
      expect(text, file).toContain('Copyright © 2026 Stefano Foresta')
      expect(text, file).not.toContain('[COPYRIGHT HOLDER]')
    }
  })

  it('ships the operator documentation and the release manifest it requires', () => {
    const manifest = JSON.parse(read('packaging/release-manifest.json')) as { include: string[]; required: string[] }
    for (const path of ['docs/INSTALL.md', 'docs/OPERATIONS.md', 'LICENSE', 'NOTICE.md', 'CHANGELOG.md']) expect(manifest.required).toContain(path)
    expect(manifest.include).not.toContain('tests/')
    expect(read('README.md')).toContain('docs/INSTALL.md')
  })
})
