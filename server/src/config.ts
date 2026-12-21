import { z } from 'zod'

// Settings come from server/.env when running on Node (src/index.ts) and from Cloudflare vars/secrets
// on the Worker (src/worker.ts; .dev.vars locally). Each entry point calls loadConfig() once at startup.

const required = (name: string, hint: string) =>
  z.string({ error: `${name} is missing. ${hint}` }).trim().min(1, `${name} is missing. ${hint}`)

const Env = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  TMDB_TOKEN: required('TMDB_TOKEN', 'Add your TMDB API Read Access Token.'),
  TMDB_API_URL: z.url().default('https://api.themoviedb.org/3'),
  DATABASE_PATH: z.string().default('data/movie-logs.db'), // local SQLite file; unused on Cloudflare (D1)
  // tmdb = free suggestions from TMDB data; claude = Claude picks them (billed per request, needs credentials).
  SUGGESTIONS: z.enum(['tmdb', 'claude'], { error: 'SUGGESTIONS must be "tmdb" or "claude".' }).default('tmdb'),
  ANTHROPIC_API_KEY: z.string().trim().optional().transform((v) => v || undefined),
  // The password of the built-in "admin" account (everyone else's is stored hashed in the database).
  APP_PASSWORD: required('APP_PASSWORD', 'Choose a password for signing in.').pipe(
    z.string().min(8, 'APP_PASSWORD must be at least 8 characters.'),
  ),
  // Signs the session cookie. Any random string of 32+ characters, e.g. from `openssl rand -base64 32`.
  SESSION_SECRET: required('SESSION_SECRET', 'Generate one with `openssl rand -base64 32`.').pipe(
    z.string().min(32, 'SESSION_SECRET must be at least 32 characters. Generate one with `openssl rand -base64 32`.'),
  ),
  // Cloudflare Turnstile secret for the sign-up form. Without it, sign-up is switched off (503).
  TURNSTILE_SECRET_KEY: z.string().trim().optional().transform((v) => v || undefined),
})

export type Config = z.infer<typeof Env>

/** Filled by loadConfig(); every module reads settings from here at call time. */
export const config = {} as Config

/** Returns the problems found (empty when the settings are valid). */
export function loadConfig(source: Record<string, unknown>): string[] {
  const parsed = Env.safeParse(source)
  if (!parsed.success) return parsed.error.issues.map((issue) => issue.message)
  Object.assign(config, parsed.data)
  return []
}
