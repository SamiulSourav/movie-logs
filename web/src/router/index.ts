import { createRouter, createWebHistory } from 'vue-router'
import SearchView from '@/views/SearchView.vue'
import { useAuthStore } from '@/stores/auth'
import { safeRedirect } from './redirect'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/search' },
    { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue') },
    { path: '/search', name: 'search', component: SearchView },
    { path: '/library', name: 'library', component: () => import('@/views/LibraryView.vue') },
    { path: '/movie/:id(\\d+)', name: 'movie', component: () => import('@/views/MovieView.vue'), props: true },
    { path: '/discover', name: 'discover', component: () => import('@/views/DiscoverView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/search' },
  ],
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
})

// Every page needs a session except /login; a signed-in visit to /login goes back where it came from.
router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.check()
  if (to.name === 'login') return auth.signedIn ? safeRedirect(to.query.redirect) : true
  if (!auth.signedIn) return { name: 'login', query: to.fullPath === '/search' ? {} : { redirect: to.fullPath } }
})
