# Movie Logs

Track the movies you want to see and the ones you've watched, rate and take notes on them, and get suggestions for what to watch next.

## Features

- **Public browsing**: anyone can search movies, open their pages and get suggestions without signing in. Saving, rating and notes need an account.
- **Accounts**: anyone can sign up with a username and password, behind Cloudflare Turnstile's free bot check. Each library is private. Members can change their password or delete their account (and everything in it). The built-in `admin` account signs in with `APP_PASSWORD`, owns the data from before accounts existed, and can list accounts, reset a forgotten password and delete accounts. Passwords are stored as salted PBKDF2 hashes.
- **Search** any movie from TMDB and open its details.
- **Library**: a wishlist and a watched list. Add a 1–5 star rating and notes to each movie, mark watched movies as favorites, and filter the watched list to show only favorites. The watched list shows your total watch time in hours and minutes, from each movie's TMDB runtime.
- **Suggestions** on the Discover page. Once you've rated 3 movies, they use your ratings (low ones too), your notes and an optional mood, like "something funny". Before that, or signed out, they use only what you type ("time travel", "a funny heist"), and the page says so. Each suggestion comes with a reason.
  - Free by default, built from TMDB data.
  - Or written by Claude (`SUGGESTIONS=claude`), for the admin only, since each request is billed to your Anthropic account.
- **Sessions and limits**: the session cookie is signed, HttpOnly and lasts 30 days; changing your password signs out your other devices. Wrong-password attempts are throttled, and on Cloudflare there are sign-in and sign-up limits shared by every instance, plus request limits per visitor IP and per account.
- **Runs locally or on Cloudflare** from the same code. Pushing to `main` tests the code and then deploys it.

## Tools used

| Area | Tools |
|---|---|
| Frontend | Vue 3, Vite, TypeScript, Pinia, Vue Router |
| Backend | Hono, TypeScript, zod (settings and request validation), Node 22 with tsx for local runs |
| Data | SQLite (better-sqlite3) locally, Cloudflare D1 when deployed. Both run the same SQL migrations. |
| Movie data | TMDB API |
| AI (optional) | Claude (`claude-opus-5-5`) through `@anthropic-ai/sdk`, with structured JSON output |
| Hosting | Cloudflare Workers, with static assets for the frontend and rate limit bindings (Wrangler); Cloudflare Turnstile on sign-up |
| Tests and CI | Vitest, `tsc` / `vue-tsc` typechecks, and a GitHub Actions deploy on push to `main` |

## Project layout

| Folder | What it is |
|---|---|
| [web/](web/) | Vue 3 + Vite frontend. See [web/README.md](web/README.md). |
| [server/](server/) | Hono + TypeScript API (TMDB, SQLite / Cloudflare D1, password login; Claude optional). See [server/README.md](server/README.md). |

## Run locally

You need Node 22 and a TMDB read access token ([themoviedb.org](https://www.themoviedb.org/settings/api) → API → "API Read Access Token").

**1. First time only: install and configure**

```bash
cd server
npm install
cp .env.example .env    # then edit .env: TMDB_TOKEN, APP_PASSWORD, SESSION_SECRET (openssl rand -base64 32)

cd ../web
npm install
cp .env.example .env    # then edit .env: VITE_USE_MOCKS=false (true shows sample data, no server needed)
```

Both `.env.example` files include Cloudflare's Turnstile **test keys**, which always pass, so sign-up works locally. If your `.env` files are older than accounts, add the keys yourself:

- `server/.env`: `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`
- `web/.env`: `VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA`

Sign in as the admin with username `admin` and your `APP_PASSWORD`. Your existing movies belong to that account.

**2. Start both, in two terminals**

```bash
cd server && npm run dev    # API on http://127.0.0.1:3001, restarts on save
cd web && npm run dev       # app on http://localhost:5173, forwards /api to the server
```

Open http://localhost:5173. Your data is in `server/data/movie-logs.db`. New database migrations are applied to it automatically when the server starts.

**3. Check it**

```bash
cd server && npm test && npm run typecheck   # what GitHub runs before every deploy
cd web && npm run build                      # typechecks and builds the frontend
```

### Try a branch before merging it

```bash
git fetch
git checkout <branch>               # e.g. public-browsing
cd server && npm install            # only needed if package.json changed
cd ../web && npm install
```

Then start both as in step 2 and click through the change. If it's good, merge the pull request on GitHub; the push to `main` deploys it. Afterwards, come back to `main`:

```bash
git checkout main && git pull
```

Note: the visitor rate limit and the shared sign-in limit only exist on Cloudflare, so they don't apply in `npm run dev`. To run the Cloudflare version locally, see `npm run dev:cf` in [server/README.md](server/README.md#deploy-to-cloudflare).

## Deploy

One Cloudflare Worker serves both the frontend and the API. See [server/README.md → Deploy to Cloudflare](server/README.md#deploy-to-cloudflare).
