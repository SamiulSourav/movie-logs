# Movie Logs

Track the movies you want to see and the ones you've watched, rate and take notes on them, and get suggestions for what to watch next.

| Folder | What it is |
|---|---|
| [web/](web/) | Vue 3 + Vite frontend. See [web/README.md](web/README.md). |
| [server/](server/) | Hono + TypeScript API (TMDB, SQLite / Cloudflare D1, password login; Claude optional). See [server/README.md](server/README.md). |

Run both: `npm run dev` in `server/` and in `web/`, with `VITE_USE_MOCKS=false` in `web/.env`.

Deploy: one Cloudflare Worker serves both. See [server/README.md → Deploy to Cloudflare](server/README.md#deploy-to-cloudflare).
