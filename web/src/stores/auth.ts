import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as authApi from '@/api/auth'

type Status = 'unknown' | 'signedIn' | 'signedOut'

export const useAuthStore = defineStore('auth', () => {
  const status = ref<Status>('unknown')
  const signedIn = computed(() => status.value === 'signedIn')

  /** Asks the server once per page load; the router guard waits for it. */
  async function check() {
    if (status.value !== 'unknown') return
    try {
      status.value = (await authApi.getSession()).authenticated ? 'signedIn' : 'signedOut'
    } catch {
      status.value = 'signedOut' // server unreachable: the login form will show the error on submit
    }
  }

  async function login(password: string) {
    await authApi.login({ password })
    status.value = 'signedIn'
  }

  async function logout() {
    await authApi.logout()
    // A full reload clears every store, so nothing from the library stays in memory.
    window.location.assign('/search')
  }

  function markSignedOut() {
    status.value = 'signedOut'
  }

  return { status, signedIn, check, login, logout, markSignedOut }
})
