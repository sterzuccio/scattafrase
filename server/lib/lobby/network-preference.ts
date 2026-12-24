import { readFileSync } from 'node:fs'
import { networkInterfaces as osNetworkInterfaces } from 'node:os'
import { readInterfaces, type NetworkInterfaces } from './public-url.ts'

/**
 * Optional choice of the network interface that join links and QR codes advertise (desktop application).
 * `SCATTAFRASE_NETWORK_PREFERENCE_FILE` points at a small JSON file `{ "interface": "<name>" | "auto" }` that the
 * desktop supervisor rewrites when the user picks a network; it is read on every request, so a change needs no restart.
 * Anything unusable (missing file, bad JSON, unknown or vanished interface) means automatic selection.
 * Only the addresses shown to players change: the server keeps listening on every interface.
 */
export function applyNetworkPreference(interfaces: NetworkInterfaces, preferred: unknown): NetworkInterfaces {
  if (typeof preferred !== 'string' || preferred === '' || preferred === 'auto' || !Object.hasOwn(interfaces, preferred)) return interfaces
  const chosen = interfaces[preferred] ?? []
  if (!chosen.some(({ family, internal }) => family === 'IPv4' && !internal)) return interfaces
  const kept: NetworkInterfaces = {}
  for (const [name, entries] of Object.entries(interfaces)) {
    if (name === preferred || (entries ?? []).every(({ internal }) => internal)) kept[name] = entries
  }
  return kept
}

export function networkPreferenceReader(file: string | undefined, read: () => NetworkInterfaces = () => readInterfaces(osNetworkInterfaces)): () => NetworkInterfaces {
  return () => {
    const interfaces = read()
    if (!file) return interfaces
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { interface?: unknown }
      return applyNetworkPreference(interfaces, parsed.interface)
    } catch {
      return interfaces
    }
  }
}
