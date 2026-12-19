import { describe, expect, it } from 'vitest'
import { runDrill } from '../../scripts/release/drill.mjs'

/**
 * Runs the whole offline release rehearsal (temporary clone, local bare remote, pack, assets, tag, draft record,
 * rejection cases, isolated stable rehearsal). It never contacts GitHub and never writes to this repository.
 */
describe('release drill (offline)', () => {
  it('passes every acceptance and rejection case of the release process', () => {
    const lines: string[] = []
    const result = runDrill({ log: (line: string) => lines.push(line) })
    const failures = result.results.filter((item: { ok: boolean }) => !item.ok)
    expect(failures, lines.join('\n')).toEqual([])
    const names = result.results.map((item: { name: string }) => item.name).join('\n')
    for (const expected of ['invalid version', 'dirty working tree', 'sha not on main', 'tampered archive', 'wrong hash', 'missing mandatory asset', 'private file inside the archive', 'failed gate flag', 'without owner approval', 'duplicate tag', 'inconsistent SBOM', 'marked as stable']) {
      expect(names, expected).toContain(expected)
    }
    expect(result.digests.compressedSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(result.digests.decompressedTarSha256).toMatch(/^[0-9a-f]{64}$/)
  }, 300_000)
})
