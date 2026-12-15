import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './style.css'

import { onUnauthorized } from './api/client'
import { useAuthStore } from './stores/auth'

const app = createApp(App).use(createPinia()).use(router)

// The session expired or was revoked mid-visit: back to the login page, then return here.
onUnauthorized(() => {
  useAuthStore().markSignedOut()
  const current = router.currentRoute.value
  if (current.name !== 'login') router.replace({ name: 'login', query: { redirect: current.fullPath } })
})

app.mount('#app')
