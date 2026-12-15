// Picks the suggestion source from SUGGESTIONS in .env: "tmdb" (free, the default) or "claude" (billed per request).
import { randomUUID } from 'node:crypto'
import { config } from '../config'
import type { LibraryEntry, RecommendationBatch } from '../types'
import { suggestWithClaude } from './claude'
import { suggestFromTmdb } from './tmdb'

export async function recommend(
  entries: LibraryEntry[],
  count: number,
  mood: string | undefined,
  previous: RecommendationBatch | null,
): Promise<RecommendationBatch> {
  const items =
    config.SUGGESTIONS === 'claude'
      ? await suggestWithClaude(entries, count, mood)
      : await suggestFromTmdb(entries, count, mood, new Set(previous?.items.map((i) => i.movie.tmdbId)))
  return { id: randomUUID(), createdAt: new Date().toISOString(), items }
}
