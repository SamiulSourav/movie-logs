# Movie Logs: server

Hono + TypeScript. Serves the API the frontend in [../web](../web) calls. It runs in two places from the same code:

- **Locally on Node 22**: `npm run dev`, data in a SQLite file (`data/movie-logs.db`).
- **On Cloudflare Workers**: data in D1 (also SQLite), with the built frontend served from the same domain. See [Deploy to Cloudflare](#deploy-to-cloudflare).

```bash
npm install
cp .env.example .env   # add TMDB_TOKEN, APP_PASSWORD and SESSION_SECRET (openssl rand -base64 32)
npm run dev            # http://127.0.0.1:3001/api, restarts on save
```

The app asks for `APP_PASSWORD` before showing anything. Signing in sets a signed, HttpOnly cookie that lasts 30 days. Changing `APP_PASSWORD` or `SESSION_SECRET` signs everyone out.

Suggestions are free by default (built from TMDB data). To have Claude write them instead, set `SUGGESTIONS=claude` in `.env` and either run `ant auth login` or set `ANTHROPIC_API_KEY`. Each Claude suggestion request is billed to your Anthropic account.

Then in `web/.env` set `VITE_USE_MOCKS=false` and restart `npm run dev` there. Vite forwards `/api` to this server.

## Tests

```bash
npm test          # once (also runs in GitHub Actions before every deploy)
npm run test:watch
```

Vitest runs the app in-process against an in-memory SQLite database and a fake TMDB (`test/helpers.ts`), so tests need no network, keys or running server.

- `test/api.test.ts`: every endpoint, including sign-in, sessions, both sign-in limits, validation, and TMDB failures.
- `test/suggest.test.ts`: the free suggestion ranking.
- `test/config.test.ts`: settings validation.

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
| `GET /api/auth/session` | `AuthSession` (`{ authenticated }`), public |
| `POST /api/auth/login` `{ password }` | 204 and sets the session cookie; 401 wrong password; 429 after 10 wrong tries in 15 minutes, or (on Cloudflare) more than 5 attempts a minute from one IP |
| `POST /api/auth/logout` | 204, clears the cookie |
| `GET /api/health` | `{ ok: true }`, public |

Every other endpoint returns 401 `{ "message": "Please sign in." }` without a valid session.

## Layout

- `src/index.ts`: Node entry (`npm run dev`). Loads `.env`, opens the SQLite file, starts the server on 127.0.0.1.
- `src/worker.ts`: Cloudflare entry. Reads vars and secrets, uses the D1 binding.
- `src/config.ts`: validates settings; a missing or invalid one stops startup with a clear message.
- `src/auth.ts`: password login, session cookie, and the middleware that protects every other route.
- `src/tmdb.ts`: TMDB client; maps TMDB fields to `MovieSummary` / `MovieDetails`.
- `src/db/`: the queries (`index.ts`) plus two drivers for the same SQL: `sqlite.ts` (local file, better-sqlite3) and `d1.ts` (Cloudflare D1). Library entries cache the movie summary so the library needs no TMDB calls.
- `migrations/`: the schema. Applied by `wrangler d1 migrations apply` on D1, and automatically at startup for the local file.
- `src/suggest/`: suggestions. `SUGGESTIONS` in `.env` picks the source:
  - `tmdb` (default, free): `tmdb.ts` collects TMDB's "people who liked this also liked" lists for your 4–5★ movies, ranks movies by how many of them point there, adjusts for the genres you rate high or low, and boosts genres named in the mood ("funny" → Comedy). Movies from your last batch go to the back so each click shows new ones.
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

Sign-in is limited per IP in two ways. On Cloudflare, the `LOGIN_LIMITER` rate limit binding in `wrangler.jsonc` allows 5 attempts a minute, counted across Worker instances (Cloudflare counts per location, which is enough to stop password guessing). Everywhere, an in-memory throttle blocks an IP for 15 minutes after 10 wrong passwords. If the binding is missing or fails, sign-in falls back to the in-memory throttle and logs why.
