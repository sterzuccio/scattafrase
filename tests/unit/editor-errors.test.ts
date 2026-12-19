import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { safeErrorMessage } from '../../server/lib/content/editor-errors'

describe('log-safe error messages', () => {
  it('never quotes parsed content; keeps file-system messages', () => {
    let json: unknown
    try {
      JSON.parse('[{"id":"x","text":LA SOLUZIONE}]')
    } catch (error) {
      json = error
    }
    expect(String((json as Error).message)).toContain('SOLUZIO')
    expect(safeErrorMessage(json)).toBe('invalid JSON')
    const zod = z.object({ text: z.number() }).safeParse({ text: 'LA SOLUZIONE' })
    expect(safeErrorMessage(zod.success ? null : zod.error)).toBe('invalid content')
    expect(safeErrorMessage(new Error('EACCES: permission denied, open'))).toBe('EACCES: permission denied, open')
    expect(safeErrorMessage('boom')).toBe('unknown error')
  })
})
