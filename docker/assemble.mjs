// Stadio "assemble" del Dockerfile (gira sulla piattaforma di build). Replica desktop/macos/build-app.mjs per Linux:
// copia solo ciò che serve al server dall'albero installato e costruito, tiene UN solo binario nativo di
// better-sqlite3 (quello glibc dell'architettura di destinazione), crea un node_modules minimo (better-sqlite3 + zod)
// per il supervisore e gli strumenti, e verifica il risultato (fallisce chiuso). Solo funzioni integrate di Node.js.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { arch: { type: 'string' }, src: { type: 'string' }, out: { type: 'string' } } })
const ARCHES = { amd64: { name: 'x64', machine: 0x3e }, arm64: { name: 'arm64', machine: 0xb7 } }
const target = ARCHES[values.arch]
if (!target || !values.src || !values.out) throw new Error('uso: assemble.mjs --arch amd64|arm64 --src DIR --out DIR')
const { src, out } = values
const app = join(out, 'app')
mkdirSync(app, { recursive: true })
mkdirSync(join(out, 'data'), { recursive: true })

for (const entry of ['.output', 'bootstrap', 'server', 'shared', 'database', 'examples', 'catalogs', 'package.json', 'RELEASE.json', 'LICENSE', 'NOTICE.md', 'CHANGELOG.md']) {
  if (!existsSync(join(src, entry))) throw new Error(`manca ${entry} nel pacchetto installato`)
  cpSync(join(src, entry), join(app, entry), { recursive: true })
}
if (existsSync(join(app, 'bootstrap', 'scripts', 'desktop-legacy.mjs'))) throw new Error("desktop-legacy.mjs non deve essere nell'immagine")

const keep = `linux-${target.name}.node`
function nativeFiles(dir) {
  const found = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.node')) found.push(path)
    }
  }
  walk(dir)
  return found
}
const serverModules = join(app, '.output', 'server', 'node_modules')
const prebuildDir = join(serverModules, 'better-sqlite3', 'prebuilds')
const available = readdirSync(prebuildDir)
console.log(`prebuilds disponibili: ${available.join(', ')}`)
if (!available.includes(keep)) throw new Error(`manca il prebuild ${keep}`)
for (const file of available) if (file !== keep) rmSync(join(prebuildDir, file), { recursive: true, force: true })

const minimal = join(app, 'node_modules')
mkdirSync(join(minimal, 'better-sqlite3', 'prebuilds'), { recursive: true })
for (const entry of ['lib', 'package.json', 'LICENSE']) cpSync(join(src, 'node_modules', 'better-sqlite3', entry), join(minimal, 'better-sqlite3', entry), { recursive: true })
cpSync(join(src, 'node_modules', 'better-sqlite3', 'prebuilds', keep), join(minimal, 'better-sqlite3', 'prebuilds', keep))
cpSync(join(src, 'node_modules', 'zod'), join(minimal, 'zod'), { recursive: true })

// Verifica ELF: architettura giusta, glibc (non musl), glibc richiesta <= 2.36 (Debian 12).
const natives = [...nativeFiles(serverModules), ...nativeFiles(minimal)]
if (natives.length !== 2) throw new Error(`attesi 2 file .node, trovati ${natives.length}: ${natives.join(', ')}`)
const report = []
for (const file of natives) {
  const bytes = readFileSync(file)
  if (bytes.readUInt32BE(0) !== 0x7f454c46) throw new Error(`${file} non è un file ELF`)
  const machine = bytes.readUInt16LE(18)
  if (machine !== target.machine) throw new Error(`${file}: architettura ELF ${machine}, attesa ${target.machine}`)
  const text = bytes.toString('latin1')
  if (/ld-musl|libc\.musl/.test(text)) throw new Error(`${file} è un build musl: serve glibc`)
  const glibc = [...text.matchAll(/GLIBC_(\d+)\.(\d+)(?:\.(\d+))?/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)])
  if (glibc.length === 0) throw new Error(`${file}: nessun simbolo GLIBC_ (binario non glibc?)`)
  const max = glibc.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0]
  if (max[0] > 2 || (max[0] === 2 && max[1] > 36)) throw new Error(`${file} richiede GLIBC_${max.join('.')} > 2.36 (Debian 12)`)
  report.push(`${relative(out, file)}: ELF machine ${machine}, glibc max ${max.join('.')}, ${statSync(file).size} byte`)
}
console.log(report.join('\n'))

// Nulla di privato o di sviluppo nell'immagine (esclusi i pacchetti npm di terze parti in node_modules).
const forbidden = /(^|\/)(\.git|\.github|tests?|docs|design|[a-z]+-memory|development|backups?)$|(^|\/)\.env(\.|$)|\.(sqlite|sqlite3|db|log|tgz)$|AGENTS\.md$/
const offenders = []
const scan = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    const rel = relative(app, path)
    if (rel.split('/').includes('node_modules')) continue
    if (forbidden.test(rel)) offenders.push(rel)
    if (entry.isDirectory()) scan(path)
  }
}
scan(app)
if (offenders.length) throw new Error(`file non ammessi nell'immagine: ${offenders.join(', ')}`)
if (readdirSync(join(out, 'data')).length !== 0) throw new Error("la cartella dati dell'immagine deve essere vuota")
console.log(`assemblato per ${values.arch}: ${app}`)
