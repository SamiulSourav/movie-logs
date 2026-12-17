// Free suggestions from TMDB data only: no AI, no per-request cost.
//
// 1. Your highest-rated movies are the "seeds". For each one, TMDB's "people who liked this also liked" list is fetched.
// 2. A movie scores higher the more seeds recommend it, the higher you rated those seeds, and the nearer the top of their lists it sits.
// 3. Your ratings also give each genre a taste score, so genres you rate low sink and genres you rate high rise.
// 4. A mood like "something funny" maps to genres (Comedy), which are boosted, with extra well-reviewed movies from those genres added.
// 5. Movies in your library are dropped. Movies from your last batch go to the back, so "Get new suggestions" shows new ones.
import { fail } from '../errors'
import { findKeywords, moviesWithKeyword, relatedMovies, topRatedMovies, type Keyword, type RankedMovie } from '../tmdb'
import type { LibraryEntry, MovieSummary, Recommendation } from '../types'

const MAX_SEEDS = 10 // one TMDB call per seed

// Words in the mood text -> TMDB genre names. Anything else in the mood is ignored.
const MOOD_GENRES: [RegExp, string[]][] = [
  [/\b(funny|comed(y|ies)|laugh\w*|hilarious|silly|light(hearted)?|feel[- ]?good|cheer\w*|fun)\b/, ['Comedy']],
  [/\b(scary|horror|creepy|spooky|frightening|terrify\w*)\b/, ['Horror']],
  [/\b(romantic|romance|love story|date night)\b/, ['Romance']],
  [/\b(action|explosive|fights?|adrenaline)\b/, ['Action']],
  [/\b(thrillers?|thrilling|tense|suspense\w*|edge of)\b/, ['Thriller']],
  [/\b(myster(y|ies)|whodunn?it|detective)\b/, ['Mystery']],
  [/\b(sci[- ]?fi|science fiction|space|futur\w*|aliens?)\b/, ['Science Fiction']],
  [/\b(animated|animation|anime|cartoons?|pixar|ghibli)\b/, ['Animation']],
  [/\b(family|kids?|children)\b/, ['Family']],
  [/\b(documentar(y|ies)|docs?)\b/, ['Documentary']],
  [/\b(war)\b/, ['War']],
  [/\b(westerns?|cowboys?)\b/, ['Western']],
  [/\b(fantasy|magic\w*|dragons?)\b/, ['Fantasy']],
  [/\b(crime|heists?|gangsters?|mob)\b/, ['Crime']],
  [/\b(musicals?|music)\b/, ['Music']],
  [/\b(histor(y|ical)|period piece)\b/, ['History']],
  [/\b(adventures?|epic|quest)\b/, ['Adventure']],
  [/\b(drama|emotional|sad|cry|moving|tearjerker)\b/, ['Drama']],
]

export function moodGenres(mood: string | undefined): string[] {
  if (!mood) return []
  const text = mood.toLowerCase()
  return [...new Set(MOOD_GENRES.filter(([pattern]) => pattern.test(text)).flatMap(([, genres]) => genres))]
}

interface Candidate extends RankedMovie {
  score: number
  seeds: LibraryEntry[] // the rated movies that led here
}

const seedWeight = (rating: number) => rating - 2.5 // 5 -> 2.5, 4 -> 1.5, 3 -> 0.5

/** Average of (rating - 3) over the rated movies in each genre: above 0 = you rate it well, below 0 = you don't. */
function genreTaste(rated: LibraryEntry[]): (movie: MovieSummary) => number {
  const totals = new Map<string, { sum: number; n: number }>()
  for (const e of rated) {
    for (const g of e.movie.genres) {
      const t = totals.get(g) ?? { sum: 0, n: 0 }
      t.sum += (e.rating ?? 3) - 3
      t.n += 1
      totals.set(g, t)
    }
  }
  return (movie) => {
    const known = movie.genres.map((g) => totals.get(g)).filter((t) => t !== undefined)
    return known.length ? known.reduce((acc, t) => acc + t.sum / t.n, 0) / known.length : 0
  }
}

const verb = (rating: number | null) => (rating === 5 ? 'loved' : rating === 4 ? 'liked' : 'enjoyed')

function reasonFor(c: Candidate, mood: string | undefined, matchesMood: boolean): string {
  const [a, b] = [...c.seeds].sort((x, y) => (y.rating ?? 0) - (x.rating ?? 0))
  let reason: string
  if (a && b) reason = `Often recommended alongside ${a.movie.title} and ${b.movie.title}, which you rated highly.`
  else if (a) reason = `Often recommended to people who ${verb(a.rating)} ${a.movie.title}.`
  else if (matchesMood && mood) reason = `A well-reviewed pick for “${mood}”.`
  else reason = `Widely loved, with a ${c.voteAverage.toFixed(1)}/10 audience score.`
  if (a && matchesMood && mood) reason += ` It also fits “${mood}”.`
  return reason
}

export async function suggestFromTmdb(
  entries: LibraryEntry[],
  count: number,
  mood: string | undefined,
  lastBatch: Set<number>,
): Promise<Recommendation[]> {
  const rated = entries.filter((e) => e.rating !== null)
  const tasteOf = genreTaste(rated)
  const wanted = moodGenres(mood)
  const fitsMood = (m: MovieSummary) => wanted.length > 0 && m.genres.some((g) => wanted.includes(g))

  // Seeds: 4-5 star movies, most recently updated first among equal ratings. Fall back to 3 stars.
  const byRating = (x: LibraryEntry, y: LibraryEntry) => (y.rating ?? 0) - (x.rating ?? 0) || y.updatedAt.localeCompare(x.updatedAt)
  let seeds = rated.filter((e) => (e.rating ?? 0) >= 4).sort(byRating)
  if (!seeds.length) seeds = rated.filter((e) => e.rating === 3).sort(byRating)
  seeds = seeds.slice(0, MAX_SEEDS)

  const [related, extra] = await Promise.all([
    Promise.all(seeds.map((seed) => relatedMovies(seed.tmdbId))),
    // Mood genres, or nothing to go on: add well-reviewed movies as candidates too.
    wanted.length || !seeds.length ? topRatedMovies(wanted) : Promise.resolve([]),
  ])

  const inLibrary = new Set(entries.map((e) => e.tmdbId))
  const candidates = new Map<number, Candidate>()
  const add = (m: RankedMovie, score: number, seed?: LibraryEntry) => {
    if (inLibrary.has(m.movie.tmdbId)) return
    const c = candidates.get(m.movie.tmdbId) ?? { ...m, score: 0, seeds: [] }
    c.score += score
    if (seed) c.seeds.push(seed)
    candidates.set(m.movie.tmdbId, c)
  }
  seeds.forEach((seed, i) => {
    related[i]!.forEach((m, rank) => add(m, seedWeight(seed.rating ?? 3) * (1 - rank / 40), seed))
  })
  extra.forEach((m, rank) => add(m, 1 - rank / 40))

  let pool = [...candidates.values()]
  if (wanted.length && pool.filter((c) => fitsMood(c.movie)).length >= count) pool = pool.filter((c) => fitsMood(c.movie))

  const finalScore = (c: Candidate) =>
    c.score +
    tasteOf(c.movie) + // -2..+2
    (fitsMood(c.movie) ? 2 : 0) +
    (c.voteCount < 50 ? -1 : (c.voteAverage - 6.5) * 0.3) // nudge toward well-reviewed, away from barely-rated

  const ranked = pool
    .map((c) => ({ c, score: finalScore(c), repeat: lastBatch.has(c.movie.tmdbId) }))
    .sort((x, y) => Number(x.repeat) - Number(y.repeat) || y.score - x.score)
    .slice(0, count)

  if (!ranked.length) fail(422, 'Couldn’t find anything new to suggest. Rate a few more movies and try again.')
  return ranked.map(({ c }) => ({ movie: c.movie, reason: reasonFor(c, mood, fitsMood(c.movie)) }))
}

// ---------------------------------------------------------------------------------------------------
// Text-only suggestions: for visitors who aren't signed in, and for anyone with fewer than 3 ratings.
// Uses only what they typed: TMDB keywords ("time travel", "heist") and mood genres ("funny" -> Comedy).
// With nothing recognisable, it suggests widely loved movies.

const MAX_PHRASES = 2

// Words that say nothing about the movie itself, plus genre words that moodGenres() already handles.
const NOT_KEYWORDS = new Set(
  (
    'a an and any anything about are as at based be best but by can could do film films for from get give good great i ' +
    'im in is it its just kind like me movie movies my need not of on one or please really recommend set show ' +
    'similar so some something sort that the this to tonight type very want watch watching we what with would you ' +
    'mood feel feeling vibe vibes under over hour hours minutes short long two three new old ' +
    'funny comedy comedies laugh laughs hilarious silly light lighthearted feel-good cheerful fun scary horror ' +
    'creepy spooky romantic romance action thriller thrillers thrilling tense suspense suspenseful mystery ' +
    'mysteries sci-fi scifi animated animation family kids documentary documentaries western westerns fantasy ' +
    'crime musical musicals music history historical adventure adventures epic drama dramas emotional sad ' +
    'moving cry war'
  ).split(' '),
)

/** Phrases worth looking up as TMDB keywords: runs of meaningful words, e.g. "something about time travel" -> ["time travel"]. */
export function keywordPhrases(text: string | undefined): string[] {
  if (!text) return []
  const phrases: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.length) phrases.push(run.join(' '))
    run = []
  }
  for (const word of text.toLowerCase().split(/[^a-z0-9'-]+/)) {
    const w = word.replace(/^'+|'+$/g, '')
    if (!w || NOT_KEYWORDS.has(w) || /^\d+$/.test(w)) flush()
    else run.push(w)
  }
  flush()
  return [...new Set(phrases)].slice(0, MAX_PHRASES)
}

// How many matching tags to try per search. TMDB has near-empty tags that shadow the useful one:
// "true story" has no well-reviewed movies, "based on true story" has hundreds.
const TAGS_PER_SEARCH = 2

/**
 * The first TMDB keyword for the phrase that has well-reviewed movies, with those movies.
 * Tries the whole phrase, then (for several words) its last two words, last first: "slow burn revenge" → "revenge".
 */
async function keywordMatch(phrase: string): Promise<{ keyword: Keyword; movies: RankedMovie[] } | null> {
  const searches = phrase.includes(' ') ? [phrase, ...phrase.split(' ').reverse().slice(0, 2)] : [phrase]
  for (const search of searches) {
    for (const keyword of (await findKeywords(search)).slice(0, TAGS_PER_SEARCH)) {
      const movies = await moviesWithKeyword(keyword.id)
      if (movies.length) return { keyword, movies }
    }
  }
  return null
}

interface TextCandidate extends RankedMovie {
  score: number
  keyword: string | null // the TMDB tag it was found by
}

export async function suggestFromText(
  text: string | undefined,
  count: number,
  exclude: Set<number>,
  previous: Set<number>,
): Promise<Recommendation[]> {
  const wanted = moodGenres(text)
  // Counted per genre: in "a funny heist", "heist" also means Crime, which every heist movie has;
  // only Comedy + Crime puts the funny ones first.
  const moodFit = (m: MovieSummary) => m.genres.filter((g) => wanted.includes(g)).length

  const [matches, genreList] = await Promise.all([
    Promise.all(keywordPhrases(text).map(keywordMatch)),
    wanted.length ? topRatedMovies(wanted) : Promise.resolve(null),
  ])
  // Two phrases can land on the same tag; count it once.
  const byKeyword = [...new Map(matches.filter((m) => m !== null).map((m) => [m.keyword.id, m])).values()]
  // Nothing to go on (no tag with movies, no mood genre): fall back to widely loved movies.
  const byGenre = genreList ?? (byKeyword.length ? [] : await topRatedMovies())

  const candidates = new Map<number, TextCandidate>()
  const add = (m: RankedMovie, score: number, keyword: string | null) => {
    if (exclude.has(m.movie.tmdbId)) return
    const c = candidates.get(m.movie.tmdbId) ?? { ...m, score: 0, keyword: null }
    c.score += score
    c.keyword ??= keyword
    candidates.set(m.movie.tmdbId, c)
  }
  byKeyword.forEach(({ keyword, movies }) => movies.forEach((m, rank) => add(m, 3 * (1 - rank / 40), keyword.name)))
  byGenre.forEach((m, rank) => add(m, 1 - rank / 40, null))

  const finalScore = (c: TextCandidate) =>
    c.score + 2 * moodFit(c.movie) + (c.voteCount < 50 ? -1 : (c.voteAverage - 6.5) * 0.3)

  const ranked = [...candidates.values()]
    .map((c) => ({ c, score: finalScore(c), repeat: previous.has(c.movie.tmdbId) }))
    .sort((x, y) => Number(x.repeat) - Number(y.repeat) || y.score - x.score)
    .slice(0, count)

  if (!ranked.length) fail(422, 'Couldn’t find anything for that. Try different words.')
  return ranked.map(({ c }) => ({
    movie: c.movie,
    reason: c.keyword
      ? `A well-reviewed “${c.keyword}” movie.`
      : moodFit(c.movie) && text
        ? `A well-reviewed pick for “${text}”.`
        : `Widely loved, with a ${c.voteAverage.toFixed(1)}/10 audience score.`,
  }))
}
