import { Hono } from 'hono'
import { z } from 'zod'
import { requireAdmin, NewPassword, type AppEnv } from '../auth'
import { users } from '../db'
import { fail } from '../errors'
import { hashPassword } from '../passwords'
import type { AdminUser } from '../types'
import { validate } from '../validate'

const ResetPassword = z.object({ newPassword: NewPassword })

/** The account named in the URL; never the admin itself, which these routes can't change. */
async function otherUser(raw: string) {
  const id = Number(raw)
  const user = Number.isSafeInteger(id) ? await users.byId(id) : null
  if (!user) fail(404, 'That account doesn’t exist.')
  if (user.isAdmin) fail(400, 'The admin account can’t be changed here.')
  return user
}

// Admin only. The admin sees usernames, sign-up dates and how many movies each account saved, never which ones.
export const admin = new Hono<AppEnv>()
  .use(requireAdmin)

  // GET /api/admin/users -> AdminUser[], newest first
  .get('/users', async (c) => c.json<AdminUser[]>(await users.list()))

  // PUT /api/admin/users/:id/password { newPassword } -> 204. For someone who forgot theirs (there's no email):
  // tell them the new password yourself. Signs them out everywhere.
  .put('/users/:id{[0-9]+}/password', validate('json', ResetPassword), async (c) => {
    const user = await otherUser(c.req.param('id'))
    await users.setPassword(user.id, await hashPassword(c.req.valid('json').newPassword))
    return c.body(null, 204)
  })

  // DELETE /api/admin/users/:id -> 204. Deletes the account and everything saved under it.
  .delete('/users/:id{[0-9]+}', async (c) => {
    const user = await otherUser(c.req.param('id'))
    await users.remove(user.id)
    return c.body(null, 204)
  })
