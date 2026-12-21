// An allowance per visitor IP, and per account for signed-in users (anyone can sign up, so an account
// mustn't mean unlimited), so search, suggestions and library saves can't be hammered: each uses the
// server's TMDB allowance. The admin is never limited.
// On Cloudflare, src/worker.ts plugs in the PUBLIC_LIMITER rate limit binding; locally there is none.
import type { MiddlewareHandler } from 'hono'
import { clientIp, type AppEnv } from './auth'
import { fail } from './errors'

/** Spends `cost` from the allowance of `key` ("ip:<address>" or "user:<id>"); resolves false when it's used up. */
export type PublicLimiter = (key: string, cost: number) => Promise<boolean>

let limiter: PublicLimiter | null = null
export function setPublicLimiter(l: PublicLimiter | null) {
  limiter = l
}

/** `cost` reflects how much TMDB work the route does (a suggestion makes about 10 TMDB calls). */
export const publicLimit =
  (cost = 1): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const user = c.get('user')
    if (user?.isAdmin || !limiter) return next()
    let allowed = true
    try {
      allowed = await limiter(user ? `user:${user.id}` : `ip:${clientIp(c)}`, cost)
    } catch (err) {
      console.error('Public rate limiter failed; allowing the request:', err) // fail open: browsing beats blocking
    }
    if (!allowed) fail(429, 'Too many requests. Wait a minute and try again.')
    return next()
  }
