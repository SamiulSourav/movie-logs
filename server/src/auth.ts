// Single-password login. Signing in sets a signed, HttpOnly session cookie. Browsing (search, movie pages,
// text-based suggestions) is public; routes that read or change the library add `requireSession`.
// Changing APP_PASSWORD or SESSION_SECRET signs everyone out.
import type { Context, MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { z } from 'zod'
import { config } from './config'
import { fail } from './errors'
import type { AuthSession } from './types'
import { validate } from './validate'

/** Per-request values set by `loadSession`, available to every route as c.get('signedIn'). */
export type AppEnv = { Variables: { signedIn: boolean } }

const COOKIE = 'movie_logs_session'
const SESSION_DAYS = 30

// Two limits on sign-in, per client IP:
// 1. Wrong-password throttle (below), in memory: each Worker instance or the Node process keeps its own count.
// 2. On Cloudflare, a shared limiter (the LOGIN_LIMITER binding in wrangler.jsonc) that counts every attempt
//    across instances. src/worker.ts plugs it in with setLoginLimiter(); locally there is none.
const MAX_FAILURES = 10
const WINDOW_MS = 15 * 60_000
const failures = new Map<string, { count: number; resetAt: number }>()

/** Resolves false when this IP has used up its sign-in attempts. */
export type LoginLimiter = (ip: string) => Promise<boolean>
let loginLimiter: LoginLimiter | null = null
export function setLoginLimiter(limiter: LoginLimiter | null) {
  loginLimiter = limiter
}

async function withinSharedLimit(ip: string): Promise<boolean> {
  if (!loginLimiter) return true
  try {
    return await loginLimiter(ip)
  } catch (err) {
    // Don't lock the owner out because the limiter is down; the in-memory throttle still applies.
    console.error('Login rate limiter failed; allowing the attempt:', err)
    return true
  }
}

const signingKey = () => `${config.SESSION_SECRET}\n${config.APP_PASSWORD}`
export const clientIp = (c: Context) => c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'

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

/** Runs on every request: checks the session cookie once and records the result. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('signedIn', await isSignedIn(c))
  return next()
}

/** Add to routes that read or change the library: 401 unless signed in. */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('signedIn')) fail(401, 'Please sign in.')
  return next()
}

const LoginInput = z.object({ password: z.string().min(1, 'Enter the password.').max(200) })

export const auth = new Hono<AppEnv>()
  // GET /api/auth/session -> AuthSession
  .get('/session', (c) => c.json<AuthSession>({ authenticated: c.get('signedIn') }))

  // POST /api/auth/login { password } -> 204 + session cookie; 401 wrong password; 429 too many tries
  .post('/login', validate('json', LoginInput), async (c) => {
    const ip = clientIp(c)
    const now = Date.now()
    const record = failures.get(ip)
    if (record && record.resetAt > now && record.count >= MAX_FAILURES) {
      fail(429, 'Too many wrong passwords. Wait 15 minutes and try again.')
    }
    if (!(await withinSharedLimit(ip))) fail(429, 'Too many sign-in attempts. Wait a minute and try again.')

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
