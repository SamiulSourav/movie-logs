import { Hono } from 'hono'
import { z } from 'zod'
import { requireSession, type AppEnv } from '../auth'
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
  // the signed-in owner gets personalised ones once 3+ movies are rated, and every batch is saved.
  .post('/', publicLimit(5), validate('json', RecommendationRequest), async (c) => {
    const { mood, count, previous = [] } = c.req.valid('json')
    const signedIn = c.get('signedIn')
    const entries = signedIn ? await library.list() : []
    const shown = new Set(previous)
    if (signedIn) for (const item of (await recommendationBatches.latest())?.items ?? []) shown.add(item.movie.tmdbId)

    const batch = await recommend(entries, count, mood || undefined, shown)
    return c.json(signedIn ? await recommendationBatches.save(batch) : batch)
  })

  // GET /api/recommendations/latest -> RecommendationBatch, or 404 before the first batch (signed in only)
  .get('/latest', requireSession, async (c) => {
    const batch = await recommendationBatches.latest()
    if (!batch) fail(404, 'No suggestions yet.')
    return c.json(batch)
  })
