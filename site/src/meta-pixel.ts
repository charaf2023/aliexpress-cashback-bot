import { publicRoutes } from './public-pages-content'

export const META_PIXEL_ID = '1802060247620880'

type PixelCall = [string, ...(string | boolean)[]]
type PixelFunction = ((...args: PixelCall) => void) & { queue?: PixelCall[]; callMethod?: (...args: PixelCall) => void; loaded?: boolean; version?: string }
type PixelWindow = Window & { fbq?: PixelFunction; _fbq?: PixelFunction }

// Static route allowlist excludes order-detail URLs and every auth callback.
const safePaths = new Set<string>([
  ...publicRoutes,
  '/app', '/app/deals', '/app/balance', '/app/shop', '/app/orders/add',
  '/app/orders', '/app/cashback', '/app/withdrawals', '/app/notifications',
  '/app/support', '/app/account',
])
const initializedWindows = new WeakSet<Window>()
const registrationTasks = new WeakMap<Window, Promise<void>>()
export type MetaCashlyFunnelEvent = 'CashbackLinkGenerated' | 'CashbackRefAdded'

function safePageUrl(href: string): string | null {
  let url: URL
  try { url = new URL(href) } catch { return null }
  const path = url.pathname.length > 1 && url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname
  if (!safePaths.has(path) || url.hash) return null
  // The standard PageView includes the document URL. Never expose private
  // references, destination data, or arbitrary query strings to Meta.
  for (const [key, value] of url.searchParams) {
    if (key !== 'fbclid' || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) return null
  }
  return url.href
}

function safeRegistrationUrl(url: URL): boolean {
  return /^\/auth\/identity\/(?:telegram-)?decision\/?$/.test(url.pathname) && !url.search && !url.hash
}

function safeOnboardingUrl(url: URL): boolean {
  return /^\/auth\/onboarding\/country\/?$/.test(url.pathname) && !url.search && !url.hash
}

function safeReferrer(pixelWindow: PixelWindow, pixelDocument: Document, allowDecisionPage = false, allowOnboardingPage = false): boolean {
  if (!pixelDocument.referrer) return true
  try {
    const referrer = new URL(pixelDocument.referrer)
    return referrer.origin !== pixelWindow.location.origin || !!safePageUrl(referrer.href)
      || (allowDecisionPage && safeRegistrationUrl(referrer))
      || (allowOnboardingPage && safeOnboardingUrl(referrer))
  } catch { return false }
}

function initializeMetaPixel(pixelWindow: PixelWindow, pixelDocument: Document): HTMLScriptElement | null {
  if (initializedWindows.has(pixelWindow)) return null
  let script: HTMLScriptElement | null = null
  if (!pixelWindow.fbq) {
    const pixel: PixelFunction = ((...args: PixelCall) => {
      if (pixel.callMethod) pixel.callMethod(...args)
      else pixel.queue!.push(args)
    }) as PixelFunction
    pixel.queue = []
    pixel.loaded = true
    pixel.version = '2.0'
    pixelWindow.fbq = pixel
    pixelWindow._fbq = pixel
    script = pixelDocument.createElement('script')
    script.async = true
    script.src = 'https://connect.facebook.net/en_US/fbevents.js'
    pixelDocument.head.appendChild(script)
  }
  // Disable automatic event configuration: Cashly emits only explicit events.
  pixelWindow.fbq('set', 'autoConfig', false, META_PIXEL_ID)
  pixelWindow.fbq('init', META_PIXEL_ID)
  initializedWindows.add(pixelWindow)
  return script
}

export function createMetaPageViewTracker(pixelWindow: PixelWindow, pixelDocument: Document, enabled: boolean): () => void {
  let lastPageUrl: string | null = null
  return () => {
    if (!enabled) return
    const pageUrl = safePageUrl(pixelWindow.location.href)
    if (!pageUrl || pageUrl === lastPageUrl) return
    // A same-origin document referrer may contain a private route or query.
    if (!safeReferrer(pixelWindow, pixelDocument)) return
    initializeMetaPixel(pixelWindow, pixelDocument)
    pixelWindow.fbq!('track', 'PageView')
    lastPageUrl = pageUrl
  }
}

export function createMetaRegistrationTracker(pixelWindow: PixelWindow, pixelDocument: Document, enabled: boolean): () => Promise<void> {
  return () => {
    if (!enabled) return Promise.resolve()
    const existing = registrationTasks.get(pixelWindow)
    if (existing) return existing
    const url = new URL(pixelWindow.location.href)
    // The event is called only after the server's successful create_new result.
    // Keep auth callback URLs and any query/fragment data out of Meta requests.
    if (!safeRegistrationUrl(url) || !safeReferrer(pixelWindow, pixelDocument, true)) return Promise.resolve()
    const task = (async () => {
      const script = initializeMetaPixel(pixelWindow, pixelDocument)
      if (script) {
        // OAuth changes documents. Give a cold Pixel script a bounded chance to
        // load before tracking; blocked Meta requests must not stall signup.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1200)
          const done = () => { clearTimeout(timer); resolve() }
          script.addEventListener('load', done, { once: true })
          script.addEventListener('error', done, { once: true })
        })
      }
      pixelWindow.fbq!('track', 'CompleteRegistration')
      // Let the browser initiate the pixel request before leaving this document.
      await new Promise<void>((resolve) => { setTimeout(resolve, 150) })
    })()
    registrationTasks.set(pixelWindow, task)
    return task
  }
}

export function createMetaCashlyFunnelTracker(pixelWindow: PixelWindow, pixelDocument: Document, enabled: boolean): (event: MetaCashlyFunnelEvent) => void {
  return (event) => {
    if (!enabled) return
    const pageUrl = safePageUrl(pixelWindow.location.href)
    if (!pageUrl) return
    const pathname = new URL(pageUrl).pathname
    const path = pathname === '/' ? '/' : pathname.replace(/\/$/, '')
    // Public generation happens on the homepage; a pending Order ID resumes on /app.
    if (event === 'CashbackLinkGenerated'
      ? path !== '/' && path !== '/app/shop'
      : path !== '/' && path !== '/app' && path !== '/app/orders/add') return
    if (!safeReferrer(pixelWindow, pixelDocument, path === '/app', path === '/app')) return
    initializeMetaPixel(pixelWindow, pixelDocument)
    pixelWindow.fbq!('trackCustom', event)
  }
}

let websiteTracker: (() => void) | null = null
let websiteRegistrationTracker: (() => Promise<void>) | null = null
let websiteFunnelTracker: ((event: MetaCashlyFunnelEvent) => void) | null = null
export function trackMetaPageView(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  websiteTracker ??= createMetaPageViewTracker(window as PixelWindow, document, import.meta.env.PROD)
  websiteTracker()
}

export async function trackMetaCompleteRegistration(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  websiteRegistrationTracker ??= createMetaRegistrationTracker(window as PixelWindow, document, import.meta.env.PROD)
  await websiteRegistrationTracker()
}

export function trackMetaCashlyFunnelEvent(event: MetaCashlyFunnelEvent): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  websiteFunnelTracker ??= createMetaCashlyFunnelTracker(window as PixelWindow, document, import.meta.env.PROD)
  websiteFunnelTracker(event)
}
