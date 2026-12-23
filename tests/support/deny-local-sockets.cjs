// Test support: simulates a system that forbids listening on local sockets (unix sockets, named pipes), as some
// sandboxes and seccomp profiles do: every listen() on a path fails with EPERM, delivered like the real error.
// Loaded in-process by installDenyLocalSockets() or in a child process through SF_TEST_DENY_LOCAL_SOCKETS=1.
const net = require('node:net')

const original = net.Server.prototype.listen
let installed = false

function pathOf(args) {
  const first = args[0]
  if (typeof first === 'string' && !/^\d+$/.test(first)) return first
  if (first && typeof first === 'object' && typeof first.path === 'string') return first.path
  return null
}

function install() {
  if (installed) return
  installed = true
  net.Server.prototype.listen = function (...args) {
    const path = pathOf(args)
    if (path === null) return original.apply(this, args)
    const error = Object.assign(new Error(`listen EPERM: operation not permitted ${path}`), { code: 'EPERM', errno: -1, syscall: 'listen', address: path })
    process.nextTick(() => this.emit('error', error))
    return this
  }
}

function uninstall() {
  installed = false
  net.Server.prototype.listen = original
}

module.exports = { install, uninstall }
if (process.env.SF_TEST_DENY_LOCAL_SOCKETS === '1') install()
