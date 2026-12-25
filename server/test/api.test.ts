// End-to-end tests of the HTTP API, run in-process against an in-memory database and a fake TMDB.
import { generateSignedCookie } from 'hono/cookie'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLoginLimiter } from '../src/auth'
import { setPublicLimiter } from '../src/public-limit'
import { ADMIN_ID, users, type SqlDriver } from '../src/db'
import {
  call,
  fakeTmdb,
  HUMAN,
  PASSWORD,
  SESSION_SECRET,
  signIn,
  signUp,
  TURNSTILE_SECRET,
  USER_PASSWORD,
  useFreshDatabase,
  useTestConfig,
  type FakeMovie,
} from './helpers'

const MOVIES: FakeMovie[] = [
  { id: 1, title: 'Arrival', genres: ['Science Fiction', 'Drama'], year: 2016 },
  { id: 2, title: 'Interstellar', genres: ['Science Fiction'], year: 2014, runtime: 169 },
  { id: 3, title: 'Her', genres: ['Drama'], year: 2013, runtime: 126 },
  { id: 10, title: 'Contact', genres: ['Science Fiction', 'Drama'], year: 1997 },
  { id: 11, title: 'Gravity', genres: ['Science Fiction', 'Thriller'], year: 2013 },
]

let db: SqlDriver
beforeAll(() => useTestConfig())
beforeEach(() => {
  db = useFreshDatabase()
  fakeTmdb({ movies: MOVIES, related: { 1: [10, 11], 2: [10, 11], 3: [10] } })
})
afterEach(() => vi.unstubAllGlobals())

const login = (username: string, password: string, headers?: Record<string, string>) =>
  call('/api/auth/login', { method: 'POST', json: { username, password }, headers })

describe('sign-in', () => {
  it('keeps browsing public and every library private', async () => {
    expect((await call('/api/health')).status).toBe(200)
    expect((await call('/api/auth/session')).body).toEqual({ authenticated: false, user: null })
    expect((await call('/api/movies/search?q=a')).status).toBe(200)
    expect((await call('/api/movies/1')).status).toBe(200)

    const writes: [string, string, unknown?][] = [
      ['GET', '/api/library'],
      ['GET', '/api/library?status=watched'],
      ['PUT', '/api/library/1', { status: 'watched', rating: 5 }],
      ['DELETE', '/api/library/1'],
      ['GET', '/api/recommendations/latest'],
      ['PUT', '/api/account/password', { currentPassword: 'x', newPassword: 'long-enough' }],
      ['DELETE', '/api/account', { password: 'x' }],
      ['GET', '/api/admin/users'],
    ]
    for (const [method, path, json] of writes) {
      const { status, body } = await call(path, { method, json })
      expect(status, `${method} ${path}`).toBe(401)
      expect(body).toEqual({ message: 'Please sign in.' })
    }
  })

  it('signs the admin in with APP_PASSWORD, whatever the username’s case', async () => {
    for (const username of ['admin', 'Admin', ' ADMIN ']) {
      const { status, body } = await login(username, PASSWORD)
      expect(status, username).toBe(200)
      expect(body).toEqual({ authenticated: true, user: { username: 'admin', isAdmin: true } })
    }
  })

  it('gives the same answer for a wrong password and an unknown username', async () => {
    expect((await login('admin', '')).status).toBe(400)
    expect((await login('', PASSWORD)).status).toBe(400)
    for (const [username, password] of [['admin', 'nope'], ['nobody', PASSWORD]]) {
      const wrong = await login(username!, password!)
      expect(wrong.status).toBe(401)
      expect(wrong.body).toEqual({ message: 'Wrong username or password.' })
      expect(wrong.res.headers.get('set-cookie')).toBeNull()
    }
  })

  it('sets an HttpOnly, SameSite=Lax session cookie', async () => {
    const { res } = await login('admin', PASSWORD)
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/^movie_logs_session=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Max-Age=2592000/) // 30 days
    expect(cookie).not.toMatch(/Secure/) // plain http in tests; https requests get Secure
  })

  it('accepts the session cookie, and sign-out clears it', async () => {
    const cookie = await signIn()
    expect((await call('/api/auth/session', { cookie })).body).toEqual({
      authenticated: true,
      user: { username: 'admin', isAdmin: true },
    })
    expect((await call('/api/library', { cookie })).status).toBe(200)

    const out = await call('/api/auth/logout', { method: 'POST', cookie })
    expect(out.status).toBe(204)
    expect(out.res.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  })

  it('rejects tampered, expired, outdated and old-style cookies', async () => {
    const adminKey = `${SESSION_SECRET}\n${PASSWORD}`
    const make = async (value: string, key = adminKey) =>
      (await generateSignedCookie('movie_logs_session', value, key)).split(';')[0]!
    const soon = Date.now() + 60_000

    expect((await call('/api/library', { cookie: 'movie_logs_session=1:1:9999999999999.forged' })).status).toBe(401)
    expect((await call('/api/library', { cookie: await make(`1:1:${Date.now() - 1000}`) })).status).toBe(401) // expired
    expect((await call('/api/library', { cookie: await make(`1:2:${soon}`) })).status).toBe(401) // other version
    expect((await call('/api/library', { cookie: await make(`1:1:${soon}`, SESSION_SECRET) })).status).toBe(401) // users' key
    expect((await call('/api/library', { cookie: await make(String(soon)) })).status).toBe(401) // before accounts
    expect((await call('/api/library', { cookie: await make(`1:1:${soon}`) })).status).toBe(200)
  })

  it('throttles an IP after 10 wrong passwords, without blocking other IPs', async () => {
    for (let i = 0; i < 10; i++) expect((await login('admin', 'wrong', { 'cf-connecting-ip': '203.0.113.7' })).status).toBe(401)

    const blocked = await login('admin', PASSWORD, { 'cf-connecting-ip': '203.0.113.7' })
    expect(blocked.status).toBe(429)
    expect(blocked.body.message).toMatch(/Too many wrong passwords/)
    expect((await login('admin', PASSWORD, { 'cf-connecting-ip': '203.0.113.8' })).status).toBe(200)
  })
})

describe('sign-up', () => {
  const signup = (json: Record<string, unknown>, headers?: Record<string, string>) =>
    call('/api/auth/signup', { method: 'POST', json: { password: USER_PASSWORD, turnstileToken: HUMAN, ...json }, headers })

  it('creates an account, signs it in, and stores only a salted hash of the password', async () => {
    const fetchMock = fakeTmdb({ movies: MOVIES })
    const { status, body, res } = await signup({ username: '  Sam_1 ' }, { 'cf-connecting-ip': '198.51.100.30' })
    expect(status).toBe(201)
    expect(body).toEqual({ authenticated: true, user: { username: 'sam_1', isAdmin: false } }) // stored lowercase
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!
    expect((await call('/api/library', { cookie })).body).toEqual([])

    const turnstile = fetchMock.mock.calls.find(([u]) => String(u).includes('challenges.cloudflare.com'))!
    expect(JSON.parse(String(turnstile[1]!.body))).toEqual({
      secret: TURNSTILE_SECRET,
      response: HUMAN,
      remoteip: '198.51.100.30',
    })

    const stored = (await users.byUsername('sam_1'))!
    expect(stored.passwordHash).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
    expect(stored.passwordHash).not.toContain(USER_PASSWORD)
    expect((await login('SAM_1', USER_PASSWORD)).status).toBe(200)
  })

  it('checks the username and password', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ username: 'ab' }, 'username: Use 3–20 letters, numbers or underscores.'],
      [{ username: 'a'.repeat(21) }, 'username: Use 3–20 letters, numbers or underscores.'],
      [{ username: 'two words' }, 'username: Use 3–20 letters, numbers or underscores.'],
      [{ username: 'émile' }, 'username: Use 3–20 letters, numbers or underscores.'],
      [{ username: 'Admin' }, 'username: That username isn’t available.'],
      [{ username: 'root' }, 'username: That username isn’t available.'],
      [{ username: 'sam', password: 'short' }, 'password: Use at least 8 characters.'],
      [{ username: 'longname1', password: 'LongName1' }, 'password: Don’t use your username as your password.'],
      [{ username: 'sam', turnstileToken: '' }, 'turnstileToken: Complete the “are you human” check.'],
    ]
    for (const [json, message] of cases) expect(await signup(json), JSON.stringify(json)).toMatchObject({ status: 400, body: { message } })
  })

  it('refuses a taken username, in any case', async () => {
    await signUp('sam')
    expect(await signup({ username: 'SAM' })).toMatchObject({ status: 409, body: { message: 'That username is taken. Try another.' } })
  })

  it('requires the Turnstile check to pass', async () => {
    const res = await signup({ username: 'robot', turnstileToken: 'bot-token' })
    expect(res).toMatchObject({ status: 400, body: { message: 'The “are you human” check didn’t pass. Try it again.' } })
    expect(await users.byUsername('robot')).toBeNull()
  })

  it('is switched off until TURNSTILE_SECRET_KEY is set', async () => {
    useTestConfig({ TURNSTILE_SECRET_KEY: '' })
    try {
      expect(await signup({ username: 'sam' })).toMatchObject({ status: 503, body: { message: 'Sign-up isn’t available yet.' } })
    } finally {
      useTestConfig()
    }
  })
})

describe('shared sign-in limiter (Cloudflare LOGIN_LIMITER)', () => {
  afterEach(() => setLoginLimiter(null))
  const headers = { 'cf-connecting-ip': '198.51.100.9' }

  it('counts sign-ins and sign-ups per client IP, before checking anything else', async () => {
    const limiter = vi.fn(async () => true)
    setLoginLimiter(limiter)
    expect((await login('admin', PASSWORD, headers)).status).toBe(200)
    await call('/api/auth/signup', { method: 'POST', json: { username: 'sam', password: USER_PASSWORD, turnstileToken: HUMAN }, headers })
    expect(limiter.mock.calls).toEqual([['login:198.51.100.9'], ['signup:198.51.100.9']])
  })

  it('refuses even the right password, or a valid sign-up, once the IP is over the limit', async () => {
    setLoginLimiter(async () => false)
    const res = await login('admin', PASSWORD, headers)
    expect(res).toMatchObject({ status: 429, body: { message: 'Too many sign-in attempts. Wait a minute and try again.' } })
    expect(res.res.headers.get('set-cookie')).toBeNull()
    const up = await call('/api/auth/signup', { method: 'POST', json: { username: 'sam', password: USER_PASSWORD, turnstileToken: HUMAN }, headers })
    expect(up).toMatchObject({ status: 429, body: { message: 'Too many sign-up attempts. Wait a minute and try again.' } })
  })

  it('still lets people in if the limiter itself fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    setLoginLimiter(async () => {
      throw new Error('limiter down')
    })
    expect((await login('admin', PASSWORD, headers)).status).toBe(200)
    expect(logged).toHaveBeenCalled()
  })
})

describe('rate limit (Cloudflare PUBLIC_LIMITER)', () => {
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
      ['ip:198.51.100.20', 1],
      ['ip:198.51.100.20', 1],
      ['ip:198.51.100.20', 5],
    ])
  })

  it('charges signed-in users per account, including library saves', async () => {
    const cookie = await signUp('sam')
    const id = (await users.byUsername('sam'))!.id
    const limiter = vi.fn(async () => true)
    setPublicLimiter(limiter)
    await call('/api/movies/search?q=a', { cookie, headers })
    await call('/api/library/1', { method: 'PUT', json: { status: 'wishlist' }, cookie, headers })
    expect(limiter.mock.calls).toEqual([
      [`user:${id}`, 1],
      [`user:${id}`, 1],
    ])
  })

  it('answers 429 once the allowance is used up', async () => {
    setPublicLimiter(async () => false)
    const res = await call('/api/movies/search?q=a', { headers })
    expect(res).toMatchObject({ status: 429, body: { message: 'Too many requests. Wait a minute and try again.' } })
  })

  it('never limits the admin, and lets requests through if the limiter fails', async () => {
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

describe('library runtimes (for the total watch time)', () => {
  let cookie: string
  beforeEach(async () => (cookie = await signIn()))
  const put = (id: number, json: unknown) => call(`/api/library/${id}`, { method: 'PUT', json, cookie })
  const runtimes = async () => {
    const { status, body } = await call('/api/library', { cookie })
    expect(status).toBe(200)
    return Object.fromEntries((body as { tmdbId: number; runtime: number | null }[]).map((e) => [e.tmdbId, e.runtime]))
  }
  // How migration 0005 leaves the rows saved before it: no runtime, not looked up yet.
  const forgetRuntimes = () => db.run('UPDATE library_entries SET runtime = NULL, runtime_checked = 0')
  const detailCalls = (fetchMock: ReturnType<typeof fakeTmdb>) =>
    fetchMock.mock.calls.filter(([u]) => /\/movie\/\d+$/.test(new URL(String(u)).pathname)).length

  it('stores the runtime from TMDB on the first save (null when TMDB doesn’t know it) and reuses it after', async () => {
    expect((await put(2, { status: 'watched' })).body.runtime).toBe(169)
    expect((await put(1, { status: 'watched' })).body.runtime).toBeNull()

    const fetchMock = fakeTmdb({ movies: MOVIES })
    expect((await put(2, { status: 'watched', rating: 4 })).body.runtime).toBe(169)
    expect((await put(1, { status: 'watched', rating: 4 })).body.runtime).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await runtimes()).toEqual({ 1: null, 2: 169 })
  })

  it('looks up, once, the runtimes of movies saved before runtimes were stored', async () => {
    await put(1, { status: 'watched' })
    await put(2, { status: 'watched' })
    await put(3, { status: 'wishlist' })
    await forgetRuntimes()

    expect(await runtimes()).toEqual({ 1: null, 2: 169, 3: 126 })
    const fetchMock = fakeTmdb({ movies: MOVIES })
    expect(await runtimes()).toEqual({ 1: null, 2: 169, 3: 126 })
    expect(fetchMock).not.toHaveBeenCalled() // including movie 1, whose runtime TMDB doesn't know
  })

  it('gets the runtime when a movie saved before runtimes were stored is saved again, keeping its cached details', async () => {
    await put(2, { status: 'wishlist' })
    await forgetRuntimes()
    const { body } = await put(2, { status: 'watched' })
    expect(body).toMatchObject({ status: 'watched', runtime: 169, movie: { title: 'Interstellar' } })
  })

  it('stops asking about a movie TMDB no longer has, and retries other failures next time', async () => {
    await put(2, { status: 'watched' })
    await put(3, { status: 'watched' })
    await forgetRuntimes()

    fakeTmdb({ movies: MOVIES.filter((m) => m.id !== 2) }) // TMDB deleted movie 2
    expect(await runtimes()).toEqual({ 2: null, 3: 126 })

    await forgetRuntimes()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeTmdb({ movies: MOVIES, fail: { status: 500 } })
    expect(await runtimes()).toEqual({ 2: null, 3: null }) // the library still lists
    expect(logged.mock.calls.filter(([msg]) => String(msg).includes('trying again next time'))).toHaveLength(2)
    logged.mockRestore()

    fakeTmdb({ movies: MOVIES })
    expect(await runtimes()).toEqual({ 2: 169, 3: 126 })
  })

  it('looks up at most 20 movies per listing, watched ones first', async () => {
    const add = (id: number, status: string) =>
      db.run(
        `INSERT INTO library_entries (user_id, tmdb_id, status, updated_at, movie) VALUES (?, ?, ?, '2026-01-01', '{}')`,
        [ADMIN_ID, id, status],
      )
    for (let id = 100; id < 120; id++) await add(id, 'wishlist') // TMDB doesn't have these
    await add(2, 'watched')
    await add(3, 'watched')

    let fetchMock = fakeTmdb({ movies: MOVIES })
    const first = await runtimes()
    expect(detailCalls(fetchMock)).toBe(20)
    expect([first[2], first[3]]).toEqual([169, 126])

    fetchMock = fakeTmdb({ movies: MOVIES })
    await runtimes()
    expect(detailCalls(fetchMock)).toBe(2)
    fetchMock = fakeTmdb({ movies: MOVIES })
    await runtimes()
    expect(detailCalls(fetchMock)).toBe(0)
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

describe('privacy between accounts', () => {
  const put = (cookie: string, id: number, json: unknown) => call(`/api/library/${id}`, { method: 'PUT', json, cookie })
  const ids = async (cookie: string) => ((await call('/api/library', { cookie })).body as { tmdbId: number }[]).map((e) => e.tmdbId)

  it('keeps each library to its own account', async () => {
    const admin = await signIn()
    const sam = await signUp('sam')
    await put(admin, 1, { status: 'watched', rating: 5, notes: 'mine' })
    await put(sam, 1, { status: 'wishlist' })
    await put(sam, 2, { status: 'wishlist' })

    expect(await ids(admin)).toEqual([1])
    expect((await ids(sam)).sort()).toEqual([1, 2])
    const adminEntry = (await call('/api/library', { cookie: admin })).body[0]
    expect(adminEntry).toMatchObject({ status: 'watched', rating: 5, notes: 'mine' }) // sam's save didn't touch it

    await call('/api/library/1', { method: 'DELETE', cookie: sam })
    expect(await ids(admin)).toEqual([1])
    expect(await ids(sam)).toEqual([2])
  })

  it('keeps saved suggestions to their own account', async () => {
    fakeTmdb({ ...{ movies: MOVIES }, discover: () => [10] })
    const admin = await signIn()
    const sam = await signUp('sam')
    expect((await call('/api/recommendations', { method: 'POST', json: { count: 1 }, cookie: admin })).status).toBe(200)
    expect((await call('/api/recommendations/latest', { cookie: admin })).status).toBe(200)
    expect((await call('/api/recommendations/latest', { cookie: sam })).status).toBe(404)
  })

  it('never lets a cookie be edited to another account', async () => {
    const sam = await signUp('sam')
    await signUp('kim')
    const kimId = (await users.byUsername('kim'))!.id
    // Same signature, other user id: the signature no longer matches.
    const forged = sam.replace(/=(\d+)%3A/, `=${kimId}%3A`).replace(/=(\d+):/, `=${kimId}:`)
    expect(forged).not.toBe(sam)
    expect((await call('/api/auth/session', { cookie: forged })).body).toEqual({ authenticated: false, user: null })
  })

  it('signs only the admin out when APP_PASSWORD changes', async () => {
    const admin = await signIn()
    const sam = await signUp('sam')
    useTestConfig({ APP_PASSWORD: 'a-brand-new-admin-password' })
    try {
      expect((await call('/api/library', { cookie: admin })).status).toBe(401)
      expect((await call('/api/library', { cookie: sam })).status).toBe(200)
    } finally {
      useTestConfig()
    }
  })

  it('uses Claude for the admin only: other accounts get free suggestions even with SUGGESTIONS=claude', async () => {
    const sam = await signUp('sam')
    for (const [id, rating] of [[1, 5], [2, 4], [3, 2]] as const) {
      await call(`/api/library/${id}`, { method: 'PUT', json: { status: 'watched', rating }, cookie: sam })
    }
    useTestConfig({ SUGGESTIONS: 'claude' })
    try {
      const fetchMock = fakeTmdb({ movies: MOVIES, related: { 1: [10, 11], 2: [10, 11], 3: [10] } })
      const { status, body } = await call('/api/recommendations', { method: 'POST', json: { count: 2 }, cookie: sam })
      expect(status).toBe(200)
      expect(body.personalized).toBe(true)
      expect(fetchMock.mock.calls.every(([u]) => String(u).startsWith('https://tmdb.test/'))).toBe(true)
    } finally {
      useTestConfig()
    }
  })
})

describe('your account', () => {
  const changePassword = (cookie: string, currentPassword: string, newPassword: string) =>
    call('/api/account/password', { method: 'PUT', json: { currentPassword, newPassword }, cookie })

  it('changes the password, keeps this browser signed in, and signs out other sessions', async () => {
    const here = await signUp('sam')
    const elsewhere = await signIn('sam', USER_PASSWORD)

    expect(await changePassword(here, 'wrong-password', 'new-password-2')).toMatchObject({
      status: 400,
      body: { message: 'currentPassword: That isn’t your current password.' },
    })
    expect((await changePassword(here, USER_PASSWORD, 'short')).status).toBe(400)
    expect((await changePassword(here, USER_PASSWORD, 'SAM')).status).toBe(400)

    const { status, res } = await changePassword(here, USER_PASSWORD, 'new-password-2')
    expect(status).toBe(204)
    const renewed = res.headers.get('set-cookie')!.split(';')[0]!
    expect((await call('/api/library', { cookie: renewed })).status).toBe(200)
    expect((await call('/api/library', { cookie: here })).status).toBe(401) // the old cookie carries the old version
    expect((await call('/api/library', { cookie: elsewhere })).status).toBe(401)
    expect((await login('sam', USER_PASSWORD)).status).toBe(401)
    expect((await login('sam', 'new-password-2')).status).toBe(200)
  })

  it('deletes the account and everything in it, after checking the password', async () => {
    const sam = await signUp('sam')
    await call('/api/library/1', { method: 'PUT', json: { status: 'watched', rating: 4 }, cookie: sam })

    expect((await call('/api/account', { method: 'DELETE', json: { password: 'wrong-password' }, cookie: sam })).status).toBe(400)
    const { status, res } = await call('/api/account', { method: 'DELETE', json: { password: USER_PASSWORD }, cookie: sam })
    expect(status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/)

    expect((await call('/api/library', { cookie: sam })).status).toBe(401)
    expect((await login('sam', USER_PASSWORD)).status).toBe(401)
    expect((await call('/api/admin/users', { cookie: await signIn() })).body.map((u: { username: string }) => u.username)).toEqual(['admin'])
    await signUp('sam') // the name is free again, with an empty library
    expect((await call('/api/library', { cookie: await signIn('sam', USER_PASSWORD) })).body).toEqual([])
  })

  it('never hands a deleted account’s id, or its old cookies, to a new account', async () => {
    const old = await signUp('sam')
    const oldId = (await users.byUsername('sam'))!.id
    await call('/api/account', { method: 'DELETE', json: { password: USER_PASSWORD }, cookie: old })
    await signUp('kim')
    expect((await users.byUsername('kim'))!.id).toBeGreaterThan(oldId)
    expect((await call('/api/auth/session', { cookie: old })).body).toEqual({ authenticated: false, user: null })
  })

  it('leaves the admin password to APP_PASSWORD and never deletes the admin', async () => {
    const admin = await signIn()
    expect((await changePassword(admin, PASSWORD, 'new-password-2')).body.message).toMatch(/APP_PASSWORD/)
    const del = await call('/api/account', { method: 'DELETE', json: { password: PASSWORD }, cookie: admin })
    expect(del).toMatchObject({ status: 400, body: { message: 'The admin account can’t be deleted.' } })
    expect((await login('admin', PASSWORD)).status).toBe(200)
  })
})

describe('admin', () => {
  it('is for the admin only', async () => {
    const sam = await signUp('sam')
    const res = await call('/api/admin/users', { cookie: sam })
    expect(res).toMatchObject({ status: 403, body: { message: 'Only the admin can do that.' } })
    expect((await call('/api/admin/users/1', { method: 'DELETE', cookie: sam })).status).toBe(403)
  })

  it('lists accounts with how many movies each saved, but not which', async () => {
    const admin = await signIn()
    const sam = await signUp('sam')
    await call('/api/library/1', { method: 'PUT', json: { status: 'watched', rating: 4 }, cookie: sam })
    await call('/api/library/2', { method: 'PUT', json: { status: 'wishlist' }, cookie: sam })

    const { status, body } = await call('/api/admin/users', { cookie: admin })
    expect(status).toBe(200)
    expect(body).toEqual([
      { id: expect.any(Number), username: 'sam', isAdmin: false, createdAt: expect.any(String), libraryCount: 2 },
      { id: 1, username: 'admin', isAdmin: true, createdAt: expect.any(String), libraryCount: 0 },
    ])
  })

  it('resets a forgotten password and signs that account out', async () => {
    const admin = await signIn()
    const sam = await signUp('sam')
    const id = (await users.byUsername('sam'))!.id
    const reset = (target: number, newPassword: string) =>
      call(`/api/admin/users/${target}/password`, { method: 'PUT', json: { newPassword }, cookie: admin })

    expect((await reset(id, 'short')).status).toBe(400)
    expect((await reset(id, 'given-by-admin')).status).toBe(204)
    expect((await call('/api/library', { cookie: sam })).status).toBe(401)
    expect((await login('sam', 'given-by-admin')).status).toBe(200)

    expect((await reset(1, 'given-by-admin')).status).toBe(400) // not the admin itself
    expect((await reset(9999, 'given-by-admin')).status).toBe(404)
  })

  it('deletes an account and its data, but never the admin', async () => {
    const admin = await signIn()
    const sam = await signUp('sam')
    await call('/api/library/1', { method: 'PUT', json: { status: 'watched', rating: 4 }, cookie: sam })
    const id = (await users.byUsername('sam'))!.id

    expect((await call(`/api/admin/users/${id}`, { method: 'DELETE', cookie: admin })).status).toBe(204)
    expect((await call('/api/library', { cookie: sam })).status).toBe(401)
    expect((await call('/api/admin/users', { cookie: admin })).body).toHaveLength(1)
    expect((await call(`/api/admin/users/${id}`, { method: 'DELETE', cookie: admin })).status).toBe(404)
    expect((await call('/api/admin/users/1', { method: 'DELETE', cookie: admin })).status).toBe(400)
  })
})
