/**
 * Live socket counts behind presence. A Player (or Host) may have several
 * tabs/sockets: it is online while at least one is connected. Persisted
 * `players.connected` mirrors the transitions; Host presence is memory-only.
 */
export type PresenceTracker = {
  /** True when the player went from offline to online. */
  playerConnected(playerId: string): boolean
  /** True when the player's last socket closed. */
  playerDisconnected(playerId: string): boolean
  hostConnected(gameId: string): void
  hostDisconnected(gameId: string): void
  isHostConnected(gameId: string): boolean
}

export function createPresenceTracker(): PresenceTracker {
  const players = new Map<string, number>()
  const hosts = new Map<string, number>()

  const increment = (map: Map<string, number>, key: string): number => {
    const next = (map.get(key) ?? 0) + 1
    map.set(key, next)
    return next
  }
  const decrement = (map: Map<string, number>, key: string): number => {
    const next = Math.max(0, (map.get(key) ?? 0) - 1)
    if (next === 0) map.delete(key)
    else map.set(key, next)
    return next
  }

  return {
    playerConnected: (playerId) => increment(players, playerId) === 1,
    playerDisconnected: (playerId) => players.has(playerId) && decrement(players, playerId) === 0,
    hostConnected: (gameId) => void increment(hosts, gameId),
    hostDisconnected: (gameId) => void decrement(hosts, gameId),
    isHostConnected: (gameId) => (hosts.get(gameId) ?? 0) > 0
  }
}
