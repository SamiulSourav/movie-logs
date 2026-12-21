import type { AuthSession, LoginInput, SignupInput } from '@/types'
import { request, USE_MOCKS } from './client'

// Sample-data mode has no server, so it's always signed in, as the admin.
const MOCK_SESSION: AuthSession = { authenticated: true, user: { username: 'admin', isAdmin: true } }

export function getSession() {
  if (USE_MOCKS) return Promise.resolve(MOCK_SESSION)
  return request<AuthSession>('/auth/session')
}

export function login(input: LoginInput) {
  if (USE_MOCKS) return Promise.resolve(MOCK_SESSION)
  return request<AuthSession>('/auth/login', { method: 'POST', body: input })
}

export function signup(input: SignupInput) {
  if (USE_MOCKS) return Promise.resolve(MOCK_SESSION)
  return request<AuthSession>('/auth/signup', { method: 'POST', body: input })
}

export function logout() {
  if (USE_MOCKS) return Promise.resolve()
  return request<void>('/auth/logout', { method: 'POST' })
}
