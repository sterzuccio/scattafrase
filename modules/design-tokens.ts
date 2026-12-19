import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addTemplate, defineNuxtModule } from 'nuxt/kit'
import { designTokensToCss, parseDesignTokens } from '../shared/design-tokens.ts'

/**
 * Injects the design tokens as CSS custom properties before any
 * other stylesheet. Invalid tokens fail the build with a readable message.
 */
export default defineNuxtModule({
  meta: { name: 'scattafrase-design-tokens' },
  setup(_options, nuxt) {
    const source = join(nuxt.options.rootDir, 'shared', 'design-tokens.json')
    const tokens = parseDesignTokens(JSON.parse(readFileSync(source, 'utf8')))
    const template = addTemplate({
      filename: 'scattafrase/design-tokens.css',
      getContents: () => designTokensToCss(tokens),
      write: true
    })
    nuxt.options.css.unshift(template.dst)
    nuxt.options.watch.push(source)
  }
})
