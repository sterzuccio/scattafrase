// Healthcheck del contenitore: pronto solo quando /api/health risponde 200 con status "ready" e ok true
// (database aperto e migrazioni applicate). Nessun curl nell'immagine: usa fetch di Node.js.
// Esce 0 se pronto, 1 altrimenti.
const port = Number(process.env.SCATTAFRASE_HEALTH_PORT ?? 3000)
try {
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(4_000) })
  const body = await response.json()
  if (response.status === 200 && body?.ok === true && body?.status === 'ready' && body?.service === 'scattafrase') process.exit(0)
  console.error(`non pronto: HTTP ${response.status} status=${body?.status}`)
} catch (error) {
  console.error(`health: ${error instanceof Error ? error.message : String(error)}`)
}
process.exit(1)
