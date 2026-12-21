import type { AdminUser, ChangePasswordInput, DeleteAccountInput, ResetPasswordInput } from '@/types'
import { request } from './client'

// Your own account. (Sample-data mode never reaches these: the account page is hidden there.)
export function changePassword(input: ChangePasswordInput) {
  return request<void>('/account/password', { method: 'PUT', body: input })
}

export function deleteAccount(input: DeleteAccountInput) {
  return request<void>('/account', { method: 'DELETE', body: input })
}

// Admin only.
export function listUsers() {
  return request<AdminUser[]>('/admin/users')
}

export function resetPassword(userId: number, input: ResetPasswordInput) {
  return request<void>(`/admin/users/${userId}/password`, { method: 'PUT', body: input })
}

export function deleteUser(userId: number) {
  return request<void>(`/admin/users/${userId}`, { method: 'DELETE' })
}
