// End-to-end tests of the HTTP API, run in-process against an in-memory database and a fake TMDB.
import { generateSignedCookie } from 'hono/cookie'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLoginLimiter } from '../src/auth'
import { setPublicLimiter } from '../src/public-limit'
import { call, fakeTmdb, PASSWORD, SESSION_SECRET, signIn, useFreshDatabase, useTestConfig, type FakeMovie } from './helpers'

const MOVIES: FakeMovie[] = [
  { id: 1, title: 'Arrival', genres: ['Science Fiction', 'Drama'], year: 2016 },
  { id: 2, title: 'Interstellar', genres: ['Science Fiction'], year: 2014 },
  { id: 3, title: 'Her', genres: ['Drama'], year: 2013 },
  { id: 10, title: 'Contact', genres: ['Science Fiction', 'Drama'], year: 1997 },
  { id: 11, title: 'Gravity', genres: ['Science Fiction', 'Thriller'], year: 2013 },
]

beforeAll(() => useTestConfig())
beforeEach(() => {
  useFreshDatabase()
  fakeTmdb({ movies: MOVIES, related: { 1: [10, 11], 2: [10, 11], 3: [10] } })
})
afterEach(() => vi.unstubAllGlobals())

describe('sign-in', () => {
  it('keeps browsing public and the library private', async () => {
    expect((await call('/api/health')).status).toBe(200)
    expect((await call('/api/auth/session')).body).toEqual({ authenticated: false })
    expect((await call('/api/movies/search?q=a')).status).toBe(200)
    expect((await call('/api/movies/1')).status).toBe(200)

    const writes: [string, string, unknown?][] = [
      ['GET', '/api/library'],
      ['GET', '/api/library?status=watched'],
      ['PUT', '/api/library/1', { status: 'watched', rating: 5 }],
      ['DELETE', '/api/library/1'],
      ['GET', '/api/recommendations/latest'],
    ]
    for (const [method, path, json] of writes) {
      const { status, body } = await call(path, { method, json })
      expect(status, `${method} ${path}`).toBe(401)
      expect(body).toEqual({ message: 'Please sign in.' })
    }
  })

  it('rejects an empty or wrong password', async () => {
    expect((await call('/api/auth/login', { method: 'POST', json: { password: '' } })).status).toBe(400)
    const wrong = await call('/api/auth/login', { method: 'POST', json: { password: 'nope' } })
    expect(wrong.status).toBe(401)
    expect(wrong.body).toEqual({ message: 'Wrong password.' })
    expect(wrong.res.headers.get('set-cookie')).toBeNull()
  })

  it('sets an HttpOnly, SameSite=Lax session cookie for the right password', async () => {
    const { status, res } = await call('/api/auth/login', { method: 'POST', json: { password: PASSWORD } })
    expect(status).toBe(204)
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/^movie_logs_session=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Max-Age=2592000/) // 30 days
    expect(cookie).not.toMatch(/Secure/) // plain http in tests; https requests get Secure
  })

  it('accepts the session cookie, then rejects it after sign-out', async () => {
    const cookie = await signIn()
    expect((await call('/api/auth/session', { cookie })).body).toEqual({ authenticated: true })
    expect((await call('/api/library', { cookie })).status).toBe(200)

    const out = await call('/api/auth/logout', { method: 'POST', cookie })
    expect(out.status).toBe(204)
    expect(out.res.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  })

  it('rejects tampered and expired cookies', async () => {
    expect((await call('/api/library', { cookie: 'movie_logs_session=9999999999999.forged' })).status).toBe(401)

    const key = `${SESSION_SECRET}\n${PASSWORD}`
    const expired = (await generateSignedCookie('movie_logs_session', String(Date.now() - 1000), key)).split(';')[0]!
    expect((await call('/api/library', { cookie: expired })).status).toBe(401)

    const valid = (await generateSignedCookie('movie_logs_session', String(Date.now() + 60_000), key)).split(';')[0]!
    expect((await call('/api/library', { cookie: valid })).status).toBe(200)
  })

  it('throttles an IP after 10 wrong passwords, without blocking other IPs', async () => {
    const from = (ip: string, password: string) =>
      call('/api/auth/login', { method: 'POST', json: { password }, headers: { 'cf-connecting-ip': ip } })
    for (let i = 0; i < 10; i++) expect((await from('203.0.113.7', 'wrong')).status).toBe(401)

    const blocked = await from('203.0.113.7', PASSWORD)
    expect(blocked.status).toBe(429)
    expect(blocked.body.message).toMatch(/Too many wrong passwords/)
    expect((await from('203.0.113.8', PASSWORD)).status).toBe(204)
  })
})

describe('shared sign-in limiter (Cloudflare LOGIN_LIMITER)', () => {
  afterEach(() => setLoginLimiter(null))
  const login = (password: string) =>
    call('/api/auth/login', { method: 'POST', json: { password }, headers: { 'cf-connecting-ip': '198.51.100.9' } })

  it('asks the limiter about the client IP before checking the password', async () => {
    const limiter = vi.fn(async () => true)
    setLoginLimiter(limiter)
    expect((await login(PASSWORD)).status).toBe(204)
    expect(limiter).toHaveBeenCalledWith('198.51.100.9')
  })

  it('refuses even the right password once the IP is over the limit', async () => {
    setLoginLimiter(async () => false)
    const res = await login(PASSWORD)
    expect(res.status).toBe(429)
    expect(res.body).toEqual({ message: 'Too many sign-in attempts. Wait a minute and try again.' })
    expect(res.res.headers.get('set-cookie')).toBeNull()
  })

  it('still lets the owner in if the limiter itself fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    setLoginLimiter(async () => {
      throw new Error('limiter down')
    })
    expect((await login(PASSWORD)).status).toBe(204)
    expect(logged).toHaveBeenCalled()
  })
})

describe('visitor rate limit (Cloudflare PUBLIC_LIMITER)', () => {
  afterEach(() => setPublicLimiter(null))
  const headers = { 'cf-connecting-ip': '198.51.100.20' }

  it('charges visitors per IP: 1 for a search or movie page, 5 for suggestions', async () => {
    fakeTmdb({ ...{ movies: MOVIES }, discover: () => [1] })
    const limiter = vi.fn(async () => true)
    setPublicLimiter(limiter)
    await call('/api/movies/search?q=a', { headers })
    await call('/api/movies/1', { headers })
    await call('/api/recommendations', { method: 'POST', json: {}, headers })
    expect(limiter.mock.calls).toEqual([
      ['198.51.100.20', 1],
      ['198.51.100.20', 1],
      ['198.51.100.20', 5],
    ])
  })

  it('answers 429 once the allowance is used up', async () => {
    setPublicLimiter(async () => false)
    const res = await call('/api/movies/search?q=a', { headers })
    expect(res).toMatchObject({ status: 429, body: { message: 'Too many requests. Wait a minute and try again.' } })
  })

  it('never limits the signed-in owner, and lets visitors through if the limiter fails', async () => {
    const limiter = vi.fn(async () => false)
    setPublicLimiter(limiter)
    const cookie = await signIn()
    expect((await call('/api/movies/search?q=a', { cookie, headers })).status).toBe(200)
    expect(limiter).not.toHaveBeenCalled()

    vi.spyOn(console, 'error').mockImplementation(() => {})
    setPublicLimiter(async () => {
      throw new Error('limiter down')
    })
    expect((await call('/api/movies/search?q=a', { headers })).status).toBe(200)
  })
})

describe('movies', () => {
  let cookie: string
  beforeEach(async () => (cookie = await signIn()))

  it('searches TMDB with the server token and maps the results', async () => {
    const fetchMock = fakeTmdb({ movies: MOVIES })
    const { status, body } = await call('/api/movies/search?q=arrival&page=2', { cookie })
    expect(status).toBe(200)
    expect(body.results).toEqual([
      { tmdbId: 1, title: 'Arrival', year: 2016, posterPath: '/p1.jpg', overview: 'About Arrival', genres: ['Science Fiction', 'Drama'] },
    ])

    const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/search/movie'))! as [URL, RequestInit]
    expect(url.searchParams.get('query')).toBe('arrival')
    expect(url.searchParams.get('page')).toBe('2')
    expect(url.searchParams.get('include_adult')).toBe('false')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token')
  })

  it('validates the search query', async () => {
    expect((await call('/api/movies/search?q=%20%20', { cookie })).body).toEqual({ message: 'q: Enter a title to search for.' })
    expect((await call('/api/movies/search?q=a&page=501', { cookie })).status).toBe(400)
  })

  it('returns movie details, and 404 for a movie TMDB does not have', async () => {
    const { status, body } = await call('/api/movies/1', { cookie })
    expect(status).toBe(200)
    expect(body).toMatchObject({ tmdbId: 1, runtime: null, tagline: null, director: 'Dir', cast: ['A', 'B'] })
    expect((await call('/api/movies/999', { cookie })).body).toEqual({ message: 'That movie couldn’t be found.' })
  })

  it.each([
    [{ status: 401 }, 502, 'The movie database rejected the server’s API token.'],
    [{ status: 429 }, 429, 'The movie database is busy. Wait a moment and try again.'],
    [{ status: 500 }, 502, 'The movie database had a problem. Try again.'],
    ['network' as const, 502, 'Couldn’t reach the movie database. Try again.'],
  ])('turns a TMDB failure (%o) into %i with a readable message', async (fail, status, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeTmdb({ movies: MOVIES, fail })
    expect(await call('/api/movies/search?q=x', { cookie })).toMatchObject({ status, body: { message } })
  })
})

describe('library', () => {
  let cookie: string
  beforeEach(async () => (cookie = await signIn()))
  const put = (id: number, json: unknown) => call(`/api/library/${id}`, { method: 'PUT', json, cookie })

  it('adds a movie with its details cached from TMDB', async () => {
    const { status, body } = await put(1, { status: 'wishlist' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ tmdbId: 1, status: 'wishlist', rating: null, favorite: false, notes: '', watchedAt: null })
    expect(body.movie).toMatchObject({ title: 'Arrival', genres: ['Science Fiction', 'Drama'] })
  })

  it('keeps fields that a later update leaves out, and clears them on null', async () => {
    await put(1, { status: 'watched', rating: 5, notes: 'wow', watchedAt: '2026-01-02T00:00:00Z' })
    expect((await put(1, { status: 'watched', notes: 'still wow' })).body).toMatchObject({
      rating: 5,
      notes: 'still wow',
      watchedAt: '2026-01-02T00:00:00Z',
    })
    expect((await put(1, { status: 'watched', rating: null })).body.rating).toBeNull()
  })

  it('rejects invalid input', async () => {
    expect((await put(1, { status: 'seen' })).status).toBe(400)
    expect((await put(1, { status: 'watchlist' })).status).toBe(400) // the old name for wishlist
    expect((await put(1, { status: 'watched', rating: 6 })).status).toBe(400)
    expect((await put(1, { status: 'watched', notes: 'x'.repeat(2001) })).status).toBe(400)
    expect((await put(1, { status: 'watched', watchedAt: 'yesterday' })).status).toBe(400)
  })

  it('favorites a watched movie, keeps it on later updates, and clears it on the way back to the wishlist', async () => {
    await put(1, { status: 'watched', rating: 5 })
    expect((await put(1, { status: 'watched', favorite: true })).body).toMatchObject({ favorite: true, rating: 5 })
    expect((await put(1, { status: 'watched', notes: 'again' })).body.favorite).toBe(true)
    expect((await put(1, { status: 'watched', favorite: false })).body.favorite).toBe(false)

    await put(1, { status: 'watched', favorite: true })
    expect((await put(1, { status: 'wishlist' })).body.favorite).toBe(false)
    expect((await put(1, { status: 'watched' })).body.favorite).toBe(false) // not restored on re-watch
  })

  it('refuses to favorite a movie that is not watched', async () => {
    const { status, body } = await put(1, { status: 'wishlist', favorite: true })
    expect(status).toBe(400)
    expect(body).toEqual({ message: 'favorite: Only watched movies can be favorites.' })
    expect((await put(1, { status: 'wishlist', favorite: false })).status).toBe(200)
    expect((await put(1, { status: 'watched', favorite: 'yes' })).status).toBe(400)
  })

  it('returns 404 when adding a movie TMDB does not have', async () => {
    expect((await put(999, { status: 'wishlist' })).status).toBe(404)
  })

  it('lists entries, filters by status, and deletes', async () => {
    await put(1, { status: 'watched', rating: 4 })
    await put(2, { status: 'wishlist' })
    expect((await call('/api/library', { cookie })).body).toHaveLength(2)
    const watched = (await call('/api/library?status=watched', { cookie })).body
    expect(watched.map((e: { tmdbId: number }) => e.tmdbId)).toEqual([1])

    expect((await call('/api/library/1', { method: 'DELETE', cookie })).status).toBe(204)
    expect((await call('/api/library/1', { method: 'DELETE', cookie })).status).toBe(204) // already gone: same end state
    expect((await call('/api/library', { cookie })).body).toHaveLength(1)
  })
})

// Text-only suggestions (visitors, or fewer than 3 ratings): a TMDB keyword and well-reviewed movies overall.
const TEXT_TMDB = {
  movies: MOVIES,
  related: { 1: [10, 11], 2: [10, 11], 3: [10] },
  keywords: [{ id: 4379, name: 'time travel' }],
  keywordMovies: { 4379: [11, 10] },
  discover: () => [3, 2],
}
const titlesOf = (body: { items: { movie: { title: string } }[] }) => body.items.map((i) => i.movie.title)

describe('suggestions for visitors', () => {
  beforeEach(() => void fakeTmdb(TEXT_TMDB))
  const suggest = (json: unknown) => call('/api/recommendations', { method: 'POST', json })

  it('works without signing in, from the typed text only, and is not saved', async () => {
    const { status, body } = await suggest({ mood: 'something about time travel', count: 2 })
    expect(status).toBe(200)
    expect(body.personalized).toBe(false)
    expect(titlesOf(body)).toEqual(['Gravity', 'Contact'])
    expect(body.items[0].reason).toBe('A well-reviewed “time travel” movie.')

    const cookie = await signIn()
    expect((await call('/api/recommendations/latest', { cookie })).status).toBe(404) // visitors' batches aren't stored
  })

  it('falls back to widely loved movies when the text matches nothing', async () => {
    const { body } = await suggest({ count: 2 })
    expect(titlesOf(body)).toEqual(['Her', 'Interstellar'])
    expect(body.items[0].reason).toMatch(/^Widely loved/)
  })

  it('puts the movies the page showed last time at the back', async () => {
    const { body } = await suggest({ mood: 'time travel', count: 2, previous: [11] })
    expect(titlesOf(body)).toEqual(['Contact', 'Gravity'])
  })

  it('never calls Claude for visitors, even with SUGGESTIONS=claude', async () => {
    useTestConfig({ SUGGESTIONS: 'claude' })
    try {
      const fetchMock = fakeTmdb(TEXT_TMDB)
      expect((await suggest({ mood: 'time travel', count: 2 })).status).toBe(200)
      expect(fetchMock.mock.calls.every(([u]) => String(u).startsWith('https://tmdb.test/'))).toBe(true)
    } finally {
      useTestConfig()
    }
  })

  it('validates previous', async () => {
    expect((await suggest({ previous: ['x'] })).status).toBe(400)
    expect((await suggest({ previous: Array.from({ length: 51 }, (_, i) => i + 1) })).status).toBe(400)
  })
})

describe('suggestions when signed in', () => {
  let cookie: string
  beforeEach(async () => {
    fakeTmdb(TEXT_TMDB)
    cookie = await signIn()
  })
  const rate = (id: number, rating: number) =>
    call(`/api/library/${id}`, { method: 'PUT', json: { status: 'watched', rating }, cookie })

  it('uses the typed text until 3 movies are rated, never suggesting library movies', async () => {
    await rate(1, 5)
    await rate(2, 4)
    const { status, body } = await call('/api/recommendations', { method: 'POST', json: { count: 5 }, cookie })
    expect(status).toBe(200)
    expect(body.personalized).toBe(false)
    expect(titlesOf(body)).toEqual(['Her']) // Interstellar is already in the library
    expect((await call('/api/recommendations/latest', { cookie })).body).toEqual(body) // owner's batches are saved
  })

  it('returns a saved batch that /latest gives back', async () => {
    expect((await call('/api/recommendations/latest', { cookie })).status).toBe(404)
    await rate(1, 5)
    await rate(2, 4)
    await rate(3, 3)
    const { status, body } = await call('/api/recommendations', { method: 'POST', json: { count: 2 }, cookie })
    expect(status).toBe(200)
    expect(body.personalized).toBe(true)
    // Exact ranking is covered in suggest.test.ts; here: the right movies, saved and returned by /latest.
    expect(body.items.map((i: { movie: { title: string } }) => i.movie.title).sort()).toEqual(['Contact', 'Gravity'])
    expect(body).toMatchObject({ id: expect.any(String), createdAt: expect.any(String) })
    expect((await call('/api/recommendations/latest', { cookie })).body).toEqual(body)
  })

  it('validates count and mood', async () => {
    expect((await call('/api/recommendations', { method: 'POST', json: { count: 11 }, cookie })).status).toBe(400)
    expect((await call('/api/recommendations', { method: 'POST', json: { mood: 'x'.repeat(121) }, cookie })).status).toBe(400)
  })
})

it('answers unknown routes with a JSON 404 once signed in', async () => {
  const cookie = await signIn()
  expect(await call('/api/nope', { cookie })).toMatchObject({ status: 404, body: { message: 'No route for GET /api/nope' } })
})
