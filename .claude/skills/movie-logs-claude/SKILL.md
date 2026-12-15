---
name: movie-logs-claude
description: Compact Claude API reference for this repo (server/src/suggest/claude.ts, SUGGESTIONS=claude). Use for Claude questions here (pricing, cost, model, credentials, errors) and small changes to the existing Claude call, instead of the full /claude-api skill. Escalate to /claude-api only for a Claude feature this file does not cover.
---

# Claude in movie-logs

Claude is optional here. `SUGGESTIONS=tmdb` (the default) makes suggestions free from TMDB data. `SUGGESTIONS=claude` sends each request to Claude and bills it. Server code: `server/src/suggest/claude.ts`, chosen in `server/src/suggest/index.ts`.

## The current call (keep this shape)

- SDK: `@anthropic-ai/sdk` (TypeScript), with a lazy `new Anthropic()`. It reads `ANTHROPIC_API_KEY` or an `ant auth login` profile itself.
- `client.beta.messages.parse({...})` with:
  - `model: 'claude-opus-5-5'` (exported as `MODEL`). Don't change the model unless the user asks.
  - `max_tokens: 16000`, non-streaming. Above that, switch to `.stream()` + `.finalMessage()`.
  - `output_config: { effort: 'medium', format: betaZodOutputFormat(Suggestions) }`. Opus 5.5's default effort is already `medium`; it's kept explicit.
  - `betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'`: refusal fallback. Keep it unless the user removes it.
  - No `thinking` param (Opus 5.5 always thinks), no `temperature`, no assistant prefill.
- Check `stop_reason === 'refusal'` or a missing `parsed_output` and treat either as 502.
- Errors map most specific first: Authentication/PermissionDenied → 500, RateLimit → 429, APIConnectionError → 502, APIError → 502, AnthropicError (no credentials) → 500. Every error is JSON `{ message }`.
- Each title Claude returns is matched on TMDB, first with the year, then without. Library movies and duplicates are dropped. It asks for count + 4 titles.

## Pricing (Anthropic list, cached Nov 2026; per 1M tokens, input / output)

| Model | Input | Output |
|---|---|---|
| `claude-opus-5-5` (in use) | $4 | $20 |
| `claude-sonnet-5-5` | $2 | $10 |
| `claude-haiku-5-5` | $0.10 | $0.50 |

One suggestion request with a library of about 50 movies is roughly 2k input and 1.5–4k output tokens (thinking counts as output). That's about $0.02–0.10 on Opus and about $0.002 on Haiku. There's no free API tier. Quote these figures as estimates, and send the user to the Console for exact billing.

## Credentials (tell the user, in this order)

1. `ant auth login`: browser sign-in to a Claude Console account, no key needed. Local machine only.
2. Or `ANTHROPIC_API_KEY` in `server/.env`. A deployed server always needs a key, plus a monthly spend limit in the Console.

Also say: if Claude Code warns that its own `/login` is expiring, run `/login` first. Otherwise Claude Code can switch to the new sign-in, which sends the conversation to that Console organization and bills it there.

## Token rules

- Answer pricing, cost, model and credential questions from this file. Don't load `/claude-api` for them.
- Load `/claude-api` only to add a Claude feature not covered above: tool use, streaming UI, prompt caching, batches, model migration, Managed Agents. Load it once per session.
- When a task that loaded `/claude-api` is finished, suggest `/compact` or a new session before moving to unrelated work, because its ~25k-token block is re-sent with every turn.
- Never downgrade the model just to save cost; offer it and let the user decide.
