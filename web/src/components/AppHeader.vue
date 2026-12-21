<script setup lang="ts">
import { useRoute } from 'vue-router'
import { USE_MOCKS } from '@/api/client'
import { useSignInLink, useSignUpLink } from '@/composables/useSignInLink'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'

const auth = useAuthStore()
const library = useLibraryStore()
const route = useRoute()
const signInLink = useSignInLink()
const signUpLink = useSignUpLink()
</script>

<template>
  <header class="header">
    <RouterLink to="/search" class="brand">Movie Logs</RouterLink>
    <nav aria-label="Main">
      <ul class="nav">
        <li><RouterLink to="/search">Search</RouterLink></li>
        <li v-if="auth.signedIn">
          <RouterLink to="/library">
            Library<span v-if="library.wishlist.length" class="count">{{ library.wishlist.length }}</span>
          </RouterLink>
        </li>
        <li><RouterLink to="/discover">Discover</RouterLink></li>
        <template v-if="!USE_MOCKS && auth.signedIn">
          <li v-if="auth.isAdmin"><RouterLink to="/admin">Accounts</RouterLink></li>
          <li>
            <RouterLink to="/account" class="me" :title="`Signed in as ${auth.user?.username}`">{{ auth.user?.username }}</RouterLink>
          </li>
          <li><button type="button" class="signout" @click="auth.logout()">Sign out</button></li>
        </template>
        <template v-else-if="!USE_MOCKS && route.name !== 'login' && route.name !== 'signup'">
          <li><RouterLink :to="signInLink">Sign in</RouterLink></li>
          <li><RouterLink :to="signUpLink">Create account</RouterLink></li>
        </template>
      </ul>
    </nav>
  </header>
</template>

<style scoped>
.header {
  max-width: 72rem; margin: 0 auto; padding: 1.25rem;
  display: flex; flex-wrap: wrap; gap: 0.75rem 2rem; align-items: baseline; justify-content: space-between;
}
.brand { font-family: var(--font-display); font-weight: 700; font-size: 1.375rem; letter-spacing: -0.02em; text-decoration: none; }
.nav { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; }
.me { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block; vertical-align: bottom; }
.nav a { text-decoration: none; font-weight: 500; padding-bottom: 0.25rem; border-bottom: 3px solid transparent; }
.nav a:hover { border-bottom-color: var(--line); }
.nav a.router-link-active { border-bottom-color: var(--marquee); }
.signout {
  font: inherit; font-weight: 500; color: var(--muted); background: none; border: 0; padding: 0 0 0.25rem; cursor: pointer;
  border-bottom: 3px solid transparent;
}
.signout:hover { color: inherit; border-bottom-color: var(--line); }
.count {
  display: inline-block; margin-left: 0.375rem; min-width: 1.375rem; padding: 0 0.375rem;
  font-size: 0.75rem; font-weight: 600; text-align: center; line-height: 1.375rem;
  background: var(--ink); color: var(--screen); border-radius: var(--radius-pill);
}
</style>
