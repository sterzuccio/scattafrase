import { describe, expect, it } from 'vitest'
import { backupReasonLabel, exactIssue, formatBackupDate, issueFor, plural, splitTags } from '../../app/composables/contentEditor'

describe('content editor UI helpers', () => {
  const issues = [
    { path: 'hints[1].text', message: 'Suggerimento: campo obbligatorio.' },
    { path: 'tags', message: 'Tag: serve almeno un tag (categoria).' }
  ]

  it('maps server issues to fields: a row shows its children, a group only its own issue', () => {
    expect(issueFor(issues, 'hints[1]')).toBe('Suggerimento: campo obbligatorio.')
    expect(issueFor(issues, 'hints[0]')).toBeNull()
    expect(issueFor(issues, 'hints')).toBe('Suggerimento: campo obbligatorio.')
    expect(exactIssue(issues, 'hints')).toBeNull()
    expect(exactIssue(issues, 'tags')).toBe('Tag: serve almeno un tag (categoria).')
  })

  it('formats Italian counts, tags, dates and backup reasons', () => {
    expect(plural(1, 'suggerimento', 'suggerimenti')).toBe('1 suggerimento')
    expect(plural(0, 'suggerimento', 'suggerimenti')).toBe('0 suggerimenti')
    expect(splitTags(' cinema, , proverbi ,')).toEqual(['cinema', 'proverbi'])
    expect(formatBackupDate('not a date')).toBe('—')
    expect(formatBackupDate('2026-10-11T08:00:00.000Z')).toMatch(/^11\/10\/26/)
    expect(backupReasonLabel('content:restore')).toBe('Prima di un ripristino')
    expect(backupReasonLabel('unknown')).toBe('unknown')
  })
})
