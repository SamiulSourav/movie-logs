// Shared setup: test settings, a fresh in-memory SQLite database, a fake TMDB, and request helpers.
// Nothing here touches the network or the real database file.
import { vi } from 'vitest'
import { app } from '../src/app'
import { loadConfig } from '../src/config'
import { setDriver } from '../src/db'
import { sqliteDriver } from '../src/db/sqlite'
import type { LibraryEntry, LibraryStatus } from '../src/types'

export const PASSWORD = 'correct-horse' // the admin's (APP_PASSWORD)
export const SESSION_SECRET = 'test-secret-'.padEnd(40, 'x')
export const TMDB_URL = 'https://tmdb.test/3'
export const TURNSTILE_SECRET = 'test-turnstile-secret'
export const HUMAN = 'human-token' // the fake Turnstile accepts only this token
export const USER_PASSWORD = 'user-password-1'

export const GENRES: Record<string, number> = {
  Action: 28, Comedy: 35, Crime: 80, Drama: 18, Horror: 27, 'Science Fiction': 878, Thriller: 53,
}

export interface FakeMovie {
  id: number
  title: string
  genres: string[]
  year?: number
  voteAverage?: number
  voteCount?: number
  adult?: boolean
  runtime?: number // minutes; TMDB sends 0 when it doesn't know
}

export function useTestConfig(overrides: Record<string, string> = {}) {
  const problems = loadConfig({
    TMDB_TOKEN: 'test-token',
    TMDB_API_URL: TMDB_URL,
    APP_PASSWORD: PASSWORD,
    SESSION_SECRET,
    TURNSTILE_SECRET_KEY: TURNSTILE_SECRET,
    ...overrides,
  })
  if (problems.length) throw new Error(problems.join(' '))
}

/** A new empty database with the migrations applied. Returns it, for tests that need raw SQL. */
export function useFreshDatabase() {
  const db = sqliteDriver(':memory:')
  setDriver(db)
  return db
}

const asTmdb = (m: FakeMovie) => ({
  id: m.id,
  title: m.title,
  release_date: `${m.year ?? 2010}-06-01`,
  poster_path: `/p${m.id}.jpg`,
  overview: `About ${m.title}`,
  genre_ids: m.genres.map((g) => GENRES[g]),
  vote_average: m.voteAverage ?? 7.5,
  vote_count: m.voteCount ?? 5000,
  adult: m.adult ?? false,
})

/**
 * Replaces global fetch with a fake TMDB (and a fake Turnstile, which passes only the HUMAN token).
 * `related[id]` is the "also liked" list for a movie; `discover(genreIds)` answers /discover/movie.
 * Returns the mock so tests can inspect requests.
 */
export function fakeTmdb(options: {
  movies: FakeMovie[]
  related?: Record<number, number[]>
  similar?: Record<number, number[]>
  discover?: (genreIds: string | null) => number[]
  keywords?: { id: number; name: string }[] // answers /search/keyword (names containing the query)
  keywordMovies?: Record<number, number[]> // /discover/movie?with_keywords=<id>
  fail?: { status: number } | 'network'
}) {
  const byId = new Map(options.movies.map((m) => [m.id, m]))
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const list = (ids: number[]) => json({ page: 1, total_pages: 1, results: ids.map((id) => asTmdb(byId.get(id)!)) })

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.hostname === 'challenges.cloudflare.com') {
      const { secret, response } = JSON.parse(String(init?.body)) as { secret: string; response: string }
      return json({ success: secret === TURNSTILE_SECRET && response === HUMAN })
    }
    if (options.fail === 'network') throw new TypeError('fetch failed')
    if (options.fail) return json({ status_message: 'nope' }, options.fail.status)
    const path = url.pathname.replace('/3', '')
    let m: RegExpMatchArray | null
    if (path === '/genre/movie/list') return json({ genres: Object.entries(GENRES).map(([name, id]) => ({ id, name })) })
    if (path === '/search/movie') {
      const q = url.searchParams.get('query')?.toLowerCase() ?? ''
      return list(options.movies.filter((mv) => mv.title.toLowerCase().includes(q)).map((mv) => mv.id))
    }
    if ((m = path.match(/^\/movie\/(\d+)\/recommendations$/))) {
      const ids = options.related?.[Number(m[1])]
      return ids ? list(ids) : json({}, 404)
    }
    if ((m = path.match(/^\/movie\/(\d+)\/similar$/))) return list(options.similar?.[Number(m[1])] ?? [])
    if ((m = path.match(/^\/movie\/(\d+)$/))) {
      const mv = byId.get(Number(m[1]))
      if (!mv) return json({ status_message: 'not found' }, 404)
      return json({
        ...asTmdb(mv),
        genres: mv.genres.map((name) => ({ id: GENRES[name], name })),
        runtime: mv.runtime ?? 0,
        tagline: '',
        credits: { cast: [{ name: 'B', order: 1 }, { name: 'A', order: 0 }], crew: [{ name: 'Dir', job: 'Director' }] },
      })
    }
    if (path === '/search/keyword') {
      const q = url.searchParams.get('query')?.toLowerCase() ?? ''
      return json({ page: 1, results: (options.keywords ?? []).filter((k) => k.name.toLowerCase().includes(q)) })
    }
    if (path === '/discover/movie') {
      const keyword = url.searchParams.get('with_keywords')
      if (keyword) return list(options.keywordMovies?.[Number(keyword)] ?? [])
      return list(options.discover?.(url.searchParams.get('with_genres')) ?? [])
    }
    return json({ status_message: `fake TMDB: no route for ${path}` }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Calls the app in-process (no server, no port). */
export async function call(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...init.headers }
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  if (init.cookie) headers.cookie = init.cookie
  const res = await app.request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  })
  const text = await res.text()
  const body = text ? (JSON.parse(text) as unknown) : null
  return { status: res.status, body: body as any, res }
}

const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!

/** Signs in (as the admin by default) and returns the Cookie header value to send with later requests. */
export async function signIn(username = 'admin', password = PASSWORD): Promise<string> {
  const { status, res } = await call('/api/auth/login', { method: 'POST', json: { username, password } })
  if (status !== 200) throw new Error(`sign-in as ${username} failed with ${status}`)
  return cookieOf(res)
}

/** Creates an account (needs fakeTmdb for the Turnstile check) and returns its session cookie. */
export async function signUp(username: string, password = USER_PASSWORD): Promise<string> {
  const { status, res, body } = await call('/api/auth/signup', {
    method: 'POST',
    json: { username, password, turnstileToken: HUMAN },
  })
  if (status !== 201) throw new Error(`sign-up as ${username} failed with ${status}: ${body?.message}`)
  return cookieOf(res)
}

export function entry(
  id: number,
  title: string,
  genres: string[],
  rating: number | null,
  status: LibraryStatus = 'watched',
  updatedAt = '2026-01-01T00:00:00.000Z',
): LibraryEntry {
  return {
    tmdbId: id,
    status,
    rating,
    favorite: false,
    notes: '',
    watchedAt: null,
    updatedAt,
    movie: { tmdbId: id, title, year: 2010, posterPath: null, overview: '', genres },
    runtime: null,
  }
}
