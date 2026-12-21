<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CONTACT_EMAIL, resetRequestLink } from '@/contact'
import { useAuthStore } from '@/stores/auth'
import { messageOf } from '@/utils/errors'
import { safeRedirect } from '@/router/redirect'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const username = ref('')
const password = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const showForgot = ref(false)

async function submit() {
  if (!username.value.trim() || !password.value || busy.value) return
  busy.value = true
  error.value = null
  try {
    await auth.login(username.value, password.value)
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
  <section class="auth">
    <h1 class="page-title">Sign in</h1>
    <p class="page-lede">Sign in to save movies, rate them and get suggestions based on your taste.</p>
    <form class="auth__form" @submit.prevent="submit">
      <label for="username" class="auth__label">Username</label>
      <input
        id="username"
        v-model="username"
        class="field"
        type="text"
        autocomplete="username"
        autocapitalize="none"
        spellcheck="false"
        required
        autofocus
      />
      <label for="password" class="auth__label">Password</label>
      <input
        id="password"
        v-model="password"
        class="field"
        type="password"
        autocomplete="current-password"
        required
        :aria-invalid="!!error"
        aria-describedby="login-error"
      />
      <button type="submit" class="btn btn--primary" :disabled="!username.trim() || !password || busy">
        {{ busy ? 'Signing in…' : 'Sign in' }}
      </button>
      <p v-if="error" id="login-error" class="notice notice--error" role="alert">{{ error }}</p>
    </form>

    <div class="auth__forgot">
      <button
        type="button"
        class="btn btn--quiet"
        :aria-expanded="showForgot"
        aria-controls="forgot-help"
        @click="showForgot = !showForgot"
      >
        Forgot your password?
      </button>
      <div v-if="showForgot" id="forgot-help" class="auth__forgot-help">
        <p>
          Accounts don’t have an email address, so there’s no automatic reset. Email
          <a :href="resetRequestLink(username)">{{ CONTACT_EMAIL }}</a> with your username, and the admin will set a
          new password for you and reply with it.
        </p>
        <p>Your library, ratings and notes stay as they are.</p>
      </div>
    </div>
    <p class="auth__switch">
      New here? <RouterLink :to="{ name: 'signup', query: route.query }">Create an account</RouterLink>. It’s free and
      only needs a username and password.
    </p>
  </section>
</template>

<style scoped>
.auth { max-width: 24rem; }
.auth__form { display: grid; gap: 0.75rem; }
.auth__label { font-weight: 600; }
.auth__forgot { margin-top: 1rem; }
.auth__forgot .btn--quiet { padding-left: 0; }
.auth__forgot-help { margin-top: 0.5rem; color: var(--muted); display: grid; gap: 0.5rem; }
.auth__forgot-help p { margin: 0; }
.auth__forgot-help a { font-weight: 600; }
.auth__switch { margin-top: 1.5rem; color: var(--muted); }
.auth__switch a { font-weight: 600; }
</style>
