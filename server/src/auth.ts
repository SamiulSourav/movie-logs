// Accounts and sessions. Anyone can sign up with a username and password (after a Turnstile check);
// the built-in "admin" account signs in with the APP_PASSWORD secret. Signing in sets a signed, HttpOnly
// session cookie naming the user. Browsing is public; routes that read or change a library add `requireSession`.
//
// Signing out other sessions: the cookie carries the user's session_version, which a password change or reset
// raises. The admin's cookies are also signed with APP_PASSWORD, so changing that secret signs the admin out
// (only the admin). Changing SESSION_SECRET signs everyone out.
import type { Context, MiddlewareHandler } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { z } from 'zod'
import { config } from './config'
import { users, type User } from './db'
import { fail } from './errors'
import { hashPassword, sameBytes, spendTimeLikeAVerify, verifyPassword } from './passwords'
import { requireHuman } from './turnstile'
import type { AuthSession } from './types'
import { validate } from './validate'

export interface SessionUser {
  id: number
  username: string
  isAdmin: boolean
}

/** Per-request values set by `loadSession`: c.get('user') is the signed-in user, or null for a visitor. */
export type AppEnv = { Variables: { user: SessionUser | null } }

const COOKIE = 'movie_logs_session'
const SESSION_DAYS = 30

// ---------------------------------------------------------------------------------------------------
// Rate limits, per client IP:
// 1. Wrong-password throttle (below), in memory: each Worker instance or the Node process keeps its own count.
// 2. On Cloudflare, a shared limiter (the LOGIN_LIMITER binding in wrangler.jsonc) that counts every sign-in
//    and sign-up attempt across instances, keyed "login:<ip>" and "signup:<ip>". src/worker.ts plugs it in
//    with setLoginLimiter(); locally there is none.
const MAX_FAILURES = 10
const WINDOW_MS = 15 * 60_000
const failures = new Map<string, { count: number; resetAt: number }>()

/** Resolves false when this key ("login:<ip>" or "signup:<ip>") has used up its attempts. */
export type LoginLimiter = (key: string) => Promise<boolean>
let loginLimiter: LoginLimiter | null = null
export function setLoginLimiter(limiter: LoginLimiter | null) {
  loginLimiter = limiter
}

async function withinSharedLimit(key: string): Promise<boolean> {
  if (!loginLimiter) return true
  try {
    return await loginLimiter(key)
  } catch (err) {
    // Don't lock people out because the limiter is down; the in-memory throttle still applies to sign-in.
    console.error('Login rate limiter failed; allowing the attempt:', err)
    return true
  }
}

export const clientIp = (c: Context) =>
  c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'

// ---------------------------------------------------------------------------------------------------
// Session cookie: "<user id>:<session version>:<expiry ms>", signed.

const signingKey = (user: Pick<User, 'isAdmin'>) =>
  user.isAdmin ? `${config.SESSION_SECRET}\n${config.APP_PASSWORD}` : config.SESSION_SECRET

export async function startSession(c: Context, user: User) {
  const expires = Date.now() + SESSION_DAYS * 86_400_000
  await setSignedCookie(c, COOKIE, `${user.id}:${user.sessionVersion}:${expires}`, signingKey(user), {
    path: '/',
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:', // plain http only during local development
    sameSite: 'Lax',
    maxAge: SESSION_DAYS * 86_400,
  })
}

export function endSession(c: Context) {
  deleteCookie(c, COOKIE, { path: '/' })
}

async function sessionUser(c: Context): Promise<User | null> {
  const raw = getCookie(c, COOKIE)
  const id = Number(raw?.split(':')[0])
  if (!Number.isSafeInteger(id) || id < 1) return null
  // The id is read before the signature is checked only to pick the key; the signature then covers it.
  const user = await users.byId(id)
  if (!user) return null // no such account, or it was deleted
  const value = await getSignedCookie(c, signingKey(user), COOKIE)
  if (typeof value !== 'string') return null
  const [signedId, version, expires] = value.split(':').map(Number)
  return signedId === user.id && version === user.sessionVersion && expires! > Date.now() ? user : null
}

/** Runs on every request: checks the session cookie once and records who is signed in. */
export const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await sessionUser(c)
  c.set('user', user && { id: user.id, username: user.username, isAdmin: user.isAdmin })
  return next()
}

/** The signed-in user; only for routes behind `requireSession` or `requireAdmin`. */
export const currentUser = (c: Context<AppEnv>): SessionUser => c.get('user')!

/** Add to routes that read or change a library: 401 unless signed in. */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) fail(401, 'Please sign in.')
  return next()
}

/** Add to admin-only routes: 401 signed out, 403 for everyone but the admin. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user')
  if (!user) fail(401, 'Please sign in.')
  if (!user.isAdmin) fail(403, 'Only the admin can do that.')
  return next()
}

const sessionOf = (user: Pick<User, 'username' | 'isAdmin'> | null): AuthSession => ({
  authenticated: user !== null,
  user: user && { username: user.username, isAdmin: user.isAdmin },
})

// ---------------------------------------------------------------------------------------------------
// Passwords and usernames

/** The admin's password is the APP_PASSWORD secret; everyone else's is a stored hash. */
export async function passwordMatches(user: User, password: string): Promise<boolean> {
  if (user.passwordHash) return verifyPassword(password, user.passwordHash)
  if (!user.isAdmin) return false
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  return sameBytes(await digest(password), await digest(config.APP_PASSWORD))
}

const RESERVED = new Set([
  'admin', 'administrator', 'root', 'system', 'support', 'help', 'moderator', 'mod', 'owner', 'staff',
  'movielogs', 'movie_logs', 'tmdb', 'api', 'login', 'signup', 'account', 'null', 'undefined', 'anonymous', 'guest',
])

/** Sign-up usernames, stored lowercase so "Sam" and "sam" are the same account. */
const NewUsername = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,20}$/, 'Use 3–20 letters, numbers or underscores.')
  .refine((name) => !RESERVED.has(name), 'That username isn’t available.')

export const NewPassword = z.string().min(8, 'Use at least 8 characters.').max(200, 'Use at most 200 characters.')

const LoginInput = z.object({
  username: z.string().trim().toLowerCase().min(1, 'Enter your username.').max(50),
  password: z.string().min(1, 'Enter your password.').max(200),
})

const SignupInput = z
  .object({
    username: NewUsername,
    password: NewPassword,
    turnstileToken: z.string().min(1, 'Complete the “are you human” check.').max(2048),
  })
  .refine((input) => input.password.toLowerCase() !== input.username, {
    path: ['password'],
    message: 'Don’t use your username as your password.',
  })

// ---------------------------------------------------------------------------------------------------

export const auth = new Hono<AppEnv>()
  // GET /api/auth/session -> AuthSession
  .get('/session', (c) => c.json<AuthSession>(sessionOf(c.get('user'))))

  // POST /api/auth/login { username, password } -> AuthSession + session cookie; 401 wrong; 429 too many tries
  .post('/login', validate('json', LoginInput), async (c) => {
    const ip = clientIp(c)
    const now = Date.now()
    const record = failures.get(ip)
    if (record && record.resetAt > now && record.count >= MAX_FAILURES) {
      fail(429, 'Too many wrong passwords. Wait 15 minutes and try again.')
    }
    if (!(await withinSharedLimit(`login:${ip}`))) fail(429, 'Too many sign-in attempts. Wait a minute and try again.')

    const { username, password } = c.req.valid('json')
    const user = await users.byUsername(username)
    // An unknown username takes as long as a wrong password, so timing doesn't reveal which names exist.
    const ok = user ? await passwordMatches(user, password) : (await spendTimeLikeAVerify(password), false)
    if (!user || !ok) {
      if (failures.size > 10_000) for (const [key, r] of failures) if (r.resetAt <= now) failures.delete(key)
      const fresh = !record || record.resetAt <= now
      failures.set(ip, { count: fresh ? 1 : record.count + 1, resetAt: fresh ? now + WINDOW_MS : record.resetAt })
      fail(401, 'Wrong username or password.')
    }

    failures.delete(ip)
    await startSession(c, user)
    return c.json<AuthSession>(sessionOf(user))
  })

  // POST /api/auth/signup { username, password, turnstileToken } -> 201 AuthSession + session cookie
  .post('/signup', validate('json', SignupInput), async (c) => {
    const ip = clientIp(c)
    if (!(await withinSharedLimit(`signup:${ip}`))) fail(429, 'Too many sign-up attempts. Wait a minute and try again.')
    const { username, password, turnstileToken } = c.req.valid('json')
    await requireHuman(turnstileToken, ip) // before the name check, so bots can't probe which names exist

    if (await users.byUsername(username)) fail(409, 'That username is taken. Try another.')
    const user = await users.create(username, await hashPassword(password))
    if (!user) fail(409, 'That username is taken. Try another.')

    await startSession(c, user)
    return c.json<AuthSession>(sessionOf(user), 201)
  })

  // POST /api/auth/logout -> 204
  .post('/logout', (c) => {
    endSession(c)
    return c.body(null, 204)
  })
