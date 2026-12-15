// Optional suggestions from Claude (SUGGESTIONS=claude in .env; billed per request to your Anthropic account).
// Claude picks titles from your ratings, notes and mood, then each title is matched to a real TMDB movie.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { config } from '../config'
import { fail } from '../errors'
import { searchMovies } from '../tmdb'
import type { LibraryEntry, Recommendation } from '../types'

export const MODEL = 'claude-opus-5-5'
const EXTRA_PICKS = 4 // ask for a few more than needed: some titles won't match TMDB or are already in the library

const Suggestions = z.object({
  suggestions: z.array(
    z.object({
      title: z.string().describe('Original release title, as listed on TMDB'),
      year: z.number().int().nullable().describe('Release year, or null if unsure'),
      reason: z.string().describe('One or two sentences, addressed to the user as "you"'),
    }),
  ),
})

const SYSTEM = `You recommend movies to one person based on how they rated the movies they've watched.
Low ratings matter as much as high ones: steer away from what they disliked.
Only suggest real, released feature films. Never suggest a movie that appears anywhere in their lists.
Each reason should name the specific movie(s) from their ratings it connects to, in plain, warm language, without spoilers.`

let client: Anthropic | null = null

function describeLibrary(entries: LibraryEntry[]): string {
  const label = (e: LibraryEntry) => `${e.movie.title}${e.movie.year ? ` (${e.movie.year})` : ''}`
  const rated = entries
    .filter((e) => e.rating !== null)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .map((e) => {
      const notes = e.notes.trim() ? ` - their notes: "${e.notes.trim().slice(0, 300)}"` : ''
      return `- ${label(e)}: ${e.rating}/5${notes}`
    })
  const others = entries.filter((e) => e.rating === null).map((e) => `- ${label(e)} (${e.status === 'watched' ? 'watched, unrated' : 'on their watchlist'})`)
  return [`Movies they rated (5 = loved, 1 = disliked):`, ...rated, '', `Also in their lists (do not suggest these):`, ...(others.length ? others : ['- none'])].join('\n')
}

async function askClaude(entries: LibraryEntry[], count: number, mood: string | undefined) {
  // An explicit key wins; otherwise (Node only) the SDK finds ANTHROPIC_API_KEY or an `ant auth login` profile.
  client ??= new Anthropic(config.ANTHROPIC_API_KEY ? { apiKey: config.ANTHROPIC_API_KEY } : {})
  const ask = [
    describeLibrary(entries),
    '',
    mood ? `What they're in the mood for: "${mood}"` : 'No particular mood given.',
    '',
    `Suggest ${count} movies they haven't seen, best match first.`,
  ].join('\n')

  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // If a safety classifier declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(Suggestions) },
      system: SYSTEM,
      messages: [{ role: 'user', content: ask }],
    })
    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      console.error('Claude returned no usable suggestions. stop_reason:', response.stop_reason, response.stop_details ?? '')
      fail(502, 'The suggestion service didn’t return any movies. Try again.')
    }
    return response.parsed_output.suggestions
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error('Claude API credentials were rejected:', err.message)
      fail(500, 'The server isn’t set up for suggestions: its Claude credentials were rejected.')
    }
    if (err instanceof Anthropic.RateLimitError) fail(429, 'Too many suggestion requests. Wait a moment and try again.')
    if (err instanceof Anthropic.APIConnectionError) {
      console.error('Couldn’t reach the Claude API:', err.message)
      fail(502, 'Couldn’t reach the suggestion service. Try again.')
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`Claude API error ${err.status}:`, err.message)
      fail(502, 'The suggestion service had a problem. Try again.')
    }
    if (err instanceof Anthropic.AnthropicError) {
      // Raised before any request is sent, e.g. no credentials configured at all.
      console.error('Claude client error (run `ant auth login` or set ANTHROPIC_API_KEY in server/.env):', err.message)
      fail(500, 'The server isn’t set up for suggestions. Set ANTHROPIC_API_KEY, or set SUGGESTIONS=tmdb.')
    }
    throw err
  }
}

export async function suggestWithClaude(entries: LibraryEntry[], count: number, mood: string | undefined): Promise<Recommendation[]> {
  const picks = await askClaude(entries, count + EXTRA_PICKS, mood)

  // Match every title to TMDB in parallel; a title that doesn't match is skipped.
  const matches = await Promise.all(
    picks.map(async (pick) => {
      const title = pick.title.trim()
      if (!title) return null
      let found = pick.year ? (await searchMovies(title, 1, { year: pick.year })).results[0] : undefined
      found ??= (await searchMovies(title, 1)).results[0]
      return found ? { movie: found, reason: pick.reason.trim() } : null
    }),
  )

  const seen = new Set(entries.map((e) => e.tmdbId))
  const items: Recommendation[] = []
  for (const match of matches) {
    if (!match || seen.has(match.movie.tmdbId)) continue
    seen.add(match.movie.tmdbId)
    items.push(match)
    if (items.length === count) break
  }
  if (!items.length) fail(502, 'Couldn’t find the suggested movies in the movie database. Try again.')

  return items
}
