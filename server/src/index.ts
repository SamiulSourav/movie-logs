import { serve } from '@hono/node-server'
import { app } from './app'
import { config } from './config'
import { MODEL } from './suggest/claude'

// Bound to loopback: for local development, behind the Vite proxy.
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.PORT }, (info) => {
  console.log(`API listening on http://127.0.0.1:${info.port}/api`)
  console.log(
    config.SUGGESTIONS === 'claude'
      ? `Suggestions: Claude (${MODEL}), billed per request to your Anthropic account`
      : 'Suggestions: TMDB (free). Set SUGGESTIONS=claude in .env to use Claude instead.',
  )
})
