import { isLoopbackHostname, type NetworkInterfaces } from './public-url.ts'

/**
 * Origin validation for Socket.IO handshakes and state-changing HTTP calls.
 *
 * Needed because the Nitro WebSocket path bypasses engine.io's handshake
 * `verify()`. An Origin is accepted when:
 * - it equals the configured SCATTAFRASE_PUBLIC_URL origin; or
 * - it is same-origin with the request (`Origin` host:port == `Host` header)
 *   AND its hostname is trusted: loopback, an address of a local interface
 *   (LAN IP) or this machine's hostname (`name`, `name.local`).
 * The trusted-hostname rule blocks DNS rebinding (an attacker domain resolving
 * to the LAN IP is same-origin but not a trusted name). No wildcard is used.
 *
 * A request without Origin (same-origin GET such as the first polling
 * request, or a non-browser client) is accepted only when its Host header
 * names a trusted hostname or the public URL host: browsers always send
 * Origin cross-origin, so this closes the rebinding path through same-origin
 * GETs. `Origin: null` (sandboxed or opaque contexts) is rejected.
 */

export type OriginPolicy = {
  isAllowed(origin: string | undefined, requestHost: string | undefined): boolean
}

export function createOriginPolicy(options: {
  publicOrigin?: string | undefined
  interfaces: () => NetworkInterfaces
  hostname: () => string
}): OriginPolicy {
  const trustedHostname = (hostname: string): boolean => {
    const host = hostname.toLowerCase()
    if (isLoopbackHostname(host)) return true
    const bare = host.replace(/^\[|\]$/g, '')
    for (const entries of Object.values(options.interfaces())) {
      for (const entry of entries ?? []) {
        if (entry.address.toLowerCase() === bare) return true
      }
    }
    const machine = options.hostname().toLowerCase()
    const short = machine.replace(/\.local$/, '')
    return host === machine || host === short || host === `${short}.local`
  }

  const publicHost = options.publicOrigin ? new URL(options.publicOrigin).host : undefined

  return {
    isAllowed(origin, requestHost) {
      if (origin === undefined || origin === '') {
        if (!requestHost) return false
        let request: URL
        try {
          request = new URL(`http://${requestHost}`)
        } catch {
          return false
        }
        return request.host === publicHost || trustedHostname(request.hostname)
      }
      let url: URL
      try {
        url = new URL(origin)
      } catch {
        return false
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
      if (options.publicOrigin && url.origin === options.publicOrigin) return true
      if (!requestHost) return false
      let request: URL
      try {
        request = new URL(`${url.protocol}//${requestHost}`)
      } catch {
        return false
      }
      return request.host === url.host && trustedHostname(url.hostname)
    }
  }
}
