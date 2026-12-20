// Single test gate: verify -> dataset validation -> typecheck -> unit + integration -> production
// build -> production tooling -> E2E. The last two run after the build
// because they exercise the production server. Stops at the first failure
// and prints TEST_GATE=PASS|FAIL.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..', '..')
const steps = [
  ['verify', 'npm run verify'],
  ['dataset', 'npm run content:validate'],
  ['typecheck', 'npm run typecheck'],
  ['unit + integration', 'npm run test'],
  ['build', 'npm run build'],
  ['production tooling', 'npm run test:production'],
  ['e2e', 'npm run test:e2e']
]

const results = []
for (const [name, command] of steps) {
  console.log(`\n=== ${name}: ${command}`)
  const started = Date.now()
  const { status } = spawnSync(command, { stdio: 'inherit', shell: true, cwd: root })
  results.push({ name, status: status === 0 ? 'PASS' : 'FAIL', seconds: ((Date.now() - started) / 1000).toFixed(1) })
  if (status !== 0) break
}

console.log('\n=== Test gate summary')
for (const [name] of steps) {
  const result = results.find((entry) => entry.name === name)
  console.log(`${name.padEnd(20)} ${result ? `${result.status} (${result.seconds}s)` : 'NOT RUN'}`)
}
const pass = results.length === steps.length && results.every((entry) => entry.status === 'PASS')
console.log(`TEST_GATE=${pass ? 'PASS' : 'FAIL'}`)
process.exit(pass ? 0 : 1)
