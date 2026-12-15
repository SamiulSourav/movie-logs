// The only place that knows about base URLs, headers and HTTP error shapes.

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api'
export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

let authToken: string | null = null
export function setAuthToken(token: string | null) {
  authToken = token
}

// Called when the server says the session is missing or expired (set up in main.ts).
let unauthorizedHandler: (() => void) | null = null
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler
}

type Query = Record<string, string | number | undefined | null>

export interface RequestOptions extends Omit<RequestInit, 'body' | 'headers'> {
  query?: Query
  body?: unknown
  headers?: Record<string, string>
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { query, body, headers, ...init } = options

  const url = new URL(BASE_URL + path, window.location.origin)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(authToken && { Authorization: `Bearer ${authToken}` }),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'Network error')
  }

  if (res.status === 204) return undefined as T

  const data: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    // /auth/* answers 401 for a wrong password; that's shown on the form, not treated as a signed-out session.
    if (res.status === 401 && !path.startsWith('/auth/')) unauthorizedHandler?.()
    const message =
      (data as { message?: string } | null)?.message ?? `Request failed with status ${res.status}`
    throw new ApiError(res.status, message, data)
  }
  return data as T
}
