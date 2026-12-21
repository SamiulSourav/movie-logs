import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { auth, loadSession, type AppEnv } from './auth'
import { account } from './routes/account'
import { admin } from './routes/admin'
import { libraryRoutes } from './routes/library'
import { movies } from './routes/movies'
import { recommendations } from './routes/recommendations'

export const app = new Hono<AppEnv>().basePath('/api')

app.use(logger())
app.use(loadSession) // sets c.get('user'); private routes add requireSession or requireAdmin

app.get('/health', (c) => c.json({ ok: true }))
app.route('/auth', auth)
app.route('/account', account)
app.route('/admin', admin)
app.route('/movies', movies)
app.route('/library', libraryRoutes)
app.route('/recommendations', recommendations)

// The frontend shows `message` from every error body (web/src/api/client.ts).
app.notFound((c) => c.json({ message: `No route for ${c.req.method} ${c.req.path}` }, 404))

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ message: err.message }, err.status)
  console.error(err) // unexpected: log the details, don't send them to the browser
  return c.json({ message: 'Something went wrong on the server.' }, 500)
})
