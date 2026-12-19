import type { NetworkInterfaceInfo } from 'node:os'

/**
 * Public join URL resolution.
 *
 * Priority:
 * 1. SCATTAFRASE_PUBLIC_URL when configured (validated at startup);
 * 2. the viewer's request host when it is not loopback (already reachable);
 * 3. the first non-internal LAN IPv4 of this machine, chosen deterministically
 *    (192.168/16, then 10/8, then 172.16/12, then other addresses; numeric order
 *    inside each group), with the request port;
 * 4. the loopback request host as a last resort (`source: 'loopback'`), which
 *    the Host UI flags because phones cannot reach it.
 *
 * Pure: interfaces are injected. The QR encodes only `<base>/join?code=<CODE>`.
 */

export type NetworkInterfaces = Record<string, NetworkInterfaceInfo[] | undefined>

export type PublicUrlSource = 'configured' | 'request' | 'lan' | 'loopback'

export type ResolvedPublicUrl = { baseUrl: string; source: PublicUrlSource }

export class PublicUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicUrlError'
  }
}

/** Validates SCATTAFRASE_PUBLIC_URL and returns its origin (no trailing slash). */
export function parsePublicBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new PublicUrlError('must be an absolute http(s) URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new PublicUrlError('must use http: or https:')
  if (url.username !== '' || url.password !== '') throw new PublicUrlError('must not contain credentials')
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw new PublicUrlError('must be a base URL without path, query or fragment')
  }
  return url.origin
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

function ipv4Rank(address: string): number {
  if (address.startsWith('192.168.')) return 0
  if (address.startsWith('10.')) return 1
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2
  return 3
}

function ipv4Number(address: string): number {
  return address.split('.').reduce((total, part) => total * 256 + Number(part), 0)
}

/** Non-internal, non link-local IPv4 addresses in deterministic preference order. */
export function lanIPv4Candidates(interfaces: NetworkInterfaces): string[] {
  const addresses = new Set<string>()
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      if (entry.address.startsWith('169.254.') || isLoopbackHostname(entry.address)) continue
      addresses.add(entry.address)
    }
  }
  return [...addresses].sort((a, b) => ipv4Rank(a) - ipv4Rank(b) || ipv4Number(a) - ipv4Number(b))
}

/** Parses a Host header (`name[:port]`) for the given protocol; null when malformed. */
export function parseHostHeader(host: string | undefined, protocol: 'http' | 'https'): URL | null {
  if (!host || host.length > 255 || /[\s/?#@\\]/.test(host)) return null
  try {
    const url = new URL(`${protocol}://${host}`)
    return url.host === '' ? null : url
  } catch {
    return null
  }
}

export function resolvePublicBaseUrl(input: {
  configured?: string | undefined
  requestHost?: string | undefined
  protocol: 'http' | 'https'
  interfaces: NetworkInterfaces
}): ResolvedPublicUrl {
  if (input.configured) return { baseUrl: input.configured, source: 'configured' }

  const request = parseHostHeader(input.requestHost, input.protocol)
  if (request && !isLoopbackHostname(request.hostname)) return { baseUrl: request.origin, source: 'request' }

  const lan = lanIPv4Candidates(input.interfaces)[0]
  if (lan) {
    const port = request?.port ? `:${request.port}` : ''
    return { baseUrl: `${input.protocol}://${lan}${port}`, source: 'lan' }
  }
  return { baseUrl: request?.origin ?? `${input.protocol}://localhost`, source: 'loopback' }
}

export function joinUrl(baseUrl: string, code: string): string {
  return `${baseUrl}/join?code=${encodeURIComponent(code)}`
}

export function boardUrl(baseUrl: string, code: string): string {
  return `${baseUrl}/board?code=${encodeURIComponent(code)}`
}

/** In restricted environments libuv may not enumerate interfaces.
 * Never infer a local interface from a request header or peer address. */
export function readInterfaces(read: () => NetworkInterfaces): NetworkInterfaces {
  try {
    return read()
  } catch (error) {
    if (error instanceof Error && 'syscall' in error && error.syscall === 'uv_interface_addresses') return {}
    throw error
  }
}
