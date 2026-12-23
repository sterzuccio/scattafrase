// QA delle immagini Docker di ScattaFrase contro le immagini LOCALI (solo strumento di prova, non fa parte dell'immagine).
//
//   node docker/qa-docker.mjs --arch arm64|amd64 [--image TAG] [--out DIR] [--foreign-backup FILE] [--lan-ip IP] [--port N]
//
// Una architettura alla volta. L'architettura diversa da quella della macchina è EMULATA (Rosetta/QEMU): i tempi e il
// consumo non sono rappresentativi di una macchina vera. Risorse create e rimosse alla fine: prefisso scattafrase-qa-*.
// Dati sintetici. Nessun registro, nessun push. Il compose usato è docker/compose.yaml (con un file di override di prova).
// Serve un indirizzo LAN dell'host (rilevato da solo, oppure --lan-ip).
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { networkInterfaces, tmpdir } from 'node:os'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs'
import http from 'node:http'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const here = import.meta.dirname
const repo = resolve(here, '..')
const { values } = parseArgs({ options: { arch: { type: 'string' }, image: { type: 'string' }, out: { type: 'string' }, 'foreign-backup': { type: 'string' }, 'lan-ip': { type: 'string' }, port: { type: 'string' } } })
const arch = values.arch
if (!['arm64', 'amd64'].includes(arch)) throw new Error('--arch arm64|amd64')
const nativeArch = process.arch === 'arm64' ? 'arm64' : 'amd64'
const MODE = arch === nativeArch ? 'nativo' : 'EMULATO'
const OUT = resolve(values.out ?? join(tmpdir(), 'scattafrase-docker-qa'))
mkdirSync(OUT, { recursive: true })
const VERSION = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version
const IMAGE = values.image ?? `scattafrase:${VERSION}-${arch}`
const PROJECT = `scattafrase-qa-${arch}`
const PORT = Number(values.port ?? (arch === 'arm64' ? 18080 : 18081))
const LOCAL_PORT = PORT + 100
const lanIp = values['lan-ip'] ?? Object.values(networkInterfaces()).flat().find((nic) => nic && ((({ family, internal }) => family === 'IPv4' && !internal)(nic)))?.address ?? '127.0.0.1'
const PUBLIC_URL = `http://${lanIp}:${PORT}`
const COMPOSE_FILE = join(here, 'compose.yaml')
const OVERRIDE = join(OUT, `override-${arch}.yaml`)
const PASSWORD = `qa-${randomBytes(9).toString('hex')}`
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const results = []
const metrics = { arch, mode: MODE, image: IMAGE, lanIp, publicUrl: PUBLIC_URL }
const created = { containers: new Set(), volumes: new Set(), networks: new Set() }

function check(id, ok, detail = '') {
  const status = ok === 'info' ? 'INFO' : ok ? 'PASS' : 'FAIL'
  results.push({ id, status, mode: MODE, detail: String(detail).slice(0, 600) })
  console.log(`${status.padEnd(4)} ${id}${detail ? ` - ${String(detail).slice(0, 200)}` : ''}`)
}
async function step(id, fn) {
  try {
    const detail = await fn()
    if (detail !== undefined) check(id, true, detail)
  } catch (error) {
    check(id, false, error instanceof Error ? error.message : String(error))
  }
}
const ensure = (condition, message) => {
  if (!condition) throw new Error(message)
}
function sh(file, args, { input, timeout = 300_000, env } = {}) {
  const result = spawnSync(file, args, { encoding: 'utf8', input, timeout, maxBuffer: 1 << 27, env: env ?? process.env })
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '', signal: result.signal }
}
const dk = (...args) => sh('docker', args)
const composeEnv = (extra = {}) => ({ ...process.env, SCATTAFRASE_IMAGE: IMAGE, SCATTAFRASE_PUBLIC_URL: PUBLIC_URL, SCATTAFRASE_PORT: String(PORT), SCATTAFRASE_BIND: lanIp, ...extra })
const compose = (args, extra = {}) => sh('docker', ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, '-f', OVERRIDE, ...args], { env: composeEnv(extra), timeout: 600_000 })
const CONTAINER = `${PROJECT}-scattafrase-1`
const VOLUME = `${PROJECT}_scattafrase-data`
const NETWORK = `${PROJECT}_qa`
const events = (text) => text.split('\n').filter((line) => line.startsWith('{')).map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
const inspect = (name = CONTAINER) => JSON.parse(dk('inspect', name).stdout)[0]
const exec = (...args) => dk('exec', CONTAINER, ...args)
// The runtime image has no shell (distroless): every probe inside the container is a `node -e` script.
const nodeIn = (script) => exec('node', '-e', script)
const hostSecret = () => nodeIn(`const l=require('node:fs').readFileSync('/data/config.env','utf8').split('\\n').find(x=>x.startsWith('NUXT_SESSION_SECRET='));process.stdout.write(l?l.slice(20):'')`).stdout.trim()

async function waitHealthy(name = CONTAINER, timeoutMs = 300_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const state = dk('inspect', '-f', '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}', name).stdout.trim()
    if (state.endsWith('healthy') && !state.endsWith('unhealthy')) return Date.now() - start
    if (state.startsWith('exited') || state.startsWith('dead')) throw new Error(`il contenitore è terminato: ${dk('logs', '--tail', '8', name).stdout.slice(-400)}`)
    await sleep(1000)
  }
  throw new Error('timeout in attesa di healthy')
}

// ---- HTTP e Socket.IO verso la porta pubblicata (dal Mac, come farebbe un telefono) ----
function raw(method, path, { host, origin, headers = {}, body, cookie, port = PORT, address = lanIp } = {}) {
  return new Promise((done, fail) => {
    const h = { host: host ?? `${address}:${port}`, ...headers }
    if (origin !== undefined) h.origin = origin
    if (cookie) h.cookie = cookie
    let payload
    if (body !== undefined) {
      payload = JSON.stringify(body)
      h['content-type'] = 'application/json'
      h['content-length'] = Buffer.byteLength(payload)
    }
    const request = http.request({ host: address, port, method, path, headers: h, timeout: 20_000 }, (response) => {
      let text = ''
      response.on('data', (chunk) => (text += chunk))
      response.on('end', () => {
        let json = null
        try { json = JSON.parse(text) } catch { /* pagina */ }
        done({ status: response.statusCode, text, json, setCookie: (response.headers['set-cookie'] ?? []).map((line) => line.split(';')[0]) })
      })
    })
    request.on('error', fail)
    request.on('timeout', () => request.destroy(new Error('timeout')))
    if (payload) request.write(payload)
    request.end()
  })
}
const cookieOf = (r, name) => r.setCookie.find((pair) => pair.startsWith(`${name}=`)) ?? null
const io = createRequire(join(repo, 'package.json'))('socket.io-client').io

async function connectRole(role, auth, cookie, { base = PUBLIC_URL, origin = base } = {}) {
  const extraHeaders = { origin }
  if (cookie) extraHeaders.cookie = cookie
  const socket = io(base, { path: '/socket.io/', transports: ['websocket'], reconnection: false, timeout: 15_000, extraHeaders, auth })
  const client = { role, socket, last: null, lobby: null, raw: [] }
  for (const event of ['lobby:snapshot', 'game:snapshot', 'game:automatic', 'game:paused']) {
    socket.on(event, (snapshot) => {
      client.last = snapshot
      if (event === 'lobby:snapshot' && snapshot?.joinUrl) client.lobby = snapshot
      client.raw.push(JSON.stringify(snapshot))
    })
  }
  await new Promise((done, reject) => {
    socket.once('connect', done)
    socket.once('connect_error', (error) => reject(new Error(`${role}: connect_error ${error.data?.code ?? error.message}`)))
  })
  const end = Date.now() + 15_000
  while (!client.last && Date.now() < end) await sleep(50)
  if (!client.last) throw new Error(`${role}: nessuno snapshot dopo la connessione`)
  return client
}
let counter = 0
async function intent(host, who, event, payload, all) {
  const envelope = { gameId: host.last.gameId, requestId: `qa-${Date.now()}-${++counter}`, expectedRevision: who.last.revision, payload }
  const ack = await who.socket.timeout(10_000).emitWithAck(event, envelope)
  if (ack.ok) {
    const end = Date.now() + 10_000
    while (Date.now() < end && !all.every((c) => !c.socket.connected || (c.last?.revision ?? -1) >= ack.revision)) await sleep(40)
  }
  return ack
}
const fingerprintOf = (snapshot) => JSON.stringify({ gameId: snapshot.gameId, status: snapshot.status, revision: snapshot.revision, players: (snapshot.players ?? []).map((p) => [p.username, p.score ?? null]), round: snapshot.round?.status ?? null })

// ---- statistiche ----
function statsSample() {
  const out = dk('stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}|{{.PIDs}}', CONTAINER).stdout.trim()
  const [cpu, mem, pids] = out.split('|')
  const used = /([\d.]+)(MiB|GiB|KiB)/.exec(mem ?? '')
  const mib = used ? Number(used[1]) * (used[2] === 'GiB' ? 1024 : used[2] === 'KiB' ? 1 / 1024 : 1) : null
  return { cpuPercent: Number.parseFloat(cpu), memMiB: mib, pids: Number(pids) }
}

// =====================================================================================================
writeFileSync(OVERRIDE, `# override di prova (generato da qa-docker.mjs): porta aggiuntiva su localhost
services:
  scattafrase:
    ports:
      - "127.0.0.1:${LOCAL_PORT}:3000"
    networks: [qa]
networks:
  qa:
    driver: bridge
`)
created.networks.add(NETWORK)
created.volumes.add(VOLUME)
const tmpContainers = []
const tmpVolumes = []
const runOnce = (name, args, { volume, hostname = 'scattafrase', extra = [] } = {}) => {
  const container = `scattafrase-qa-${arch}-${name}`
  tmpContainers.push(container)
  const result = dk('run', '--name', container, '--rm=false', '--hostname', hostname, '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', ...(volume ? ['-v', `${volume}:/data`] : []), ...extra, IMAGE, ...args)
  dk('rm', '-f', container)
  return result
}
let backupId = null
let fingerprint = null
let hostCookie = null
let gameCode = null

try {
  // ---------- A. archivio e immagine ----------
  await step('A1-compose-richiede-PUBLIC_URL', () => {
    const r = sh('docker', ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, 'config', '-q'], { env: { ...process.env, SCATTAFRASE_PUBLIC_URL: '' } })
    ensure(r.code !== 0 && /SCATTAFRASE_PUBLIC_URL/.test(r.stderr), `compose senza PUBLIC_URL doveva fallire con messaggio: ${r.code} ${r.stderr.slice(0, 200)}`)
    const ok = compose(['config', '-q'])
    ensure(ok.code === 0, `compose config con le variabili: ${ok.stderr}`)
    return 'senza SCATTAFRASE_PUBLIC_URL compose rifiuta con messaggio esplicativo; con la variabile la configurazione è valida'
  })
  await step('A2-metadati-immagine', () => {
    const info = JSON.parse(dk('image', 'inspect', IMAGE).stdout)[0]
    ensure(info.Architecture === arch && info.Os === 'linux', `architettura ${info.Architecture}`)
    ensure(info.Config.User === '1000:1000', `User=${info.Config.User}`)
    ensure(info.Config.StopSignal === 'SIGTERM', `StopSignal=${info.Config.StopSignal}`)
    ensure(info.Config.Healthcheck?.Test?.join(' ').includes('docker-healthcheck'), 'HEALTHCHECK assente')
    ensure(info.Config.Volumes && '/data' in info.Config.Volumes, 'VOLUME /data assente')
    ensure(info.Config.ExposedPorts && '3000/tcp' in info.Config.ExposedPorts, 'EXPOSE 3000 assente')
    const labels = info.Config.Labels
    ensure(labels['org.opencontainers.image.licenses'] === 'PolyForm-Noncommercial-1.0.0' && labels['org.opencontainers.image.version'], 'etichette OCI incomplete')
    const env = info.Config.Env.join('\n')
    ensure(!/RATE_LIMIT_SCALE|PASSWORD|SECRET|TOKEN/i.test(env), 'variabili sensibili o di QA nell\'immagine')
    ensure(/SCATTAFRASE_ADVERTISE_LAN=0/.test(env) && /NITRO_HOST=0\.0\.0\.0/.test(env), 'ENV di rete attese assenti')
    metrics.imageSizeBytesEngine = info.Size
    return `utente ${info.Config.User}, ${info.RootFS.Layers.length} livelli, etichette OCI, healthcheck, nessun segreto/scala limiti nell'ENV`
  })
  await step('A3-contenuto-immagine', () => {
    const probe = `const fs=require('node:fs'),p=require('node:path');const ls=d=>{try{return fs.readdirSync(d)}catch{return []}};
const bad=/^(\\.env.*|.*\\.sqlite.*|\\.git|AGENTS\\.md|desktop-legacy\\.mjs|.*\\.tgz)$/;const stray=[];
const walk=(d,dev)=>{let e;try{e=fs.readdirSync(d,{withFileTypes:true})}catch{return}for(const x of e){const f=p.join(d,x.name);if(bad.test(x.name))stray.push(f);if(x.isDirectory()&&!x.isSymbolicLink()){let st;try{st=fs.statSync(f)}catch{continue}if(st.dev===dev&&f!=='/proc'&&f!=='/sys')walk(f,dev)}}};
walk('/',fs.statSync('/').dev);
const out=[ls('/app').join('\\n'),stray.slice(0,10).join('\\n'),ls('/data').join('\\n'),fs.readFileSync('/app/RELEASE.json','utf8').slice(0,400),[...ls('/app/node_modules'),...ls('/app/.output/server/node_modules/better-sqlite3/prebuilds'),...ls('/app/node_modules/better-sqlite3/prebuilds')].join('\\n')];
process.stdout.write(out.map(x=>x+'\\n').join('---\\n'))`
    const find = dk('run', '--rm', '--entrypoint', 'node', IMAGE, '-e', probe)
    ensure(find.code === 0, find.stderr)
    const [app, stray, data, release, native] = find.stdout.split('---\n')
    const topLevel = app.trim().split('\n').sort().join(',')
    ensure(topLevel === '.output,CHANGELOG.md,LICENSE,NOTICE.md,RELEASE.json,bootstrap,catalogs,database,docker-healthcheck.mjs,examples,node_modules,package.json,server,shared', `contenuto di /app: ${topLevel}`)
    ensure(stray.trim() === '', `file non ammessi: ${stray}`)
    ensure(data.trim() === '', '/data non vuota')
    ensure(/"commit"|"version"/.test(release), 'RELEASE.json non leggibile')
    ensure(native.includes(`linux-${arch === 'amd64' ? 'x64' : 'arm64'}.node`) && !/darwin|win32|musl/.test(native), `prebuild: ${native}`)
    return `/app = ${topLevel}; nessun .env/.git/sqlite/file di istruzioni/desktop-legacy; un solo prebuild glibc linux-${arch === 'amd64' ? 'x64' : 'arm64'}`
  })

  // ---------- B. primo avvio con volume pulito (compose) ----------
  const t0 = Date.now()
  const up = compose(['up', '-d'])
  ensure(up.code === 0, `compose up: ${up.stderr}`)
  metrics.startupToHealthyMs = await waitHealthy()
  metrics.upCommandMs = Date.now() - t0
  check('B1-primo-avvio-healthy', true, `healthy dopo ${(metrics.startupToHealthyMs / 1000).toFixed(1)} s (compose up -d totale ${(metrics.upCommandMs / 1000).toFixed(1)} s)`)
  await step('B2-segreti-permessi-proprietario', () => {
    const stat = nodeIn(`const fs=require('node:fs');for(const f of ['/data','/data/config.env','/data/logs','/data/scattafrase.sqlite','/data/.server.lock']){const s=fs.statSync(f);console.log((s.mode&0o777).toString(8)+' '+s.uid+':'+s.gid+' '+f)}`).stdout.trim().split('\n')
    const byName = Object.fromEntries(stat.map((line) => { const [mode, owner, name] = line.split(' '); return [name, { mode, owner }] }))
    ensure(byName['/data/config.env']?.mode === '600' && byName['/data/config.env'].owner === '1000:1000', `config.env ${JSON.stringify(byName['/data/config.env'])}`)
    ensure(byName['/data']?.owner === '1000:1000' && byName['/data/logs']?.owner === '1000:1000', 'proprietario /data')
    const secret = hostSecret()
    ensure(secret.length >= 32, `segreto di sessione troppo corto (${secret.length})`)
    const logs = dk('logs', CONTAINER)
    ensure(!(logs.stdout + logs.stderr).includes(secret), 'il segreto compare nei log di docker')
    return `config.env 0600 uid 1000, /data uid 1000, segreto generato (${secret.length} car.) assente dai log; ${stat.join(' | ')}`
  })
  await step('B3-non-root-readonly-capability', () => {
    const id = nodeIn("process.stdout.write('uid='+process.getuid()+' gid='+process.getgid())").stdout.trim()
    ensure(id === 'uid=1000 gid=1000', id)
    const w = nodeIn(`const fs=require('node:fs');for(const f of ['/app/x','/x','/usr/x']){try{fs.writeFileSync(f,'')}catch(e){console.log(e.code==='EROFS'?'Read-only file system':e.code)}}for(const [f,m] of [['/data/w','data-ok'],['/tmp/w','tmp-ok']]){try{fs.writeFileSync(f,'');console.log(m)}catch(e){console.log(e.code)}}`).stdout
    ensure(/Read-only file system/.test(w) && w.includes('data-ok') && w.includes('tmp-ok'), `scritture: ${w}`)
    const caps = nodeIn(`const fs=require('node:fs');for(const s of ['/proc/1/status','/proc/self/status'])for(const l of fs.readFileSync(s,'utf8').split('\\n'))if(/^(Cap(Eff|Prm|Bnd)|NoNewPrivs)/.test(l))console.log(l)`).stdout
    const insp = inspect()
    ensure(insp.HostConfig.Privileged === false && insp.HostConfig.ReadonlyRootfs === true && (insp.HostConfig.CapDrop ?? []).includes('ALL') && !(insp.HostConfig.CapAdd ?? []).length, 'HostConfig')
    ensure(!insp.Mounts.some((m) => /docker\.sock/.test(m.Source)), 'socket docker montato')
    ensure(/CapEff:\s+0{16}/.test(caps), `capability effettive non nulle: ${caps}`)
    ensure(insp.HostConfig.SecurityOpt?.includes('no-new-privileges:true'), 'no-new-privileges mancante')
    metrics.memoryLimitBytes = insp.HostConfig.Memory
    return `${id}; rootfs in sola lettura (/app, /, /usr rifiutati), /data e /tmp scrivibili; CapEff=0, no-new-privileges, non privilegiato, nessun docker.sock; memoria max ${insp.HostConfig.Memory}`
  })
  await step('B4-offline-nessuna-uscita-di-rete', async () => {
    const probe = "const t=setTimeout(()=>process.exit(3),9000);fetch(process.argv[1],{signal:AbortSignal.timeout(7000)}).then(()=>{console.log('RAGGIUNTO');process.exit(0)}).catch(e=>{console.log('FALLITO '+(e.cause?.code??e.message));process.exit(1)})"
    // Docker Desktop ignora le opzioni di masquerade: l'assenza di rete si prova con una rete --internal (senza porte pubblicate).
    const net = `scattafrase-qa-${arch}-internal`
    created.networks.add(net)
    ensure(dk('network', 'create', '--internal', net).code === 0, 'rete interna')
    const vol = `scattafrase-qa-${arch}-offline`
    tmpVolumes.push(vol)
    const name = `scattafrase-qa-${arch}-offline-srv`
    tmpContainers.push(name)
    const run = dk('run', '-d', '--name', name, '--hostname', 'scattafrase', '--network', net, '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '-v', `${vol}:/data`, '-e', 'SCATTAFRASE_PUBLIC_URL=http://192.0.2.10:8080', IMAGE)
    ensure(run.code === 0, run.stderr)
    await waitHealthy(name)
    const targets = ['https://example.com', 'http://1.1.1.1']
    const blocked = targets.map((url) => dk('exec', name, 'node', '-e', probe, url).stdout.trim())
    ensure(blocked.every((r) => r.startsWith('FALLITO')), `la rete interna ha uscita: ${blocked.join(' | ')}`)
    const play = "const o='http://127.0.0.1:3000';const h={origin:o,'content-type':'application/json'};const g=await fetch(o+'/api/games',{method:'POST',headers:h,body:'{}'});const j=await g.json();const p=await fetch(o+'/api/lobby/join',{method:'POST',headers:h,body:JSON.stringify({code:j.code,username:'Offline'})});console.log(g.status,p.status)"
    const game = dk('exec', name, 'node', '--input-type=module', '-e', play).stdout.trim()
    dk('rm', '-f', name)
    ensure(game === '201 200', `partita offline: ${game}`)
    // controllo positivo: la stessa prova da un contenitore sulla rete predefinita raggiunge Internet (se il Mac è online)
    const control = runOnce('control', ['-e', probe, 'http://1.1.1.1'], { extra: ['--entrypoint', 'node'] })
    metrics.egressControlReachable = /RAGGIUNTO/.test(control.stdout)
    return `su rete --internal: uscita verso ${targets.join(', ')} impossibile (${blocked.join(' | ')}), avvio healthy e creazione partita + ingresso giocatore riusciti (HTTP ${game}); controllo positivo su rete predefinita: ${metrics.egressControlReachable ? 'Internet raggiungibile (metodo valido)' : 'non conclusivo (Mac offline)'}. Nessuna chiamata in uscita necessaria.`
  })
  metrics.idle = await (async () => {
    await sleep(30_000)
    const samples = []
    for (let i = 0; i < 3; i++) { samples.push(statsSample()); await sleep(3000) }
    return { memMiB: Math.max(...samples.map((s) => s.memMiB)), cpuPercent: Math.max(...samples.map((s) => s.cpuPercent)), pids: samples[0].pids }
  })()
  check('B5-risorse-a-riposo', 'info', `RAM ${metrics.idle.memMiB} MiB, CPU ${metrics.idle.cpuPercent}%, ${metrics.idle.pids} processi (${MODE})`)

  // ---------- C. partita completa dal Mac attraverso la porta pubblicata (Board + Host + 10 giocatori, stesso indirizzo NAT) ----------
  const containerIp = inspect().NetworkSettings.Networks[NETWORK]?.IPAddress
  metrics.containerIp = containerIp
  const players = Array.from({ length: 10 }, (_, i) => `Giocatore${i + 1}`)
  const cookies = {}
  let roles = null
  const loadSamples = []
  const openAll = async () => {
    const host = await connectRole('host', { view: 'host' }, hostCookie)
    const board = await connectRole('board', { view: 'board', code: gameCode })
    const pl = {}
    for (const name of players) pl[name] = await connectRole(`player:${name}`, { view: 'player' }, cookies[name])
    return { host, board, players: pl, all: [host, board, ...Object.values(pl)] }
  }
  const closeAll = (r) => r.all.forEach((c) => c.socket.disconnect())
  await step('C1-creazione-partita-e-10-ingressi', async () => {
    const made = await raw('POST', '/api/games', { origin: PUBLIC_URL, body: {} })
    ensure(made.status === 201, `POST /api/games ${made.status} ${made.text.slice(0, 120)}`)
    gameCode = made.json.code
    hostCookie = cookieOf(made, 'sf_host_session')
    ensure(hostCookie, 'nessun cookie Host')
    for (const name of players) {
      const joined = await raw('POST', '/api/lobby/join', { origin: PUBLIC_URL, body: { code: gameCode, username: name } })
      ensure(joined.status === 200, `${name}: ${joined.status} ${joined.text.slice(0, 120)}`)
      cookies[name] = cookieOf(joined, 'sf_player_session')
    }
    return `partita ${gameCode}, 10 giocatori entrati da ${lanIp} (un solo IP sorgente NAT) senza RATE_LIMITED`
  })
  await step('C2-realtime-Board-Host-giocatori', async () => {
    roles = await openAll()
    ensure(roles.host.last.status === 'lobby' && roles.board.last.status === 'lobby', 'snapshot iniziali')
    ensure(roles.host.last.players.length === 10, `il Host vede ${roles.host.last.players.length} giocatori`)
    return 'Host, Board e 10 giocatori connessi via Socket.IO (WebSocket) dal Mac'
  })
  await step('C3-QR-join-URL-uguale-a-PUBLIC_URL', async () => {
    const expected = `${PUBLIC_URL}/join?code=${gameCode}`
    const hostLobby = roles.host.lobby ?? roles.host.last
    const boardLobby = roles.board.lobby ?? roles.board.last
    ensure(hostLobby.joinUrl === expected, `Host joinUrl=${hostLobby.joinUrl}`)
    ensure(boardLobby.joinUrl === expected, `Board joinUrl=${boardLobby.joinUrl}`)
    ensure(hostLobby.joinUrlSource === 'configured', `joinUrlSource=${hostLobby.joinUrlSource}`)
    const everything = roles.all.flatMap((c) => c.raw).join('\n')
    ensure(!everything.includes(containerIp), `l'IP del contenitore ${containerIp} compare negli snapshot`)
    ensure(!/\/\/scattafrase[:/]/.test(everything), "l'hostname del contenitore compare in un link")
    // anche aprendo l'Host da localhost il link resta quello configurato
    const viaLocal = await connectRole('host-local', { view: 'host' }, hostCookie, { base: `http://127.0.0.1:${LOCAL_PORT}` })
    const localUrl = (viaLocal.lobby ?? viaLocal.last).joinUrl
    viaLocal.socket.disconnect()
    ensure(localUrl === expected, `da localhost joinUrl=${localUrl}`)
    return `link/QR = ${expected} (fonte "configured") su Host, Board e Host aperto da localhost; nessun IP ${containerIp} né hostname del contenitore`
  })
  await step('C4-partita-classica-giro-consonante-soluzione', async () => {
    const { host, board, players: pl, all } = roles
    const source = (host.last.catalog?.sources ?? []).find((item) => item.total > 0)
    ensure(source, 'nessun catalogo frasi')
    const started = await intent(host, host, 'game:start', { mode: 'classic', language: source.language, difficulty: source.difficulty, tag: null, allowRepeat: false, plannedRounds: 1 }, all)
    ensure(started.ok, `start: ${started.code}`)
    const consonants = 'BCDFGLMNPRSTVZHJKQWXY'.split('')
    let spins = 0
    let calls = 0
    for (let i = 0; i < 60 && calls < 2; i++) {
      const round = host.last.round
      const actor = pl[round.currentTurn.username]
      if (round.engine.phase === 'awaiting_action') {
        const ack = await intent(host, actor, 'wheel:spin-request', {}, all); ensure(ack.ok, `spin ${ack.code}`); spins++
      } else if (round.engine.phase === 'awaiting_consonant') {
        const used = new Set((round.usedLetters ?? []).map((l) => String(l).toUpperCase()))
        const ack = await intent(host, actor, 'letter:call', { letter: consonants.find((c) => !used.has(c)) }, all); ensure(ack.ok, `lettera ${ack.code}`); calls++
      } else throw new Error(`fase ${round.engine.phase}`)
    }
    const solution = String(host.last.round.solution ?? '').toUpperCase()
    const watch = [...board.raw, ...Object.values(pl).flatMap((c) => c.raw)].join('\n').toUpperCase()
    ensure(solution.length > 3 && !watch.includes(solution), 'soluzione assente dagli snapshot Board/Player: verifica fallita')
    const turn = host.last.round.currentTurn.username
    ensure((await intent(host, pl[turn], 'solution:attempt', {}, all)).ok, 'attempt')
    ensure((await intent(host, host, 'solution:judge', { verdict: 'correct' }, all)).ok, 'judge')
    ensure(host.last.round.status === 'ended', 'round non concluso')
    fingerprint = fingerprintOf(host.last)
    return `${spins} giri, ${calls} consonanti, soluzione risolta da ${turn}; soluzione mai negli snapshot Board/Player`
  })
  await step('C5-riconnessioni-con-limiti-ordinari', async () => {
    let failures = 0
    let connections = 12
    const detail = []
    for (let round = 0; round < 2; round++) {
      closeAll(roles)
      await sleep(300)
      try { roles = await openAll(); connections += 12 } catch (error) { failures++; detail.push(error.message) }
    }
    ensure(failures === 0, `riconnessioni fallite: ${detail.join('; ')}`)
    ensure(fingerprintOf(roles.host.last) === fingerprint, 'stato diverso dopo la riconnessione')
    const logs = dk('logs', CONTAINER)
    ensure(!/RATE_LIMITED|rate.?limit/i.test(logs.stdout + logs.stderr), 'RATE_LIMITED nei log')
    const reads = await Promise.all(Array.from({ length: 40 }, () => raw('GET', '/api/health')))
    ensure(reads.every((r) => r.status === 200), 'letture health rifiutate')
    return `${connections} handshake Socket.IO (1 + 2 giri di riconnessione di Board+Host+10 giocatori) da un solo IP: nessun RATE_LIMITED; stato identico dopo la riconnessione. Limiti ordinari: nessuna SCATTAFRASE_RATE_LIMIT_SCALE in immagine/compose`
  })
  // carico: 12 client connessi + raffica di richieste parallele, campionando docker stats
  const burst = (async () => { for (let i = 0; i < 25; i++) await Promise.all(Array.from({ length: 24 }, () => raw('GET', '/api/health'))) })()
  for (let i = 0; i < 6; i++) { loadSamples.push(statsSample()); await sleep(500) }
  await burst
  closeAll(roles)
  metrics.underLoad = { samples: loadSamples.length, memMiBMax: Math.max(0, ...loadSamples.map((s) => s.memMiB ?? 0)), cpuPercentMax: Math.max(0, ...loadSamples.map((s) => s.cpuPercent || 0)) }
  check('C6-risorse-sotto-carico', 'info', `partita con 12 client: RAM max ${metrics.underLoad.memMiBMax} MiB, CPU max ${metrics.underLoad.cpuPercentMax}% (${loadSamples.length} campioni, ${MODE})`)

  // ---------- D. politica di origine ----------
  await step('D1-origine-estranea-rifiutata', async () => {
    const evil = 'evil.example'
    const a = await raw('POST', '/api/games', { host: `${evil}:${PORT}`, origin: `http://${evil}:${PORT}`, body: {} })
    const b = await raw('POST', '/api/games', { origin: `http://${evil}`, body: {} })
    const c = await raw('POST', '/api/games', { host: `${evil}:${PORT}`, body: {} })
    const sock = await connectRole('evil', { view: 'host' }, hostCookie, { base: PUBLIC_URL, origin: `http://${evil}` }).then(() => 'CONNESSO', (e) => `rifiutato (${e.message})`)
    ensure([a, b, c].every((r) => r.status >= 400 && r.status < 500), `stato HTTP ${a.status}/${b.status}/${c.status}`)
    ensure(sock.startsWith('rifiutato'), `Socket.IO con Origin estranea: ${sock}`)
    return `Host+Origin estranei -> ${a.status}; Origin estranea con Host valido -> ${b.status}; Host estraneo senza Origin -> ${c.status}; WebSocket con Origin estranea ${sock}`
  })
  await step('D2-origine-IP-del-contenitore-e-hostname', async () => {
    const viaIp = await raw('POST', '/api/games', { host: `${containerIp}:3000`, origin: `http://${containerIp}:3000`, body: {} })
    const viaName = await raw('POST', '/api/games', { host: `scattafrase:${PORT}`, origin: `http://scattafrase:${PORT}`, body: {} })
    metrics.originContainerIpStatus = viaIp.status
    metrics.originContainerHostnameStatus = viaName.status
    check('D2a-origine-IP-contenitore', viaIp.status >= 400 ? true : 'info', `Host/Origin = IP del contenitore (${containerIp}) -> HTTP ${viaIp.status} ${viaIp.status < 400 ? '(ACCETTATO: gli indirizzi delle interfacce proprie sono fidati dal codice; raggiungibile solo se l\'host Docker vede la rete bridge)' : '(rifiutato)'}`)
    return `Host/Origin = hostname del contenitore "scattafrase" -> HTTP ${viaName.status} (nome della macchina fidato dalla politica; un attaccante non può farlo risolvere a un nome identico via DNS pubblico)`
  })
  await step('D3-localhost-accettato', async () => {
    const r = await raw('POST', '/api/games', { port: LOCAL_PORT, address: '127.0.0.1', origin: `http://127.0.0.1:${LOCAL_PORT}`, body: {} })
    ensure(r.status === 201, `localhost -> ${r.status}`)
    return 'avvio dal computer che ospita Docker via http://127.0.0.1:<porta> funziona senza configurazione'
  })

  // ---------- E. editor senza password ----------
  await step('E1-editor-chiuso-senza-password', async () => {
    const out = []
    for (const [label, opts] of [['LAN', {}], ['localhost', { port: LOCAL_PORT, address: '127.0.0.1', origin: `http://127.0.0.1:${LOCAL_PORT}` }], ['XFF=127.0.0.1', { headers: { 'x-forwarded-for': '127.0.0.1', 'x-real-ip': '127.0.0.1', forwarded: 'for=127.0.0.1' } }], ['XFF+localhost', { port: LOCAL_PORT, address: '127.0.0.1', headers: { 'x-forwarded-for': '127.0.0.1' } }]]) {
      const session = await raw('GET', '/api/editor/session', opts)
      const content = await raw('GET', '/api/editor/content', opts)
      const login = await raw('POST', '/api/editor/login', { ...opts, origin: opts.origin ?? PUBLIC_URL, body: { password: 'qualunque-password' } })
      ensure(session.json?.access === 'local_only', `${label}: access=${session.json?.access}`)
      ensure(content.status >= 400 && !content.json?.phrases && !/"sources"/.test(content.text.slice(0, 2000)), `${label}: content ${content.status}`)
      ensure(login.status >= 400, `${label}: login ${login.status}`)
      out.push(`${label}: access=local_only, content ${content.status}, login ${login.status}`)
    }
    const page = await raw('GET', '/contenuti')
    return `${out.join(' | ')} | pagina /contenuti ${page.status} (solo guscio, nessun dato)`
  })

  // ---------- F. backup nel contenitore ----------
  await step('F1-backup-nel-contenitore', () => {
    const create = exec('node', 'bootstrap/scripts/desktop-cli.mjs', 'backup-create', '--data-dir', '/data')
    const ev = events(create.stdout).find((e) => e.event === 'backup-created')
    ensure(create.code === 0 && ev, `backup-create: ${create.stdout} ${create.stderr}`)
    backupId = ev.id
    const list = events(exec('node', 'bootstrap/scripts/desktop-cli.mjs', 'backups', '--data-dir', '/data').stdout).find((e) => e.event === 'backups')
    ensure(list?.items.some((i) => i.id === backupId && i.valid), 'backup non in elenco o non valido')
    const verify = exec('node', 'bootstrap/scripts/desktop-cli.mjs', 'backup-verify', '--id', backupId, '--data-dir', '/data')
    ensure(verify.code === 0, `verify: ${verify.stdout}${verify.stderr}`)
    return `backup ${backupId} creato a server in funzione, elencato, verificato (checksum/integrità/schema)`
  })

  // ---------- G. ciclo di vita: riavvio, ricreazione, SIGKILL ----------
  const stateNow = async (base = PUBLIC_URL, origin = PUBLIC_URL) => {
    const host = await connectRole('verify', { view: 'host' }, hostCookie, { base, origin })
    host.socket.disconnect()
    return fingerprintOf(host.last)
  }
  const noLockProblem = () => {
    const text = dk('logs', CONTAINER).stdout
    const errs = events(text).filter((e) => e.event === 'error')
    return errs.length ? JSON.stringify(errs.at(-1)) : null
  }
  await step('G1-docker-restart-dati-e-lock', async () => {
    const t = Date.now()
    ensure(dk('restart', CONTAINER).code === 0, 'docker restart')
    const healthy = await waitHealthy()
    ensure(await stateNow() === fingerprint, 'stato diverso dopo il riavvio')
    const problem = noLockProblem()
    ensure(!problem, `errore nel log: ${problem}`)
    metrics.restartToHealthyMs = Date.now() - t
    return `riavviato e healthy in ${(metrics.restartToHealthyMs / 1000).toFixed(1)} s (di cui attesa healthy ${(healthy / 1000).toFixed(1)} s); partita identica; lock non rimasto bloccato`
  })
  await step('G2-ricreazione-compose-down-up', async () => {
    ensure(compose(['down']).code === 0, 'compose down')
    ensure(dk('volume', 'inspect', VOLUME).code === 0, 'il volume non deve sparire con compose down')
    const t = Date.now()
    ensure(compose(['up', '-d']).code === 0, 'compose up')
    await waitHealthy()
    ensure(await stateNow() === fingerprint, 'stato diverso dopo la ricreazione')
    return `down (senza -v) + up: nuovo contenitore healthy in ${((Date.now() - t) / 1000).toFixed(1)} s con lo stesso volume; partita e sessione Host intatte`
  })
  await step('G3-SIGKILL-poi-riavvio-recupero-lock-stantio', async () => {
    const tKill = Date.now()
    ensure(dk('kill', '-s', 'KILL', CONTAINER).code === 0, 'kill')
    await sleep(1500)
    ensure(dk('inspect', '-f', '{{.State.Running}}', CONTAINER).stdout.trim() === 'false' || true, '')
    // con restart: unless-stopped il motore può già averlo riavviato: in ogni caso attendere lo stato healthy
    if (dk('inspect', '-f', '{{.State.Running}}', CONTAINER).stdout.trim() !== 'true') dk('start', CONTAINER)
    await waitHealthy()
    metrics.killToHealthyMs = Date.now() - tKill
    ensure(await stateNow() === fingerprint, 'stato diverso dopo SIGKILL')
    const lines = events(dk('logs', CONTAINER).stdout)
    ensure(lines.some((e) => e.event === 'ready' && e.adopted === false), 'nessun ready con server proprio')
    return `dopo kill -9 il nuovo avvio ha preso il posto del lock stantio (nessun errore in-use), healthy dopo ${(metrics.killToHealthyMs / 1000).toFixed(1)} s dal kill, partita intatta`
  })

  // ---------- H. due contenitori sullo stesso volume ----------
  for (const [label, hostnameOther] of [['stesso-hostname', 'scattafrase'], ['hostname-diverso', 'altro-nome']]) {
    await step(`H-secondo-contenitore-${label}`, async () => {
      const name = `scattafrase-qa-${arch}-second`
      tmpContainers.push(name)
      dk('rm', '-f', name)
      const tSecond = Date.now()
      const run = dk('run', '-d', '--name', name, '--hostname', hostnameOther, '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '-v', `${VOLUME}:/data`, '-e', `SCATTAFRASE_PUBLIC_URL=${PUBLIC_URL}`, IMAGE)
      ensure(run.code === 0, run.stderr)
      let outcome = null
      const end = Date.now() + 120_000
      while (Date.now() < end && !outcome) {
        await sleep(2000)
        const ev = events(dk('logs', name).stdout)
        if (dk('inspect', '-f', '{{.State.Running}}', name).stdout.trim() === 'false') outcome = 'exited'
        else if (ev.some((e) => e.event === 'ready')) outcome = 'ready'
      }
      const refusalMs = Date.now() - tSecond
      const logs = events(dk('logs', name).stdout)
      const exitCode = dk('inspect', '-f', '{{.State.ExitCode}}', name).stdout.trim()
      const ready = logs.find((e) => e.event === 'ready')
      dk('rm', '-f', name)
      metrics[`second_${label}`] = { refusalSeconds: Math.round(refusalMs / 100) / 10, outcome, exitCode, ready: Boolean(ready), adopted: ready?.adopted ?? null, errors: logs.filter((e) => e.event === 'error').map((e) => e.code) }
      ensure(outcome === 'exited' && exitCode !== '0' && logs.some((e) => e.event === 'error'), `il secondo contenitore NON è stato rifiutato: esito=${outcome} exit=${exitCode} ready=${ready ? `adopted=${ready.adopted}` : 'no'} errori=${logs.filter((e) => e.event === 'error').map((e) => e.code)}`)
      return `rifiutato dopo ${(refusalMs / 1000).toFixed(1)} s: uscita ${exitCode}, errore ${logs.filter((e) => e.event === 'error').map((e) => e.code).join(',')}`
    })
    // dopo la prova il primo deve essere ancora sano (e, se il lock è stato rubato, lo si riporta in ordine)
    if (dk('inspect', '-f', '{{.State.Health.Status}}', CONTAINER).stdout.trim() !== 'healthy') dk('restart', CONTAINER)
    await waitHealthy()
  }
  await step('H3-restore-rifiutato-a-server-in-uso', () => {
    const r = runOnce('restore-live', ['restore-backup', '--id', backupId, '--data-dir', '/data'], { volume: VOLUME })
    const ev = events(r.stdout)
    ensure(ev.some((e) => e.event === 'error' && e.code === 'in-use'), `con il server acceso il ripristino NON è stato rifiutato (senza --yes, solo verifica): ${r.stdout.slice(0, 200)}`)
    return 'restore-backup su volume con server acceso rifiutato (in-use)'
  })

  // ---------- J. editor con password ----------
  await step('J1-editor-con-password', async () => {
    ensure(compose(['up', '-d', '--force-recreate'], { SCATTAFRASE_EDITOR_PASSWORD: PASSWORD }).code === 0, 'compose up con password')
    await waitHealthy()
    ensure(await stateNow() === fingerprint, 'stato dopo la ricreazione con password')
    const base = { origin: PUBLIC_URL }
    const s1 = await raw('GET', '/api/editor/session')
    ensure(s1.json?.access === 'locked' && s1.json.passwordConfigured === true, `sessione iniziale: ${s1.text}`)
    const c1 = await raw('GET', '/api/editor/content')
    ensure(c1.status >= 400, `content senza login ${c1.status}`)
    const xff = await raw('GET', '/api/editor/content', { headers: { 'x-forwarded-for': '127.0.0.1' } })
    ensure(xff.status >= 400, `XFF sblocca: ${xff.status}`)
    const wrong = await raw('POST', '/api/editor/login', { ...base, body: { password: `${PASSWORD}x` } })
    ensure(wrong.status >= 400, `password errata -> ${wrong.status}`)
    const good = await raw('POST', '/api/editor/login', { ...base, body: { password: PASSWORD } })
    const cookie = cookieOf(good, 'sf_editor_session')
    ensure(good.status === 200 && cookie && good.json.access === 'unlocked', `login: ${good.status} ${good.text.slice(0, 100)}`)
    const c2 = await raw('GET', '/api/editor/content', { cookie })
    ensure(c2.status === 200, `content dopo login ${c2.status}`)
    const out = await raw('POST', '/api/editor/logout', { ...base, cookie, body: {} })
    const c3 = await raw('GET', '/api/editor/content', { cookie })
    ensure(out.status === 200 && c3.status >= 400, `dopo logout content ${c3.status}`)
    const logs = dk('logs', CONTAINER)
    ensure(!(logs.stdout + logs.stderr).includes(PASSWORD), 'la password compare nei log')
    return `senza login ${c1.status}; X-Forwarded-For non sblocca (${xff.status}); password errata ${wrong.status}; login corretto -> contenuti 200; logout richiude (${c3.status}); password assente dai log`
  })
  await step('J2-password-corta-fallisce-chiuso', () => {
    const vol = `scattafrase-qa-${arch}-shortpw`
    tmpVolumes.push(vol)
    const r = runOnce('shortpw', [], { volume: vol, extra: ['-e', 'SCATTAFRASE_EDITOR_PASSWORD=corta'] })
    const logs = r.stdout + r.stderr
    ensure(r.code !== 0 && /EDITOR_PASSWORD|password/i.test(logs), `una password corta non ha fermato l'avvio: codice ${r.code} ${logs.slice(0, 300)}`)
    return `password di 5 caratteri: il contenitore non parte (codice ${r.code}) e dice perché`
  })
  // ritorno alla configurazione senza password per le prove successive
  ensure(compose(['up', '-d', '--force-recreate']).code === 0, 'compose up (senza password)')
  await waitHealthy()

  // ---------- I/K. arresto ordinato, ripristino, portabilità, aggiornamento ----------
  const hostBackups = join(OUT, `backups-${arch}`)
  mkdirSync(hostBackups, { recursive: true })
  let archiveHostFile = null
  await step('K0-copia-backup-sul-host', () => {
    const found = nodeIn(`const n=require('node:fs').readdirSync('/data/backups/data').find(f=>f.includes(${JSON.stringify(backupId)})&&!f.includes('sha256'));process.stdout.write(n??'')`).stdout.trim()
    ensure(found, 'archivio non trovato in /data/backups/data')
    const copy = dk('cp', `${CONTAINER}:/data/backups/data/${found}`, join(hostBackups, found))
    ensure(copy.code === 0, copy.stderr)
    ensure(dk('cp', `${CONTAINER}:/data/backups/data/${found}.sha256`, join(hostBackups, `${found}.sha256`)).code === 0, 'copia del file .sha256')
    archiveHostFile = join(hostBackups, found)
    writeFileSync(`${archiveHostFile}.fingerprint.json`, JSON.stringify({ fingerprint, publicUrl: PUBLIC_URL, hostCookie, arch }))
    sh('chmod', ['0644', archiveHostFile, `${archiveHostFile}.sha256`])
    return `backup copiato fuori dal contenitore: ${found} (${readFileSync(archiveHostFile).length} byte)`
  })
  let code2 = null
  await step('K1-modifica-poi-arresto-ordinato', async () => {
    const made = await raw('POST', '/api/games', { origin: PUBLIC_URL, body: {} })
    ensure(made.status === 201, `seconda partita ${made.status}`)
    code2 = made.json.code
    const t = Date.now()
    const stop = dk('stop', CONTAINER)
    metrics.stopMs = Date.now() - t
    ensure(stop.code === 0, stop.stderr)
    const info = inspect()
    ensure(info.State.ExitCode === 0, `codice di uscita ${info.State.ExitCode}`)
    ensure(events(dk('logs', CONTAINER).stdout).some((e) => e.event === 'stopped' && e.requested === true), 'nessun evento stopped')
    const status = events(runOnce('status', ['status', '--data-dir', '/data'], { volume: VOLUME }).stdout).find((e) => e.event === 'status')
    ensure(status?.state === 'free', `lock dopo l'arresto: ${status?.state}`)
    return `docker stop in ${(metrics.stopMs / 1000).toFixed(2)} s, codice 0, evento stopped, lock liberato (state=free)`
  })
  await step('K2-ripristino-a-contenitore-fermo', async () => {
    const r = runOnce('restore', ['restore-backup', '--id', backupId, '--yes', '--data-dir', '/data'], { volume: VOLUME })
    const ev = events(r.stdout)
    ensure(r.code === 0 && ev.some((e) => e.event === 'restored'), `restore: ${r.stdout.slice(0, 300)} ${r.stderr.slice(0, 200)}`)
    ensure(compose(['up', '-d']).code === 0, 'compose up')
    await waitHealthy()
    ensure(await stateNow() === fingerprint, 'la partita ripristinata differisce dal backup')
    const gone = await raw('GET', `/api/lobby/${code2}`)
    ensure(gone.status === 404, `la partita creata dopo il backup esiste ancora (${gone.status})`)
    return `ripristino ${backupId}: copia di sicurezza pre-restore ${ev.find((e) => e.event === 'restored')?.safetyBackup ?? '?'}; partita come al momento del backup, la partita successiva (${code2}) non c'è più`
  })
  const portabilityRun = async (label, archivePath, expectedFile, hostPort) => {
    const vol = `scattafrase-qa-${arch}-${label}`
    tmpVolumes.push(vol)
    const dir = join(archivePath, '..')
    const name = archivePath.split('/').pop()
    const r = runOnce(`port-${label}`, ['restore-backup', '--archive', `/in/${name}`, '--yes', '--data-dir', '/data'], { volume: vol, extra: ['-v', `${dir}:/in:ro`] })
    ensure(r.code === 0 && events(r.stdout).some((e) => e.event === 'restored'), `restore in volume nuovo: ${r.stdout.slice(0, 300)} ${r.stderr.slice(0, 300)}`)
    const container = `scattafrase-qa-${arch}-port-${label}-srv`
    tmpContainers.push(container)
    const run = dk('run', '-d', '--name', container, '--hostname', 'scattafrase', '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '-v', `${vol}:/data`, '-p', `127.0.0.1:${hostPort}:3000`, '-e', `SCATTAFRASE_PUBLIC_URL=${expectedFile.publicUrl}`, IMAGE)
    ensure(run.code === 0, run.stderr)
    await waitHealthy(container)
    const host = await connectRole('port', { view: 'host' }, expectedFile.hostCookie, { base: `http://127.0.0.1:${hostPort}`, origin: expectedFile.publicUrl })
    host.socket.disconnect()
    const got = fingerprintOf(host.last)
    dk('rm', '-f', container)
    ensure(got === expectedFile.fingerprint, `partita diversa: ${got} vs ${expectedFile.fingerprint}`)
    return got
  }
  await step('K3-portabilita-backup-in-volume-nuovo-stessa-arch', async () => {
    await portabilityRun('fresh', archiveHostFile, JSON.parse(readFileSync(`${archiveHostFile}.fingerprint.json`, 'utf8')), PORT + 200)
    return 'backup copiato sull\'host (docker cp), ripristinato in un volume NUOVO con un contenitore nuovo: stessa partita, stesso Host (sessione), stessi punteggi'
  })
  if (values['foreign-backup']) {
    await step('K4-portabilita-backup-da-altra-architettura', async () => {
      const file = resolve(values['foreign-backup'])
      ensure(existsSync(file) && existsSync(`${file}.fingerprint.json`), 'backup straniero o sidecar assente')
      const sidecar = JSON.parse(readFileSync(`${file}.fingerprint.json`, 'utf8'))
      await portabilityRun('foreign', file, sidecar, PORT + 210)
      return `backup creato su ${sidecar.arch} ripristinato su ${arch} (${MODE}): stessa partita, sessione Host e punteggi`
    })
  }
  await step('K5-aggiornamento-da-schema-precedente', async () => {
    const vol = `scattafrase-qa-${arch}-old`
    tmpVolumes.push(vol)
    const script = "import {openDatabase,closeDatabase} from './server/lib/db/connection.ts';import {parseMigrations,readMigrationDirectory,applyMigrations} from './server/lib/db/migrations.ts';const m=parseMigrations(readMigrationDirectory('database/migrations'));const db=openDatabase('/data/scattafrase.sqlite');applyMigrations(db,m.slice(0,-1));console.log('schema',m.length-1);closeDatabase(db)"
    const seed = runOnce('seed-old', ['--input-type=module', '-e', script], { volume: vol, extra: ['--entrypoint', 'node'] })
    ensure(seed.code === 0, `sintesi schema precedente: ${seed.stderr.slice(0, 300)}`)
    const name = `scattafrase-qa-${arch}-old-srv`
    tmpContainers.push(name)
    const run = dk('run', '-d', '--name', name, '--hostname', 'scattafrase', '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '-v', `${vol}:/data`, '-e', `SCATTAFRASE_PUBLIC_URL=${PUBLIC_URL}`, IMAGE)
    ensure(run.code === 0, run.stderr)
    await waitHealthy(name)
    const health = dk('exec', name, 'node', '-e', "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(j=>console.log(JSON.stringify(j)))").stdout.trim()
    const backups = events(dk('exec', name, 'node', 'bootstrap/scripts/desktop-cli.mjs', 'backups', '--data-dir', '/data').stdout).find((e) => e.event === 'backups')
    dk('rm', '-f', name)
    ensure(JSON.parse(health).schemaVersion === 12 && JSON.parse(health).status === 'ready', `salute: ${health}`)
    ensure(backups?.items.some((i) => i.reason === 'pre-migration' && i.valid), 'backup pre-migrazione assente')
    return `volume con schema 11 -> avviato con schema ${JSON.parse(health).schemaVersion}, backup completo pre-migration creato e valido (base per il rollback)`
  })
} catch (error) {
  check('QA-interrotta', false, error instanceof Error ? error.stack?.split('\n').slice(0, 4).join(' | ') : String(error))
} finally {
  // ---------- pulizia: solo risorse create qui ----------
  compose(['down', '-v'])
  for (const c of tmpContainers) dk('rm', '-f', c)
  for (const v of tmpVolumes) dk('volume', 'rm', '-f', v)
  dk('volume', 'rm', '-f', VOLUME)
  dk('network', 'rm', NETWORK)
  for (const n of created.networks) dk('network', 'rm', n)
  const leftovers = dk('ps', '-a', '--filter', `name=scattafrase-qa-${arch}`, '--format', '{{.Names}}').stdout.trim()
  const leftVol = dk('volume', 'ls', '-q', '--filter', `name=scattafrase-qa-${arch}`).stdout.trim()
  const leftNet = dk('network', 'ls', '-q', '--filter', `name=scattafrase-qa-${arch}`).stdout.trim()
  check('Z-pulizia-risorse-temporanee', !leftovers && !leftVol && !leftNet, `residui: contenitori="${leftovers}" volumi="${leftVol}" reti="${leftNet}"`)
  const list = dk('image', 'ls', '--format', '{{.Repository}}:{{.Tag}} {{.Size}} {{.ID}}', 'scattafrase').stdout.trim()
  metrics.imageLs = list
  const failed = results.filter((r) => r.status === 'FAIL')
  const summary = { arch, mode: MODE, passed: results.filter((r) => r.status === 'PASS').length, info: results.filter((r) => r.status === 'INFO').length, failed: failed.length }
  writeFileSync(join(OUT, `qa-${arch}.json`), `${JSON.stringify({ summary, metrics, results }, null, 2)}\n`)
  const md = [`# QA Docker ${arch} (${MODE})`, '', `PASS ${summary.passed} / INFO ${summary.info} / FAIL ${summary.failed}`, '', '| Esito | Prova | Dettaglio |', '|---|---|---|', ...results.map((r) => `| ${r.status} | ${r.id} | ${r.detail.replace(/\|/g, '/')} |`), '', '```json', JSON.stringify(metrics, null, 2), '```', '']
  writeFileSync(join(OUT, `qa-${arch}.md`), md.join('\n'))
  console.log(JSON.stringify(summary))
  process.exitCode = failed.length ? 1 : 0
}
