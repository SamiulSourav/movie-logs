import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ApiError } from '@/api/client'
import { generateRecommendations, getLatestRecommendations } from '@/api/recommendations'
import type { RecommendationBatch, RecommendationRequest } from '@/types'
import { messageOf } from '@/utils/errors'
import { useAuthStore } from './auth'
import { useLibraryStore } from './library'

// Below this many ratings the server suggests from the typed text only, not from your taste.
export const MIN_RATINGS = 3

// Visitors' suggestions aren't saved on the server; keep the last batch for this tab only.
const VISITOR_KEY = 'movie-logs:suggestions'

function readVisitorBatch(): RecommendationBatch | null {
  try {
    const raw = sessionStorage.getItem(VISITOR_KEY)
    return raw ? (JSON.parse(raw) as RecommendationBatch) : null
  } catch {
    return null
  }
}

function saveVisitorBatch(batch: RecommendationBatch) {
  try {
    sessionStorage.setItem(VISITOR_KEY, JSON.stringify(batch))
  } catch {
    // Storage full or blocked: the batch still shows, it just won't survive a reload.
  }
}

export const useRecommendationsStore = defineStore('recommendations', () => {
  const auth = useAuthStore()
  const library = useLibraryStore()

  const batch = ref<RecommendationBatch | null>(null)
  const generating = ref(false)
  const error = ref<string | null>(null)
  const latestLoaded = ref(false)

  const ratingsNeeded = computed(() => Math.max(0, MIN_RATINGS - library.ratedCount))

  // Hide suggestions the user has since marked as watched.
  const visibleItems = computed(
    () => batch.value?.items.filter((i) => library.entryFor(i.movie.tmdbId)?.status !== 'watched') ?? [],
  )

  // Signing in swaps a visitor's batch for the saved one.
  watch(
    () => auth.signedIn,
    () => {
      batch.value = null
      error.value = null
      latestLoaded.value = false
    },
  )

  async function loadLatest() {
    if (latestLoaded.value) return
    if (!auth.signedIn) {
      batch.value = readVisitorBatch()
      latestLoaded.value = true
      return
    }
    try {
      batch.value = await getLatestRecommendations()
    } catch (err) {
      error.value = messageOf(err)
    } finally {
      latestLoaded.value = true
    }
  }

  async function generate(input: Omit<RecommendationRequest, 'previous'> = {}) {
    if (generating.value) return
    generating.value = true
    error.value = null
    const signedIn = auth.signedIn
    try {
      // The server moves what was just shown to the back, so "new suggestions" are actually new.
      const previous = batch.value?.items.map((i) => i.movie.tmdbId)
      const next = await generateRecommendations({ ...input, previous })
      batch.value = next
      if (!signedIn) saveVisitorBatch(next)
    } catch (err) {
      // "Nothing found" and "too many requests" already say what to do.
      const plain = err instanceof ApiError && (err.status === 422 || err.status === 429)
      error.value = plain ? messageOf(err) : `Couldn’t get suggestions. ${messageOf(err)}`
    } finally {
      generating.value = false
    }
  }

  return { batch, generating, error, ratingsNeeded, visibleItems, loadLatest, generate }
})
