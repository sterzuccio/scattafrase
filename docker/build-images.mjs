// Costruisce le immagini Docker locali di ScattaFrase. Nessun registro, nessun push.
//
//   node docker/build-images.mjs [--source DIR] [--work DIR] [--arches arm64,amd64] [--no-save] [--gzip]
//                                [--tag NOME:TAG] [--overlay DIR]
//
// Serve Docker con buildx (Docker Desktop, oppure Docker Engine con il plugin buildx). Per costruire un'architettura
// diversa da quella della macchina servono QEMU/binfmt (Docker Desktop li include); lo schema "cross-build" non esegue
// però nessun comando dentro l'immagine finale, quindi l'emulazione non viene usata per il contenuto.
//
// --source  checkout PULITO del commit da impacchettare (predefinito: il repository di questo script). `release:pack`
//           rifiuta un albero con modifiche non salvate nei file tracciati.
// --work    cartella di lavoro e delle evidenze, FUORI dal repository (predefinito: una cartella nella cartella
//           temporanea del sistema; contesto di build, archivi, manifest).
// --arches  architetture da costruire (predefinito arm64,amd64). Su un runner nativo se ne costruisce una sola.
// --tag     nome locale dell'immagine (predefinito scattafrase:<versione>; con architettura: <tag>-<arch>).
// --gzip    comprime gli archivi: scattafrase-<versione>-docker-<arch>.tar.gz
// --overlay SOLO PER PROVE LOCALI: sovrappone i file di DIR (stessi percorsi relativi) al pacchetto prima del build, per
//           provare modifiche non ancora salvate. Le immagini così costruite NON sono un pacchetto ufficiale:
//           l'elenco dei file sovrapposti e i loro SHA-256 finiscono nel manifest (`overlay`).
//
// Passi: release:pack del commit -> contesto di build (pacchetto + assemble.mjs + healthcheck.mjs + .dockerignore)
// -> buildx per ogni architettura in SEQUENZA, --load nel motore locale -> docker save per architettura (l'archivio
// contiene sia <tag>-<arch> sia <tag>) -> SHA256SUMS e manifest JSON.
// Per eseguire i passi pesanti dentro un limitatore di risorse basta avvolgere l'intero comando.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { parseArgs } from 'node:util'

const here = import.meta.dirname
const repo = resolve(here, '..')
const { values } = parseArgs({
  options: {
    source: { type: 'string' }, work: { type: 'string' }, arches: { type: 'string', default: 'arm64,amd64' },
    tag: { type: 'string' }, overlay: { type: 'string' }, 'no-save': { type: 'boolean' }, gzip: { type: 'boolean' }
  }
})
const source = resolve(values.source ?? repo)
const work = resolve(values.work ?? join(tmpdir(), 'scattafrase-docker-build'))
if (work === repo || work.startsWith(`${repo}/`)) throw new Error('--work deve stare fuori dal repository.')
const arches = values.arches.split(',').map((item) => item.trim())
for (const arch of arches) if (!['arm64', 'amd64'].includes(arch)) throw new Error(`architettura non supportata: ${arch}`)
const log = (line) => console.log(`> ${line}`)
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const out = (file, args, options = {}) => execFileSync(file, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options }).trim()

/** Un passo (anche pesante): comando, argomenti, esito. */
function heavy(label, file, args, options = {}) {
  log(`${label}: ${file} ${args.join(' ')}`)
  const result = spawnSync(file, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error(`${label} fallito (codice ${result.status})`)
}

const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
const TAG = values.tag ?? `scattafrase:${pkg.version}`
const commit = out('git', ['-C', source, 'rev-parse', 'HEAD'])
const tree = out('git', ['-C', source, 'rev-parse', 'HEAD^{tree}'])
const dockerfileText = readFileSync(join(here, 'Dockerfile'), 'utf8')
const baseImage = /ARG NODE_IMAGE=(\S+)/.exec(dockerfileText)?.[1]
const runtimeImage = /ARG RUNTIME_IMAGE=(\S+)/.exec(dockerfileText)?.[1] ?? baseImage
if (!baseImage?.includes('@sha256:') || !runtimeImage?.includes('@sha256:')) throw new Error('Dockerfile: base non bloccata per digest.')

// Cartella di lavoro: solo se vuota o creata da questo script.
if (existsSync(work) && !existsSync(join(work, '.scattafrase-docker-work'))) {
  if (out('ls', ['-A', work]) !== '') throw new Error(`${work} non è vuota e non è stata creata da questo script.`)
}
mkdirSync(work, { recursive: true })
writeFileSync(join(work, '.scattafrase-docker-work'), 'created by docker/build-images.mjs\n')
const context = join(work, 'context')
rmSync(context, { recursive: true, force: true })
mkdirSync(context)

heavy('docker-pack', 'node', [join(source, 'packaging', 'release.mjs'), 'pack', '--out', context], { cwd: source })
const archive = join(context, `scattafrase-${pkg.version}.tar.gz`)
if (!existsSync(archive)) throw new Error(`pacchetto assente: ${archive}`)
const overlayReport = []
if (values.overlay) {
  const overlay = resolve(values.overlay)
  const unpacked = join(work, 'overlay-unpacked')
  rmSync(unpacked, { recursive: true, force: true })
  mkdirSync(unpacked)
  out('tar', ['xzf', archive, '-C', unpacked])
  const [top] = out('ls', [unpacked]).split('\n')
  const list = out('find', [overlay, '-type', 'f']).split('\n').filter(Boolean)
  for (const file of list) {
    const relative = file.slice(overlay.length + 1)
    const target = join(unpacked, top, relative)
    mkdirSync(join(target, '..'), { recursive: true })
    copyFileSync(file, target)
    overlayReport.push({ file: relative, sha256: sha256(file) })
  }
  out('tar', ['czf', archive, '-C', unpacked, top])
  rmSync(unpacked, { recursive: true, force: true })
  log(`overlay (solo prova privata): ${overlayReport.map((item) => item.file).join(', ')}`)
}
for (const file of ['assemble.mjs', 'healthcheck.mjs']) copyFileSync(join(here, file), join(context, file))
copyFileSync(join(here, '.dockerignore'), join(context, '.dockerignore'))

const built = []
for (const arch of arches) {
  const tag = `${TAG}-${arch}`
  const started = Date.now()
  heavy(`docker-build-${arch}`, 'docker', [
    'buildx', 'build', '--progress=plain', '--platform', `linux/${arch}`, '--load', '--provenance=false', '--sbom=false',
    '--build-arg', `APP_VERSION=${pkg.version}`, '--build-arg', `REVISION=${commit}`,
    '-f', join(here, 'Dockerfile'), '-t', tag, context
  ])
  built.push({ arch, tag, buildSeconds: Math.round((Date.now() - started) / 1000) })
}

const manifest = { product: 'ScattaFrase', label: `ScattaFrase ${pkg.version}: immagine locale, nessun registro`, version: pkg.version, sourceCommit: commit, sourceTree: tree, baseImage, runtimeImage, ...(overlayReport.length ? { overlay: overlayReport } : {}), images: [] }
const sums = []
for (const item of built) {
  const inspect = JSON.parse(out('docker', ['image', 'inspect', item.tag]))[0]
  const entry = {
    arch: item.arch, tag: item.tag, imageId: inspect.Id, sizeBytes: inspect.Size, layers: inspect.RootFS.Layers.length,
    architecture: inspect.Architecture, os: inspect.Os, user: inspect.Config.User, buildSeconds: item.buildSeconds, archive: null
  }
  if (!values['no-save']) {
    const tar = join(work, `scattafrase-${pkg.version}-docker-${item.arch}.tar`)
    // L'archivio porta entrambi i nomi: <tag>-<arch> e <tag> (quest'ultimo indica l'immagine dell'architettura salvata).
    heavy(`docker-tag-${item.arch}`, 'docker', ['tag', item.tag, TAG])
    heavy(`docker-save-${item.arch}`, 'docker', ['save', '-o', tar, item.tag, TAG])
    let final = tar
    if (values.gzip) {
      final = `${tar}.gz`
      await pipeline(createReadStream(tar), createGzip({ level: 9 }), createWriteStream(final))
      rmSync(tar)
    }
    entry.archive = { name: basename(final), bytes: statSync(final).size, sha256: sha256(final) }
    sums.push(`${entry.archive.sha256}  ${entry.archive.name}\n`)
  }
  manifest.images.push(entry)
}
// Il nome senza architettura torna all'immagine dell'architettura di questa macchina, se è stata costruita.
const nativeArch = process.arch === 'arm64' ? 'arm64' : 'amd64'
if (built.some((item) => item.arch === nativeArch)) heavy('docker-tag-native', 'docker', ['tag', `${TAG}-${nativeArch}`, TAG])
if (sums.length) writeFileSync(join(work, 'SHA256SUMS'), sums.join(''))
writeFileSync(join(work, 'IMAGES_MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(JSON.stringify(manifest, null, 2))
