import { describe, expect, it } from 'vitest'
import { desktopEntry, instanceId, panelGuard, runtimeFolder } from '../../bootstrap/scripts/desktop-launch.mjs'
import { encodeQr, penalty, qrSvg } from '../../bootstrap/scripts/desktop-qr.mjs'

const port = 41234
const userHome = ['', 'home', 'u'].join('/')
const winHome = ['C:', 'Users', 'u'].join('\\')
const base = { method: 'GET', host: `127.0.0.1:${port}`, origin: undefined, contentType: undefined, path: '/api/state', port, hasSession: true }

describe('control panel guard (Windows/Linux app host)', () => {
  it('serves only Host 127.0.0.1:<port>: no localhost alias, no rebinding name', () => {
    expect(panelGuard(base)).toBeNull()
    for (const host of [`localhost:${port}`, `attacker.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, undefined]) expect(panelGuard({ ...base, host })).toBe(421)
  })

  it('needs the same Origin and a JSON body for every state change', () => {
    const post = { ...base, method: 'POST', path: '/api/backups/create', origin: `http://127.0.0.1:${port}`, contentType: 'application/json; charset=utf-8' }
    expect(panelGuard(post)).toBeNull()
    expect(panelGuard({ ...post, origin: undefined })).toBe(403)
    expect(panelGuard({ ...post, origin: 'null' })).toBe(403)
    expect(panelGuard({ ...post, origin: `http://localhost:${port}` })).toBe(403)
    expect(panelGuard({ ...post, contentType: 'application/x-www-form-urlencoded' })).toBe(415)
    expect(panelGuard({ ...post, contentType: 'text/plain' })).toBe(415)
    expect(panelGuard({ ...post, path: '/api/backups/upload', contentType: 'application/octet-stream' })).toBeNull()
    expect(panelGuard({ ...post, path: '/api/backups/upload', contentType: 'application/json' })).toBe(415)
  })

  it('needs a session except for the page, its assets and the key exchange', () => {
    for (const path of ['/', '/panel.js', '/panel.css', '/icon.svg']) expect(panelGuard({ ...base, path, hasSession: false })).toBeNull()
    expect(panelGuard({ ...base, method: 'POST', path: '/api/session', origin: `http://127.0.0.1:${port}`, contentType: 'application/json', hasSession: false })).toBeNull()
    for (const path of ['/api/state', '/api/backups', '/api/qr', '/api/diagnostics']) expect(panelGuard({ ...base, path, hasSession: false })).toBe(401)
    expect(panelGuard({ ...base, method: 'POST', path: '/api/quit', origin: `http://127.0.0.1:${port}`, contentType: 'application/json', hasSession: false })).toBe(401)
  })

  it('keeps the instance file in a per-user folder, never the shared /tmp on Linux', () => {
    expect(runtimeFolder({ platform: 'linux', env: { XDG_RUNTIME_DIR: '/run/user/1000' }, home: userHome, temp: '/tmp' })).toBe(['', 'run', 'user', '1000', 'scattafrase-desktop'].join('/'))
    expect(runtimeFolder({ platform: 'linux', env: {}, home: userHome, temp: '/tmp' })).toBe(`${userHome}/.cache/scattafrase-desktop`)
    expect(runtimeFolder({ platform: 'linux', env: { XDG_RUNTIME_DIR: 'relative' }, home: userHome, temp: '/tmp' })).toBe(`${userHome}/.cache/scattafrase-desktop`)
    expect(runtimeFolder({ platform: 'win32', env: {}, home: winHome, temp: `${winHome}\\AppData\\Local\\Temp` })).toContain('scattafrase-desktop')
    expect(instanceId('/a/b')).toMatch(/^[0-9a-f]{16}$/)
    expect(instanceId('/a/b')).not.toBe(instanceId('/a/c'))
  })

  it('writes a menu entry whose Exec cannot be split or expanded by the shell', () => {
    const entry = desktopEntry({ launcher: `${userHome}/Giochi/Scatta "Frase" $HOME/100% ScattaFrase`, icon: `${userHome}/Giochi/scattafrase.png` })
    expect(entry).toContain(`Exec="${userHome}/Giochi/Scatta \\\\"Frase\\\\" \\\\$HOME/100%% ScattaFrase"`)
    expect(() => desktopEntry({ launcher: 'a\nExec=evil', icon: 'i' })).toThrow()
    expect(entry).toContain('Terminal=false')
  })
})

describe('QR encoder (control panel)', () => {
  it('chooses the smallest version and a valid mask, and refuses what does not fit version 10', () => {
    expect(encodeQr('http://192.168.1.20:3000/join')).toMatchObject({ version: 3, size: 29 })
    expect(encodeQr('A').version).toBe(1)
    expect(encodeQr('x'.repeat(213)).version).toBe(10)
    expect(() => encodeQr('x'.repeat(214))).toThrow(RangeError)
    const { modules, mask } = encodeQr('http://192.168.1.20:3001/host')
    expect(mask).toBeGreaterThanOrEqual(0)
    expect(mask).toBeLessThan(8)
    expect(penalty(modules)).toBeGreaterThan(0)
  })

  it('draws the three finder patterns and the dark module', () => {
    const { modules, size } = encodeQr('http://192.168.1.20:3000/join')
    const at = (x: number, y: number): boolean | undefined => modules[y]?.[x]
    for (const [x, y] of [
      [0, 0],
      [size - 7, 0],
      [0, size - 7]
    ] as const) {
      expect(at(x, y)).toBe(true)
      expect(at(x + 1, y + 1)).toBe(false)
      expect(at(x + 3, y + 3)).toBe(true)
    }
    expect(at(8, size - 8)).toBe(true)
  })

  it('renders an SVG without scripts or links, labelled with the address only', () => {
    const svg = qrSvg('http://192.168.1.20:3000/join', { label: 'http://192.168.1.20:3000/join"><script>' })
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).not.toMatch(/<script|href|onload/i)
    expect(svg).toContain('aria-label="http://192.168.1.20:3000/joinscript"')
  })
})
