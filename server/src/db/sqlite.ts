// Local SQLite file via better-sqlite3 (Node only; the Worker uses ./d1.ts instead).
// Applies the files in ../../migrations that haven't run yet, tracked the same way wrangler tracks them on D1.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import type { SqlDriver } from './index'

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations')

export function sqliteDriver(path: string): SqlDriver {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON') // D1 enforces foreign keys; match it locally
  migrate(db)

  return {
    async all<T>(sql: string, params: (string | number | null)[] = []) {
      return db.prepare(sql).all(...params) as T[]
    },
    async first<T>(sql: string, params: (string | number | null)[] = []) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null
    },
    async run(sql: string, params: (string | number | null)[] = []) {
      db.prepare(sql).run(...params)
    },
  }
}

function migrate(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`)
  const applied = new Set(db.prepare<[], { name: string }>('SELECT name FROM d1_migrations').all().map((r) => r.name))
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
  for (const file of files) {
    if (applied.has(file)) continue
    db.transaction(() => {
      db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
      db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file)
    })()
    console.log(`Applied migration ${file}`)
  }
}
