// Migrations that change tables on a database that already has data, like the live one.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const DIR = join(import.meta.dirname, '../migrations')
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
const apply = (db: Database.Database, file: string) => db.exec(readFileSync(join(DIR, file), 'utf8'))

/** A database as it was before accounts: migrations 0001-0003 and some of the owner's data. */
function beforeAccounts() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON') // as on D1
  for (const file of files.filter((f) => f < '0004')) apply(db, file)
  const add = db.prepare(
    `INSERT INTO library_entries (tmdb_id, status, rating, favorite, notes, watched_at, updated_at, movie)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  add.run(329865, 'watched', 5, 1, 'loved it', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '{"title":"Arrival"}')
  add.run(157336, 'wishlist', null, 0, '', null, '2026-12-02T00:00:00.000Z', '{"title":"Interstellar"}')
  db.prepare('INSERT INTO recommendation_batches (id, created_at, items, personalized) VALUES (?, ?, ?, ?)').run(
    'b1',
    '2026-12-03T00:00:00.000Z',
    '[]',
    1,
  )
  return db
}

describe('0004_accounts', () => {
  it('creates the admin and gives it everything saved so far, unchanged', () => {
    const db = beforeAccounts()
    const before = db.prepare('SELECT * FROM library_entries ORDER BY tmdb_id').all()
    apply(db, '0004_accounts.sql')

    expect(db.prepare('SELECT id, username, password_hash, is_admin, session_version FROM users').all()).toEqual([
      { id: 1, username: 'admin', password_hash: null, is_admin: 1, session_version: 1 },
    ])
    expect(db.prepare('SELECT * FROM library_entries ORDER BY tmdb_id').all()).toEqual(
      before.map((row) => ({ user_id: 1, ...(row as object) })),
    )
    expect(db.prepare('SELECT id, user_id, personalized FROM recommendation_batches').all()).toEqual([
      { id: 'b1', user_id: 1, personalized: 1 },
    ])
  })

  it('lets two accounts save the same movie, but not one account twice', () => {
    const db = beforeAccounts()
    apply(db, '0004_accounts.sql')
    db.prepare("INSERT INTO users (username, password_hash, created_at) VALUES ('sam', 'x', 'now')").run()
    const add = db.prepare(
      "INSERT INTO library_entries (user_id, tmdb_id, status, updated_at, movie) VALUES (?, 329865, 'wishlist', 'now', '{}')",
    )
    expect(() => add.run(2)).not.toThrow()
    expect(() => add.run(1)).toThrow(/UNIQUE/)
    expect(() => add.run(99)).toThrow(/FOREIGN KEY/) // no such account
  })

  it('keeps the earlier rules: statuses, ratings 1-5, favorites only when watched', () => {
    const db = beforeAccounts()
    apply(db, '0004_accounts.sql')
    const add = (status: string, rating: number | null, favorite: number) =>
      db
        .prepare(
          'INSERT INTO library_entries (user_id, tmdb_id, status, rating, favorite, updated_at, movie) VALUES (1, ?, ?, ?, ?, ?, ?)',
        )
        .run(Math.floor(Math.random() * 1e9), status, rating, favorite, 'now', '{}')
    expect(() => add('watchlist', null, 0)).toThrow(/CHECK/)
    expect(() => add('watched', 6, 0)).toThrow(/CHECK/)
    expect(() => add('wishlist', null, 1)).toThrow(/CHECK/)
    expect(() => add('watched', 5, 1)).not.toThrow()
  })
})

describe('0005_library_runtime', () => {
  const withAccounts = () => {
    const db = beforeAccounts()
    apply(db, '0004_accounts.sql')
    return db
  }

  it('keeps every saved movie, with no runtime yet and marked to be looked up', () => {
    const db = withAccounts()
    const before = db.prepare('SELECT * FROM library_entries ORDER BY tmdb_id').all()
    apply(db, '0005_library_runtime.sql')
    expect(db.prepare('SELECT * FROM library_entries ORDER BY tmdb_id').all()).toEqual(
      before.map((row) => ({ ...(row as object), runtime: null, runtime_checked: 0 })),
    )
  })

  it('accepts only positive runtimes and a 0/1 checked flag', () => {
    const db = withAccounts()
    apply(db, '0005_library_runtime.sql')
    const set = (runtime: number | null, checked: number) =>
      db.prepare('UPDATE library_entries SET runtime = ?, runtime_checked = ? WHERE tmdb_id = 329865').run(runtime, checked)
    expect(() => set(0, 1)).toThrow(/CHECK/)
    expect(() => set(-5, 1)).toThrow(/CHECK/)
    expect(() => set(116, 2)).toThrow(/CHECK/)
    expect(() => set(116, 1)).not.toThrow()
    expect(() => set(null, 1)).not.toThrow()
  })
})
