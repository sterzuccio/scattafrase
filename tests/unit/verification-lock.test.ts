import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { VERIFICATION_LOCK_MESSAGE, settleVerificationLock } from '../../bootstrap/scripts/operator-launch.mjs'
import { SERVER_LOCK_FILE, currentBootId, inspectServerLock } from '../../server/lib/ops/server-lock'

/**
 * The installer health check after a Windows verification server was killed: real lock files, real live and dead
 * processes, the Windows branch simulated on this platform (platform: 'win32').
 */
const temp = mkdtempSync(join(tmpdir(), 'verification-lock-'))
const sleepers: ChildProcess[] = []
afterAll(() => {
  for (const sleeper of sleepers) sleeper.kill('SIGKILL')
  rmSync(temp, { recursive: true, force: true })
})

const lockPath = (dir: string) => join(dir, SERVER_LOCK_FILE)
// What a server of this boot and PID namespace records (Linux: boot and PID 1 id; elsewhere nothing more).
const here = (): { bootId?: string } => {
  const bootId = currentBootId()
  return bootId ? { bootId } : {}
}
const dirWith = (pid: number): string => {
  const dir = mkdtempSync(join(temp, 'd-'))
  writeFileSync(lockPath(dir), JSON.stringify({ pid, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: '2.0.0-test', ...here() }))
  return dir
}
const deadPid = (): number => {
  const child = spawnSync(process.execPath, ['-e', ''])
  return child.pid as number
}
const livePid = (): number => {
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
  sleepers.push(sleeper)
  return sleeper.pid as number
}
const settle = (dir: string, childPid: number, platform = 'win32') => settleVerificationLock({ platform, childPid, inspect: () => inspectServerLock(dir), remove: () => rmSync(lockPath(dir), { force: true }) })

describe('install health check: what happens to the data directory lock', () => {
  it('our own stale lock (dead verification child) is removed on Windows and the check passes', () => {
    const child = deadPid()
    const dir = dirWith(child)
    expect(inspectServerLock(dir).state).toBe('stale')
    expect(settle(dir, child)).toEqual({ released: true, removed: true, state: 'free' })
    expect(existsSync(lockPath(dir))).toBe(false)
  })

  it('on macOS/Linux nothing is removed: a stale lock left by the child would be an error (the server releases it itself)', () => {
    const child = deadPid()
    const dir = dirWith(child)
    expect(settle(dir, child, 'darwin')).toMatchObject({ released: false, removed: false, state: 'stale' })
    expect(existsSync(lockPath(dir))).toBe(true)
  })

  it('a stale lock of a foreign process is left alone and the check fails', () => {
    const dir = dirWith(deadPid())
    const before = readFileSync(lockPath(dir), 'utf8')
    expect(settle(dir, deadPid())).toMatchObject({ released: false, removed: false, state: 'stale' })
    expect(readFileSync(lockPath(dir), 'utf8')).toBe(before)
  })

  it('a live foreign server lock is never removed and the check fails', () => {
    const dir = dirWith(livePid())
    const before = readFileSync(lockPath(dir), 'utf8')
    expect(inspectServerLock(dir).state).toBe('active')
    expect(settle(dir, deadPid())).toMatchObject({ released: false, removed: false, state: 'active' })
    expect(readFileSync(lockPath(dir), 'utf8')).toBe(before)
  })

  it('pid reuse: the child pid now belongs to a live process, so the lock is active and kept', () => {
    const reused = livePid()
    const dir = dirWith(reused)
    expect(settle(dir, reused)).toMatchObject({ released: false, removed: false, state: 'active' })
    expect(existsSync(lockPath(dir))).toBe(true)
  })

  it('an unreadable lock is active (fail closed) and kept', () => {
    const dir = mkdtempSync(join(temp, 'd-'))
    writeFileSync(lockPath(dir), 'not json')
    expect(settle(dir, deadPid())).toMatchObject({ released: false, removed: false, state: 'active' })
    expect(existsSync(lockPath(dir))).toBe(true)
  })

  it('a successor server that took the lock between the two inspections is not removed', () => {
    const child = deadPid()
    const successor = livePid()
    const dir = dirWith(child)
    let calls = 0
    const result = settleVerificationLock({
      platform: 'win32',
      childPid: child,
      inspect: () => {
        calls += 1
        if (calls === 2) writeFileSync(lockPath(dir), JSON.stringify({ pid: successor, hostname: hostname(), startedAt: new Date().toISOString(), appVersion: 'x', ...here() }))
        return inspectServerLock(dir)
      },
      remove: () => rmSync(lockPath(dir), { force: true })
    })
    expect(result).toMatchObject({ released: false, removed: false, state: 'active' })
    expect(JSON.parse(readFileSync(lockPath(dir), 'utf8')).pid).toBe(successor)
  })

  it('a free directory passes without touching anything', () => {
    const dir = mkdtempSync(join(temp, 'd-'))
    expect(settle(dir, deadPid())).toEqual({ released: true, removed: false, state: 'free' })
  })

  it('the CLI turns "not released" into the documented error (exit code 1 through its top-level handler)', () => {
    const source = readFileSync(new URL('../../bootstrap/scripts/operator-cli.mjs', import.meta.url), 'utf8')
    expect(source).toMatch(/if \(!settled\.released\) throw new CliError\(VERIFICATION_LOCK_MESSAGE\)/)
    expect(source).toMatch(/console\.error\(`ERRORE \$\{error instanceof Error/)
    expect(source).toMatch(/process\.exitCode = 1/)
    expect(VERIFICATION_LOCK_MESSAGE).toBe('Il server di verifica non ha rilasciato la directory dati alla chiusura.')
  })
})
