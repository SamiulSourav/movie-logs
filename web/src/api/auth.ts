import type { AuthSession, LoginInput } from '@/types'
import { request, USE_MOCKS } from './client'

// Sample-data mode has no server, so it's always "signed in".
export function getSession() {
  if (USE_MOCKS) return Promise.resolve<AuthSession>({ authenticated: true })
  return request<AuthSession>('/auth/session')
}

export function login(input: LoginInput) {
  if (USE_MOCKS) return Promise.resolve()
  return request<void>('/auth/login', { method: 'POST', body: input })
}

export function logout() {
  if (USE_MOCKS) return Promise.resolve()
  return request<void>('/auth/logout', { method: 'POST' })
}
