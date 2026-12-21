// Cloudflare Turnstile: the free "are you human" check on the sign-up form.
// The page gets a one-time token from the widget (site key in web/.env*); the server confirms it with
// Cloudflare using TURNSTILE_SECRET_KEY. Local development uses Cloudflare's test keys, which always pass.
import { config } from './config'
import { fail } from './errors'

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/** Throws 503 when sign-up isn't set up, 400 when the check fails. */
export async function requireHuman(token: string, ip: string): Promise<void> {
  if (!config.TURNSTILE_SECRET_KEY) fail(503, 'Sign-up isn’t available yet.')
  let ok = false
  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: config.TURNSTILE_SECRET_KEY, response: token, remoteip: ip === 'local' ? undefined : ip }),
    })
    ok = res.ok && ((await res.json()) as { success?: boolean }).success === true
  } catch (err) {
    console.error('Turnstile check failed:', err)
    fail(502, 'Couldn’t check that you’re human. Try again.')
  }
  if (!ok) fail(400, 'The “are you human” check didn’t pass. Try it again.')
}
