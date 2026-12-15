// Cloudflare Worker entry. The frontend (web/dist) is served by Workers static assets; only /api/* reaches
// this code (see wrangler.jsonc). Settings come from vars and secrets, data from the D1 binding.
import { app } from './app'
import { loadConfig } from './config'
import { setDriver } from './db'
import { d1Driver, type D1Database } from './db/d1'

interface Env {
  DB: D1Database
  [setting: string]: unknown
}

let problems: string[] | null = null // checked once per Worker instance

export default {
  fetch(request: Request, env: Env, ctx: unknown) {
    if (problems === null) {
      problems = loadConfig(env)
      if (!problems.length) setDriver(d1Driver(env.DB))
    }
    if (problems.length) {
      console.error('Config error:', problems.join(' '))
      return Response.json({ message: 'The server isn’t configured yet. Check its secrets in Cloudflare.' }, { status: 500 })
    }
    return app.fetch(request, env, ctx as never)
  },
}
