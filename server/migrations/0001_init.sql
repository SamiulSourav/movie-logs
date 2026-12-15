-- Applied by `wrangler d1 migrations apply` on Cloudflare D1, and by src/db/sqlite.ts for the local SQLite file.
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
