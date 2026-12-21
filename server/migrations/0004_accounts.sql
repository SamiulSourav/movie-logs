-- Per-user accounts. User 1 is the built-in admin (username "admin"): it owns everything saved before
-- accounts existed, and its password is the APP_PASSWORD secret, so it has no password_hash.
-- Everyone else signs up with a username and password; their libraries and suggestions are private.
CREATE TABLE users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused: a deleted account's old cookies name its id
  username        TEXT    NOT NULL UNIQUE, -- stored lowercase: 3-20 of a-z, 0-9, _
  password_hash   TEXT,                    -- "pbkdf2-sha256$<iterations>$<salt>$<hash>"; NULL for the admin
  is_admin        INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  session_version INTEGER NOT NULL DEFAULT 1, -- raised on a password change or reset to sign out old sessions
  created_at      TEXT    NOT NULL
);

INSERT INTO users (id, username, password_hash, is_admin, created_at)
VALUES (1, 'admin', NULL, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- The library and saved suggestions get a user_id; existing rows go to the admin.
-- SQLite can't change a primary key in place (a movie is now unique per user, not overall), so both tables
-- are rebuilt and every row copied across.
CREATE TABLE library_entries_new (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tmdb_id    INTEGER NOT NULL,
  status     TEXT    NOT NULL CHECK (status IN ('wishlist', 'watched')),
  rating     INTEGER CHECK (rating BETWEEN 1 AND 5),
  favorite   INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  notes      TEXT    NOT NULL DEFAULT '',
  watched_at TEXT,
  updated_at TEXT    NOT NULL,
  movie      TEXT    NOT NULL, -- MovieSummary JSON, cached so the library needs no TMDB calls
  PRIMARY KEY (user_id, tmdb_id),
  CHECK (favorite = 0 OR status = 'watched')
);

INSERT INTO library_entries_new (user_id, tmdb_id, status, rating, favorite, notes, watched_at, updated_at, movie)
SELECT 1, tmdb_id, status, rating, favorite, notes, watched_at, updated_at, movie FROM library_entries;

DROP TABLE library_entries;
ALTER TABLE library_entries_new RENAME TO library_entries;

CREATE TABLE recommendation_batches_new (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   TEXT    NOT NULL,
  items        TEXT    NOT NULL, -- Recommendation[] JSON
  personalized INTEGER NOT NULL DEFAULT 1
);

INSERT INTO recommendation_batches_new (id, user_id, created_at, items, personalized)
SELECT id, 1, created_at, items, personalized FROM recommendation_batches;

DROP TABLE recommendation_batches;
ALTER TABLE recommendation_batches_new RENAME TO recommendation_batches;

CREATE INDEX recommendation_batches_by_user ON recommendation_batches (user_id, created_at);
