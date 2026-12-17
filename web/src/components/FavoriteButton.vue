<script setup lang="ts">
import { computed } from 'vue'
import HeartIcon from './HeartIcon.vue'
import { useLibraryStore } from '@/stores/library'
import type { MovieSummary } from '@/types'

// A toggle for watched movies. compact: heart only (library cards); otherwise heart and label (movie page).
const props = defineProps<{ movie: MovieSummary; compact?: boolean }>()

const library = useLibraryStore()
const on = computed(() => library.entryFor(props.movie.tmdbId)?.favorite ?? false)
</script>

<template>
  <button
    type="button"
    class="fav"
    :class="{ 'fav--on': on, 'fav--compact': compact }"
    :aria-pressed="on"
    :aria-label="compact ? `Favorite ${movie.title}` : undefined"
    :title="on ? 'Remove from favorites' : 'Add to favorites'"
    @click="library.toggleFavorite(movie)"
  >
    <HeartIcon :filled="on" />
    <span v-if="!compact">Favorite</span>
  </button>
</template>

<style scoped>
.fav {
  display: inline-flex; align-items: center; gap: 0.375rem;
  font: inherit; font-weight: 600; font-size: 0.875rem; line-height: 1.2;
  padding: 0.5rem 1rem; border-radius: var(--radius-pill);
  border: 1.5px solid var(--line); background: transparent; color: var(--muted); cursor: pointer;
}
.fav:hover { color: var(--velvet); border-color: currentColor; }
.fav--on { color: var(--velvet); border-color: currentColor; }
.fav:active :deep(.heart) { transform: scale(0.85); }
.fav--compact { padding: 0.25rem; border-color: transparent; font-size: 1rem; }
.fav--compact:hover, .fav--compact.fav--on { border-color: transparent; }
</style>
