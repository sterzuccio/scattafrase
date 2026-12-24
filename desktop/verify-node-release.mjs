// Verifies the OpenPGP signature of a Node.js release's SHASUMS256.txt without gpg, then the archive digest.
//
//   node desktop/verify-node-release.mjs --version 24.21.0 --archive <node-v24.21.0-darwin-arm64.tar.gz> [--json <file>]
//
// Trust anchor: the release-key fingerprints listed in README.md of the nodejs/node tag of that version (fetched over
// HTTPS); the matching public keys come from keys.openpgp.org by fingerprint. Supported: v4 RSA and EdDSA (Ed25519) signatures. NOT evaluated (documented limit): key expiry/revocation and subkey binding signatures.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { version: { type: 'string' }, archive: { type: 'string' }, json: { type: 'string' } } })
if (!values.version || !values.archive) throw new Error('--version and --archive are required')
const get = async (url) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

function dearmor(text) {
  const body = text.split(/\r?\n/).filter((line) => line && !line.startsWith('-----') && !line.includes(': ') && !line.startsWith('='))
  return Buffer.from(body.join(''), 'base64')
}

function* packets(buffer) {
  let i = 0
  while (i < buffer.length) {
    const first = buffer[i++]
    let tag, length
    if (first & 0x40) {
      tag = first & 0x3f
      const b = buffer[i++]
      if (b < 192) length = b
      else if (b < 224) length = ((b - 192) << 8) + buffer[i++] + 192
      else if (b === 255) { length = buffer.readUInt32BE(i); i += 4 } else throw new Error('partial lengths are not supported')
    } else {
      tag = (first >> 2) & 0x0f
      const lenType = first & 3
      if (lenType === 0) length = buffer[i++]
      else if (lenType === 1) { length = buffer.readUInt16BE(i); i += 2 } else if (lenType === 2) { length = buffer.readUInt32BE(i); i += 4 } else length = buffer.length - i
    }
    yield { tag, body: buffer.subarray(i, i + length) }
    i += length
  }
}

const mpi = (buffer, offset) => {
  const bits = buffer.readUInt16BE(offset)
  const bytes = Math.ceil(bits / 8)
  return { value: buffer.subarray(offset + 2, offset + 2 + bytes), next: offset + 2 + bytes }
}

function parseKey(body) {
  if (body[0] !== 4) return null
  const algorithm = body[5]
  const fingerprint = createHash('sha1').update(Buffer.concat([Buffer.from([0x99, body.length >> 8, body.length & 255]), body])).digest('hex').toUpperCase()
  const key = { fingerprint, keyId: fingerprint.slice(-16), algorithm, created: new Date(body.readUInt32BE(1) * 1000).toISOString() }
  if (algorithm === 22) {
    const oidLength = body[6]
    const point = mpi(body, 7 + oidLength).value
    if (point[0] === 0x40 && point.length === 33) key.ed25519 = point.subarray(1)
  }
  if (algorithm === 1 || algorithm === 3) {
    const n = mpi(body, 6)
    const e = mpi(body, n.next)
    key.rsa = { n: n.value, e: e.value }
  }
  return key
}

function parseSignature(body) {
  if (body[0] !== 4) throw new Error(`unsupported signature version ${body[0]}`)
  const hashedLength = body.readUInt16BE(4)
  const hashed = body.subarray(6, 6 + hashedLength)
  const unhashedLength = body.readUInt16BE(6 + hashedLength)
  const unhashed = body.subarray(8 + hashedLength, 8 + hashedLength + unhashedLength)
  const info = { type: body[1], publicAlgorithm: body[2], hashAlgorithm: body[3], header: body.subarray(0, 6 + hashedLength), issuerKeyIds: [], issuerFingerprints: [] }
  for (const area of [hashed, unhashed]) {
    for (let i = 0; i < area.length; ) {
      let length = area[i++]
      if (length >= 192 && length < 255) length = ((length - 192) << 8) + area[i++] + 192
      else if (length === 255) { length = area.readUInt32BE(i); i += 4 }
      const type = area[i] & 0x7f
      const data = area.subarray(i + 1, i + length)
      if (type === 16) info.issuerKeyIds.push(data.toString('hex').toUpperCase())
      if (type === 33) info.issuerFingerprints.push(data.subarray(1).toString('hex').toUpperCase())
      if (type === 2) info.created = new Date(data.readUInt32BE(0) * 1000).toISOString()
      i += length
    }
  }
  const rest = body.subarray(8 + hashedLength + unhashedLength)
  info.hashPrefix = rest.subarray(0, 2)
  if (info.publicAlgorithm === 22) {
    const r = mpi(rest, 2)
    const second = mpi(rest, r.next)
    const pad = (value) => Buffer.concat([Buffer.alloc(32 - value.length), value])
    info.signature = Buffer.concat([pad(r.value), pad(second.value)])
  } else info.signature = mpi(rest, 2).value
  info.hashedTrailerLength = 6 + hashedLength
  return info
}

const tag = `v${values.version}`
const out = { version: values.version, checks: [] }
const note = (name, ok, detail) => { out.checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`) }

const sums = await get(`https://nodejs.org/dist/${tag}/SHASUMS256.txt`)
const sig = await get(`https://nodejs.org/dist/${tag}/SHASUMS256.txt.sig`)
const readme = (await get(`https://raw.githubusercontent.com/nodejs/node/${tag}/README.md`)).toString()
const fromReadme = new Map([...readme.matchAll(/--recv-keys\s+([0-9A-F]{40})\s*#\s*(.+)/g)].map((match) => [match[1], match[2].trim()]))
// Two independent anchors must agree: the README of the Node.js tag (fetched now) and the fingerprints pinned in this repository.
const pinned = new Set(JSON.parse(readFileSync(new URL('./runtime-pins.json', import.meta.url), 'utf8')).node.releaseKeyFingerprints ?? [])
const trusted = new Map([...fromReadme].filter(([fingerprint]) => pinned.has(fingerprint)))
note('trust anchor', trusted.size >= 5, `${fromReadme.size} fingerprints in the README of nodejs/node ${tag}, ${pinned.size} pinned in the repository, ${trusted.size} in both`)

const signature = parseSignature([...packets(sig)].find((packet) => packet.tag === 2).body)
const wanted = new Set([...signature.issuerFingerprints, ...signature.issuerKeyIds])
note('signature packet', signature.type === 0 && signature.hashAlgorithm === 8 && [1, 22].includes(signature.publicAlgorithm), `type ${signature.type}, ${signature.publicAlgorithm === 22 ? 'EdDSA (Ed25519)' : 'RSA'}, SHA-256, made ${signature.created}, issuer ${[...wanted].join(' ')}`)

let signer = null
for (const [fingerprint, name] of trusted) {
  const armored = await get(`https://keys.openpgp.org/vks/v1/by-fingerprint/${fingerprint}`).catch(() => null)
  if (!armored) continue
  const keys = [...packets(dearmor(armored.toString()))].filter((packet) => packet.tag === 6 || packet.tag === 14).map((packet) => parseKey(packet.body)).filter(Boolean)
  if (keys[0]?.fingerprint !== fingerprint) continue
  // Only the PRIMARY key of a trusted fingerprint may sign: a subkey served by the keyserver would need a binding
  // signature from the primary, which is not evaluated here, so subkeys are never accepted.
  const match = keys[0] && (wanted.has(keys[0].fingerprint) || wanted.has(keys[0].keyId)) ? keys[0] : null
  const algorithmMatches = match && ((signature.publicAlgorithm === 22 && match.ed25519) || (signature.publicAlgorithm === 1 && match.rsa && match.rsa.n.length >= 256))
  if (algorithmMatches) { signer = { ...match, owner: name, primary: fingerprint }; break }
}
note('signing key', Boolean(signer), signer ? `${signer.owner}, primary key ${signer.primary} (created ${signer.created})` : 'no pinned, README-listed primary key matches the issuer of the signature')

if (signer) {
  const trailer = Buffer.concat([signature.header, Buffer.from([0x04, 0xff]), Buffer.alloc(4)])
  trailer.writeUInt32BE(signature.hashedTrailerLength, trailer.length - 4)
  const message = Buffer.concat([sums, trailer])
  const digest = createHash('sha256').update(message).digest()
  note('hash prefix', digest.subarray(0, 2).equals(signature.hashPrefix), 'left 16 bits of the digest match the signature')
  if (signer.ed25519) {
    // OpenPGP EdDSA signs the 32-byte digest of the hashed data.
    const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: signer.ed25519.toString('base64url') }, format: 'jwk' })
    note('EdDSA signature of SHASUMS256.txt', verify(null, digest, publicKey, signature.signature), 'Ed25519 verification of the SHA-256 digest')
  } else {
    const publicKey = createPublicKey({ key: { kty: 'RSA', n: signer.rsa.n.toString('base64url'), e: signer.rsa.e.toString('base64url') }, format: 'jwk' })
    note('RSA signature of SHASUMS256.txt', verify('sha256', message, publicKey, signature.signature), 'PKCS#1 v1.5 verification')
  }
}

const archive = readFileSync(values.archive)
const actual = createHash('sha256').update(archive).digest('hex')
const listed = new Map(sums.toString().split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/).reverse()))
note('archive digest', listed.get(basename(values.archive)) === actual, `${basename(values.archive)} ${actual}`)
out.ok = out.checks.every((check) => check.ok)
out.signer = signer ? { owner: signer.owner, primary: signer.primary, key: signer.fingerprint } : null
out.limits = 'primary-key signatures only (subkeys are refused); key expiry and revocation not evaluated; the key material is fetched from keys.openpgp.org by a fingerprint that is both pinned in the repository and listed in the README of the Node.js tag'
if (values.json) writeFileSync(values.json, `${JSON.stringify(out, null, 2)}\n`)
process.exit(out.ok ? 0 : 1)
