// Settings validation (src/config.ts): bad settings must stop startup with a message that says how to fix them.
import { describe, expect, it } from 'vitest'
import { config, loadConfig } from '../src/config'

const VALID = { TMDB_TOKEN: 't', APP_PASSWORD: 'long-enough', SESSION_SECRET: 'x'.repeat(32) }

describe('loadConfig', () => {
  it('accepts valid settings and fills in defaults', () => {
    expect(loadConfig(VALID)).toEqual([])
    expect(config).toMatchObject({ PORT: 3001, SUGGESTIONS: 'tmdb', DATABASE_PATH: 'data/movie-logs.db' })
    expect(config.ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('names each missing setting', () => {
    expect(loadConfig({})).toEqual([
      'TMDB_TOKEN is missing. Add your TMDB API Read Access Token.',
      'APP_PASSWORD is missing. Choose a password for signing in.',
      'SESSION_SECRET is missing. Generate one with `openssl rand -base64 32`.',
    ])
  })

  it('rejects a short password or secret, and an unknown suggestion source', () => {
    expect(loadConfig({ ...VALID, APP_PASSWORD: 'sam123' })).toEqual(['APP_PASSWORD must be at least 8 characters.'])
    expect(loadConfig({ ...VALID, SESSION_SECRET: 'short' })[0]).toMatch(/at least 32 characters/)
    expect(loadConfig({ ...VALID, SUGGESTIONS: 'gpt' })).toEqual(['SUGGESTIONS must be "tmdb" or "claude".'])
  })

  it('treats an empty ANTHROPIC_API_KEY as not set', () => {
    loadConfig({ ...VALID, ANTHROPIC_API_KEY: '  ' })
    expect(config.ANTHROPIC_API_KEY).toBeUndefined()
  })
})
