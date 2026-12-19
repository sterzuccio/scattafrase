/** The password-protected E2E server (see playwright.config.ts). */
export const E2E_EDITOR_PASSWORD = 'e2e-contenuti-password'

export function lockedPort(): number {
  return Number(process.env.E2E_LOCKED_PORT ?? Number(process.env.E2E_PORT ?? 3210) + 1)
}

export function lockedBaseUrl(): string {
  return `http://127.0.0.1:${lockedPort()}`
}
