// TMDB client. Converts TMDB's response shapes into the frontend's MovieSummary / MovieDetails.
import { config } from './config'
import { fail } from './errors'
import type { MovieDetails, MovieSummary, Paginated } from './types'

const TIMEOUT_MS = 10_000
const TMDB_MAX_PAGE = 500 // TMDB refuses page > 500

interface TmdbSearchResult {
  id: number
  title: string
  release_date?: string
  poster_path: string | null
  overview?: string
  genre_ids?: number[]
  adult?: boolean
  vote_average?: number
  vote_count?: number
}

/** A movie from a TMDB list, with the audience score used to rank suggestions. */
export interface RankedMovie {
  movie: MovieSummary
  voteAverage: number
  voteCount: number
}

interface TmdbMovie {
  id: number
  title: string
  release_date?: string
  poster_path: string | null
  overview?: string
  genres?: { id: number; name: string }[]
  runtime?: number | null
  tagline?: string | null
  credits?: {
    cast?: { name: string; order: number }[]
    crew?: { name: string; job: string }[]
  }
}

class TmdbError extends Error {
  constructor(public status: number) {
    super(`TMDB responded with ${status}`)
  }
}

async function tmdb<T>(path: string, params: Record<string, string | number | undefined> = {}, signal?: AbortSignal): Promise<T> {
  const url = new URL(config.TMDB_API_URL.replace(/\/$/, '') + path)
  url.searchParams.set('language', 'en-US')
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }

  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${config.TMDB_TOKEN}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch (err) {
    if (signal?.aborted) throw err // the browser gave up on this request; nobody is waiting for an answer
    console.error('TMDB request failed:', err)
    fail(502, 'Couldn’t reach the movie database. Try again.')
  }

  if (!res.ok) {
    if (res.status === 401) {
      console.error('TMDB rejected the token. Check TMDB_TOKEN in server/.env (use the API Read Access Token).')
      fail(502, 'The movie database rejected the server’s API token.')
    }
    if (res.status === 429) fail(429, 'The movie database is busy. Wait a moment and try again.')
    if (res.status === 404) throw new TmdbError(404) // callers decide what "not found" means
    console.error(`TMDB ${path} responded with ${res.status}:`, await res.text().catch(() => ''))
    fail(502, 'The movie database had a problem. Try again.')
  }
  return (await res.json()) as T
}

// Search results carry genre ids only, so keep TMDB's id -> name list in memory.
let genreNames: Promise<Map<number, string>> | null = null
function genres(signal?: AbortSignal): Promise<Map<number, string>> {
  genreNames ??= tmdb<{ genres: { id: number; name: string }[] }>('/genre/movie/list', {}, signal)
    .then((res) => new Map(res.genres.map((g) => [g.id, g.name])))
    .catch((err: unknown) => {
      genreNames = null // retry on the next request
      throw err
    })
  return genreNames
}

const yearOf = (date?: string): number | null => (date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null)

function toSummary(m: TmdbSearchResult, names: Map<number, string>): MovieSummary {
  return {
    tmdbId: m.id,
    title: m.title,
    year: yearOf(m.release_date),
    posterPath: m.poster_path ?? null,
    overview: m.overview ?? '',
    genres: (m.genre_ids ?? []).map((id) => names.get(id)).filter((name): name is string => !!name),
  }
}

export async function searchMovies(
  query: string,
  page: number,
  options: { year?: number; signal?: AbortSignal } = {},
): Promise<Paginated<MovieSummary>> {
  const [res, names] = await Promise.all([
    tmdb<{ page: number; results: TmdbSearchResult[]; total_pages: number }>(
      '/search/movie',
      { query, page, include_adult: 'false', primary_release_year: options.year },
      options.signal,
    ),
    genres(options.signal),
  ])
  return {
    results: res.results.map((m) => toSummary(m, names)),
    page: res.page,
    totalPages: Math.min(res.total_pages, TMDB_MAX_PAGE),
  }
}

export async function getMovie(tmdbId: number, signal?: AbortSignal): Promise<MovieDetails> {
  let m: TmdbMovie
  try {
    m = await tmdb<TmdbMovie>(`/movie/${tmdbId}`, { append_to_response: 'credits' }, signal)
  } catch (err) {
    if (err instanceof TmdbError && err.status === 404) fail(404, 'That movie couldn’t be found.')
    throw err
  }
  const directors = (m.credits?.crew ?? []).filter((p) => p.job === 'Director').map((p) => p.name)
  return {
    tmdbId: m.id,
    title: m.title,
    year: yearOf(m.release_date),
    posterPath: m.poster_path ?? null,
    overview: m.overview ?? '',
    genres: (m.genres ?? []).map((g) => g.name),
    runtime: m.runtime || null, // TMDB uses 0 for "unknown"
    director: directors.length ? [...new Set(directors)].join(', ') : null,
    cast: [...(m.credits?.cast ?? [])].sort((a, b) => a.order - b.order).slice(0, 10).map((p) => p.name),
    tagline: m.tagline || null,
  }
}

async function rankedList(path: string, params: Record<string, string | number | undefined>): Promise<RankedMovie[]> {
  const [res, names] = await Promise.all([tmdb<{ results: TmdbSearchResult[] }>(path, params), genres()])
  return res.results
    .filter((m) => !m.adult)
    .map((m) => ({ movie: toSummary(m, names), voteAverage: m.vote_average ?? 0, voteCount: m.vote_count ?? 0 }))
}

/** TMDB's "people who liked this also liked" list, best match first. Falls back to "similar" when that list is empty. */
export async function relatedMovies(tmdbId: number): Promise<RankedMovie[]> {
  try {
    const recommended = await rankedList(`/movie/${tmdbId}/recommendations`, { page: 1 })
    return recommended.length ? recommended : await rankedList(`/movie/${tmdbId}/similar`, { page: 1 })
  } catch (err) {
    if (err instanceof TmdbError && err.status === 404) return [] // TMDB removed the movie; it just stops being a seed
    throw err
  }
}

// Feature films only: skips shorts and music videos (TMDB files Michael Jackson's "Thriller" under Horror).
const MIN_RUNTIME = 60

/** Well-reviewed movies, optionally in any of the given genres (TMDB genre names). */
export async function topRatedMovies(genreNames: string[] = []): Promise<RankedMovie[]> {
  const names = await genres()
  const ids = [...names].filter(([, name]) => genreNames.includes(name)).map(([id]) => id)
  return rankedList('/discover/movie', {
    with_genres: ids.length ? ids.join('|') : undefined, // "|" = any of these genres
    sort_by: 'vote_average.desc',
    // New releases open with fan-inflated scores from a few hundred votes; 2000 keeps the list to settled favourites.
    'vote_count.gte': 2000,
    'with_runtime.gte': MIN_RUNTIME,
    include_adult: 'false',
  })
}

export interface Keyword {
  id: number
  name: string
}

/**
 * TMDB keywords (tags such as "time travel" or "heist") matching the phrase, best first: the exact tag,
 * then the shortest tags containing the phrase ("heist" before "heist gone wrong").
 */
export async function findKeywords(phrase: string): Promise<Keyword[]> {
  const res = await tmdb<{ results?: Keyword[] }>('/search/keyword', { query: phrase, page: 1 })
  const wanted = phrase.toLowerCase()
  const results = res.results ?? []
  const exact = results.filter((k) => k.name.toLowerCase() === wanted)
  const containing = results
    .filter((k) => k.name.toLowerCase() !== wanted && k.name.toLowerCase().includes(wanted))
    .sort((a, b) => a.name.length - b.name.length)
  return [...exact, ...containing]
}

/** Well-reviewed movies tagged with a TMDB keyword. */
export function moviesWithKeyword(keywordId: number): Promise<RankedMovie[]> {
  return rankedList('/discover/movie', {
    with_keywords: keywordId,
    sort_by: 'vote_average.desc',
    'vote_count.gte': 200, // a keyword already narrows the list, so allow less famous titles than topRatedMovies
    'with_runtime.gte': MIN_RUNTIME,
    include_adult: 'false',
  })
}

export function summaryOf(movie: MovieDetails): MovieSummary {
  const { tmdbId, title, year, posterPath, overview, genres } = movie
  return { tmdbId, title, year, posterPath, overview, genres }
}
