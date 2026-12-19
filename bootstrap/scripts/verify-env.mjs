// Toolchain preflight (no dependencies needed): Node.js 24 LTS, npm >= 11,
// npm as the only package manager, lockfile root in sync with package.json and
// a fail-closed dependency install-script policy. Runs before and after `npm ci`.
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findInstallScriptPolicyGaps, findLockfileRootDrift, npmPolicyProblem, unsupportedNode, unsupportedPlatform } from './package-policy.mjs'

const root = resolve(import.meta.dirname, '..', '..')
// Nuxt 4.6 requires >= 24.15.0 on the Node 24 line (package engines): REQUIRED_NODE in package-policy.mjs.
const NPM_MIN_MAJOR = 11

const errors = []
const platformProblem = unsupportedPlatform(process.platform, process.arch)
if (platformProblem) errors.push(`Piattaforma: ${platformProblem}.`)
const nodeProblem = unsupportedNode(process.versions.node)
if (nodeProblem) errors.push(nodeProblem)

let npmVersion = process.env.npm_config_user_agent?.match(/npm\/(\d+\.\d+\.\d+)/)?.[1]
if (!npmVersion) {
  try {
    npmVersion = execSync('npm --version', { encoding: 'utf8' }).trim()
  } catch {
    errors.push('npm non trovato nel PATH.')
  }
}
if (npmVersion && Number(npmVersion.split('.')[0]) < NPM_MIN_MAJOR) {
  errors.push(`npm >= ${NPM_MIN_MAJOR} richiesto. Rilevato: ${npmVersion}`)
} else if (npmVersion) {
  // The install-script policy must be enforced by this npm, not just written in .npmrc.
  let config = null
  try {
    config = JSON.parse(execSync('npm config ls -l --json', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    config = null
  }
  const policyProblem = npmPolicyProblem(config)
  if (policyProblem) errors.push(`npm ${npmVersion}: ${policyProblem}.`)
}

const lockPath = join(root, 'package-lock.json')
if (!existsSync(lockPath)) errors.push('package-lock.json mancante: npm è il package manager canonico.')
for (const foreign of ['yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock']) {
  if (existsSync(join(root, foreign))) errors.push(`Lockfile non canonico trovato: ${foreign} (usare solo npm).`)
}

if (existsSync(lockPath)) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  for (const drift of findLockfileRootDrift(pkg, lock)) {
    errors.push(`package-lock.json non allineato a package.json (${drift}): rigenerare con \`npm install --package-lock-only\`.`)
  }
  const npmrcPath = join(root, '.npmrc')
  const npmrc = existsSync(npmrcPath) ? readFileSync(npmrcPath, 'utf8') : ''
  for (const gap of findInstallScriptPolicyGaps(pkg, lock, npmrc)) errors.push(`Policy install script: ${gap}`)
}

if (errors.length > 0) {
  for (const error of errors) console.error(`ERRORE ${error}`)
  process.exit(1)
}
console.log(`OK Node ${process.version}, npm ${npmVersion}`)
console.log(`OK Platform: ${process.platform} ${process.arch}`)
console.log('OK package-lock.json (npm unico package manager, allineato a package.json)')
console.log('OK install script dipendenze: strict-allow-scripts=true, ogni script con decisione esplicita')
