import { describe, expect, it } from 'vitest'
import { FINAL_COUNTDOWN_MS, isFinalCountdown, resolveTimer, timerRemainingMs, timerSeconds, timerTone } from '../../shared/game/timer'

describe('server timer resolution', () => {
  const now = 1_000_000

  it('has no timer without a duration', () => {
    expect(resolveTimer({ durationMs: null, endsAtMs: null, remainingMs: null }, now)).toBeNull()
  })

  it('resolves idle, running, paused and expired states', () => {
    expect(resolveTimer({ durationMs: 20_000, endsAtMs: null, remainingMs: null }, now)).toEqual({
      status: 'idle',
      durationMs: 20_000,
      remainingMs: 20_000,
      endsAt: null
    })
    expect(resolveTimer({ durationMs: 20_000, endsAtMs: now + 12_500, remainingMs: null }, now)).toMatchObject({ status: 'running', remainingMs: 12_500 })
    expect(resolveTimer({ durationMs: 20_000, endsAtMs: null, remainingMs: 7_000 }, now)).toMatchObject({ status: 'paused', remainingMs: 7_000, endsAt: null })
    expect(resolveTimer({ durationMs: 20_000, endsAtMs: now - 1, remainingMs: null }, now)).toMatchObject({ status: 'expired', remainingMs: 0 })
  })

  it('never reports more than the duration', () => {
    expect(resolveTimer({ durationMs: 10_000, endsAtMs: now + 60_000, remainingMs: null }, now)?.remainingMs).toBe(10_000)
  })

  it('counts a running timer down from the server clock', () => {
    const timer = resolveTimer({ durationMs: 20_000, endsAtMs: now + 20_000, remainingMs: null }, now)
    if (!timer) throw new Error('expected a timer')
    expect(timerRemainingMs(timer, now + 5_000)).toBe(15_000)
    expect(timerRemainingMs(timer, now + 25_000)).toBe(0)
    const paused = { ...timer, status: 'paused' as const, endsAt: null, remainingMs: 4_000 }
    expect(timerRemainingMs(paused, now + 60_000)).toBe(4_000)
  })
})

describe('timer presentation', () => {
  it('maps the remaining ratio to neutral, warning and danger', () => {
    expect(timerTone(20_000, 20_000)).toBe('neutral')
    expect(timerTone(8_001, 20_000)).toBe('neutral')
    expect(timerTone(8_000, 20_000)).toBe('warning')
    expect(timerTone(4_001, 20_000)).toBe('warning')
    expect(timerTone(4_000, 20_000)).toBe('danger')
    expect(timerTone(0, 20_000)).toBe('danger')
  })

  it('flags the last five seconds only while time remains', () => {
    expect(isFinalCountdown(FINAL_COUNTDOWN_MS + 1)).toBe(false)
    expect(isFinalCountdown(FINAL_COUNTDOWN_MS)).toBe(true)
    expect(isFinalCountdown(1)).toBe(true)
    expect(isFinalCountdown(0)).toBe(false)
  })

  it('rounds displayed seconds up', () => {
    expect(timerSeconds(20_000)).toBe(20)
    expect(timerSeconds(2_100)).toBe(3)
    expect(timerSeconds(0)).toBe(0)
    expect(timerSeconds(-5)).toBe(0)
  })
})
