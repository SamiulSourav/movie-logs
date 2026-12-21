---
name: movie-logs-claude
description: Compact Claude API reference for this repo (server/src/suggest/claude.ts, SUGGESTIONS=claude). Use for Claude questions here (pricing, cost, model, credentials, errors) and small changes to the existing Claude call, instead of the full /claude-api skill. Escalate to /claude-api only for a Claude feature this file does not cover.
---

# Claude in movie-logs

## Repo rule

**Never commit or push without asking.** Leave changes uncommitted on a branch and tell the user what changed; they check it locally first, then say when to commit and push. This applies to every change in this repo, not only Claude ones.

Claude is optional here. `SUGGESTIONS=tmdb` (the default) makes suggestions free from TMDB data. `SUGGESTIONS=claude` sends each request to Claude and bills it. Server code: `server/src/suggest/claude.ts`, chosen in `server/src/suggest/index.ts`.

## Where it's wired

- `server/src/config.ts`: `SUGGESTIONS` (`tmdb` | `claude`, default `tmdb`) and optional `ANTHROPIC_API_KEY` (blank = unset). Tested in `server/test/config.test.ts`.
- `server/src/routes/recommendations.ts`: `POST /api/recommendations` with `{ mood?: ≤120 chars, count: 1–10, default 5, previous?: ids }`. Public. Claude runs only for the **admin account** with ≥3 rated movies (`recommend(..., { allowClaude })` in `suggest/index.ts`, set from `user.isAdmin` in the route). Visitors and other accounts always get free picks (`suggestFromText` / `suggestFromTmdb`), so nobody but the site owner can spend Claude credits. Keep it that way: anyone can sign up. One Claude request at a time per instance (429 "already on their way"). Signed-in batches are saved per user via `recommendationBatches` (latest only); `GET /latest` (sign-in only) returns it.
- `server/src/index.ts` (Node) logs the active source and `MODEL` at startup. `server/src/worker.ts` (Cloudflare) loads the same config from vars/secrets.
- Frontend: only `web/src/stores/recommendations.ts` + `DiscoverView.vue` call the endpoint. They don't know which source is used.
- Tests: `server/test/suggest.test.ts` covers only the TMDB source. `claude.ts` has **no tests**. If you add some, mock `@anthropic-ai/sdk` and `searchMovies`, and never hit the real API (CI runs `npm test` before every deploy).

## The current call (keep this shape)

- SDK: `@anthropic-ai/sdk` `^1.20.0` (TypeScript), with a lazy module-level client. If `config.ANTHROPIC_API_KEY` is set, it's passed as `apiKey`. Otherwise `new Anthropic({})` finds the env var or an `ant auth login` profile (Node only).
- Prompt: a fixed `SYSTEM` string (weigh low ratings, real released films only, never library titles, reasons name the linked rated movies, no spoilers). The user message lists rated movies sorted high to low with notes cut to 300 chars, then unrated/wishlist titles, then the mood, then "Suggest N movies".
- Output schema (zod `Suggestions`): `{ suggestions: [{ title, year: int | null, reason }] }`.
- `client.beta.messages.parse({...})` with:
  - `model: 'claude-opus-5-5'` (exported as `MODEL`). Don't change the model unless the user asks.
  - `max_tokens: 16000`, non-streaming. Above that, switch to `.stream()` + `.finalMessage()`.
  - `output_config: { effort: 'medium', format: betaZodOutputFormat(Suggestions) }`. Opus 5.5's default effort is already `medium`; it's kept explicit.
  - `betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'`: refusal fallback. Keep it unless the user removes it.
  - No `thinking` param (Opus 5.5 always thinks), no `temperature`, no assistant prefill.
- Check `stop_reason === 'refusal'` or a missing `parsed_output` and treat either as 502.
- Errors map most specific first: Authentication/PermissionDenied → 500, RateLimit → 429, APIConnectionError → 502, APIError → 502, AnthropicError (no credentials) → 500. Every error is JSON `{ message }`.
- Each title Claude returns is matched on TMDB, first with the year, then without. Library movies and duplicates are dropped. It asks for count + 4 titles (`EXTRA_PICKS`), matches them in parallel, and keeps the first `count`. Zero matches → 502.

## Pricing (Anthropic list, cached Nov 2026; per 1M tokens, input / output)

| Model | Input | Output |
|---|---|---|
| `claude-opus-5-5` (in use) | $4 | $20 |
| `claude-sonnet-5-5` | $2 | $10 |
| `claude-haiku-5-5` | $0.10 | $0.50 |

One suggestion request with a library of about 50 movies is roughly 2k input and 1.5–4k output tokens (thinking counts as output). That's about $0.02–0.10 on Opus and about $0.002 on Haiku. There's no free API tier. Quote these figures as estimates, and send the user to the Console for exact billing.

## Credentials (tell the user, in this order)

1. `ant auth login`: browser sign-in to a Claude Console account, no key needed. Local machine only.
2. Or `ANTHROPIC_API_KEY` in `server/.env` (Node) or `server/.dev.vars` (`npm run dev:cf`).
3. Deployed (Cloudflare Worker, auto-deployed from `main` by `.github/workflows/deploy.yml`): `ant auth login` doesn't work there. Run `npx wrangler secret put ANTHROPIC_API_KEY` and set `"SUGGESTIONS": "claude"` in `server/wrangler.jsonc` `vars`. Also set a monthly spend limit in the Console. The GitHub workflow needs no Anthropic secret.

Also say: if Claude Code warns that its own `/login` is expiring, run `/login` first. Otherwise Claude Code can switch to the new sign-in, which sends the conversation to that Console organization and bills it there.

## Token rules

- Answer pricing, cost, model and credential questions from this file. Don't load `/claude-api` for them.
- Load `/claude-api` only to add a Claude feature not covered above: tool use, streaming UI, prompt caching, batches, model migration, Managed Agents. Load it once per session.
- When a task that loaded `/claude-api` is finished, suggest `/compact` or a new session before moving to unrelated work, because its ~25k-token block is re-sent with every turn.
- Never downgrade the model just to save cost; offer it and let the user decide.
