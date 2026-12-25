<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import FavoriteButton from '@/components/FavoriteButton.vue'
import HeartIcon from '@/components/HeartIcon.vue'
import MovieCard from '@/components/MovieCard.vue'
import RatingStars from '@/components/RatingStars.vue'
import StatusToggle from '@/components/StatusToggle.vue'
import { useLibraryStore } from '@/stores/library'
import { MIN_RATINGS } from '@/stores/recommendations'
import type { LibraryStatus } from '@/types'
import { formatWatchTime } from '@/utils/tmdb'

const route = useRoute()
const router = useRouter()
const library = useLibraryStore()

const tab = computed<LibraryStatus>(() => (route.query.tab === 'watched' ? 'watched' : 'wishlist'))
// Kept in the URL (?tab=watched&favorites=1) so a refresh or a shared link keeps the filter.
const favoritesOnly = computed(() => tab.value === 'watched' && route.query.favorites === '1')
const items = computed(() => {
  if (tab.value === 'wishlist') return library.wishlist
  return favoritesOnly.value ? library.favorites : library.watched
})
const ratingsNeeded = computed(() => Math.max(0, MIN_RATINGS - library.ratedCount))
const watchTime = computed(() => formatWatchTime(library.watchedMinutes))
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function toggleFavoritesOnly() {
  router.replace({ query: favoritesOnly.value ? { tab: 'watched' } : { tab: 'watched', favorites: '1' } })
}
</script>

<template>
  <section>
    <h1 class="page-title">Your library</h1>

    <nav class="tabs" aria-label="Library lists">
      <RouterLink :to="{ query: {} }" :aria-current="tab === 'wishlist' ? 'page' : undefined" class="tab" :class="{ 'tab--active': tab === 'wishlist' }">
        Wishlist <span class="tab__count">{{ library.wishlist.length }}</span>
      </RouterLink>
      <RouterLink :to="{ query: { tab: 'watched' } }" :aria-current="tab === 'watched' ? 'page' : undefined" class="tab" :class="{ 'tab--active': tab === 'watched' }">
        Watched <span class="tab__count">{{ library.watched.length }}</span>
      </RouterLink>
    </nav>

    <p v-if="library.loadState === 'loading' && !items.length" class="notice">Loading your library…</p>

    <div v-else-if="library.loadState === 'error'" class="notice notice--error">
      <p>{{ library.loadError }}</p>
      <button type="button" class="btn" @click="library.fetchAll()">Try again</button>
    </div>

    <template v-else>
      <p v-if="tab === 'watched' && library.watched.length" class="watch-time">
        <span class="watch-time__label">Total watch time</span>
        <strong class="watch-time__value">{{ watchTime }}</strong>
        <span class="watch-time__detail">
          across {{ plural(library.watched.length, 'movie', 'movies') }}<template v-if="library.watchedWithoutRuntime">
            · not counting {{ plural(library.watchedWithoutRuntime, 'movie', 'movies') }} with no runtime on TMDB</template>
        </span>
      </p>

      <div v-if="tab === 'watched' && library.watched.length" class="toolbar">
        <p v-if="ratingsNeeded" class="notice">
          Rate {{ ratingsNeeded }} more {{ ratingsNeeded === 1 ? 'movie' : 'movies' }} to unlock suggestions.
        </p>
        <p v-else class="notice">
          You’ve rated enough to get suggestions. <RouterLink to="/discover">See what to watch next</RouterLink>
        </p>
        <button
          type="button"
          class="filter"
          :class="{ 'filter--on': favoritesOnly }"
          :aria-pressed="favoritesOnly"
          @click="toggleFavoritesOnly"
        >
          <HeartIcon :filled="favoritesOnly" />
          Favorites only <span class="tab__count">{{ library.favorites.length }}</span>
        </button>
      </div>
      <p v-else-if="tab === 'watched' && !ratingsNeeded" class="notice hint">
        You’ve rated enough to get suggestions. <RouterLink to="/discover">See what to watch next</RouterLink>
      </p>

      <p v-if="!items.length && tab === 'wishlist'" class="notice">
        Your wishlist is empty. <RouterLink to="/search">Search for a movie</RouterLink> to add it.
      </p>
      <p v-else-if="!items.length && favoritesOnly" class="notice">
        No favorites yet. Tap the heart on a watched movie to add it here.
      </p>
      <p v-else-if="!items.length" class="notice">
        Movies you mark as watched show up here, ready to rate.
      </p>

      <ul v-else class="grid">
        <li v-for="entry in items" :key="entry.tmdbId">
          <MovieCard :movie="entry.movie">
            <div v-if="tab === 'watched'" class="watched-actions">
              <RatingStars
                size="sm"
                :label="`Rate ${entry.movie.title}`"
                :model-value="entry.rating"
                @update:model-value="(value) => library.rate(entry.movie, value)"
              />
              <FavoriteButton :movie="entry.movie" compact />
            </div>
            <StatusToggle v-else :movie="entry.movie" compact />
          </MovieCard>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.tabs { display: flex; gap: 1.75rem; border-bottom: 1px solid var(--line); margin-bottom: 2rem; }
.tab { text-decoration: none; font-weight: 600; padding: 0.5rem 0; margin-bottom: -1px; border-bottom: 3px solid transparent; color: var(--muted); }
.tab:hover { color: var(--ink); }
.tab--active { color: var(--ink); border-bottom-color: var(--marquee); }
.tab__count { font-weight: 400; margin-left: 0.25rem; }
.toolbar { display: flex; flex-wrap: wrap; gap: 0.75rem 1.5rem; align-items: center; justify-content: space-between; margin: 0 0 2rem; }
.filter {
  display: inline-flex; align-items: center; gap: 0.375rem;
  font: inherit; font-weight: 600; font-size: 0.875rem; line-height: 1.2;
  padding: 0.375rem 0.875rem; border-radius: var(--radius-pill);
  border: 1.5px solid var(--line); background: transparent; color: var(--muted); cursor: pointer;
}
.filter:hover { color: var(--ink); border-color: var(--muted); }
.filter--on, .filter--on:hover { color: var(--velvet); border-color: currentColor; }
.watched-actions { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.hint { margin: -0.75rem 0 2rem; }
.watch-time { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.75rem; margin: -0.75rem 0 1.75rem; }
.watch-time__label { font-size: 0.8125rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.watch-time__value { font-size: 1.75rem; line-height: 1.1; font-variant-numeric: tabular-nums; }
.watch-time__detail { color: var(--muted); font-size: 0.9375rem; }
</style>
