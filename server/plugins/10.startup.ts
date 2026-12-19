import { basename, dirname, resolve } from 'node:path'
import migrations from '#scattafrase/migrations'
import { getServerLogger, markStartupFailed, resetServerContext, setServerRuntime } from '../lib/context.ts'
import { isReleaseInstall } from '../lib/ops/operator.ts'
import { StartupError, startServerRuntime } from '../lib/startup.ts'

/**
 * Application folder: a release build started as `node <app>/.output/server/index.mjs`
 * is recognised from its own location, whatever the working directory,
 * so its release checks and bundled examples always apply. Otherwise the working directory.
 */
function applicationDir(): string {
  const entry = process.argv[1]
  if (entry && basename(entry) === 'index.mjs' && basename(dirname(entry)) === 'server' && basename(dirname(dirname(entry))) === '.output') {
    const root = resolve(dirname(entry), '..', '..')
    if (isReleaseInstall(root)) return root
  }
  return process.cwd()
}

/**
 * Startup readiness: config -> data directory -> SQLite -> migrations.
 * Production fails fast (exit code 1) with a clear, secret-free message;
 * development keeps the dev server alive and reports the failure on /api/health.
 */
export default defineNitroPlugin((nitroApp) => {
  const mode = import.meta.dev ? 'development' : 'production'
  try {
    const runtime = startServerRuntime({ env: process.env, mode, cwd: applicationDir(), migrations, appVersion: String(useRuntimeConfig().public.appVersion ?? 'unknown') })
    setServerRuntime(runtime)
    nitroApp.hooks.hook('close', () => resetServerContext())
  } catch (error) {
    const stage = error instanceof StartupError ? error.stage : 'config'
    markStartupFailed(stage)
    getServerLogger()
      .child('startup')
      .error(`startup failed at stage "${stage}": ${error instanceof Error ? error.message : String(error)}`)
    if (mode === 'production') process.exit(1)
  }
})
