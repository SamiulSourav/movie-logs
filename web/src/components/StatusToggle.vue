<script setup lang="ts">
import { computed } from 'vue'
import FavoriteButton from './FavoriteButton.vue'
import { useSignInLink } from '@/composables/useSignInLink'
import { useAuthStore } from '@/stores/auth'
import { useLibraryStore } from '@/stores/library'
import type { MovieSummary } from '@/types'

const props = defineProps<{ movie: MovieSummary; compact?: boolean }>()

const auth = useAuthStore()
const library = useLibraryStore()
const signInLink = useSignInLink()
const entry = computed(() => library.entryFor(props.movie.tmdbId))
</script>

<template>
  <div class="status">
    <RouterLink v-if="!auth.signedIn" :to="signInLink" class="btn">
      {{ compact ? 'Sign in to save' : 'Sign in to save and rate' }}
    </RouterLink>

    <template v-else-if="!entry">
      <button type="button" class="btn btn--primary" @click="library.addToWishlist(movie)">Add to wishlist</button>
      <button v-if="!compact" type="button" class="btn" @click="library.markWatched(movie)">Mark as watched</button>
    </template>

    <template v-else-if="entry.status === 'wishlist'">
      <button type="button" class="btn" :class="{ 'btn--primary': !compact }" @click="library.markWatched(movie)">
        Mark as watched
      </button>
      <button v-if="!compact" type="button" class="btn btn--quiet" @click="library.remove(movie.tmdbId)">
        Remove from wishlist
      </button>
    </template>

    <template v-else>
      <span class="status__done">Watched</span>
      <template v-if="!compact">
        <FavoriteButton :movie="movie" />
        <button type="button" class="btn btn--quiet" @click="library.addToWishlist(movie)">Move back to wishlist</button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.status { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; }
.status__done { font-size: 0.875rem; font-weight: 600; color: var(--muted); }
</style>
