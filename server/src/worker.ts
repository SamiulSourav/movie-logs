// Cloudflare Worker entry. The frontend (web/dist) is served by Workers static assets; only /api/* reaches
// this code (see wrangler.jsonc). Settings come from vars and secrets, data from the D1 binding, and sign-in
// attempts and visitors' requests are counted by the LOGIN_LIMITER and PUBLIC_LIMITER rate limit bindings.
import { app } from './app'
import { setLoginLimiter } from './auth'
import { setPublicLimiter } from './public-limit'
import { loadConfig } from './config'
import { setDriver } from './db'
import { d1Driver, type D1Database } from './db/d1'

// Cloudflare's rate limit binding (Workers runtime API).
interface RateLimit {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>
}

interface Env {
  DB: D1Database
  LOGIN_LIMITER?: RateLimit
  PUBLIC_LIMITER?: RateLimit
  [setting: string]: unknown
}

let problems: string[] | null = null // checked once per Worker instance

export default {
  fetch(request: Request, env: Env, ctx: unknown) {
    if (problems === null) {
      problems = loadConfig(env)
      if (!problems.length) {
        setDriver(d1Driver(env.DB))
        const limiter = env.LOGIN_LIMITER
        if (limiter) setLoginLimiter(async (ip) => (await limiter.limit({ key: `login:${ip}` })).success)
        else console.warn('LOGIN_LIMITER binding missing: sign-in relies on the in-memory throttle only.')
        const publicLimiter = env.PUBLIC_LIMITER
        if (publicLimiter) {
          setPublicLimiter(async (ip, cost) => (await publicLimiter.limit({ key: `public:${ip}`, delta: cost })).success)
        } else console.warn('PUBLIC_LIMITER binding missing: visitors are not rate limited.')
      }
    }
    if (problems.length) {
      console.error('Config error:', problems.join(' '))
      return Response.json({ message: 'The server isn’t configured yet. Check its secrets in Cloudflare.' }, { status: 500 })
    }
    return app.fetch(request, env, ctx as never)
  },
}
