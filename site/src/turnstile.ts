import { publicSiteConfig } from './config'

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string
  execute: (widgetId: string) => void
  reset: (widgetId: string) => void
  remove: (widgetId: string) => void
}

declare global { interface Window { turnstile?: TurnstileApi } }

let scriptLoad: Promise<TurnstileApi> | undefined

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (scriptLoad) return scriptLoad
  scriptLoad = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile_unavailable'))
    script.onerror = () => reject(new Error('turnstile_unavailable'))
    document.head.append(script)
  }).catch(error => { scriptLoad = undefined; throw error })
  return scriptLoad
}

export type AnonymousChallenge = { token: string; finish: () => void }

/** The caller must finish only after its request attempt, never before Siteverify consumes the token. */
export async function challengeAnonymousAction(container: HTMLElement, action: 'public_shop' | 'pending_order'): Promise<AnonymousChallenge> {
  if (!publicSiteConfig.turnstileSiteKey) throw new Error('turnstile_unavailable')
  const api = await loadTurnstile()
  let widgetId: string | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    if (timeout) clearTimeout(timeout)
    if (widgetId) { api.reset(widgetId); api.remove(widgetId) }
    container.replaceChildren()
  }
  try {
    const token = await new Promise<string>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('turnstile_timeout')), 120_000)
      widgetId = api.render(container, {
        sitekey: publicSiteConfig.turnstileSiteKey,
        action,
        execution: 'execute',
        appearance: 'interaction-only',
        theme: 'dark',
        size: container.getBoundingClientRect().width < 300 ? 'compact' : 'flexible',
        callback: (token: string) => typeof token === 'string' && token.length > 0
          ? resolve(token) : reject(new Error('turnstile_invalid')),
        'error-callback': () => reject(new Error('turnstile_failed')),
        'expired-callback': () => reject(new Error('turnstile_expired')),
      })
      api.execute(widgetId)
    })
    if (timeout) clearTimeout(timeout)
    return { token, finish }
  } catch (error) { finish(); throw error }
}
