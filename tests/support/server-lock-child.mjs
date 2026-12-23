// Child process for the data-directory lock tests: takes the lock, reports on stdout, then holds it, blocks its
// event loop (synchronous work) or waits to be killed. Usage:
//   node server-lock-child.mjs <module path> <data dir> <hold|block:<ms>> [boot id to simulate]
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// SF_TEST_DENY_LOCAL_SOCKETS=1: this child may not listen on local sockets (see deny-local-sockets.cjs).
createRequire(import.meta.url)('./deny-local-sockets.cjs')

const [modulePath, dataDir, action, fakeBoot] = process.argv.slice(2)
const lock = await import(pathToFileURL(modulePath).href)
if (fakeBoot) lock.setBootIdSourceForTests(() => fakeBoot)
let release
process.on('SIGTERM', () => {
  release?.()
  process.exit(0)
})
try {
  release = lock.acquireServerLock(dataDir, 'child')
  console.log('ACQUIRED')
} catch (error) {
  console.log(`REFUSED ${error.name}`)
  process.exit(3)
}
if (action.startsWith('block:')) {
  // Synchronous work: nothing runs on this thread, no timer fires, no callback is served.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(action.slice(6)))
  console.log('UNBLOCKED')
}
setInterval(() => undefined, 1_000)
