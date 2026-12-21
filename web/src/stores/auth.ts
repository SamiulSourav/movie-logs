import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as authApi from '@/api/auth'
import type { AuthSession, SessionUser, SignupInput } from '@/types'

type Status = 'unknown' | 'signedIn' | 'signedOut'

export const useAuthStore = defineStore('auth', () => {
  const status = ref<Status>('unknown')
  const user = ref<SessionUser | null>(null)
  const signedIn = computed(() => status.value === 'signedIn')
  const isAdmin = computed(() => user.value?.isAdmin === true)

  function apply(session: AuthSession) {
    user.value = session.authenticated ? session.user : null
    status.value = session.authenticated ? 'signedIn' : 'signedOut'
  }

  /** Asks the server once per page load; the router guard waits for it. */
  async function check() {
    if (status.value !== 'unknown') return
    try {
      apply(await authApi.getSession())
    } catch {
      status.value = 'signedOut' // server unreachable: the login form will show the error on submit
    }
  }

  async function login(username: string, password: string) {
    apply(await authApi.login({ username, password }))
  }

  async function signup(input: SignupInput) {
    apply(await authApi.signup(input))
  }

  /** A full reload clears every store, so nothing from the library stays in memory. */
  function leave(to = '/search') {
    window.location.assign(to)
  }

  async function logout() {
    await authApi.logout()
    leave()
  }

  function markSignedOut() {
    status.value = 'signedOut'
    user.value = null
  }

  return { status, user, signedIn, isAdmin, check, login, signup, logout, leave, markSignedOut }
})
