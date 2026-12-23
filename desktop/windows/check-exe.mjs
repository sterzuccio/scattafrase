// Static verification of ScattaFrase.exe (pure Node, no dependencies): parses the PE file and fails (exit 1) on violations.
//   node desktop/windows/check-exe.mjs <ScattaFrase.exe>
import { readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) { console.error('usage: check-exe.mjs <file.exe>'); process.exit(2) }
const b = readFileSync(file)
const problems = []
const fail = (m) => problems.push(m)

if (b.readUInt16LE(0) !== 0x5a4d) throw new Error('not an MZ executable')
const pe = b.readUInt32LE(0x3c)
if (b.readUInt32LE(pe) !== 0x4550) throw new Error('PE signature missing')
const machine = b.readUInt16LE(pe + 4)
const nsec = b.readUInt16LE(pe + 6)
const timestamp = b.readUInt32LE(pe + 8)
const optSize = b.readUInt16LE(pe + 20)
const opt = pe + 24
const magic = b.readUInt16LE(opt)
const subsystem = b.readUInt16LE(opt + 68)
const dll = b.readUInt16LE(opt + 70)
const dirBase = opt + (magic === 0x20b ? 112 : 96)
const dir = (i) => ({ rva: b.readUInt32LE(dirBase + i * 8), size: b.readUInt32LE(dirBase + i * 8 + 4) })
const sections = []
for (let i = 0; i < nsec; i++) {
  const o = opt + optSize + i * 40
  sections.push({ name: b.toString('latin1', o, o + 8).replace(/\0.*$/, ''), vsize: b.readUInt32LE(o + 8), va: b.readUInt32LE(o + 12), rawSize: b.readUInt32LE(o + 16), raw: b.readUInt32LE(o + 20) })
}
const off = (rva) => { const s = sections.find((x) => rva >= x.va && rva < x.va + Math.max(x.vsize, x.rawSize)); if (!s) throw new Error(`bad RVA ${rva}`); return s.raw + rva - s.va }
const cstr = (o) => { let e = o; while (b[e]) e++; return b.toString('latin1', o, e) }

if (machine !== 0x8664) fail(`machine is 0x${machine.toString(16)}, expected AMD64`)
if (magic !== 0x20b) fail('not PE32+')
if (subsystem !== 2) fail(`subsystem ${subsystem}, expected WINDOWS_GUI (2)`)
if (!(dll & 0x40)) fail('DYNAMIC_BASE missing')
if (!(dll & 0x100)) fail('NX_COMPAT missing')
if (!(dll & 0x20)) fail('HIGH_ENTROPY_VA missing')

// imports (regular + delay)
const imports = []
const imp = dir(1)
if (imp.rva) for (let o = off(imp.rva); b.readUInt32LE(o + 12); o += 20) imports.push(cstr(off(b.readUInt32LE(o + 12))).toLowerCase())
const delay = dir(13)
if (delay.rva) for (let o = off(delay.rva); b.readUInt32LE(o + 4); o += 32) imports.push(cstr(off(b.readUInt32LE(o + 4))).toLowerCase())
const allowed = new Set(['kernel32.dll', 'user32.dll', 'gdi32.dll', 'shell32.dll', 'comctl32.dll', 'ole32.dll', 'msvcrt.dll', 'advapi32.dll', 'shlwapi.dll', 'oleaut32.dll', 'ws2_32.dll', 'api-ms-win-crt-runtime-l1-1-0.dll'])
const forbidden = /^(libgcc|libwinpthread|libstdc\+\+|libssp|mingwm10|libmcfgthread|vcruntime|msvcp|ucrtbase)/
for (const d of imports) {
  if (forbidden.test(d)) fail(`forbidden runtime DLL: ${d}`)
  else if (!allowed.has(d)) fail(`import not in the system allow-list: ${d}`)
}

// resources: manifest (RT_MANIFEST = 24), icon group (14), version (16)
const resTypes = []
let manifest = null
const rsrc = dir(2)
if (rsrc.rva) {
  const base = off(rsrc.rva)
  const entries = (o) => { const n = b.readUInt16LE(o + 12) + b.readUInt16LE(o + 14); return [...Array(n)].map((_, i) => ({ id: b.readUInt32LE(o + 16 + i * 8), off: b.readUInt32LE(o + 20 + i * 8) })) }
  for (const t of entries(base)) {
    resTypes.push(t.id)
    if (t.id === 24 && t.off & 0x80000000) {
      const l1 = base + (t.off & 0x7fffffff)
      const n1 = entries(l1)[0]
      const l2 = base + (n1.off & 0x7fffffff)
      const leaf = entries(l2)[0]
      const de = base + leaf.off
      manifest = b.toString('utf8', off(b.readUInt32LE(de)), off(b.readUInt32LE(de)) + b.readUInt32LE(de + 4))
    }
  }
}
if (!manifest) fail('manifest resource missing')
else {
  if (!/requestedExecutionLevel[^>]*level="asInvoker"/.test(manifest)) fail('manifest is not asInvoker')
  if (!/PerMonitorV2/.test(manifest)) fail('manifest lacks PerMonitorV2')
  if (!/Microsoft\.Windows\.Common-Controls/.test(manifest)) fail('manifest lacks Common Controls v6')
  if (!/longPathAware[^>]*>true</.test(manifest)) fail('manifest lacks longPathAware')
}
if (!resTypes.includes(14) || !resTypes.includes(3)) fail('icon resources missing')
if (!resTypes.includes(16)) fail('VERSIONINFO missing')

const report = { file, size: b.length, machine: 'AMD64', subsystem: 'WINDOWS_GUI', dllCharacteristics: '0x' + dll.toString(16), timestamp, imports, resourceTypes: resTypes, manifestAsInvoker: !!manifest && /asInvoker/.test(manifest), ok: problems.length === 0, problems }
console.log(JSON.stringify(report, null, 2))
process.exit(problems.length ? 1 : 0)
