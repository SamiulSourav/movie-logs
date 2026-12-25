import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { currentUser, requireSession, type AppEnv } from '../auth'
import { library } from '../db'
import { fail } from '../errors'
import { publicLimit } from '../public-limit'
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

// Keeps one account from filling the shared database (about 1 KB per movie).
const MAX_ENTRIES = 5000

// Movies saved before runtimes were stored get theirs from TMDB when the library is listed, this many per
// request (one TMDB call each), so a big library fills in over a few visits instead of one slow one.
const RUNTIME_BACKFILL = 20

async function backfillRuntimes(userId: number) {
  const ids = await library.missingRuntimes(userId, RUNTIME_BACKFILL)
  await Promise.all(
    ids.map(async (tmdbId) => {
      try {
        await library.setRuntime(userId, tmdbId, (await getMovie(tmdbId)).runtime)
      } catch (err) {
        // TMDB no longer has the movie: there's no runtime to find, so stop asking.
        if (err instanceof HTTPException && err.status === 404) await library.setRuntime(userId, tmdbId, null)
        else console.error(`Couldn't look up the runtime of movie ${tmdbId}; trying again next time:`, err)
      }
    }),
  )
}

function parseId(raw: string): number {
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id < 1) fail(404, 'That movie couldn’t be found.')
  return id
}

// Every route works on the signed-in user's own library only.
export const libraryRoutes = new Hono<AppEnv>()
  .use(requireSession) // the whole library is private
  // GET /api/library?status=watched -> LibraryEntry[]
  .get('/', validate('query', ListQuery), async (c) => {
    const userId = currentUser(c).id
    await backfillRuntimes(userId)
    return c.json(await library.list(userId, c.req.valid('query').status))
  })

  // PUT /api/library/:id -> LibraryEntry (adds, changes status, rates, favorites and edits notes)
  .put('/:id{[0-9]+}', publicLimit(1), validate('json', EntryInput), async (c) => {
    const userId = currentUser(c).id
    const tmdbId = parseId(c.req.param('id'))
    const input = c.req.valid('json')
    const prev = await library.get(userId, tmdbId)
    if (!prev && (await library.count(userId)) >= MAX_ENTRIES) {
      fail(400, `Your library is full (${MAX_ENTRIES} movies). Remove some to add more.`)
    }
    // The first save fetches the movie and caches it with its runtime; later saves reuse the cached copy.
    // (An entry saved before runtimes were stored fetches once more to get its runtime.)
    const details = prev && (await library.runtimeChecked(userId, tmdbId)) ? null : await getMovie(tmdbId)
    const movie = prev?.movie ?? summaryOf(details!)
    const runtime = details ? details.runtime : prev!.runtime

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
      runtime,
    }
    return c.json(await library.save(userId, entry))
  })

  // DELETE /api/library/:id -> 204 (also 204 when it wasn't there: the end state is the same)
  .delete('/:id{[0-9]+}', async (c) => {
    await library.remove(currentUser(c).id, parseId(c.req.param('id')))
    return c.body(null, 204)
  })
