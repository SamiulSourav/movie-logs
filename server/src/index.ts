// Local development on Node: settings from server/.env, data in a SQLite file. (Cloudflare uses src/worker.ts.)
import { serve } from '@hono/node-server'
import { app } from './app'
import { config, loadConfig } from './config'
import { setDriver } from './db'
import { sqliteDriver } from './db/sqlite'
import { MODEL } from './suggest/claude'

try {
  process.loadEnvFile() // server/.env (npm scripts run with server/ as the working directory)
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
}

const problems = loadConfig(process.env)
if (problems.length) {
  for (const problem of problems) console.error(`Config error: ${problem}`)
  console.error('Set these in server/.env (copy .env.example to start).')
  process.exit(1)
}

setDriver(sqliteDriver(config.DATABASE_PATH))

// Bound to loopback: for local development, behind the Vite proxy.
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.PORT }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}/api`)
  console.log(
    config.SUGGESTIONS === 'claude'
      ? `Suggestions: Claude (${MODEL}), billed per request to your Anthropic account`
      : 'Suggestions: TMDB (free). Set SUGGESTIONS=claude in .env to use Claude instead.',
  )
})
