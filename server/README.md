# Movie Logs: server

Hono + TypeScript on Node 22. Serves the API the frontend in [../web](../web) calls, on `http://127.0.0.1:3001/api`.

```bash
npm install
cp .env.example .env   # add TMDB_TOKEN
npm run dev            # restarts on save
```

Suggestions are free by default (built from TMDB data). To have Claude write them instead, set `SUGGESTIONS=claude` in `.env` and either run `ant auth login` or set `ANTHROPIC_API_KEY`. Each Claude suggestion request is billed to your Anthropic account.

Then in `web/.env` set `VITE_USE_MOCKS=false` and restart `npm run dev` there. Vite forwards `/api` to this server.

## Endpoints

The response shapes are the DTOs in [web/src/types/index.ts](../web/src/types/index.ts), which [src/types.ts](src/types.ts) imports, so `npm run typecheck` catches any drift. Every error is JSON: `{ "message": "..." }`.

| Request | Returns |
|---|---|
| `GET /api/movies/search?q=&page=` | `Paginated<MovieSummary>` (`page` 1–500) |
| `GET /api/movies/:id` | `MovieDetails`, 404 if TMDB doesn't have it |
| `GET /api/library?status=watchlist\|watched` | `LibraryEntry[]`, newest first |
| `PUT /api/library/:id` | `LibraryEntry`. Adds or updates; an omitted field keeps its saved value, `null` clears it |
| `DELETE /api/library/:id` | 204 |
| `POST /api/recommendations` `{ mood?, count? }` | `RecommendationBatch`; 400 under 3 ratings, 422 if nothing new is left to suggest, 429 while one is already generating |
| `GET /api/recommendations/latest` | `RecommendationBatch`, 404 before the first one |
| `GET /api/health` | `{ ok: true }` |

## Layout

- `src/config.ts`: reads `.env`; exits with a clear message if `TMDB_TOKEN` is missing.
- `src/tmdb.ts`: TMDB client; maps TMDB fields to `MovieSummary` / `MovieDetails`.
- `src/db.ts`: SQLite (`data/movie-logs.db`, gitignored). Library entries cache the movie summary so the library needs no TMDB calls.
- `src/suggest/`: suggestions. `SUGGESTIONS` in `.env` picks the source:
  - `tmdb` (default, free): `tmdb.ts` collects TMDB's "people who liked this also liked" lists for your 4–5★ movies, ranks movies by how many of them point there, adjusts for the genres you rate high or low, and boosts genres named in the mood ("funny" → Comedy). Movies from your last batch go to the back so each click shows new ones.
  - `claude` (billed per request): `claude.ts` asks Claude (`claude-opus-5-5`, structured JSON output) for titles and reasons using your ratings, notes and mood, then matches each to a TMDB movie. Needs `ANTHROPIC_API_KEY` or `ant auth login`. Server-side refusal fallback is on (`fallbacks: "default"`).
- `src/routes/`: one file per resource; request validation with zod.

Single user, no auth: the server listens on loopback only and is meant for local development.
