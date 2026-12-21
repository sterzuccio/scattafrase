import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as { version: string }
const migrationsDir = join(rootDir, 'database', 'migrations')
const designTokens = JSON.parse(readFileSync(join(rootDir, 'shared', 'design-tokens.json'), 'utf8')) as {
  color: { background: { value: string } }
}

/** Inlines database/migrations/*.sql into the server build (validated at startup). */
function migrationsModule(): string {
  const sources = readdirSync(migrationsDir)
    .filter((fileName) => fileName.endsWith('.sql'))
    .sort()
    .map((fileName) => ({ fileName, sql: readFileSync(join(migrationsDir, fileName), 'utf8') }))
  return `export default ${JSON.stringify(sources)}`
}

/** Weights from the style guide; latin + latin-ext cover Italian/European text. */
function fontStylesheets(): string[] {
  const faces = [
    { pkg: '@fontsource/rajdhani', weights: [600, 700] },
    { pkg: '@fontsource/inter', weights: [400, 500, 600, 700] }
  ]
  const subsets = ['latin', 'latin-ext']
  return faces.flatMap(({ pkg, weights }) => weights.flatMap((weight) => subsets.map((subset) => `${pkg}/${subset}-${weight}.css`)))
}

const strictCompilerOptions = { exactOptionalPropertyTypes: true }

/**
 * The dev server listens on the LAN, so Vite must not serve runtime data or
 * private files through /_nuxt/@fs. Vite's defaults are repeated because a
 * custom list replaces them.
 */
const projectRoot = rootDir.replace(/\\/g, '/')
const devServerDeny = [
  '.env',
  '.env.*',
  '*.{crt,pem}',
  '**/.git/**',
  `${projectRoot}data/**`,
  '**/*.{sqlite,sqlite3,db}',
  '**/*.{sqlite,sqlite3,db}-{wal,shm}',
  '**/*.local',
  '**/*.local.*',
  '**/*_FULL.md'
]

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',

  // Devtools stay off: the dev server listens on the LAN (0.0.0.0).
  devtools: { enabled: false },

  // No build-time telemetry; the runtime never calls out either.
  telemetry: false,

  modules: ['@nuxt/ui', '@nuxtjs/i18n'],
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'it',
    locales: ['it', 'en', 'fr', 'es', 'de'],
    detectBrowserLanguage: false,
    vueI18n: 'i18n.config.ts'
  },

  // Fonts: canonical Rajdhani (display) and Inter (UI) from the installed
  // OFL @fontsource packages, bundled by Vite and served from the app origin.
  // No font provider/CDN is used at build or run time.
  ui: { fonts: false },
  css: [...fontStylesheets(), '~/assets/css/main.css'],

  app: {
    head: {
      htmlAttrs: { lang: 'it' },
      title: 'ScattaFrase',
      meta: [
        { name: 'color-scheme', content: 'dark' },
        { name: 'theme-color', content: designTokens.color.background.value }
      ]
    }
  },

  // The theme is dark only.
  colorMode: { preference: 'dark', fallback: 'dark' },

  // Icons come from the local @iconify-json/lucide collection; never from the Iconify API.
  icon: {
    serverBundle: { collections: ['lucide'] },
    clientBundle: { scan: true },
    fallbackToApi: false
  },

  typescript: {
    strict: true,
    typeCheck: false, // `npm run typecheck` (vue-tsc) runs in the test gate
    tsConfig: { compilerOptions: strictCompilerOptions },
    sharedTsConfig: { compilerOptions: strictCompilerOptions },
    nodeTsConfig: { compilerOptions: strictCompilerOptions }
  },

  nitro: {
    experimental: { websocket: true },
    // The server bundle runs on Node.js 24 only (package.json engines). Nitro's esbuild default ("es2019") predates
    // BigInt literals (server/lib/content/working.ts) and warned on every build. Server code only: the client bundle
    // is built by Vite with its own browser target and is not affected.
    esbuild: { options: { target: 'node24' } },
    virtual: { '#scattafrase/migrations': migrationsModule },
    typescript: { tsConfig: { compilerOptions: strictCompilerOptions } }
  },

  runtimeConfig: {
    // Server secrets and paths are read and validated at startup by
    // server/lib/config.ts, never baked into the build.
    public: {
      appName: 'ScattaFrase',
      appVersion: pkg.version
    }
  },

  // The content editor shows every solution; it is never framed by another page (clickjacking).
  routeRules: {
    '/contenuti': { headers: { 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" } },
    '/api/editor/**': { headers: { 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" } }
  },

  devServer: { host: '0.0.0.0' },

  vite: { server: { fs: { deny: devServerDeny } } }
})
