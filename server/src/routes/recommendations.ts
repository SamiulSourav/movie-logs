import { Hono } from 'hono'
import { z } from 'zod'
import { library, recommendationBatches } from '../db'
import { fail } from '../errors'
import { recommend } from '../suggest'
import { validate } from '../validate'

// Matches MIN_RATINGS in web/src/stores/recommendations.ts.
const MIN_RATINGS = 3

const RecommendationRequest = z.object({
  mood: z.string().trim().max(120).optional(),
  count: z.number().int().min(1).max(10).default(5),
})

let generating = false

export const recommendations = new Hono()
  // POST /api/recommendations -> RecommendationBatch
  .post('/', validate('json', RecommendationRequest), async (c) => {
    const { mood, count } = c.req.valid('json')
    const entries = await library.list()
    if (entries.filter((e) => e.rating !== null).length < MIN_RATINGS) {
      fail(400, `Rate at least ${MIN_RATINGS} movies to get suggestions.`)
    }
    if (generating) fail(429, 'Suggestions are already on their way. Wait a moment and try again.')

    generating = true
    try {
      const batch = await recommend(entries, count, mood || undefined, await recommendationBatches.latest())
      return c.json(await recommendationBatches.save(batch))
    } finally {
      generating = false
    }
  })

  // GET /api/recommendations/latest -> RecommendationBatch, or 404 before the first batch
  .get('/latest', async (c) => {
    const batch = await recommendationBatches.latest()
    if (!batch) fail(404, 'No suggestions yet.')
    return c.json(batch)
  })
