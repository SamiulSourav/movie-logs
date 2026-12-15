import { z } from 'zod'

// Load server/.env when present (npm scripts run with server/ as the working directory).
try {
  process.loadEnvFile()
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
}

const MISSING_TMDB_TOKEN = 'TMDB_TOKEN is missing. Copy .env.example to .env and add your TMDB API Read Access Token.'

const Env = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  TMDB_TOKEN: z.string({ error: MISSING_TMDB_TOKEN }).trim().min(1, MISSING_TMDB_TOKEN),
  TMDB_API_URL: z.url().default('https://api.themoviedb.org/3'),
  DATABASE_PATH: z.string().default('data/movie-logs.db'),
  // tmdb = free suggestions from TMDB data; claude = Claude picks them (billed per request, needs credentials).
  SUGGESTIONS: z.enum(['tmdb', 'claude'], { error: 'SUGGESTIONS must be "tmdb" or "claude".' }).default('tmdb'),
})

const parsed = Env.safeParse(process.env)
if (!parsed.success) {
  for (const issue of parsed.error.issues) console.error(`Config error: ${issue.message}`)
  process.exit(1)
}

export const config = parsed.data
