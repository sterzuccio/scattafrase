// Entry of the production server when started by the desktop supervisor: it IS the server (the entry is imported
// in this very process, so the lock pid is this process) plus two watchdogs that stop it in order:
// - its stdin is a pipe from the supervisor: end of stdin (the supervisor closed it, which is how Windows asks for an
//   ordered stop, or the supervisor died) stops the server;
// - POSIX: if the supervisor disappears without being able to stop us (SIGKILL, crash), the parent pid changes.
// The ordered stop is the server's own SIGTERM handling (close hooks release the data-directory lock). On Windows a
// real SIGTERM does not exist, so the same handlers are run by emitting the event in this process.
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

let stopping = false
function stopInOrder() {
  if (stopping) return
  stopping = true
  if (process.platform === 'win32' || process.listenerCount('SIGTERM') > 0) {
    if (process.listenerCount('SIGTERM') > 0) process.emit('SIGTERM', 'SIGTERM')
    else process.exit(0)
  } else process.kill(process.pid, 'SIGTERM')
  // Never linger: whatever the handlers do, the process is gone within 20 s.
  setTimeout(() => process.exit(0), 20_000).unref()
}

const parent = process.ppid
setInterval(() => {
  if (process.ppid !== parent) stopInOrder()
}, 1_000).unref()
// Only when the supervisor says its stdin is the stop pipe (an ignored stdin would end at once).
if (process.env.SCATTAFRASE_SUPERVISED_STDIN === '1') {
  delete process.env.SCATTAFRASE_SUPERVISED_STDIN
  process.stdin.on('end', stopInOrder)
  process.stdin.on('error', stopInOrder)
  process.stdin.resume()
}
await import(pathToFileURL(join(resolve(import.meta.dirname, '..', '..'), '.output', 'server', 'index.mjs')).href)
