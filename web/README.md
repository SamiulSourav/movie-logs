# Movie Logs: web

Vue 3 + Vite + TypeScript + Pinia + Vue Router.

```bash
npm install
cp .env.example .env   # VITE_USE_MOCKS=true runs without a backend
npm run dev
```

Production builds (`npm run build`) read `.env.production`, which turns sample data off. Locally, set `VITE_USE_MOCKS=false` once the server in [../server](../server) is running (port 3001); Vite proxies `/api` to it.

## Layers

- `src/api/`: the only code that knows URLs. `client.ts` handles base URL and errors, and reports a 401 so the app returns to the login page; each resource file switches between the real endpoint and `mock.ts`.
- `src/stores/`: Pinia setup stores. `auth` tracks the session (the router guard in `src/router/` sends signed-out visits to `/login`); `library` does optimistic updates with rollback; `recommendations` gates generation behind `MIN_RATINGS`.
- `src/composables/`: `useDebouncedSearch` (debounce + abort of stale requests).
- `src/views/`: one per route. `src/components/`: presentational pieces that read from stores where it saves prop drilling.
- `src/types/`: DTOs. Move to a shared package with zod schemas when the server exists.
