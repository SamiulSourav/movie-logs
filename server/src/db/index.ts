// Queries for the library and saved suggestions. The SQL runs unchanged on two drivers:
// the local SQLite file (./sqlite.ts, used by `npm run dev`) and Cloudflare D1 (./d1.ts, used by the Worker).
// Both are SQLite, so the schema lives once, in ../../migrations.
import type { LibraryEntry, LibraryStatus, MovieSummary, Recommendation, RecommendationBatch } from '../types'

type Param = string | number | null

export interface SqlDriver {
  all<T>(sql: string, params?: Param[]): Promise<T[]>
  first<T>(sql: string, params?: Param[]): Promise<T | null>
  run(sql: string, params?: Param[]): Promise<void>
}

let driver: SqlDriver | null = null

/** Called once at startup by the entry point (src/index.ts or src/worker.ts). */
export function setDriver(d: SqlDriver) {
  driver = d
}

function sql(): SqlDriver {
  if (!driver) throw new Error('Database driver not set: call setDriver() at startup')
  return driver
}

interface EntryRow {
  tmdb_id: number
  status: LibraryStatus
  rating: number | null
  favorite: number // 0 or 1
  notes: string
  watched_at: string | null
  updated_at: string
  movie: string
}

const toEntry = (row: EntryRow): LibraryEntry => ({
  tmdbId: row.tmdb_id,
  status: row.status,
  rating: row.rating,
  favorite: row.favorite === 1,
  notes: row.notes,
  watchedAt: row.watched_at,
  updatedAt: row.updated_at,
  movie: JSON.parse(row.movie) as MovieSummary,
})

export const library = {
  async list(status?: LibraryStatus): Promise<LibraryEntry[]> {
    const rows = status
      ? await sql().all<EntryRow>('SELECT * FROM library_entries WHERE status = ? ORDER BY updated_at DESC', [status])
      : await sql().all<EntryRow>('SELECT * FROM library_entries ORDER BY updated_at DESC')
    return rows.map(toEntry)
  },
  async get(tmdbId: number): Promise<LibraryEntry | null> {
    const row = await sql().first<EntryRow>('SELECT * FROM library_entries WHERE tmdb_id = ?', [tmdbId])
    return row ? toEntry(row) : null
  },
  async save(entry: LibraryEntry): Promise<LibraryEntry> {
    await sql().run(
      `INSERT INTO library_entries (tmdb_id, status, rating, favorite, notes, watched_at, updated_at, movie)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tmdb_id) DO UPDATE SET
         status = excluded.status, rating = excluded.rating, favorite = excluded.favorite, notes = excluded.notes,
         watched_at = excluded.watched_at, updated_at = excluded.updated_at, movie = excluded.movie`,
      [
        entry.tmdbId,
        entry.status,
        entry.rating,
        entry.favorite ? 1 : 0,
        entry.notes,
        entry.watchedAt,
        entry.updatedAt,
        JSON.stringify(entry.movie),
      ],
    )
    return entry
  },
  async remove(tmdbId: number): Promise<void> {
    await sql().run('DELETE FROM library_entries WHERE tmdb_id = ?', [tmdbId])
  },
}

export const recommendationBatches = {
  async save(batch: RecommendationBatch): Promise<RecommendationBatch> {
    await sql().run('INSERT INTO recommendation_batches (id, created_at, items, personalized) VALUES (?, ?, ?, ?)', [
      batch.id,
      batch.createdAt,
      JSON.stringify(batch.items),
      batch.personalized ? 1 : 0,
    ])
    return batch
  },
  async latest(): Promise<RecommendationBatch | null> {
    const row = await sql().first<{ id: string; created_at: string; items: string; personalized: number }>(
      'SELECT * FROM recommendation_batches ORDER BY created_at DESC, rowid DESC LIMIT 1',
    )
    return row
      ? {
          id: row.id,
          createdAt: row.created_at,
          items: JSON.parse(row.items) as Recommendation[],
          personalized: row.personalized === 1,
        }
      : null
  },
}
