import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IDLE_TURN, type ClassicState } from '../../shared/game/classic'
import { normalizePhraseText } from '../../shared/game/phrase'
import { toWheelSnapshot, type WheelSnapshot } from '../../shared/game/wheel'
import type { RoundEngineRecord } from '../../server/lib/game/state'

/**
 * Pure fixtures for the Classic engine: wheel snapshots, round
 * engine records and engine states for unit tests.
 */

type Segment = { id: string; type: string; value?: number }

export function wheel(segments: Segment[], id = 'test-wheel'): WheelSnapshot {
  return toWheelSnapshot({ id, name: 'Ruota di prova', segments })
}

/** Legacy eight-sector composition (s3 = bankrupt_round). */
export const STANDARD_WHEEL = wheel(
  [
    { id: 's1', type: 'money', value: 300 },
    { id: 's2', type: 'money', value: 500 },
    { id: 's3', type: 'bankrupt_round' },
    { id: 's4', type: 'money', value: 700 },
    { id: 's5', type: 'joker' },
    { id: 's6', type: 'lose_turn' },
    { id: 's7', type: 'money', value: 1000 },
    { id: 's8', type: 'free_vowel' }
  ],
  'standard'
)

export function engineRecord(overrides: Partial<RoundEngineRecord> = {}): RoundEngineRecord {
  return {
    turn: IDLE_TURN,
    duplicateRule: 'perdi_turno',
    winnerPlayerId: null,
    lastEvent: null,
    wheel: STANDARD_WHEEL,
    activeBonusTypes: ['joker', 'free_vowel'],
    consumedSectorIds: [],
    ...overrides
  }
}

export function classicState(overrides: Partial<Omit<ClassicState, 'player'>> & { player?: Partial<ClassicState['player']> } = {}): ClassicState {
  const { player, ...rest } = overrides
  return {
    mode: 'classic',
    duplicateRule: 'perdi_turno',
    phrase: normalizePhraseText('Ritorno al futuro'),
    revealed: [],
    usedLetters: [],
    vowelCost: 500,
    turn: IDLE_TURN,
    wheel: STANDARD_WHEEL,
    availability: { activeBonusTypes: ['joker', 'free_vowel'], consumedSectorIds: [] },
    ...rest,
    player: { roundScore: 0, score: 0, bonuses: {}, ...player }
  }
}

/** RandomSource that returns the given values in order (then repeats the last one). */
export function scriptedRandom(...values: number[]): { next(): number } {
  let index = 0
  return {
    next() {
      const value = values[Math.min(index, values.length - 1)] ?? 0
      index += 1
      return value
    }
  }
}

/** RandomSource value that makes `randomInt(source, n)` pick `position` among `n` eligible sectors. */
export function pick(position: number, of: number): number {
  return (position + 0.5) / of
}

/** Original 1.0 wheel fixture. */
export const STANDARD_WHEEL_JSON = {
  id: 'standard',
  name: 'Ruota standard',
  segments: [
    { id: 's1', type: 'money', value: 300 },
    { id: 's2', type: 'money', value: 500 },
    { id: 's3', type: 'bankrupt_round' },
    { id: 's4', type: 'money', value: 700 },
    { id: 's5', type: 'joker' },
    { id: 's6', type: 'lose_turn' },
    { id: 's7', type: 'money', value: 1000 },
    { id: 's8', type: 'free_vowel' }
  ]
}

/** Writes `wheels/<id>.json` below a test content root (the runtime reads wheels at startup). */
export function writeWheel(root: string, json: { id: string; name: string; segments: Segment[] } = STANDARD_WHEEL_JSON): void {
  mkdirSync(join(root, 'wheels'), { recursive: true })
  writeFileSync(join(root, 'wheels', `${json.id}.json`), JSON.stringify(json))
}
