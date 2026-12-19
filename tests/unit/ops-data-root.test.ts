import { mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkDedicatedDataRoot, DataRootError, defaultDataRoot, ensureDataRoot, validateDataRoot } from '../../server/lib/ops/data-root'
import { useTempDirs } from '../support/temp-dir'

const temp = useTempDirs()

describe('production data root', () => {
  it('defaults outside any application folder, per operating system', () => {
    expect(defaultDataRoot('linux', {}, '/home/pi')).toBe('/home/pi/.local/share/spinphrase')
    expect(defaultDataRoot('linux', { XDG_DATA_HOME: '/srv/xdg' }, '/home/pi')).toBe('/srv/xdg/spinphrase')
    expect(defaultDataRoot('linux', { XDG_DATA_HOME: 'relative' }, '/home/pi')).toBe('/home/pi/.local/share/spinphrase')
    expect(defaultDataRoot('darwin', {}, '/Users/ana')).toBe('/Users/ana/Library/Application Support/spinphrase')
    expect(defaultDataRoot('win32', { APPDATA: 'C:\\Users\\ana\\AppData\\Roaming' }, 'C:\\Users\\ana')).toMatch(/spinphrase$/)
  })

  it('accepts an absolute directory outside the application', () => {
    const app = temp.create()
    const data = join(temp.create(), 'nested', 'spinphrase')
    expect(validateDataRoot(data, app)).toBe(data)
    ensureDataRoot(data)
    expect(statSync(data).isDirectory()).toBe(true)
    if (process.platform !== 'win32') expect(statSync(data).mode & 0o777).toBe(0o700)
  })

  it('refuses relative paths, control characters, files and anything inside or around the application', () => {
    const app = temp.create()
    const outside = temp.create()
    const file = join(outside, 'file')
    writeFileSync(file, 'x')
    const refused = ['', 'relative/data', `${outside}/bad\nname`, file, app, join(app, 'data'), join(app, '..')]
    for (const candidate of refused) expect(() => validateDataRoot(candidate, app), candidate).toThrow(DataRootError)
  })

  it('follows symbolic links: a link that points into the application is refused', () => {
    const app = temp.create()
    mkdirSync(join(app, 'data'))
    const links = temp.create()
    symlinkSync(join(app, 'data'), join(links, 'data-link'))
    expect(() => validateDataRoot(join(links, 'data-link'), app)).toThrow(DataRootError)
    expect(() => validateDataRoot(join(links, 'data-link', 'below'), app)).toThrow(DataRootError)
    const other = temp.create()
    symlinkSync(other, join(links, 'ok-link'))
    expect(validateDataRoot(join(links, 'ok-link'), app)).toBe(join(links, 'ok-link'))
  })

  it('a release adopts only an empty folder or one that already holds Caccia alla Frase data', () => {
    const empty = temp.create()
    writeFileSync(join(empty, '.DS_Store'), '')
    expect(() => checkDedicatedDataRoot(empty)).not.toThrow()
    const existing = temp.create()
    writeFileSync(join(existing, 'config.env'), 'X=1\n')
    expect(() => checkDedicatedDataRoot(existing)).not.toThrow()
    const documents = temp.create()
    writeFileSync(join(documents, 'tax-2025.pdf'), 'x')
    mkdirSync(join(documents, 'Photos'))
    expect(() => checkDedicatedDataRoot(documents)).toThrow(DataRootError)
    // Generic names alone do not make a folder a Caccia alla Frase data directory.
    mkdirSync(join(documents, 'games'))
    mkdirSync(join(documents, 'backups'))
    expect(() => checkDedicatedDataRoot(documents)).toThrow(DataRootError)
    mkdirSync(join(documents, 'backups', 'data'))
    expect(() => checkDedicatedDataRoot(documents)).not.toThrow()
    expect(() => checkDedicatedDataRoot(join(documents, 'missing'))).not.toThrow()
  })
})
