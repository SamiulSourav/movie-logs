import { Hono } from 'hono'
import { z } from 'zod'
import { requireSession, type AppEnv } from '../auth'
import { library } from '../db'
import { fail } from '../errors'
import { getMovie, summaryOf } from '../tmdb'
import type { LibraryEntry } from '../types'
import { validate } from '../validate'

const Status = z.enum(['wishlist', 'watched'])

const ListQuery = z.object({ status: Status.optional() })

// Same rules as LibraryEntryInput in web/src/types: a field left out keeps its saved value, null clears it.
const EntryInput = z.object({
  status: Status,
  rating: z.number().int().min(1).max(5).nullable().optional(),
  favorite: z.boolean().optional(),
  notes: z.string().max(2000).optional(),
  watchedAt: z.iso.datetime({ offset: true }).nullable().optional(),
}).refine((input) => !input.favorite || input.status === 'watched', {
  path: ['favorite'],
  message: 'Only watched movies can be favorites.',
})

function parseId(raw: string): number {
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id < 1) fail(404, 'That movie couldn’t be found.')
  return id
}

export const libraryRoutes = new Hono<AppEnv>()
  .use(requireSession) // the whole library is private
  // GET /api/library?status=watched -> LibraryEntry[]
  .get('/', validate('query', ListQuery), async (c) => c.json(await library.list(c.req.valid('query').status)))

  // PUT /api/library/:id -> LibraryEntry (adds, changes status, rates, favorites and edits notes)
  .put('/:id{[0-9]+}', validate('json', EntryInput), async (c) => {
    const tmdbId = parseId(c.req.param('id'))
    const input = c.req.valid('json')
    const prev = await library.get(tmdbId)
    // The first save fetches and caches the movie; later saves reuse the cached copy.
    const movie = prev?.movie ?? summaryOf(await getMovie(tmdbId))

    const entry: LibraryEntry = {
      tmdbId,
      status: input.status,
      rating: input.rating !== undefined ? input.rating : (prev?.rating ?? null),
      // Moving a movie back to the wishlist un-favorites it.
      favorite: input.status === 'watched' && (input.favorite ?? prev?.favorite ?? false),
      notes: input.notes ?? prev?.notes ?? '',
      watchedAt: input.watchedAt !== undefined ? input.watchedAt : (prev?.watchedAt ?? null),
      updatedAt: new Date().toISOString(),
      movie,
    }
    return c.json(await library.save(entry))
  })

  // DELETE /api/library/:id -> 204 (also 204 when it wasn't there: the end state is the same)
  .delete('/:id{[0-9]+}', async (c) => {
    await library.remove(parseId(c.req.param('id')))
    return c.body(null, 204)
  })
