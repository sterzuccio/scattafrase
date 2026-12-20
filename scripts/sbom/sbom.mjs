// Usage: npm run sbom [-- --check] [-- --runtime]
//   (default)   write docs/sbom/scattafrase.cdx.json from package-lock.json
//   --check     verify the committed file is current and consistent with the lockfile
//   --runtime   print name@version of the packages in .output/server/node_modules (after `npm run build`)
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSbom, checkSbom } from './lib.mjs'

const target = 'docs/sbom/scattafrase.cdx.json'
const lockText = readFileSync('package-lock.json', 'utf8')
const lock = JSON.parse(lockText)

function runtimePackages(dir = '.output/server/node_modules') {
  const found = []
  const walk = (base) => {
    for (const entry of readdirSync(base).sort()) {
      if (entry === '.bin' || entry === 'node_modules') continue
      const path = join(base, entry)
      if (entry.startsWith('@')) { walk(path); continue }
      const manifest = join(path, 'package.json')
      if (!existsSync(manifest)) continue
      const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'))
      found.push(`${name}@${version}`)
      if (existsSync(join(path, 'node_modules'))) walk(join(path, 'node_modules'))
    }
  }
  walk(dir)
  return found
}

if (process.argv.includes('--runtime')) {
  if (!existsSync('.output/server/node_modules')) { console.error('Run `npm run build` first.'); process.exit(1) }
  console.log(runtimePackages().join('\n'))
} else {
  const sbom = buildSbom(lock, { lockText })
  const text = `${JSON.stringify(sbom)}\n`
  if (process.argv.includes('--check')) {
    const problems = checkSbom(JSON.parse(readFileSync(target, 'utf8')), lock)
    if (readFileSync(target, 'utf8') !== text) problems.push(`${target} is not current: regenerate it with \`npm run sbom\` together with the lockfile change (an automated dependency pull request is a proposal: it is not merged as it is, see docs/MAINTAINING.md)`)
    if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
    console.log(`OK ${target}: ${sbom.components.length} components, consistent with package-lock.json`)
  } else {
    const problems = checkSbom(sbom, lock)
    if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
    writeFileSync(target, text)
    console.log(`Wrote ${target}: ${sbom.components.length} components`)
  }
}
