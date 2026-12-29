// Queries for accounts, libraries and saved suggestions. The SQL runs unchanged on two drivers:
// the local SQLite file (./sqlite.ts, used by `npm run dev`) and Cloudflare D1 (./d1.ts, used by the Worker).
// Both are SQLite, so the schema lives once, in ../../migrations.
// Libraries and suggestions belong to a user: every query on them takes the user's id, so one account
// can never read or change another's.
import type { AdminUser, LibraryEntry, LibraryStatus, MovieSummary, Recommendation, RecommendationBatch } from '../types'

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
  runtime: number | null
  runtime_checked: number // 0 until TMDB has been asked (rows saved before migration 0005)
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
  runtime: row.runtime,
})

export const ADMIN_ID = 1 // created by migrations/0004_accounts.sql

export interface User {
  id: number
  username: string
  passwordHash: string | null // null for the admin, whose password is APP_PASSWORD
  isAdmin: boolean
  sessionVersion: number
  createdAt: string
}

interface UserRow {
  id: number
  username: string
  password_hash: string | null
  is_admin: number
  session_version: number
  created_at: string
}

const toUser = (row: UserRow): User => ({
  id: row.id,
  username: row.username,
  passwordHash: row.password_hash,
  isAdmin: row.is_admin === 1,
  sessionVersion: row.session_version,
  createdAt: row.created_at,
})

export const users = {
  async byId(id: number): Promise<User | null> {
    const row = await sql().first<UserRow>('SELECT * FROM users WHERE id = ?', [id])
    return row ? toUser(row) : null
  },
  async byUsername(username: string): Promise<User | null> {
    const row = await sql().first<UserRow>('SELECT * FROM users WHERE username = ?', [username])
    return row ? toUser(row) : null
  },
  /** Returns null when the username is taken. */
  async create(username: string, passwordHash: string): Promise<User | null> {
    const createdAt = new Date().toISOString()
    try {
      await sql().run('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)', [
        username,
        passwordHash,
        createdAt,
      ])
    } catch (err) {
      if (/UNIQUE/i.test(String(err))) return null // two sign-ups raced for the same name
      throw err
    }
    return users.byUsername(username)
  },
  /** Sets a new password and signs out the user's existing sessions (their cookies carry the old version). */
  async setPassword(id: number, passwordHash: string): Promise<void> {
    await sql().run('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?', [
      passwordHash,
      id,
    ])
  },
  /** Deletes the account and everything saved under it. */
  async remove(id: number): Promise<void> {
    // Data first, account last: if this stops halfway, the account still exists and deleting again finishes it.
    await sql().run('DELETE FROM library_entries WHERE user_id = ?', [id])
    await sql().run('DELETE FROM recommendation_batches WHERE user_id = ?', [id])
    await sql().run('DELETE FROM users WHERE id = ?', [id])
  },
  /** For the admin page: names, dates and how many movies each account saved (never which ones). */
  async list(): Promise<AdminUser[]> {
    const rows = await sql().all<{ id: number; username: string; is_admin: number; created_at: string; movies: number }>(
      `SELECT u.id, u.username, u.is_admin, u.created_at, COUNT(e.tmdb_id) AS movies
       FROM users u LEFT JOIN library_entries e ON e.user_id = u.id
       GROUP BY u.id ORDER BY u.created_at DESC, u.id DESC`,
    )
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      isAdmin: r.is_admin === 1,
      createdAt: r.created_at,
      libraryCount: r.movies,
    }))
  },
}

export const library = {
  async list(userId: number, status?: LibraryStatus): Promise<LibraryEntry[]> {
    const rows = status
      ? await sql().all<EntryRow>(
          'SELECT * FROM library_entries WHERE user_id = ? AND status = ? ORDER BY updated_at DESC',
          [userId, status],
        )
      : await sql().all<EntryRow>('SELECT * FROM library_entries WHERE user_id = ? ORDER BY updated_at DESC', [userId])
    return rows.map(toEntry)
  },
  async get(userId: number, tmdbId: number): Promise<LibraryEntry | null> {
    const row = await sql().first<EntryRow>('SELECT * FROM library_entries WHERE user_id = ? AND tmdb_id = ?', [
      userId,
      tmdbId,
    ])
    return row ? toEntry(row) : null
  },
  async count(userId: number): Promise<number> {
    const row = await sql().first<{ n: number }>('SELECT COUNT(*) AS n FROM library_entries WHERE user_id = ?', [userId])
    return row?.n ?? 0
  },
  /** Whether TMDB has been asked for this entry's runtime (false for rows saved before migration 0005). */
  async runtimeChecked(userId: number, tmdbId: number): Promise<boolean> {
    const row = await sql().first<{ runtime_checked: number }>(
      'SELECT runtime_checked FROM library_entries WHERE user_id = ? AND tmdb_id = ?',
      [userId, tmdbId],
    )
    return row?.runtime_checked === 1
  },
  /** Movies whose runtime hasn't been looked up yet, watched ones first. */
  async missingRuntimes(userId: number, limit: number): Promise<number[]> {
    const rows = await sql().all<{ tmdb_id: number }>(
      `SELECT tmdb_id FROM library_entries WHERE user_id = ? AND runtime_checked = 0
       ORDER BY status = 'watched' DESC, updated_at DESC LIMIT ?`,
      [userId, limit],
    )
    return rows.map((r) => r.tmdb_id)
  },
  async setRuntime(userId: number, tmdbId: number, runtime: number | null): Promise<void> {
    await sql().run('UPDATE library_entries SET runtime = ?, runtime_checked = 1 WHERE user_id = ? AND tmdb_id = ?', [
      runtime,
      userId,
      tmdbId,
    ])
  },
  /** Saves the entry; its `runtime` must come from TMDB (so the row counts as checked). */
  async save(userId: number, entry: LibraryEntry): Promise<LibraryEntry> {
    await sql().run(
      `INSERT INTO library_entries
         (user_id, tmdb_id, status, rating, favorite, notes, watched_at, updated_at, movie, runtime, runtime_checked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (user_id, tmdb_id) DO UPDATE SET
         status = excluded.status, rating = excluded.rating, favorite = excluded.favorite, notes = excluded.notes,
         watched_at = excluded.watched_at, updated_at = excluded.updated_at, movie = excluded.movie,
         runtime = excluded.runtime, runtime_checked = 1`,
      [
        userId,
        entry.tmdbId,
        entry.status,
        entry.rating,
        entry.favorite ? 1 : 0,
        entry.notes,
        entry.watchedAt,
        entry.updatedAt,
        JSON.stringify(entry.movie),
        entry.runtime,
      ],
    )
    return entry
  },
  async remove(userId: number, tmdbId: number): Promise<void> {
    await sql().run('DELETE FROM library_entries WHERE user_id = ? AND tmdb_id = ?', [userId, tmdbId])
  },
}

export const recommendationBatches = {
  /** Saves the batch and drops the user's older ones: only the latest is ever read. */
  async save(userId: number, batch: RecommendationBatch): Promise<RecommendationBatch> {
    await sql().run(
      'INSERT INTO recommendation_batches (id, user_id, created_at, items, personalized) VALUES (?, ?, ?, ?, ?)',
      [batch.id, userId, batch.createdAt, JSON.stringify(batch.items), batch.personalized ? 1 : 0],
    )
    await sql().run('DELETE FROM recommendation_batches WHERE user_id = ? AND id <> ?', [userId, batch.id])
    return batch
  },
  async latest(userId: number): Promise<RecommendationBatch | null> {
    const row = await sql().first<{ id: string; created_at: string; items: string; personalized: number }>(
      'SELECT * FROM recommendation_batches WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
      [userId],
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
