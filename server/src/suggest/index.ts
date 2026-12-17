// Picks how suggestions are made:
// - Personalised, from the signed-in owner's ratings (3+ rated movies): TMDB "also liked" data by default,
//   or Claude with SUGGESTIONS=claude (billed per request, so never for visitors).
// - Text-only, from what was typed: visitors, and anyone with fewer than 3 ratings. Always free (TMDB).
import { config } from '../config'
import { fail } from '../errors'
import type { LibraryEntry, RecommendationBatch } from '../types'
import { suggestWithClaude } from './claude'
import { suggestFromText, suggestFromTmdb } from './tmdb'

// Matches MIN_RATINGS in web/src/stores/recommendations.ts.
export const MIN_RATINGS = 3

let claudeBusy = false // one paid request at a time per instance

/**
 * @param entries the signed-in owner's library; empty for visitors
 * @param previous movies shown last time, which go to the back of the list
 */
export async function recommend(
  entries: LibraryEntry[],
  count: number,
  mood: string | undefined,
  previous: Set<number>,
): Promise<RecommendationBatch> {
  const personalized = entries.filter((e) => e.rating !== null).length >= MIN_RATINGS
  const inLibrary = new Set(entries.map((e) => e.tmdbId))

  let items
  if (!personalized) {
    items = await suggestFromText(mood, count, inLibrary, previous)
  } else if (config.SUGGESTIONS === 'claude') {
    if (claudeBusy) fail(429, 'Suggestions are already on their way. Wait a moment and try again.')
    claudeBusy = true
    try {
      items = await suggestWithClaude(entries, count, mood)
    } finally {
      claudeBusy = false
    }
  } else {
    items = await suggestFromTmdb(entries, count, mood, previous)
  }
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), items, personalized }
}
