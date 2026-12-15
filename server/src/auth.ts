// Single-password login. Signing in sets a signed, HttpOnly session cookie, and every /api route
// except the ones in PUBLIC_PATHS requires it. Changing APP_PASSWORD or SESSION_SECRET signs everyone out.
import type { Context, MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { z } from 'zod'
import { config } from './config'
import { fail } from './errors'
import type { AuthSession } from './types'
import { validate } from './validate'

const COOKIE = 'movie_logs_session'
const SESSION_DAYS = 30
const PUBLIC_PATHS = new Set(['/api/health', '/api/auth/login', '/api/auth/logout', '/api/auth/session'])

// Wrong-password throttle, per client IP. In memory: each Worker instance (or the Node process) keeps its own
// count, so also add a Cloudflare rate limiting rule for /api/auth/login when deployed.
const MAX_FAILURES = 10
const WINDOW_MS = 15 * 60_000
const failures = new Map<string, { count: number; resetAt: number }>()

const signingKey = () => `${config.SESSION_SECRET}\n${config.APP_PASSWORD}`
const clientIp = (c: Context) => c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'

async function isSignedIn(c: Context): Promise<boolean> {
  const value = await getSignedCookie(c, signingKey(), COOKIE)
  return typeof value === 'string' && Number(value) > Date.now() // value = expiry time in ms
}

/** Compares SHA-256 digests in constant time, so response timing doesn't reveal how much of a guess matched. */
async function passwordMatches(guess: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [a, b] = await Promise.all([digest(guess), digest(config.APP_PASSWORD)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

export const requireSession: MiddlewareHandler = async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path) || (await isSignedIn(c))) return next()
  fail(401, 'Please sign in.')
}

const LoginInput = z.object({ password: z.string().min(1, 'Enter the password.').max(200) })

export const auth = new Hono()
  // GET /api/auth/session -> AuthSession
  .get('/session', async (c) => c.json<AuthSession>({ authenticated: await isSignedIn(c) }))

  // POST /api/auth/login { password } -> 204 + session cookie; 401 wrong password; 429 too many tries
  .post('/login', validate('json', LoginInput), async (c) => {
    const ip = clientIp(c)
    const now = Date.now()
    const record = failures.get(ip)
    if (record && record.resetAt > now && record.count >= MAX_FAILURES) {
      fail(429, 'Too many wrong passwords. Wait 15 minutes and try again.')
    }

    if (!(await passwordMatches(c.req.valid('json').password))) {
      if (failures.size > 10_000) for (const [key, r] of failures) if (r.resetAt <= now) failures.delete(key)
      const fresh = !record || record.resetAt <= now
      failures.set(ip, { count: fresh ? 1 : record.count + 1, resetAt: fresh ? now + WINDOW_MS : record.resetAt })
      fail(401, 'Wrong password.')
    }

    failures.delete(ip)
    const expires = now + SESSION_DAYS * 86_400_000
    await setSignedCookie(c, COOKIE, String(expires), signingKey(), {
      path: '/',
      httpOnly: true,
      secure: new URL(c.req.url).protocol === 'https:', // plain http only during local development
      sameSite: 'Lax',
      maxAge: SESSION_DAYS * 86_400,
    })
    return c.body(null, 204)
  })

  // POST /api/auth/logout -> 204
  .post('/logout', (c) => {
    deleteCookie(c, COOKIE, { path: '/' })
    return c.body(null, 204)
  })
