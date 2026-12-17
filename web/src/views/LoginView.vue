<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { messageOf } from '@/utils/errors'
import { safeRedirect } from '@/router/redirect'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const password = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

async function submit() {
  if (!password.value || busy.value) return
  busy.value = true
  error.value = null
  try {
    await auth.login(password.value)
    await router.replace(safeRedirect(route.query.redirect))
  } catch (err) {
    error.value = messageOf(err)
    password.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="login">
    <h1 class="page-title">Sign in</h1>
    <p class="page-lede">
      Enter the password to open your movie log. Only the site’s owner can sign in for now; anyone can search movies
      and get suggestions without it.
    </p>
    <form class="login__form" @submit.prevent="submit">
      <label for="password" class="login__label">Password</label>
      <input
        id="password"
        v-model="password"
        class="field"
        type="password"
        autocomplete="current-password"
        required
        autofocus
        :aria-invalid="!!error"
        aria-describedby="login-error"
      />
      <button type="submit" class="btn btn--primary" :disabled="!password || busy">
        {{ busy ? 'Signing in…' : 'Sign in' }}
      </button>
      <p v-if="error" id="login-error" class="notice notice--error" role="alert">{{ error }}</p>
    </form>
  </section>
</template>

<style scoped>
.login { max-width: 24rem; }
.login__form { display: grid; gap: 0.75rem; }
.login__label { font-weight: 600; }
</style>
