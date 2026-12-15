<script setup lang="ts">
import { watch } from 'vue'
import AppHeader from '@/components/AppHeader.vue'
import { USE_MOCKS } from '@/api/client'
import tmdbLogo from '@/assets/tmdb-logo.svg'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'

const auth = useAuthStore()
const library = useLibraryStore()
// Load the library once signed in (right away when the session is already valid).
watch(() => auth.signedIn, (signedIn) => signedIn && library.fetchAll(), { immediate: true })
</script>

<template>
  <a class="skip-link" href="#main">Skip to content</a>
  <AppHeader />
  <main id="main" class="main">
    <RouterView />
  </main>
  <footer class="footer">
    <a class="footer__tmdb" href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">
      <img :src="tmdbLogo" alt="The Movie Database (TMDB)" width="110" height="14" />
    </a>
    <p>Movie data and images from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    <p v-if="USE_MOCKS">Running on sample data. Set VITE_USE_MOCKS=false to use the server.</p>
  </footer>
  <div v-if="library.actionError" class="toast" role="alert">
    <span>{{ library.actionError }}</span>
    <button type="button" class="btn btn--quiet" @click="library.dismissError()">Dismiss</button>
  </div>
</template>
