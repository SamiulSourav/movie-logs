// Cloudflare D1 (SQLite) through the Worker's DB binding. Schema changes run with `wrangler d1 migrations apply`.
import type { SqlDriver } from './index'

// The parts of the D1 binding this app uses (see Cloudflare's D1 Worker API).
export interface D1Database {
  prepare(query: string): D1PreparedStatement
}
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  all<T>(): Promise<{ results: T[] }>
  first<T>(): Promise<T | null>
  run(): Promise<unknown>
}

export function d1Driver(db: D1Database): SqlDriver {
  const stmt = (sql: string, params: unknown[]) => db.prepare(sql).bind(...params)
  return {
    async all<T>(sql: string, params: (string | number | null)[] = []) {
      return (await stmt(sql, params).all<T>()).results
    },
    async first<T>(sql: string, params: (string | number | null)[] = []) {
      return stmt(sql, params).first<T>()
    },
    async run(sql: string, params: (string | number | null)[] = []) {
      await stmt(sql, params).run()
    },
  }
}
