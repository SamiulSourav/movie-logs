-- Renames the "watchlist" status to "wishlist" and adds favorites, which only watched movies can be.
-- SQLite can't change a CHECK constraint in place, so the table is rebuilt and every row copied across.
CREATE TABLE library_entries_new (
  tmdb_id    INTEGER PRIMARY KEY,
  status     TEXT    NOT NULL CHECK (status IN ('wishlist', 'watched')),
  rating     INTEGER CHECK (rating BETWEEN 1 AND 5),
  favorite   INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  notes      TEXT    NOT NULL DEFAULT '',
  watched_at TEXT,
  updated_at TEXT    NOT NULL,
  movie      TEXT    NOT NULL, -- MovieSummary JSON, cached so the library needs no TMDB calls
  CHECK (favorite = 0 OR status = 'watched')
);

INSERT INTO library_entries_new (tmdb_id, status, rating, notes, watched_at, updated_at, movie)
SELECT tmdb_id, CASE status WHEN 'watchlist' THEN 'wishlist' ELSE status END, rating, notes, watched_at, updated_at, movie
FROM library_entries;

DROP TABLE library_entries;
ALTER TABLE library_entries_new RENAME TO library_entries;
