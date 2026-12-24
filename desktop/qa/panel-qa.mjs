// QA of the desktop control panel (Windows/Linux app host). Test tooling only: never shipped.
//
//   node desktop/qa/panel-qa.mjs --url 'http://127.0.0.1:<port>/#k=<key>' [--out results.json] [--restore] [--quit]
//
// Plain Node 24, no dependency, so it can run with the embedded runtime of a package (Linux container, Wine).
// Checks the security boundary (Host, Origin, content type, session, key), the state, the QR images, the network
// choice, the data tools (backup, list, verify, upload, restore) and the ordered quit. Prints one JSON line per check.
import { readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { url: { type: 'string' }, out: { type: 'string' }, restore: { type: 'boolean' }, quit: { type: 'boolean' }, upload: { type: 'string' } } })
const match = /^http:\/\/127\.0\.0\.1:(\d+)\/#k=([0-9a-f]{64})$/.exec(values.url ?? '')
if (!match) throw new Error('--url http://127.0.0.1:<port>/#k=<key> required')
const port = Number(match[1])
const key = match[2]
const origin = `http://127.0.0.1:${port}`
const results = []
let cookie = ''

/** Raw HTTP so that Host and Origin can be forged (fetch does not allow it). */
function call(method, path, { headers = {}, body, raw } = {}) {
  return new Promise((done, reject) => {
    const payload = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)))
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, 'x-scattafrase-panel': '1', ...(payload ? { 'content-length': payload.length } : {}), ...headers } }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = JSON.parse(text)
        } catch {
          // not JSON
        }
        done({ status: res.statusCode, headers: res.headers, text, json })
      })
    })
    req.on('error', reject)
    req.setTimeout(10 * 60_000, () => req.destroy(new Error('timeout')))
    if (payload) req.write(payload)
    req.end()
  })
}

const api = (method, path, body, extra = {}) => call(method, path, { body, headers: { cookie, ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }), ...extra } })

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ check: name, result: 'PASS', ms: Date.now() - started, detail })
  } catch (error) {
    results.push({ check: name, result: 'FAIL', ms: Date.now() - started, detail: String(error?.message ?? error) })
  }
  console.log(JSON.stringify(results.at(-1)))
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message)
}
const sleep = (ms) => new Promise((wait) => setTimeout(wait, ms))

async function waitPhase(phases, ms = 120_000) {
  const end = Date.now() + ms
  let state
  while (Date.now() < end) {
    state = (await api('GET', '/api/state')).json
    if (state && phases.includes(state.phase)) return state
    await sleep(500)
  }
  throw new Error(`phase ${state?.phase} after ${ms} ms`)
}

await check('static-page-and-headers', async () => {
  const page = await call('GET', '/')
  expect(page.status === 200 && /<html/i.test(page.text), `GET / ${page.status}`)
  const csp = String(page.headers['content-security-policy'] ?? '')
  expect(csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && !csp.includes('unsafe'), `CSP ${csp}`)
  expect(page.headers['x-frame-options'] === 'DENY' && page.headers['referrer-policy'] === 'no-referrer', 'security headers')
  // any script element without a src attribute, whatever the case of the tag
  expect(!/<script\b(?![^>]*\ssrc\s*=)[^>]*>/i.test(page.text), 'inline script')
  return 'index, CSP, headers'
})

await check('guard-rejects', async () => {
  const wrongHost = await call('GET', '/api/state', { headers: { host: `localhost:${port}` } })
  const rebinding = await call('GET', '/', { headers: { host: `attacker.example:${port}` } })
  const noSession = await call('GET', '/api/state')
  const badKey = await call('POST', '/api/session', { body: { key: '0'.repeat(64) }, headers: { origin, 'content-type': 'application/json' } })
  const noOrigin = await call('POST', '/api/session', { body: { key }, headers: { 'content-type': 'application/json' } })
  const foreignOrigin = await call('POST', '/api/session', { body: { key }, headers: { origin: 'http://evil.example', 'content-type': 'application/json' } })
  const formPost = await call('POST', '/api/session', { raw: Buffer.from(`key=${key}`), headers: { origin, 'content-type': 'application/x-www-form-urlencoded' } })
  const noMarker = await call('GET', '/api/state', { headers: { 'x-scattafrase-panel': '' } })
  const statuses = { wrongHost: wrongHost.status, rebinding: rebinding.status, noSession: noSession.status, badKey: badKey.status, noOrigin: noOrigin.status, foreignOrigin: foreignOrigin.status, formPost: formPost.status, noMarker: noMarker.status }
  expect(JSON.stringify(statuses) === JSON.stringify({ wrongHost: 421, rebinding: 421, noSession: 401, badKey: 403, noOrigin: 403, foreignOrigin: 403, formPost: 415, noMarker: 403 }), JSON.stringify(statuses))
  return statuses
})

await check('session-cookie', async () => {
  const response = await call('POST', '/api/session', { body: { key }, headers: { origin, 'content-type': 'application/json' } })
  const set = String(response.headers['set-cookie']?.[0] ?? '')
  expect(response.status === 200 && /HttpOnly/.test(set) && /SameSite=Strict/.test(set), set)
  cookie = set.split(';')[0]
  const state = await api('GET', '/api/state')
  expect(state.status === 200, `state ${state.status}`)
  expect(!JSON.stringify(state.json).includes(key), 'key leaked in state')
  // Single use: the same key cannot open a second session (a URL left in history or a command line is dead).
  const again = await call('POST', '/api/session', { body: { key }, headers: { origin, 'content-type': 'application/json' } })
  expect(again.status === 403, `reused key answered ${again.status}`)
  return 'HttpOnly, SameSite=Strict; key single use'
})

let state
await check('ready', async () => {
  state = await waitPhase(['ready', 'import-offer', 'error'])
  if (state.phase === 'import-offer') {
    const skip = await api('POST', '/api/import', { decision: 'skip' })
    expect(skip.status === 200, 'import skip')
    state = await waitPhase(['ready', 'error'])
  }
  expect(state.phase === 'ready', `phase ${state.phase} ${JSON.stringify(state.error)}`)
  expect(/^http:\/\/localhost:\d+\/host$/.test(state['local'].host), state['local'].host)
  return { port: state.port, lan: state['lan']?.available ?? false, ip: state['lan']?.ip ? 'present' : null, interfaces: state['lan']?.interfaces?.length ?? 0 }
})

await check('game-server-health', async () => {
  const response = await fetch(`http://127.0.0.1:${state.port}/api/health`, { signal: AbortSignal.timeout(5000) })
  const body = await response.json()
  expect(response.status === 200 && body.ok === true, JSON.stringify(body))
  return { version: body.version, schema: body.schemaVersion }
})

await check('qr-images', async () => {
  if (!state['lan']?.available) {
    const none = await api('GET', '/api/qr?target=join')
    expect(none.status === 404, `no LAN -> ${none.status}`)
    return 'no LAN: QR refused (404), as designed'
  }
  for (const target of ['join', 'host']) {
    const svg = await api('GET', `/api/qr?target=${target}`)
    expect(svg.status === 200 && svg.text.startsWith('<svg') && !/script|href/i.test(svg.text), `${target} ${svg.status}`)
    expect(svg.text.includes(`aria-label="${state['lan'][target]}"`), 'label is the address')
    expect(!/[?&]|token|key|cookie/i.test(state['lan'][target]), `address ${state['lan'][target]}`)
  }
  return 'join and host SVG, address only'
})

await check('network-choice', async () => {
  const names = (state['lan']?.interfaces ?? []).map((item) => item.name)
  const chosen = await api('POST', '/api/network', { interface: names[0] ?? 'auto' })
  expect(chosen.status === 200, `select ${chosen.status}`)
  const bad = await api('POST', '/api/network', { interface: '../../etc' })
  expect(bad.status === 200 && bad.json['lan']?.preference === 'auto', 'invalid name falls back to auto')
  const back = await api('POST', '/api/network', { interface: 'auto' })
  const refresh = await api('POST', '/api/network/refresh', {})
  expect(back.status === 200 && refresh.status === 200, 'auto/refresh')
  return { interfaces: names.length }
})

let backupId
await check('backup-create-list-verify', async () => {
  const created = await api('POST', '/api/backups/create', {})
  expect(created.status === 200, `create ${created.status} ${created.text}`)
  backupId = created.json.created.id
  const list = await api('GET', '/api/backups')
  expect(list.status === 200 && list.json.items.some((item) => item.id === backupId && item.valid), 'listed and valid')
  const verified = await api('POST', '/api/backups/verify', { id: backupId })
  expect(verified.status === 200, `verify ${verified.status}`)
  const bad = await api('POST', '/api/backups/verify', { id: '../../x' })
  expect(bad.status === 400, `bad id ${bad.status}`)
  return { id: backupId, items: list.json.items.length }
})

await check('upload-rejects-garbage', async () => {
  const garbage = await call('POST', '/api/backups/upload?name=x.tar.gz', { raw: Buffer.from('not a backup at all'), headers: { cookie, origin, 'content-type': 'application/octet-stream' } })
  expect(garbage.status === 200, `garbage stored ${garbage.status}`)
  const verify = await api('POST', '/api/backups/verify', { upload: garbage.json.upload })
  expect(verify.status === 422, `garbage verify ${verify.status}`)
  const restore = await api('POST', '/api/backups/restore', { upload: garbage.json.upload, confirm: true })
  expect(restore.status === 422, `garbage restore ${restore.status}`)
  const empty = await call('POST', '/api/backups/upload?name=x.tar.gz', { raw: Buffer.alloc(0), headers: { cookie, origin, 'content-type': 'application/octet-stream' } })
  expect(empty.status === 413, `empty ${empty.status}`)
  const badName = await call('POST', '/api/backups/upload?name=x.exe', { raw: Buffer.from('x'), headers: { cookie, origin, 'content-type': 'application/octet-stream' } })
  expect(badName.status === 400, `bad name ${badName.status}`)
  return 'garbage refused at verify and restore, empty 413, wrong name 400'
})

if (values.upload) {
  await check('upload-and-restore-file', async () => {
    const bytes = readFileSync(values.upload)
    const base = values.upload.split(/[\\/]/).pop()
    const send = (name, raw, upload) => call('POST', `/api/backups/upload?name=${encodeURIComponent(name)}${upload ? `&upload=${upload}` : ''}`, { raw, headers: { cookie, origin, 'content-type': 'application/octet-stream' } })
    const first = await send(base, bytes)
    expect(first.status === 200, `upload ${first.status} ${first.text}`)
    const alone = await api('POST', '/api/backups/verify', { upload: first.json.upload })
    expect(alone.status === 422, `archive without checksum file ${alone.status}`)
    const second = await send(`${base}.sha256`, readFileSync(`${values.upload}.sha256`), first.json.upload)
    expect(second.status === 200, `checksum upload ${second.status}`)
    const traversal = await send('../evil.tar.gz', Buffer.from('x'))
    expect(traversal.status === 400, `traversal name ${traversal.status}`)
    const uploaded = { json: { upload: first.json.upload } }
    const verified = await api('POST', '/api/backups/verify', { upload: uploaded.json.upload })
    expect(verified.status === 200, `verify ${verified.status} ${verified.text}`)
    const restored = await api('POST', '/api/backups/restore', { upload: uploaded.json.upload, confirm: true })
    expect(restored.status === 200 && restored.json.restored, `restore ${restored.status} ${restored.text}`)
    const after = await waitPhase(['ready', 'error'])
    expect(after.phase === 'ready', `after restore ${after.phase}`)
    return { bytes: bytes.length, safety: restored.json.restored.safetyBackup ? 'present' : 'none' }
  })
}

if (values.restore) {
  await check('restore-listed-backup', async () => {
    const noConfirm = await api('POST', '/api/backups/restore', { id: backupId })
    expect(noConfirm.status === 400, `without confirm ${noConfirm.status}`)
    const restored = await api('POST', '/api/backups/restore', { id: backupId, confirm: true })
    expect(restored.status === 200, `restore ${restored.status} ${restored.text}`)
    const after = await waitPhase(['ready', 'error'])
    expect(after.phase === 'ready', `after restore ${after.phase}`)
    const list = await api('GET', '/api/backups')
    expect(list.json.items.some((item) => item.reason === 'pre-restore'), 'safety copy present')
    return { safetyBackup: restored.json.restored.safetyBackup ? 'present' : 'none', items: list.json.items.length }
  })
}

await check('diagnostics-sanitised', async () => {
  const diag = await api('GET', '/api/diagnostics')
  expect(diag.status === 200 && diag.json.text.includes('ScattaFrase'), 'text')
  expect(!/\/home\/[^~]|\/Users\/[^~]|[A-Za-z]:\\Users\\|SECRET=|[0-9a-f]{64}/.test(diag.json.text), 'personal path or secret in diagnostics')
  return `${diag.json.text.split('\n').length} lines`
})

if (values.quit) {
  await check('quit-in-order', async () => {
    const started = Date.now()
    const quit = await api('POST', '/api/quit', {})
    expect(quit.status === 200, `quit ${quit.status}`)
    for (let i = 0; i < 80; i += 1) {
      await sleep(500)
      const gameUp = await fetch(`http://127.0.0.1:${state.port}/api/health`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)
      const panelUp = await call('GET', '/api/ping').then(() => true, () => false)
      if (!gameUp && !panelUp) return { ms: Date.now() - started }
    }
    throw new Error('still running after 40 s')
  })
}

const summary = { pass: results.filter((r) => r.result === 'PASS').length, fail: results.filter((r) => r.result === 'FAIL').length, results }
if (values.out) writeFileSync(values.out, `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify({ pass: summary.pass, fail: summary.fail }))
process.exit(summary.fail ? 1 : 0)
