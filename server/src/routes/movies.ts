import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../auth'
import { fail } from '../errors'
import { publicLimit } from '../public-limit'
import { getMovie, searchMovies } from '../tmdb'
import { validate } from '../validate'

const SearchQuery = z.object({
  q: z.string().trim().min(1, 'Enter a title to search for.').max(200),
  page: z.coerce.number().int().min(1).max(500).default(1),
})

// Public: anyone can search and open movie pages (visitors are rate limited per IP).
export const movies = new Hono<AppEnv>()
  // GET /api/movies/search?q=arrival&page=1 -> Paginated<MovieSummary>
  .get('/search', publicLimit(), validate('query', SearchQuery), async (c) => {
    const { q, page } = c.req.valid('query')
    return c.json(await searchMovies(q, page, { signal: c.req.raw.signal }))
  })
  // GET /api/movies/329865 -> MovieDetails
  .get('/:id{[0-9]+}', publicLimit(), async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isSafeInteger(id) || id < 1) fail(404, 'That movie couldn’t be found.')
    return c.json(await getMovie(id, c.req.raw.signal))
  })
