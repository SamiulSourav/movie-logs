# Movie Logs

Track the movies you want to see and the ones you've watched, rate and take notes on them, and get suggestions for what to watch next.

## Features

- **Public browsing**: anyone can search movies, open their pages and get suggestions without signing in. Saving, rating and notes need sign-in.
- **Search** any movie from TMDB and open its details.
- **Library**: a watchlist and a watched list. Add a 1–5 star rating and notes to each movie.
- **Suggestions** on the Discover page. Once you've rated 3 movies, they use your ratings (low ones too), your notes and an optional mood, like "something funny". Before that, or signed out, they use only what you type ("time travel", "a funny heist"), and the page says so. Each suggestion comes with a reason.
  - Free by default, built from TMDB data.
  - Or written by Claude (`SUGGESTIONS=claude`). This is optional and each request is billed to your Anthropic account.
- **Password login**: one password protects your library, so only the owner can save. The session cookie is signed, HttpOnly and lasts 30 days. Wrong-password attempts are throttled, and on Cloudflare there's also a sign-in limit shared by every instance, plus a per-IP limit for visitors.
- **Runs locally or on Cloudflare** from the same code. Pushing to `main` tests the code and then deploys it.

## Tools used

| Area | Tools |
|---|---|
| Frontend | Vue 3, Vite, TypeScript, Pinia, Vue Router |
| Backend | Hono, TypeScript, zod (settings and request validation), Node 22 with tsx for local runs |
| Data | SQLite (better-sqlite3) locally, Cloudflare D1 when deployed. Both run the same SQL migrations. |
| Movie data | TMDB API |
| AI (optional) | Claude (`claude-opus-5-5`) through `@anthropic-ai/sdk`, with structured JSON output |
| Hosting | Cloudflare Workers, with static assets for the frontend and a rate limit binding for sign-in (Wrangler) |
| Tests and CI | Vitest, `tsc` / `vue-tsc` typechecks, and a GitHub Actions deploy on push to `main` |

## Project layout

| Folder | What it is |
|---|---|
| [web/](web/) | Vue 3 + Vite frontend. See [web/README.md](web/README.md). |
| [server/](server/) | Hono + TypeScript API (TMDB, SQLite / Cloudflare D1, password login; Claude optional). See [server/README.md](server/README.md). |

## Run locally

Run `npm run dev` in both `server/` and `web/`, with `VITE_USE_MOCKS=false` in `web/.env`. Server setup (`.env`, TMDB token, password) is in [server/README.md](server/README.md).

## Deploy

One Cloudflare Worker serves both the frontend and the API. See [server/README.md → Deploy to Cloudflare](server/README.md#deploy-to-cloudflare).
