// Checks downloaded standalone assets (desktop packages, Docker archives) of a PUBLISHED release before they are tested.
// Plain Node 24 ESM, no dependencies. Used by .github/workflows/qualify-release.yml.
//
//   node scripts/release/qualify-standalone.mjs verify --dir <folder> --version <X.Y.Z[-rc.N]> --file <name> [--file <name> ...] [--allow-unpinned true]
//
// Every named file must be one of the files the release process authorises for that version, must be listed in the
// downloaded SHA256SUMS with the same SHA-256, and, when scripts/release/qualify-pins.json pins it (pins[version].assets),
// must match the pinned digest. A version whose standalone assets are not pinned is refused unless allow-unpinned is true.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { expectedAssets, ASSET_GROUPS, parseChecksums, sha256, validateVersion } from './lib.mjs'

const here = import.meta.dirname

/** Pure check used by the command and by the unit tests. */
export function verifyStandalone({ version, files, sumsText, pins, allowUnpinned = false }) {
  validateVersion(version)
  const authorised = new Set(expectedAssets(version, ASSET_GROUPS))
  const sums = parseChecksums(sumsText)
  const pinned = pins?.pins?.[version]?.assets
  const lines = []
  for (const [name, data] of Object.entries(files)) {
    if (!authorised.has(name) || name === 'SHA256SUMS') throw new Error(`${name} is not an asset of release ${version}`)
    const actual = sha256(data)
    if (sums.get(name) !== actual) throw new Error(`${name}: digest differs from SHA256SUMS`)
    if (pinned?.[name]) {
      if (pinned[name] !== actual) throw new Error(`${name}: digest differs from the pinned value`)
      lines.push(`${name}: matches SHA256SUMS and the pinned digest`)
    } else if (allowUnpinned) {
      lines.push(`${name}: matches SHA256SUMS (UNPINNED)`)
    } else {
      throw new Error(`${name}: no pinned digest for version ${version}; refused (set allow-unpinned only for a version the owner has approved)`)
    }
  }
  return lines
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [command, ...rest] = process.argv.slice(2)
  const { values } = parseArgs({ args: rest, options: { dir: { type: 'string' }, version: { type: 'string' }, file: { type: 'string', multiple: true }, 'allow-unpinned': { type: 'string' } } })
  try {
    if (command !== 'verify' || !values.dir || !values.version || !values.file?.length) throw new Error('Usage: qualify-standalone.mjs verify --dir D --version V --file NAME [--file NAME ...] [--allow-unpinned true]')
    const dir = resolve(values.dir)
    const files = Object.fromEntries(values.file.map((name) => [name, readFileSync(join(dir, name))]))
    const pins = JSON.parse(readFileSync(join(here, 'qualify-pins.json'), 'utf8'))
    for (const line of verifyStandalone({ version: values.version, files, sumsText: readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), pins, allowUnpinned: values['allow-unpinned'] === 'true' })) console.log(line)
  } catch (error) {
    console.error(`ERROR ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
