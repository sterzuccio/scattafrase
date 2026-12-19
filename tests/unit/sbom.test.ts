import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildSbom, checkSbom } from '../../scripts/sbom/lib.mjs'

const lockText = readFileSync('package-lock.json', 'utf8')
const lock = JSON.parse(lockText)
const committed = readFileSync('docs/sbom/scattafrase.cdx.json', 'utf8')

describe('SBOM', () => {
  it('committed CycloneDX file is exactly what the lockfile produces', () => {
    expect(committed).toBe(`${JSON.stringify(buildSbom(lock, { lockText }))}\n`)
  })

  it('covers every lockfile package with version, licence and hash, without private paths', () => {
    expect(checkSbom(JSON.parse(committed), lock)).toEqual([])
  })

  it('describes the root application under PolyForm Noncommercial', () => {
    const sbom = JSON.parse(committed) as { metadata: { component: { name: string; licenses: unknown[] } } }
    expect(sbom.metadata.component.name).toBe('scattafrase')
    expect(JSON.stringify(sbom.metadata.component.licenses)).toContain('PolyForm-Noncommercial-1.0.0')
  })
})
