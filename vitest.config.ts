import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Unit: pure modules (shared/, server/lib without I/O, pure app composables).
// Integration: real SQLite files, migrations, startup, Socket.IO transport.
// Browser/E2E coverage lives in tests/e2e (Playwright).
export default defineConfig({
  resolve: {
    // Same alias Nuxt gives the app, so pure app composables (e.g. timeModes.ts) can be unit tested.
    alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) }
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    restoreMocks: true
  }
})
