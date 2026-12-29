// DTOs shared between the API layer, stores and components.
// Once the server exists, these can move to /shared as zod schemas.

export type LibraryStatus = 'wishlist' | 'watched'

export interface MovieSummary {
  tmdbId: number
  title: string
  year: number | null
  posterPath: string | null
  overview: string
  genres: string[]
}

export interface MovieDetails extends MovieSummary {
  runtime: number | null
  director: string | null
  cast: string[]
  tagline: string | null
}

export interface LibraryEntry {
  tmdbId: number
  status: LibraryStatus
  rating: number | null // 1–5, null = unrated
  favorite: boolean // only watched movies can be favorites
  notes: string
  watchedAt: string | null // ISO date
  updatedAt: string // ISO date
  movie: MovieSummary // cached on the server so the library needs no TMDB calls
  runtime: number | null // minutes, from TMDB; null when TMDB doesn't know it (or hasn't been asked yet)
}

export interface LibraryEntryInput {
  status: LibraryStatus
  rating?: number | null
  favorite?: boolean // true is refused unless status is 'watched'; moving to the wishlist clears it
  notes?: string
  watchedAt?: string | null
}

export interface Recommendation {
  movie: MovieSummary
  reason: string
}

export interface RecommendationBatch {
  id: string
  createdAt: string
  items: Recommendation[]
  // true: built from the signed-in user's ratings; false: only from the typed text (visitors, or < 3 ratings)
  personalized: boolean
}

export interface RecommendationRequest {
  mood?: string
  count?: number
  previous?: number[] // tmdbIds shown last time; they go to the back (visitors have no saved batches)
}

export interface SessionUser {
  username: string
  isAdmin: boolean
}

export interface AuthSession {
  authenticated: boolean
  user: SessionUser | null
}

export interface LoginInput {
  username: string
  password: string
}

export interface SignupInput {
  username: string // 3-20 of a-z, 0-9, _ (stored lowercase)
  password: string // 8-200 characters
  turnstileToken: string // from the Turnstile widget on the sign-up form
}

export interface ChangePasswordInput {
  currentPassword: string
  newPassword: string
}

export interface DeleteAccountInput {
  password: string
}

/** One row of the admin's account list: no library contents, only how many movies were saved. */
export interface AdminUser {
  id: number
  username: string
  isAdmin: boolean
  createdAt: string
  libraryCount: number
}

export interface ResetPasswordInput {
  newPassword: string
}

export interface Paginated<T> {
  results: T[]
  page: number
  totalPages: number
}
