import { expect, it } from 'vitest'
import { boardCue } from '../../app/composables/boardCues'

it('waits for the wheel to rest and distinguishes two bankruptcies from a saved balance', () => {
  const spin = { kind: 'spin', sectorIndex: 2, sectorType: 'bankrupt_total', label: '', value: null, outcome: 'bankrupt', doubled: false, doubleDisarmed: false } as const
  expect(boardCue(spin)).toBeNull()
  expect(boardCue(spin, true)).toBe('wipeout')
  expect(boardCue({ ...spin, sectorType: 'bankrupt_round' }, true)).toBe('bankrupt')
  expect(boardCue({ ...spin, outcome: 'shielded' }, true)).toBe('shield')
  expect(boardCue({ ...spin, outcome: 'bonus_awarded' }, true)).toBe('bonus')
  expect(boardCue({ ...spin, outcome: 'lose_turn' }, true)).toBe('miss')
  expect(boardCue({ ...spin, outcome: 'consonant_pending', sectorType: 'money' }, true)).toBe('land')
})

it('uses only public outcomes, independent of hidden letter identity', () => {
  for (const kind of ['solution_attempt','reveal_attempt','flash_attempt','timed_attempt'] as const) {
    expect(boardCue({ kind })).toBe('buzz')
  }
  for (const letter of [null, 'A', 'È']) {
    expect(boardCue({ kind: 'vowel', outcome: 'hit', letter, count: 2, free: false, cost: 500 })).toBe('letter')
  }
  expect(boardCue({ kind: 'judgement', verdict: 'correct', credited: 0 })).toBe('win')
  expect(boardCue({ kind: 'timed_judgement', verdict: 'wrong', points: 0, penaltySeconds: 5, bonusSeconds: 0 })).toBe('miss')
  expect(boardCue({ kind: 'flash_end', count: 1 })).toBeNull()
})
