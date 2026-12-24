// Builds ScattaFrase.exe (the native Win32 launcher of the Windows portable ZIP) on a Mac/Linux build machine.
//
//   node desktop/windows/build-launcher.mjs --out <dir outside the repository> [--work <dir>] [--keep-work]
//
// Needs: Node.js 24 and Docker (macOS or Linux build machine, for instance the GitHub-hosted ubuntu runner).
// The compiler runs in a container created from a PINNED Debian image digest (mingw-w64, cross compiler for x86_64).
// Writes <out>/ScattaFrase.exe and <out>/launcher-build.json (sha256, size, image digest, compiler version, flags).
// Nothing is published or pushed; no network is used by the compile step itself.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const repo = resolve(import.meta.dirname, '..', '..')
const { values } = parseArgs({ options: { out: { type: 'string' }, work: { type: 'string' }, 'keep-work': { type: 'boolean' } } })
if (!values.out) throw new Error('--out <dir> is required (outside the repository).')
const out = resolve(values.out)
const work = resolve(values.work ?? join(out, '.work'))
if (out.startsWith(repo + '/') || work.startsWith(repo + '/')) throw new Error('Output and work folders must be outside the repository.')

// Debian bookworm-slim image index, pinned by digest (resolved 2026-12 with `docker buildx imagetools inspect`).
const BASE_IMAGE = 'debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c'
const BUILDER_TAG = 'scattafrase-win-builder:1'
const GCC = 'x86_64-w64-mingw32-gcc-win32' // win32 thread model: no libwinpthread / libgcc DLL needed
const WINDRES = 'x86_64-w64-mingw32-windres'
const CFLAGS = ['-O2', '-s', '-static', '-municode', '-mwindows', '-Wall', '-Wextra', '-Werror', '-finput-charset=UTF-8', '-fstack-protector-strong', '-D_FORTIFY_SOURCE=2', '-Wl,--no-insert-timestamp', '-Wl,--dynamicbase,--nxcompat,--high-entropy-va']
const LIBS = ['-lcomctl32', '-lshell32', '-lole32', '-luser32', '-lgdi32', '-lkernel32']

const sh = (file, args, options = {}) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28, ...options })
const log = (line) => console.log(`> ${line}`)
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

if (existsSync(work) && readdirSync(work).length > 0 && !existsSync(join(work, '.scattafrase-win-work'))) throw new Error(`--work ${work} is not empty and was not created by this script.`)
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
writeFileSync(join(work, '.scattafrase-win-work'), 'work folder of build-launcher.mjs\n')
mkdirSync(out, { recursive: true })

// 1. Icon: the committed multi-size ICO (desktop/assets/ScattaFrase.ico, regenerated on macOS by desktop/assets/make-assets.mjs).
const src = join(work, 'src')
mkdirSync(src)
copyFileSync(join(repo, 'desktop/assets/ScattaFrase.ico'), join(src, 'ScattaFrase.ico'))
for (const f of ['main.c', 'strings.h', 'resource.rc', 'app.manifest']) copyFileSync(join(repo, 'desktop/windows/launcher', f), join(src, f))
const icoSha = sha256(join(src, 'ScattaFrase.ico'))

// 2. Builder image (compiler only; created once, tagged scattafrase-win-builder).
let have = true
try { sh('docker', ['image', 'inspect', BUILDER_TAG]) } catch { have = false }
if (!have) {
  log(`docker: building ${BUILDER_TAG} from ${BASE_IMAGE}`)
  const dockerfile = `FROM ${BASE_IMAGE}\nRUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends gcc-mingw-w64-x86-64-win32 binutils-mingw-w64-x86-64 mingw-w64-x86-64-dev ca-certificates && rm -rf /var/lib/apt/lists/*\n`
  execFileSync('docker', ['build', '-t', BUILDER_TAG, '-'], { input: dockerfile, stdio: ['pipe', 'inherit', 'inherit'] })
}

// 3. Compile with no network and a read-write mount of the work folder only.
log('docker: compile')
const script = `set -eu\ncd /work\n${WINDRES} -O coff -i resource.rc -o resource.o\n${GCC} ${CFLAGS.join(' ')} main.c resource.o -o ScattaFrase.exe ${LIBS.join(' ')}\n`
sh('docker', ['run', '--rm', '--network', 'none', '--name', `scattafrase-win-build-${process.pid}`, '-v', `${src}:/work`, BUILDER_TAG, 'bash', '-c', script])
const compiler = sh('docker', ['run', '--rm', '--network', 'none', BUILDER_TAG, GCC, '--version']).toString().split('\n')[0]
const windresVersion = sh('docker', ['run', '--rm', '--network', 'none', BUILDER_TAG, WINDRES, '--version']).toString().split('\n')[0]

const exe = join(out, 'ScattaFrase.exe')
copyFileSync(join(src, 'ScattaFrase.exe'), exe)
const info = {
  file: 'ScattaFrase.exe',
  sha256: sha256(exe),
  size: readFileSync(exe).length,
  iconSha256: icoSha,
  sourceSha256: Object.fromEntries(['main.c', 'strings.h', 'resource.rc', 'app.manifest'].map((f) => [f, sha256(join(src, f))])),
  baseImage: BASE_IMAGE,
  compiler,
  windres: windresVersion,
  cflags: CFLAGS,
  libs: LIBS,
  note: 'Not Authenticode-signed (no certificate): Windows SmartScreen will warn.',
}
writeFileSync(join(out, 'launcher-build.json'), JSON.stringify(info, null, 2) + '\n')
if (!values['keep-work']) rmSync(work, { recursive: true, force: true })
console.log(JSON.stringify(info, null, 2))
