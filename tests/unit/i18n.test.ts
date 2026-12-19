import { posix } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { baseCompile } from '@intlify/message-compiler'
import { LOBBY_ERROR_MESSAGES } from '../../shared/lobby/contract'
import { GAME_MODES } from '../../shared/schemas/content'
const { dirname, join } = posix

const areas = readdirSync('app/i18n').filter(f => f.endsWith('.json')).map(f => f.slice(0,-5))
const read = (area: string): Record<string,string[]> => JSON.parse(readFileSync('app/i18n/' + area + '.json', 'utf8'))
const args = (line: string) => line.split('|').map(part => part.match(/\{\w+\}/g)?.sort() ?? [])

describe('offline interface dictionaries', () => {
  for (const area of areas) it(area + ' has five compiled messages with corresponding arguments per key', () => {
    for (const [key, translations] of Object.entries(read(area))) {
      expect(translations, key).toHaveLength(5)
      const parameters = args(translations[0]!)
      for (const line of translations) {
        expect(line.trim(), key).not.toBe('')
        expect(args(line), key).toEqual(parameters)
        baseCompile(line, { jit: true })
      }
    }
  })
  it('resolves all namespaces, modes and public error codes', () => {
    for (const area of areas) expect(read('home')).not.toHaveProperty(area)
    for (const mode of GAME_MODES) expect(read('modes')).toHaveProperty(mode)
    const errors = read('errors')
    for (const [code, value] of Object.entries(LOBBY_ERROR_MESSAGES)) expect(errors[code]?.[0], code).toBe(value)
  })
})

it('ships the twenty offline entry points and resolves every local manual link in the package', () => {
  const { include, required } = JSON.parse(readFileSync('packaging/release-manifest.json', 'utf8'))
  for (const language of ['it','en','fr','es','de']) {
    for (const file of ['README.md','INSTALL.md','OPERATIONS.md','USER_GUIDE.md']) {
      const path = language === 'it' ? (file === 'README.md' ? file : 'docs/' + file) : join('docs',language,file)
      expect(required).toContain(path)
      expect(include).toContain(path)
      const doc = readFileSync(path, 'utf8')
      for (const name of ['Italiano','English','Français','Español','Deutsch']) expect(doc.slice(0,420)).toContain(name)
      for (const [, target] of doc.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
        if (!target || target.includes('://')) continue
        expect(include, path + ' → ' + target).toContain(join(dirname(path),target))
      }
    }
  }
})
