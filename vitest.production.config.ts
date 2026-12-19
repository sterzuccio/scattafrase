import { defineConfig } from 'vitest/config'

// Production tooling against the real build: the operator CLI
// starts `.output/server/index.mjs` as a separate process. Runs after
// `npm run build` (test gate), one file at a time (real ports, real signals).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/production/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 60_000,
    restoreMocks: true
  }
})
