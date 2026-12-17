import { computed } from 'vue'
import { useRoute, type RouteLocationRaw } from 'vue-router'

/** Link to the sign-in page that comes back to the current page afterwards. */
export function useSignInLink() {
  const route = useRoute()
  return computed<RouteLocationRaw>(() => ({ name: 'login', query: { redirect: route.fullPath } }))
}
