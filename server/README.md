# Movie Logs: server

Hono + TypeScript. Serves the API the frontend in [../web](../web) calls. It runs in two places from the same code:

- **Locally on Node 22**: `npm run dev`, data in a SQLite file (`data/movie-logs.db`).
- **On Cloudflare Workers**: data in D1 (also SQLite), with the built frontend served from the same domain. See [Deploy to Cloudflare](#deploy-to-cloudflare).

```bash
npm install
cp .env.example .env   # add TMDB_TOKEN, APP_PASSWORD and SESSION_SECRET (openssl rand -base64 32)
npm run dev            # http://127.0.0.1:3001/api, restarts on save
```

Anyone can search, open movie pages and get suggestions without signing in. Saving, rating, notes and the library need `APP_PASSWORD`. Signing in sets a signed, HttpOnly cookie that lasts 30 days. Changing `APP_PASSWORD` or `SESSION_SECRET` signs everyone out.

Suggestions are free by default (built from TMDB data). To have Claude write them instead, set `SUGGESTIONS=claude` in `.env` and either run `ant auth login` or set `ANTHROPIC_API_KEY`. Each Claude suggestion request is billed to your Anthropic account.

Then in `web/.env` set `VITE_USE_MOCKS=false` and restart `npm run dev` there. Vite forwards `/api` to this server.

## Tests

```bash
npm test          # once (also runs in GitHub Actions before every deploy)
npm run test:watch
```

Vitest runs the app in-process against an in-memory SQLite database and a fake TMDB (`test/helpers.ts`), so tests need no network, keys or running server.

- `test/api.test.ts`: every endpoint, including what visitors can and can't reach, sign-in, sessions, the sign-in and visitor limits, validation, and TMDB failures.
- `test/suggest.test.ts`: the free suggestion ranking.
- `test/config.test.ts`: settings validation.

## Endpoints

The response shapes are the DTOs in [web/src/types/index.ts](../web/src/types/index.ts), which [src/types.ts](src/types.ts) imports, so `npm run typecheck` catches any drift. Every error is JSON: `{ "message": "..." }`.

Browsing is public; anything that saves needs the session cookie ("Sign in" column). Private endpoints answer 401 `{ "message": "Please sign in." }` without it.

| Request | Sign in | Returns |
|---|---|---|
| `GET /api/movies/search?q=&page=` | no | `Paginated<MovieSummary>` (`page` 1–500) |
| `GET /api/movies/:id` | no | `MovieDetails`, 404 if TMDB doesn't have it |
| `POST /api/recommendations` `{ mood?, count?, previous? }` | no | `RecommendationBatch` (below) |
| `GET /api/recommendations/latest` | yes | The last saved `RecommendationBatch`, 404 before the first one |
| `GET /api/library?status=wishlist\|watched` | yes | `LibraryEntry[]`, newest first |
| `PUT /api/library/:id` `{ status, rating?, favorite?, notes?, watchedAt? }` | yes | `LibraryEntry`. Adds or updates; an omitted field keeps its saved value, `null` clears it. `favorite: true` needs `status: 'watched'` (400 otherwise), and moving to `wishlist` clears it |
| `DELETE /api/library/:id` | yes | 204 |
| `GET /api/auth/session` | no | `AuthSession` (`{ authenticated }`) |
| `POST /api/auth/login` `{ password }` | no | 204 and sets the session cookie; 401 wrong password; 429 after 10 wrong tries in 15 minutes, or (on Cloudflare) more than 5 attempts a minute from one IP |
| `POST /api/auth/logout` | no | 204, clears the cookie |
| `GET /api/health` | no | `{ ok: true }` |

`POST /api/recommendations`:

- Signed in with 3+ rated movies: suggestions from your ratings (`personalized: true`), steered by `mood`. The batch is saved, so `/latest` returns it.
- Signed in with fewer ratings: suggestions from the `mood` text only (`personalized: false`), still saved, never movies already in your library.
- Signed out: suggestions from the `mood` text only, never saved. Never uses Claude, even with `SUGGESTIONS=claude`.
- `previous` (up to 50 TMDB ids): movies just shown, moved to the back so "Get new suggestions" shows new ones. Signed in, the last saved batch counts too.
- 422 when nothing is left to suggest (text only: "Couldn’t find anything for that. Try different words."), 429 while a Claude batch is already generating or the visitor limit is reached.

## Layout

- `src/index.ts`: Node entry (`npm run dev`). Loads `.env`, opens the SQLite file, starts the server on 127.0.0.1.
- `src/worker.ts`: Cloudflare entry. Reads vars and secrets, uses the D1 binding.
- `src/config.ts`: validates settings; a missing or invalid one stops startup with a clear message.
- `src/auth.ts`: password login, session cookie, `loadSession` (marks each request signed in or not) and `requireSession` (guards private routes).
- `src/public-limit.ts`: the visitor rate limit (Cloudflare only; signed-in requests skip it).
- `src/tmdb.ts`: TMDB client; maps TMDB fields to `MovieSummary` / `MovieDetails`.
- `src/db/`: the queries (`index.ts`) plus two drivers for the same SQL: `sqlite.ts` (local file, better-sqlite3) and `d1.ts` (Cloudflare D1). Library entries cache the movie summary so the library needs no TMDB calls.
- `migrations/`: the schema. Applied by `wrangler d1 migrations apply` on D1, and automatically at startup for the local file.
- `src/suggest/`: suggestions. `SUGGESTIONS` in `.env` picks the source:
  - `tmdb` (default, free): `tmdb.ts` collects TMDB's "people who liked this also liked" lists for your 4–5★ movies, ranks movies by how many of them point there, adjusts for the genres you rate high or low, and boosts genres named in the mood ("funny" → Comedy). Movies from your last batch go to the back so each click shows new ones. With fewer than 3 ratings, or signed out, it uses only the mood text: TMDB keywords in it ("time travel", "heist"; tags with no well-reviewed movies are skipped), genres it names, or widely loved movies (2000+ votes, 60+ minutes) when nothing matches.
  - `claude` (billed per request): `claude.ts` asks Claude (`claude-opus-5-5`, structured JSON output) for titles and reasons using your ratings, notes and mood, then matches each to a TMDB movie. Needs `ANTHROPIC_API_KEY` or `ant auth login`. Server-side refusal fallback is on (`fallbacks: "default"`).
- `src/routes/`: one file per resource; request validation with zod.

## Deploy to Cloudflare

One Worker serves the frontend and `/api` on one domain, e.g. `https://movie-logs.<your-subdomain>.workers.dev`.

One-time setup, in `server/`:

```bash
npx wrangler login                  # opens the browser; click Allow
npx wrangler d1 create movie-logs   # copy the printed database_id into wrangler.jsonc
```

Deploy (builds `web/`, applies migrations to D1, uploads the Worker):

```bash
npm run deploy
```

Then add the secrets. Each command asks for the value, so it never lands in your shell history:

```bash
npx wrangler secret put TMDB_TOKEN
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET       # paste the output of: openssl rand -base64 32
# npx wrangler secret put ANTHROPIC_API_KEY  # only with SUGGESTIONS=claude (change it in wrangler.jsonc "vars")
```

Until the secrets are set, `/api` answers 500 "The server isn't configured yet". Later deploys are just `npm run deploy`.

### Automatic deploys from GitHub

[.github/workflows/deploy.yml](../.github/workflows/deploy.yml) runs on every push to `main` (and from the Actions tab → Deploy → Run workflow). It installs dependencies, typechecks, runs the tests, builds the frontend, applies new D1 migrations and deploys. If any step fails, nothing goes live. Secrets set with `wrangler secret put` and the D1 data are untouched by deploys.

One-time setup, as GitHub repository secrets (Settings → Secrets and variables → Actions → New repository secret):

- `CLOUDFLARE_ACCOUNT_ID`: from `npx wrangler whoami`, or the dashboard's Workers & Pages overview.
- `CLOUDFLARE_API_TOKEN`: Cloudflare dashboard → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers**. Add a permission row **Account · D1 · Edit**, limit Account Resources to your account, then create it and copy the token (it's shown once).

To try the Cloudflare runtime locally first: `cp .dev.vars.example .dev.vars`, fill it in, build the frontend once (`npm run build` in `web/`), then run `npm run dev:cf`. It uses a local D1 copy on port 3001, so the Vite proxy works with it too.

Visitors (not signed in) are limited per IP by the `PUBLIC_LIMITER` binding: 60 points a minute, where a search or movie page costs 1 and a suggestion request costs 5 (so 12 a minute), since each one makes several TMDB calls. Over the limit: 429. If the binding is missing or fails, requests are allowed and the reason is logged. The signed-in owner is never limited.

Sign-in is limited per IP in two ways. On Cloudflare, the `LOGIN_LIMITER` rate limit binding in `wrangler.jsonc` allows 5 attempts a minute, counted across Worker instances (Cloudflare counts per location, which is enough to stop password guessing). Everywhere, an in-memory throttle blocks an IP for 15 minutes after 10 wrong passwords. If the binding is missing or fails, sign-in falls back to the in-memory throttle and logs why.
