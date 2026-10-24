import './styles.css'
import { publicSiteConfig } from './config'
import { normalizePublicLocale, persistPublicLocale, publicText, storedPublicLocale, type PublicLocale } from './i18n'
import { renderHomepage } from './homepage'
import { normalizePublicPath, type PublicRoute } from './public-pages-content'
import { metadataForRoute, renderPublicPage } from './public-pages'
import { initializeCountryOnboarding, initializeCustomerApp, initializeIdentityDecision } from './customer-app'
import { canonicalUrl } from './production-origin'
import { captureAcquisitionEntry } from './acquisition-bootstrap'
import { trackMetaPageView } from './meta-pixel'
import { scrollToPublicOrderCard, submitPublicOrder, submitPublicShop } from './public-shop'

void captureAcquisitionEntry()
trackMetaPageView()

const rootElement = document.querySelector<HTMLElement>('#app')
if (!rootElement) throw new Error('Cashly site root is unavailable.')
const root: HTMLElement = rootElement

function setMetadata(locale: PublicLocale, route: PublicRoute | null): void {
  const metadata = metadataForRoute(locale, route)
  document.documentElement.lang = locale
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  document.documentElement.dataset.canonicalPath = route ?? location.pathname
  const canonical = canonicalUrl(route ?? '/')
  document.title = metadata.title
  document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute('content', metadata.description)
  document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', metadata.robots)
  document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.setAttribute('content', metadata.title)
  document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.setAttribute('content', metadata.description)
  document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', canonical)
  document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.setAttribute('content', canonical)
  document.querySelector<HTMLMetaElement>('meta[property="og:locale"]')?.setAttribute('content', locale === 'ar' ? 'ar_DZ' : locale === 'fr' ? 'fr_FR' : 'en_US')
}

function installRevealMotion(): void {
  const elements = root.querySelectorAll<HTMLElement>('.reveal')
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
    elements.forEach((element) => element.classList.add('is-visible'))
    return
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible')
        observer.unobserve(entry.target)
      }
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
  elements.forEach((element) => observer.observe(element))
}

function render(locale: PublicLocale): void {
  const route = normalizePublicPath(location.pathname)
  setMetadata(locale, route)
  const returnTarget = `${location.pathname}${location.search}${location.hash}`
  root.innerHTML = route === '/' ? renderHomepage(locale, returnTarget) : renderPublicPage(locale, route, returnTarget)

  root.querySelector<HTMLSelectElement>('[data-language]')?.addEventListener('change', (event) => {
    const next = normalizePublicLocale((event.currentTarget as HTMLSelectElement).value)
    persistPublicLocale(next)
    render(next)
  })

  const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-button]')
  const mobileNavigation = root.querySelector<HTMLElement>('[data-mobile-nav]')
  const closeMenu = () => {
    if (!menuButton || !mobileNavigation) return
    mobileNavigation.hidden = true
    menuButton.setAttribute('aria-expanded', 'false')
    menuButton.setAttribute('aria-label', publicText(locale, 'menuOpen'))
    document.body.classList.remove('menu-open')
  }
  menuButton?.addEventListener('click', () => {
    if (!mobileNavigation) return
    const willOpen = mobileNavigation.hidden !== false
    mobileNavigation.hidden = !willOpen
    menuButton.setAttribute('aria-expanded', String(willOpen))
    menuButton.setAttribute('aria-label', publicText(locale, willOpen ? 'menuClose' : 'menuOpen'))
    document.body.classList.toggle('menu-open', willOpen)
    if (willOpen) mobileNavigation.querySelector<HTMLAnchorElement>('a')?.focus()
  })
  mobileNavigation?.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu))
  document.onkeydown = (event) => { if (event.key === 'Escape') closeMenu() }

  root.querySelectorAll<HTMLAnchorElement>('[data-auth-cta]').forEach((link) => {
    if (publicSiteConfig.telegramLoginEnabled || publicSiteConfig.googleLoginEnabled) return
    link.addEventListener('click', (event) => {
      event.preventDefault()
      const toast = root.querySelector<HTMLElement>('[data-auth-toast]')
      if (!toast) return
      toast.hidden = false
      window.setTimeout(() => { toast.hidden = true }, 3200)
    })
  })

  root.querySelector<HTMLAnchorElement>('[data-hero-start]')?.addEventListener('click', (event) => {
    event.preventDefault()
    const target = root.querySelector<HTMLElement>('#generate-link')
    if (!target) return
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
    target.focus({ preventScroll: true })
    history.replaceState(null, '', `${location.pathname}${location.search}#generate-link`)
  })

  root.querySelector<HTMLFormElement>('[data-public-shop-form]')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const result = root.querySelector<HTMLElement>('[data-public-shop-result]')
    const feedback = root.querySelector<HTMLElement>('[data-public-shop-feedback]')
    if (result && feedback) void submitPublicShop({ form, result, feedback, demo: root.querySelector('[data-public-shop-demo]'), locale })
  })
  root.querySelector<HTMLElement>('[data-public-shop-result]')?.addEventListener('click', (event) => {
    const orderShortcut = (event.target as HTMLElement).closest<HTMLAnchorElement>('[data-public-order-scroll]')
    if (orderShortcut) {
      if (scrollToPublicOrderCard(root, matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        event.preventDefault()
        history.replaceState(null, '', `${location.pathname}${location.search}#public-order-card`)
      }
      return
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-public-copy-url]')
    if (button?.dataset.publicCopyUrl) void navigator.clipboard.writeText(button.dataset.publicCopyUrl).catch(() => undefined)
  })
  const orderDialog = root.querySelector<HTMLDialogElement>('[data-public-order-dialog]')
  const orderForm = root.querySelector<HTMLFormElement>('[data-public-order-form]')
  orderForm?.addEventListener('submit', (event) => {
    event.preventDefault()
    const feedback = root.querySelector<HTMLElement>('[data-public-order-feedback]')
    if (feedback && orderDialog) void submitPublicOrder({ form: orderForm, feedback, dialog: orderDialog, locale })
  })
  orderDialog?.querySelector('[data-public-order-close]')?.addEventListener('click', () => orderDialog.close())
  orderDialog?.addEventListener('close', () => orderForm?.querySelector<HTMLElement>('button[type="submit"]')?.focus())

  const faqSearch = root.querySelector<HTMLInputElement>('[data-faq-search]')
  const faqItems = [...root.querySelectorAll<HTMLElement>('[data-faq-item]')]
  const faqEmpty = root.querySelector<HTMLElement>('[data-faq-empty]')
  faqSearch?.addEventListener('input', () => {
    const query = faqSearch.value.trim().toLocaleLowerCase(locale)
    let visible = 0
    for (const item of faqItems) {
      const matches = !query || (item.dataset.search ?? '').includes(query)
      item.hidden = !matches
      if (matches) visible += 1
    }
    if (faqEmpty) faqEmpty.hidden = visible !== 0
  })
  installRevealMotion()
}

if (location.pathname.startsWith('/auth/identity/')) {
  void initializeIdentityDecision(root)
} else if (location.pathname === '/auth/onboarding/country' || location.pathname === '/auth/onboarding/country/') {
  void initializeCountryOnboarding(root)
} else if (location.pathname === '/app' || location.pathname.startsWith('/app/')) {
  void initializeCustomerApp(root)
} else {
  render(storedPublicLocale() ?? 'ar')
}
