import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** CSV rows of the real-catalog run (header written by global-setup.ts). Directory: E2E_REAL_EVIDENCE_DIR. */
export const evidenceDir = () => process.env.E2E_REAL_EVIDENCE_DIR ?? join(process.cwd(), 'test-results', 'real-catalogs')

const csv = (value: unknown) => {
  const text = String(value ?? '')
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const REAL_HEADER = 'audience;language;band;mode;outcome;phrase_id;catalog;difficulty;scenario'
export const MATRIX_HEADER = 'audience;band;mode;outcome;phrase_id;catalog;scenario'

export function initEvidence(): void {
  const dir = evidenceDir()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'REAL-CATALOG-E2E.csv'), `${REAL_HEADER}\n`)
  writeFileSync(join(dir, 'AUDIENCE-MATRIX.csv'), `${MATRIX_HEADER}\n`)
}

function append(file: string, header: string, cells: unknown[]): void {
  const path = join(evidenceDir(), file)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${header}\n`)
  }
  appendFileSync(path, `${cells.map(csv).join(';')}\n`)
}

export type RealRow = { audience: string; language: string; band: string; mode: string; phraseId: string; catalog: string; difficulty: string; scenario: string }
/** Only called after every assertion of a combination passed: a failing combination leaves no PASS row. */
export function recordReal(row: RealRow): void {
  append('REAL-CATALOG-E2E.csv', REAL_HEADER, [row.audience, row.language, row.band, row.mode, 'PASS', row.phraseId, row.catalog, row.difficulty, row.scenario])
}
export function recordAudience(row: Pick<RealRow, 'audience' | 'band' | 'mode' | 'phraseId' | 'catalog' | 'scenario'>): void {
  append('AUDIENCE-MATRIX.csv', MATRIX_HEADER, [row.audience, row.band, row.mode, 'PASS', row.phraseId, row.catalog, row.scenario])
}
