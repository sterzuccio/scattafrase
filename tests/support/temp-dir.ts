import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'

/**
 * Isolated temporary directories (for SQLite files etc.) that are removed
 * after each test. Never points inside the repository.
 */
export function useTempDirs(): { create(): string } {
  const created: string[] = []
  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  return {
    create() {
      const dir = mkdtempSync(join(tmpdir(), 'scattafrase-test-'))
      created.push(dir)
      return dir
    }
  }
}
