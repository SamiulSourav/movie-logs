<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PrivacyNote from '@/components/PrivacyNote.vue'
import { useTurnstile } from '@/composables/useTurnstile'
import { useAuthStore } from '@/stores/auth'
import { messageOf } from '@/utils/errors'
import { safeRedirect } from '@/router/redirect'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const username = ref('')
const password = ref('')
const confirm = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

const widget = ref<HTMLElement | null>(null)
const turnstile = useTurnstile(widget)

// Same rules as the server (server/src/auth.ts), checked here first for quicker feedback.
const usernameProblem = computed(() =>
  username.value && !/^[a-z0-9_]{3,20}$/i.test(username.value.trim()) ? 'Use 3–20 letters, numbers or underscores.' : null,
)
const passwordProblem = computed(() => (password.value && password.value.length < 8 ? 'Use at least 8 characters.' : null))
const confirmProblem = computed(() => (confirm.value && confirm.value !== password.value ? 'The passwords don’t match.' : null))
const ready = computed(
  () =>
    username.value.trim() && password.value && confirm.value === password.value &&
    !usernameProblem.value && !passwordProblem.value && turnstile.token.value && !busy.value,
)

async function submit() {
  if (!ready.value) return
  busy.value = true
  error.value = null
  try {
    await auth.signup({ username: username.value, password: password.value, turnstileToken: turnstile.token.value! })
    await router.replace(safeRedirect(route.query.redirect))
  } catch (err) {
    error.value = messageOf(err)
    turnstile.reset() // each check works once
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="auth">
    <h1 class="page-title">Create an account</h1>
    <p class="page-lede">Save movies, rate them and get suggestions based on your taste. Free, with just a username and password.</p>

    <p v-if="!turnstile.available" class="notice">Sign-up isn’t open yet. You can still search movies and get suggestions.</p>

    <form v-else class="auth__form" novalidate @submit.prevent="submit">
      <label for="username" class="auth__label">Username</label>
      <input
        id="username"
        v-model="username"
        class="field"
        type="text"
        autocomplete="username"
        autocapitalize="none"
        spellcheck="false"
        maxlength="20"
        required
        autofocus
        :aria-invalid="!!usernameProblem"
        aria-describedby="username-hint"
      />
      <p id="username-hint" class="auth__hint" :class="{ 'auth__hint--bad': usernameProblem }">
        {{ usernameProblem ?? '3–20 letters, numbers or underscores. Others can’t see it.' }}
      </p>

      <label for="password" class="auth__label">Password</label>
      <input
        id="password"
        v-model="password"
        class="field"
        type="password"
        autocomplete="new-password"
        maxlength="200"
        required
        :aria-invalid="!!passwordProblem"
        aria-describedby="password-hint"
      />
      <p id="password-hint" class="auth__hint" :class="{ 'auth__hint--bad': passwordProblem }">
        {{ passwordProblem ?? 'At least 8 characters. There’s no email reset, so pick one you’ll remember.' }}
      </p>

      <label for="confirm" class="auth__label">Password again</label>
      <input
        id="confirm"
        v-model="confirm"
        class="field"
        type="password"
        autocomplete="new-password"
        maxlength="200"
        required
        :aria-invalid="!!confirmProblem"
        aria-describedby="confirm-hint"
      />
      <p v-if="confirmProblem" id="confirm-hint" class="auth__hint auth__hint--bad">{{ confirmProblem }}</p>

      <div ref="widget" class="auth__turnstile" />
      <p v-if="turnstile.error.value" class="notice notice--error" role="alert">{{ turnstile.error.value }}</p>

      <button type="submit" class="btn btn--primary" :disabled="!ready">
        {{ busy ? 'Creating your account…' : 'Create account' }}
      </button>
      <p v-if="error" class="notice notice--error" role="alert">{{ error }}</p>
    </form>

    <p class="auth__switch">
      Already have an account? <RouterLink :to="{ name: 'login', query: route.query }">Sign in</RouterLink>
    </p>

    <PrivacyNote />
  </section>
</template>

<style scoped>
.auth { max-width: 24rem; }
.auth__form { display: grid; gap: 0.5rem; }
.auth__label { font-weight: 600; margin-top: 0.5rem; }
.auth__hint { margin: 0; color: var(--muted); font-size: 0.875rem; }
.auth__hint--bad { color: var(--velvet); }
.auth__turnstile { min-height: 65px; margin: 0.75rem 0 0.25rem; }
.auth__switch { margin-top: 1.5rem; color: var(--muted); }
.auth__switch a { font-weight: 600; }
</style>
