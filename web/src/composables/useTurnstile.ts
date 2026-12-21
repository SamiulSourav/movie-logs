import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

// Cloudflare Turnstile, the free "are you human" check on the sign-up form. The widget gives a one-time token
// that the server confirms with Cloudflare. VITE_TURNSTILE_SITE_KEY is public (web/.env*); without it,
// `available` is false and the form says sign-up isn't open yet.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string
  reset(widgetId: string): void
  remove(widgetId: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let loading: Promise<TurnstileApi> | null = null

function loadScript(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('The “are you human” check didn’t load.'))
    script.onerror = () => {
      loading = null // allow another try on the next visit to the page
      reject(new Error('Couldn’t load the “are you human” check. Check your connection and reload the page.'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/** Renders the widget into `container` once mounted. `token` is set when the check passes. */
export function useTurnstile(container: Ref<HTMLElement | null>) {
  const available = SITE_KEY !== ''
  const token = ref<string | null>(null)
  const error = ref<string | null>(null)
  let api: TurnstileApi | null = null
  let widgetId: string | null = null

  onMounted(async () => {
    if (!available) return
    try {
      api = await loadScript()
      if (!container.value) return // the page was left while the script loaded
      widgetId = api.render(container.value, {
        sitekey: SITE_KEY,
        theme: 'auto',
        callback: (value: string) => {
          token.value = value
          error.value = null
        },
        'expired-callback': () => (token.value = null),
        'error-callback': () => {
          token.value = null
          error.value = 'The “are you human” check couldn’t run. Reload the page to try again.'
        },
      })
    } catch (err) {
      error.value = (err as Error).message
    }
  })

  onBeforeUnmount(() => {
    if (api && widgetId) api.remove(widgetId)
  })

  /** Each token works once, so get a fresh one after every sign-up attempt. */
  function reset() {
    token.value = null
    if (api && widgetId) api.reset(widgetId)
  }

  return { available, token, error, reset }
}
