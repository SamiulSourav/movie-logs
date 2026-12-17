// The free TMDB-based suggestion ranking (src/suggest/tmdb.ts).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { keywordPhrases, moodGenres, suggestFromText, suggestFromTmdb } from '../src/suggest/tmdb'
import { entry, fakeTmdb, GENRES, useTestConfig, type FakeMovie } from './helpers'

const MOVIES: FakeMovie[] = [
  { id: 1, title: 'Arrival', genres: ['Science Fiction', 'Drama'] },
  { id: 2, title: 'Interstellar', genres: ['Science Fiction', 'Drama'] },
  { id: 3, title: 'Transformers', genres: ['Action', 'Science Fiction'] },
  { id: 10, title: 'Contact', genres: ['Science Fiction', 'Drama'] },
  { id: 11, title: 'Blade Runner 2049', genres: ['Science Fiction'] },
  { id: 12, title: 'Loud Action', genres: ['Action'] },
  { id: 13, title: 'Adult Film', genres: ['Drama'], adult: true },
  { id: 14, title: 'Gravity', genres: ['Science Fiction', 'Thriller'] },
  { id: 15, title: 'Bumblebee', genres: ['Action'] },
  { id: 20, title: 'Comedy A', genres: ['Comedy'] },
  { id: 21, title: 'Comedy B', genres: ['Comedy'] },
  { id: 30, title: 'The Godfather', genres: ['Crime', 'Drama'] },
  { id: 40, title: 'Heist Drama', genres: ['Crime', 'Drama'] },
  { id: 41, title: 'Heist Comedy', genres: ['Comedy', 'Crime'] },
]

const LIBRARY = [
  entry(1, 'Arrival', ['Science Fiction', 'Drama'], 5),
  entry(2, 'Interstellar', ['Science Fiction', 'Drama'], 4),
  entry(3, 'Transformers', ['Action', 'Science Fiction'], 1),
]

const titles = (items: { movie: { title: string } }[]) => items.map((i) => i.movie.title)

beforeAll(() => useTestConfig())
afterEach(() => vi.unstubAllGlobals())

describe('suggestFromTmdb', () => {
  it('ranks movies that several liked movies point to first, and names them in the reason', async () => {
    fakeTmdb({ movies: MOVIES, related: { 1: [10, 11, 2, 12], 2: [11, 10, 14], 3: [15] } })
    const items = await suggestFromTmdb(LIBRARY, 3, undefined, new Set())
    expect(titles(items)).toEqual(['Contact', 'Blade Runner 2049', 'Gravity'])
    expect(items[0]!.reason).toBe('Often recommended alongside Arrival and Interstellar, which you rated highly.')
    expect(items[2]!.reason).toBe('Often recommended to people who liked Interstellar.')
  })

  it('never suggests library or adult movies, and never starts from a disliked movie', async () => {
    const fetchMock = fakeTmdb({ movies: MOVIES, related: { 1: [2, 13, 10], 2: [1, 10], 3: [15] } })
    const items = await suggestFromTmdb(LIBRARY, 5, undefined, new Set())
    expect(titles(items)).toEqual(['Contact'])
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/movie/3/'))).toBe(false)
  })

  it('pushes genres you rated low down the list', async () => {
    // Loud Action is first in Arrival's list, but Action is the genre of a 1-star movie.
    fakeTmdb({ movies: MOVIES, related: { 1: [12, 11], 2: [] }, similar: { 2: [] } })
    expect(titles(await suggestFromTmdb(LIBRARY, 2, undefined, new Set()))).toEqual(['Blade Runner 2049', 'Loud Action'])
  })

  it('falls back to "similar" when a movie has no recommendations', async () => {
    fakeTmdb({ movies: MOVIES, related: { 1: [], 2: [] }, similar: { 1: [14] } })
    expect(titles(await suggestFromTmdb(LIBRARY, 3, undefined, new Set()))).toEqual(['Gravity'])
  })

  it('uses a mood to boost matching genres and add well-reviewed ones', async () => {
    const fetchMock = fakeTmdb({
      movies: MOVIES,
      related: { 1: [10, 11], 2: [10] },
      discover: (genres) => (genres === String(GENRES.Comedy) ? [20, 21] : []),
    })
    const items = await suggestFromTmdb(LIBRARY, 2, 'something funny', new Set())
    expect(titles(items).sort()).toEqual(['Comedy A', 'Comedy B'])
    expect(items[0]!.reason).toBe('A well-reviewed pick for “something funny”.')
    const discover = fetchMock.mock.calls.map(([u]) => new URL(String(u))).find((u) => u.pathname.endsWith('/discover/movie'))!
    expect(discover.searchParams.get('vote_count.gte')).toBe('2000') // new releases' early scores are inflated
    expect(discover.searchParams.get('with_runtime.gte')).toBe('60') // feature films, not shorts or music videos
  })

  it('puts the previous batch at the back so a new click shows new movies', async () => {
    fakeTmdb({ movies: MOVIES, related: { 1: [10, 11, 14], 2: [10, 11] } })
    expect(titles(await suggestFromTmdb(LIBRARY, 2, undefined, new Set([10, 11])))).toEqual(['Gravity', 'Contact'])
  })

  it('falls back to widely loved movies when nothing is rated 3 or higher', async () => {
    fakeTmdb({ movies: MOVIES, discover: (genres) => (genres === null ? [30] : []) })
    const items = await suggestFromTmdb([entry(3, 'Transformers', ['Action'], 1)], 3, undefined, new Set())
    expect(titles(items)).toEqual(['The Godfather'])
    expect(items[0]!.reason).toBe('Widely loved, with a 7.5/10 audience score.')
  })

  it('reports when there is nothing new to suggest', async () => {
    fakeTmdb({ movies: MOVIES, related: { 1: [2], 2: [1] } })
    await expect(suggestFromTmdb(LIBRARY, 3, undefined, new Set())).rejects.toMatchObject({ status: 422 })
  })
})

describe('moodGenres', () => {
  it.each([
    ['something funny and light', ['Comedy']],
    ['a scary sci-fi', ['Horror', 'Science Fiction']],
    ['tense heist', ['Thriller', 'Crime']],
    ['Star Wars', []], // "wars" is not the War genre
    ['', []],
    [undefined, []],
  ])('%s -> %j', (mood, genres) => {
    expect(moodGenres(mood).sort()).toEqual([...genres].sort())
  })
})

describe('keywordPhrases', () => {
  it.each([
    ['something about time travel', ['time travel']],
    ['a funny heist under two hours', ['heist']],
    ['based on a true story', ['true story']],
    ['scary movie with zombies, set in space', ['zombies', 'space']],
    ['something light', []],
    ['', []],
  ])('%s -> %j', (text, phrases) => {
    expect(keywordPhrases(text)).toEqual(phrases)
  })

  it('keeps at most 2 phrases', () => {
    expect(keywordPhrases('pirates and robots and dinosaurs')).toEqual(['pirates', 'robots'])
  })
})

describe('suggestFromText', () => {
  const KEYWORDS = [
    { id: 1, name: 'time travel' },
    { id: 2, name: 'time travel paradox' },
    { id: 3, name: 'revenge' },
  ]

  it('prefers the exact TMDB keyword over longer ones containing it', async () => {
    fakeTmdb({ movies: MOVIES, keywords: KEYWORDS, keywordMovies: { 1: [10], 2: [11] } })
    const items = await suggestFromText('time travel', 3, new Set(), new Set())
    expect(titles(items)).toEqual(['Contact'])
    expect(items[0]!.reason).toBe('A well-reviewed “time travel” movie.')
  })

  it('tries the last words of a phrase that is not a keyword itself', async () => {
    const fetchMock = fakeTmdb({ movies: MOVIES, keywords: KEYWORDS, keywordMovies: { 3: [14] } })
    expect(titles(await suggestFromText('slow burn revenge', 3, new Set(), new Set()))).toEqual(['Gravity'])
    const queries = fetchMock.mock.calls
      .map(([u]) => new URL(String(u)))
      .filter((u) => u.pathname.endsWith('/search/keyword'))
      .map((u) => u.searchParams.get('query'))
    expect(queries).toEqual(['slow burn revenge', 'revenge'])
  })

  it('skips a matching tag with no well-reviewed movies for the next one', async () => {
    // Real TMDB: "true story" exists but is nearly empty; "based on true story" is the useful tag.
    const keywords = [
      { id: 7, name: 'true story' },
      { id: 8, name: 'based on true story' },
    ]
    fakeTmdb({ movies: MOVIES, keywords, keywordMovies: { 8: [11] } })
    const items = await suggestFromText('based on a true story', 3, new Set(), new Set())
    expect(titles(items)).toEqual(['Blade Runner 2049'])
    expect(items[0]!.reason).toBe('A well-reviewed “based on true story” movie.')
  })

  it('falls back to widely loved movies when the matching tags have no well-reviewed movies', async () => {
    fakeTmdb({ movies: MOVIES, keywords: KEYWORDS, discover: (genres) => (genres === null ? [30] : []) })
    const items = await suggestFromText('revenge', 3, new Set(), new Set())
    expect(titles(items)).toEqual(['The Godfather'])
    expect(items[0]!.reason).toBe('Widely loved, with a 7.5/10 audience score.')
  })

  it('combines keywords with mood genres and boosts movies that fit both', async () => {
    fakeTmdb({
      movies: MOVIES,
      keywords: KEYWORDS,
      keywordMovies: { 1: [10, 14] },
      discover: (genres) => (genres === String(GENRES.Thriller) ? [14] : []),
    })
    expect(titles(await suggestFromText('a tense time travel', 2, new Set(), new Set()))).toEqual(['Gravity', 'Contact'])
  })

  it('boosts per matching genre, so every word of the mood counts', async () => {
    // "heist" also means Crime, which both have; "funny" (Comedy) has to decide the order.
    fakeTmdb({ movies: MOVIES, keywords: [{ id: 4, name: 'heist' }], keywordMovies: { 4: [40, 41] } })
    expect(titles(await suggestFromText('a funny heist', 2, new Set(), new Set()))).toEqual(['Heist Comedy', 'Heist Drama'])
  })

  it('leaves out excluded (library) movies and adult titles', async () => {
    fakeTmdb({ movies: MOVIES, discover: () => [13, 10, 30] })
    expect(titles(await suggestFromText(undefined, 5, new Set([10]), new Set()))).toEqual(['The Godfather'])
  })

  it('reports when nothing matches', async () => {
    fakeTmdb({ movies: MOVIES })
    await expect(suggestFromText('xyzzy', 3, new Set(), new Set())).rejects.toMatchObject({ status: 422 })
  })
})
