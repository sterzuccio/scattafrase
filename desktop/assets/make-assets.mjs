// Regenerates the committed icon assets from the icon drawing (macOS only: needs swiftc and sips).
//
//   node desktop/assets/make-assets.mjs
//
// Writes desktop/assets/scattafrase-256.png (Linux package, menu entry) and desktop/assets/ScattaFrase.ico (Windows
// launcher). The packaging scripts use the committed files, so they need no macOS tools for the icon.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const here = import.meta.dirname
const repo = resolve(here, '..', '..')
const work = mkdtempSync(join(tmpdir(), 'scattafrase-icon-'))
const sh = (file, args) => execFileSync(file, args, { stdio: ['ignore', 'pipe', 'inherit'] })
try {
  const tool = join(work, 'make-icon')
  sh('swiftc', ['-O', join(repo, 'desktop/macos/Icon/make-icon.swift'), '-o', tool])
  const master = join(work, 'icon-1024.png')
  sh(tool, [master])
  sh('sips', ['-z', '256', '256', master, '--out', join(here, 'scattafrase-256.png')])
  const images = [16, 24, 32, 48, 64, 128, 256].map((px) => {
    const file = join(work, `icon-${px}.png`)
    sh('sips', ['-z', String(px), String(px), master, '--out', file])
    return { px, data: readFileSync(file) }
  })
  const head = Buffer.alloc(6)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  const dir = Buffer.alloc(16 * images.length)
  let offset = 6 + dir.length
  images.forEach(({ px, data }, i) => {
    const o = i * 16
    dir[o] = px >= 256 ? 0 : px
    dir[o + 1] = px >= 256 ? 0 : px
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(data.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += data.length
  })
  writeFileSync(join(here, 'ScattaFrase.ico'), Buffer.concat([head, dir, ...images.map((image) => image.data)]))
} finally {
  rmSync(work, { recursive: true, force: true })
}
