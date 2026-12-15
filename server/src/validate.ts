import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { z } from 'zod'

// zValidator, but failures come back as `{ message }` like every other error.
export const validate = <T extends z.ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const issue = result.error.issues[0]
      const field = issue?.path.join('.')
      const message = issue ? (field ? `${field}: ${issue.message}` : issue.message) : 'Invalid request.'
      return c.json({ message }, 400)
    }
  })
