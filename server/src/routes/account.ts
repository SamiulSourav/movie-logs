import { Hono } from 'hono'
import { z } from 'zod'
import { currentUser, endSession, NewPassword, passwordMatches, requireSession, startSession, type AppEnv } from '../auth'
import { users } from '../db'
import { fail } from '../errors'
import { hashPassword } from '../passwords'
import { validate } from '../validate'

const ADMIN_PASSWORD_HINT = 'The admin password is the APP_PASSWORD secret. Change it with `npx wrangler secret put APP_PASSWORD`.'

const ChangePassword = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(200),
  newPassword: NewPassword,
})

const DeleteAccount = z.object({ password: z.string().min(1, 'Enter your password.').max(200) })

/** Loads the signed-in user's full record and checks their password (400, not 401: they are signed in). */
async function confirmPassword(id: number, password: string, field: string) {
  const user = await users.byId(id)
  if (!user) fail(401, 'Please sign in.')
  if (!(await passwordMatches(user, password))) fail(400, `${field}: That isn’t your current password.`)
  return user
}

// The signed-in user's own account. (Signing up, in and out is in ../auth.ts.)
export const account = new Hono<AppEnv>()
  .use(requireSession)

  // PUT /api/account/password { currentPassword, newPassword } -> 204. Signs out the account's other sessions.
  .put('/password', validate('json', ChangePassword), async (c) => {
    const me = currentUser(c)
    if (me.isAdmin) fail(400, ADMIN_PASSWORD_HINT)
    const { currentPassword, newPassword } = c.req.valid('json')
    await confirmPassword(me.id, currentPassword, 'currentPassword')
    if (newPassword.toLowerCase() === me.username) fail(400, 'newPassword: Don’t use your username as your password.')

    await users.setPassword(me.id, await hashPassword(newPassword))
    await startSession(c, (await users.byId(me.id))!) // this browser stays signed in with the new version
    return c.body(null, 204)
  })

  // DELETE /api/account { password } -> 204. Deletes the account, its library and suggestions, and signs out.
  .delete('/', validate('json', DeleteAccount), async (c) => {
    const me = currentUser(c)
    if (me.isAdmin) fail(400, 'The admin account can’t be deleted.')
    await confirmPassword(me.id, c.req.valid('json').password, 'password')
    await users.remove(me.id)
    endSession(c)
    return c.body(null, 204)
  })
