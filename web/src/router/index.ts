import { createRouter, createWebHistory } from 'vue-router'
import SearchView from '@/views/SearchView.vue'
import { useAuthStore } from '@/stores/auth'
import { safeRedirect } from './redirect'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/search' },
    { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue') },
    { path: '/signup', name: 'signup', component: () => import('@/views/SignupView.vue') },
    { path: '/account', name: 'account', component: () => import('@/views/AccountView.vue'), meta: { requiresAuth: true } },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('@/views/AdminView.vue'),
      meta: { requiresAuth: true, requiresAdmin: true },
    },
    { path: '/search', name: 'search', component: SearchView },
    { path: '/library', name: 'library', component: () => import('@/views/LibraryView.vue'), meta: { requiresAuth: true } },
    { path: '/movie/:id(\\d+)', name: 'movie', component: () => import('@/views/MovieView.vue'), props: true },
    { path: '/discover', name: 'discover', component: () => import('@/views/DiscoverView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/search' },
  ],
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
})

declare module 'vue-router' {
  interface RouteMeta {
    requiresAuth?: boolean
    requiresAdmin?: boolean
  }
}

// Browsing is public; pages marked requiresAuth (library, account) send signed-out visitors to /login, and
// requiresAdmin pages send everyone but the admin to /search. A signed-in visit to /login or /signup goes back
// where it came from.
router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.check()
  if (to.name === 'login' || to.name === 'signup') return auth.signedIn ? safeRedirect(to.query.redirect) : true
  if (to.meta.requiresAuth && !auth.signedIn) return { name: 'login', query: { redirect: to.fullPath } }
  if (to.meta.requiresAdmin && !auth.isAdmin) return '/search'
})
