// Aggregates the CI jobs into the single required check.
// A job is REQUIRED when ci-changes.mjs (job `changes`) selected it, and quick/changes always are.
//   required job:     must be `success`. skipped, cancelled, failure or a missing result fail the check.
//   not required job: `skipped` (or `success`) is fine; failure or cancelled still fail.
//   `changes` must succeed and publish a true/false output for every selectable job, otherwise the check fails.
//   env: NEEDS_JSON = JSON of the `needs` context
//        ALLOWED_SKIPS = comma list of required jobs that may legitimately be skipped by a policy
//                        outside the classification (for example `platform` in a private repository)
import { JOBS } from './ci-changes.mjs'

const ALWAYS = ['changes', 'quick']

/**
 * @param {Record<string, { result?: string, outputs?: Record<string, string> }>} needs
 * @param {{ allowedSkips?: string[] }} [options]
 */
export function summarize(needs, { allowedSkips = [] } = {}) {
  /** @type {string[]} */
  const failed = []
  /** @type {string[]} */
  const notes = []
  const outputs = needs?.changes?.outputs ?? {}
  if (needs?.changes?.result !== 'success') failed.push(`changes=${needs?.changes?.result ?? 'missing'}`)
  const required = new Set(ALWAYS)
  for (const job of JOBS) {
    const flag = outputs[job]
    if (flag === 'true') required.add(job)
    else if (flag !== 'false') failed.push(`changes output ${job} is ${flag === undefined ? 'missing' : `invalid (${flag})`}`)
  }
  for (const job of [...ALWAYS, ...JOBS]) {
    if (job === 'changes') continue
    const result = needs?.[job]?.result
    if (result === undefined) {
      failed.push(`${job}=missing`)
    } else if (required.has(job)) {
      if (result === 'success') continue
      if (result === 'skipped' && allowedSkips.includes(job)) notes.push(`${job} skipped by policy`)
      else failed.push(`${job}=${result} (required)`)
    } else if (result !== 'skipped' && result !== 'success') {
      failed.push(`${job}=${result}`)
    }
  }
  return { ok: failed.length === 0, failed, notes }
}

if (process.argv[1]?.endsWith('ci-status.mjs')) {
  let needs
  try {
    needs = JSON.parse(process.env.NEEDS_JSON ?? '{}')
  } catch {
    needs = {}
  }
  const allowedSkips = (process.env.ALLOWED_SKIPS ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  const { ok, failed, notes } = summarize(needs, { allowedSkips })
  console.log(ok ? `CI_STATUS=PASS${notes.length ? ` (${notes.join(', ')})` : ''}` : `CI_STATUS=FAIL (${failed.join(', ')})`)
  process.exitCode = ok ? 0 : 1
}
