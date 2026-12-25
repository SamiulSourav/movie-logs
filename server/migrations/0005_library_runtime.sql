-- Each movie's runtime, for the library's total watch time.
-- runtime: minutes, from TMDB's movie details; NULL when TMDB doesn't know it, or before it's been looked up.
-- runtime_checked: 1 once TMDB has been asked. Rows saved before this migration start at 0, and the server looks
-- their runtime up the next time that library is listed (src/routes/library.ts).
ALTER TABLE library_entries ADD COLUMN runtime INTEGER CHECK (runtime IS NULL OR runtime > 0);
ALTER TABLE library_entries ADD COLUMN runtime_checked INTEGER NOT NULL DEFAULT 0 CHECK (runtime_checked IN (0, 1));
