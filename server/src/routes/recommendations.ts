import { Hono } from 'hono'
import { z } from 'zod'
import { currentUser, requireSession, type AppEnv } from '../auth'
import { library, recommendationBatches } from '../db'
import { fail } from '../errors'
import { publicLimit } from '../public-limit'
import { recommend } from '../suggest'
import { validate } from '../validate'

const RecommendationRequest = z.object({
  mood: z.string().trim().max(120).optional(),
  count: z.number().int().min(1).max(10).default(5),
  // Visitors have no saved batches, so the page sends what it showed last time; those go to the back.
  previous: z.array(z.number().int().positive()).max(50).optional(),
})

export const recommendations = new Hono<AppEnv>()
  // POST /api/recommendations -> RecommendationBatch. Public: visitors get text-only suggestions (not saved);
  // signed-in users get personalised ones once 3+ movies are rated, and their batches are saved.
  // Claude (SUGGESTIONS=claude) is only ever used for the admin, so other accounts can't run up the bill.
  .post('/', publicLimit(5), validate('json', RecommendationRequest), async (c) => {
    const { mood, count, previous = [] } = c.req.valid('json')
    const user = c.get('user')
    const entries = user ? await library.list(user.id) : []
    const shown = new Set(previous)
    if (user) for (const item of (await recommendationBatches.latest(user.id))?.items ?? []) shown.add(item.movie.tmdbId)

    const batch = await recommend(entries, count, mood || undefined, shown, { allowClaude: user?.isAdmin === true })
    return c.json(user ? await recommendationBatches.save(user.id, batch) : batch)
  })

  // GET /api/recommendations/latest -> RecommendationBatch, or 404 before the first batch (signed in only)
  .get('/latest', requireSession, async (c) => {
    const batch = await recommendationBatches.latest(currentUser(c).id)
    if (!batch) fail(404, 'No suggestions yet.')
    return c.json(batch)
  })
