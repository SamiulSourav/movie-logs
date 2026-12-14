import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { config } from './config'
import type { LibraryEntry, LibraryStatus, MovieSummary, Recommendation, RecommendationBatch } from './types'

mkdirSync(dirname(config.DATABASE_PATH), { recursive: true })
const db = new Database(config.DATABASE_PATH)
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS library_entries (
    tmdb_id    INTEGER PRIMARY KEY,
    status     TEXT    NOT NULL CHECK (status IN ('watchlist', 'watched')),
    rating     INTEGER CHECK (rating BETWEEN 1 AND 5),
    notes      TEXT    NOT NULL DEFAULT '',
    watched_at TEXT,
    updated_at TEXT    NOT NULL,
    movie      TEXT    NOT NULL -- MovieSummary JSON, cached so the library needs no TMDB calls
  );
  CREATE TABLE IF NOT EXISTS recommendation_batches (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    items      TEXT NOT NULL -- Recommendation[] JSON
  );
`)

interface EntryRow {
  tmdb_id: number
  status: LibraryStatus
  rating: number | null
  notes: string
  watched_at: string | null
  updated_at: string
  movie: string
}

const toEntry = (row: EntryRow): LibraryEntry => ({
  tmdbId: row.tmdb_id,
  status: row.status,
  rating: row.rating,
  notes: row.notes,
  watchedAt: row.watched_at,
  updatedAt: row.updated_at,
  movie: JSON.parse(row.movie) as MovieSummary,
})

const stmts = {
  all: db.prepare<[], EntryRow>('SELECT * FROM library_entries ORDER BY updated_at DESC'),
  byStatus: db.prepare<[LibraryStatus], EntryRow>('SELECT * FROM library_entries WHERE status = ? ORDER BY updated_at DESC'),
  get: db.prepare<[number], EntryRow>('SELECT * FROM library_entries WHERE tmdb_id = ?'),
  upsert: db.prepare<EntryRow>(`
    INSERT INTO library_entries (tmdb_id, status, rating, notes, watched_at, updated_at, movie)
    VALUES (@tmdb_id, @status, @rating, @notes, @watched_at, @updated_at, @movie)
    ON CONFLICT (tmdb_id) DO UPDATE SET
      status = excluded.status, rating = excluded.rating, notes = excluded.notes,
      watched_at = excluded.watched_at, updated_at = excluded.updated_at, movie = excluded.movie
  `),
  remove: db.prepare<[number]>('DELETE FROM library_entries WHERE tmdb_id = ?'),
  insertBatch: db.prepare<[string, string, string]>('INSERT INTO recommendation_batches (id, created_at, items) VALUES (?, ?, ?)'),
  latestBatch: db.prepare<[], { id: string; created_at: string; items: string }>(
    'SELECT * FROM recommendation_batches ORDER BY created_at DESC, rowid DESC LIMIT 1',
  ),
}

export const library = {
  list(status?: LibraryStatus): LibraryEntry[] {
    return (status ? stmts.byStatus.all(status) : stmts.all.all()).map(toEntry)
  },
  get(tmdbId: number): LibraryEntry | null {
    const row = stmts.get.get(tmdbId)
    return row ? toEntry(row) : null
  },
  save(entry: LibraryEntry): LibraryEntry {
    stmts.upsert.run({
      tmdb_id: entry.tmdbId,
      status: entry.status,
      rating: entry.rating,
      notes: entry.notes,
      watched_at: entry.watchedAt,
      updated_at: entry.updatedAt,
      movie: JSON.stringify(entry.movie),
    })
    return entry
  },
  remove(tmdbId: number): void {
    stmts.remove.run(tmdbId)
  },
}

export const recommendationBatches = {
  save(batch: RecommendationBatch): RecommendationBatch {
    stmts.insertBatch.run(batch.id, batch.createdAt, JSON.stringify(batch.items))
    return batch
  },
  latest(): RecommendationBatch | null {
    const row = stmts.latestBatch.get()
    return row ? { id: row.id, createdAt: row.created_at, items: JSON.parse(row.items) as Recommendation[] } : null
  },
}
