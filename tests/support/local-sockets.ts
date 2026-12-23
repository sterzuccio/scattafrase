import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const deny = require('./deny-local-sockets.cjs') as { install: () => void; uninstall: () => void }

/**
 * Whether this system lets a process listen on a local socket (a unix socket in a temporary directory, or a named
 * pipe on Windows). Some sandboxes refuse it (listen EPERM): tests that need a real socket are then reported as
 * skipped with this reason, and the same safety properties are checked by the no-socket tests instead.
 */
export async function probeLocalSockets(): Promise<{ available: boolean; reason: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'sf-sock-'))
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\sf-probe-${process.pid}-${Date.now()}` : join(dir, 'p.sock')
  try {
    const server = createServer()
    const outcome = await new Promise<string>((resolve) => {
      server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'EUNKNOWN'))
      server.listen(path, () => resolve('ok'))
    })
    if (outcome === 'ok') await new Promise<void>((resolve) => server.close(() => resolve()))
    return { available: outcome === 'ok', reason: outcome === 'ok' ? 'local sockets available' : `listen on a local socket refused (${outcome})` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Makes every listen() on a local socket of this process fail with EPERM, until the returned function is called. */
export function denyLocalSocketsInProcess(): () => void {
  deny.install()
  return () => deny.uninstall()
}

/** Environment for a child process that must not be able to listen on local sockets. */
export const DENY_LOCAL_SOCKETS_ENV = { SF_TEST_DENY_LOCAL_SOCKETS: '1' }
