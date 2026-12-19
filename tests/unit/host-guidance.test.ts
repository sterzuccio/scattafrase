import { describe, expect, it } from 'vitest'
import { hostGuidance } from '../../app/composables/hostGuidance'
import type { HostGamePlayer, HostRoundView } from '../../shared/game/contract'

const ada: HostGamePlayer = { id: 'a', username: 'Ada', status: 'active', connected: false, isCurrentTurn: true, score: 0, roundScore: 0, joinedAt: '2026-01-01T00:00:00Z' }
const teo = { ...ada, id: 'b', username: 'Teo', connected: true, isCurrentTurn: false }
const base = { status: 'active', currentTurn: { playerId: 'a', username: 'Ada' } } as const

describe('Host guidance', () => {
  it('warns about the cost of passing even when the current player went offline', () => {
    const round = { ...base, mode: 'hidden_used_letters', engine: { phase: 'awaiting_consonant', pendingSpin: { doubled: true } } } as HostRoundView
    expect(hostGuidance(round, [ada, teo])).toMatchObject({ canPass: true, detail: expect.stringContaining('consuma il Moltiplicatore') })
    expect(hostGuidance(round, [ada])?.canPass).toBe(false)
  })

  it('preserves pending judgement on disconnect without allowing a runner switch', () => {
    const round = { ...base, timed: { phase: 'awaiting_judgement' } } as HostRoundView
    expect(hostGuidance(round, [ada, teo])).toMatchObject({ canPass: false, title: 'Giudica la risposta di Ada', detail: expect.stringContaining('Tempo fermo') })
  })

  it('distinguishes an eligible offline player from lockout and elimination', () => {
    const round = { ...base, currentTurn: null, flash: { phase: 'open', lockedOut: ['Teo'] } } as HostRoundView
    expect(hostGuidance(round, [ada, teo])?.title).toContain('disconnesso')
    expect(hostGuidance(round, [teo])?.title).toContain('Tutti esclusi')
    expect(hostGuidance(round, [{ ...teo, status: 'eliminated' }])?.title).toBe('Tutti eliminati')
  })
})
