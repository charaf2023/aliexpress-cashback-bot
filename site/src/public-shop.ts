import { DESTINATION_COUNTRIES } from '../../src/countries/catalog'
import type { PublicLocale } from './i18n'
import { escapeHtml, icon } from './shared'
import { googleAuthHref, publicSiteConfig, telegramAuthHref } from './config'
import { trackMetaCashlyFunnelEvent } from './meta-pixel'
import { challengeAnonymousAction, type AnonymousChallenge } from './turnstile'

const copy = {
  ar: { title: 'أنشئ رابط الكاش باك الآن', lead: 'ألصق رابط منتج من AliExpress وأنشئ رابط التسوق قبل الشراء.', country: 'بلد التوصيل', link: 'رابط منتج AliExpress', action: 'إنشاء رابط الكاش باك', loading: 'جارٍ إنشاء الرابط…', example: 'مثال: https://www.aliexpress.com/item/1005000000000000.html', ready: 'رابط التسوق جاهز', price: 'السعر التقريبي', cashback: 'الكاش باك المتوقع', unavailable: 'سيظهر بعد تأكيد الطلب.', note: 'القيمة تقديرية وقد تختلف بعد تأكيد الطلب.', signIn: 'سجّل الدخول لتتبع طلباتك', after: 'بعد الشراء، سجّل الدخول وأضف رقم المرجع لتتابع الكاش باك.', copy: 'نسخ الرابط', open: 'افتح في AliExpress', error: 'تعذّر إنشاء الرابط الآن. تحقق من الرابط وحاول مجدداً.', invalid: 'أدخل رابط منتج AliExpress صالحاً.', limited: 'طلبات كثيرة خلال فترة قصيرة. حاول لاحقاً.', option: 'رابط التسوق' },
  en: { title: 'Generate a cashback link', lead: 'Paste an AliExpress product link and create your shopping link before buying.', country: 'Delivery country', link: 'AliExpress product link', action: 'Generate cashback link', loading: 'Generating link…', example: 'Example: https://www.aliexpress.com/item/1005000000000000.html', ready: 'Your shopping link is ready', price: 'Indicative AliExpress price', cashback: 'Estimated cashback', unavailable: 'Available after your order is confirmed.', note: 'This is an estimate and may change after order confirmation.', signIn: 'Sign in to track your orders', after: 'After buying, sign in and add your Ref. Number to follow cashback.', copy: 'Copy link', open: 'Open in AliExpress', error: 'We could not generate the link. Check it and try again.', invalid: 'Enter a valid AliExpress product link.', limited: 'Too many requests. Please try again later.', option: 'Shopping link' },
  fr: { title: 'Créez un lien cashback', lead: 'Collez le lien d’un produit AliExpress et créez votre lien avant l’achat.', country: 'Pays de livraison', link: 'Lien du produit AliExpress', action: 'Créer un lien cashback', loading: 'Création du lien…', example: 'Exemple : https://www.aliexpress.com/item/1005000000000000.html', ready: 'Votre lien est prêt', price: 'Prix AliExpress indicatif', cashback: 'Cashback estimé', unavailable: 'Disponible après confirmation de votre commande.', note: 'Cette estimation peut changer après confirmation de la commande.', signIn: 'Connectez-vous pour suivre vos commandes', after: 'Après l’achat, connectez-vous et ajoutez le numéro de référence pour suivre le cashback.', copy: 'Copier le lien', open: 'Ouvrir sur AliExpress', error: 'Impossible de créer le lien. Vérifiez-le et réessayez.', invalid: 'Saisissez un lien de produit AliExpress valide.', limited: 'Trop de demandes. Réessayez plus tard.', option: 'Lien d’achat' },
} as const

const funnelCopy = {
  ar: { demo: 'مثال توضيحي — ليس عرضاً مباشراً', phone: 'هاتف ذكي', primary: 'رابط التسوق 1', more: 'عرض روابط وخيارات أخرى', after: 'بعد الشراء', orderTitle: 'أضف رقم الطلب بعد الشراء', orderBody: 'بعد إتمام الشراء من AliExpress، أضف رقم الطلب هنا لمتابعة الكاش باك وربطه بحسابك.', orderLabel: 'رقم الطلب من AliExpress', orderAction: 'إرسال رقم الطلب', orderLoading: 'جارٍ المتابعة...', invalidOrder: 'أدخل رقم الطلب كما يظهر في طلباتك: من 10 إلى 30 رقماً.', orderError: 'تعذّر حفظ رقم الطلب مؤقتاً. حاول مجدداً.', expired: 'انتهت مهلة رقم الطلب. أعد إدخاله بعد تسجيل الدخول.', authTitle: 'مطلوب تسجيل الدخول', authBody: 'أكمل تسجيل الدخول أو إنشاء حساب حتى نربط رقم الطلب بحسابك تلقائياً. لن تحتاج إلى إدخاله مرة أخرى.', google: 'المتابعة باستخدام Google', telegram: 'المتابعة باستخدام Telegram', close: 'إغلاق', linked: 'تمت إضافة رقم الطلب إلى حسابك.' },
  en: { demo: 'Illustrative example — not a live offer', phone: 'Smartphone', primary: 'Shopping link 1', more: 'Show other shopping options', after: 'After purchase', orderTitle: 'Add your Order ID after purchase', orderBody: 'After buying on AliExpress, add the Order ID here to track cashback and link it to your account.', orderLabel: 'AliExpress Order ID', orderAction: 'Submit Order ID', orderLoading: 'Continuing...', invalidOrder: 'Enter the Order ID shown under My Orders: 10 to 30 digits.', orderError: 'We could not save your Order ID for sign-in. Please try again.', expired: 'The pending Order ID expired. Add it again after signing in.', authTitle: 'Sign-in required', authBody: 'Sign in or create an account to link this Order ID automatically. You will not need to enter it again.', google: 'Continue with Google', telegram: 'Continue with Telegram', close: 'Close', linked: 'Your Order ID was added to your account.' },
  fr: { demo: 'Exemple illustratif — ce n’est pas une offre en direct', phone: 'Smartphone', primary: 'Lien d’achat 1', more: 'Afficher d’autres options', after: 'Après l’achat', orderTitle: 'Ajoutez le numéro de commande après l’achat', orderBody: 'Après votre achat sur AliExpress, ajoutez le numéro de commande ici pour suivre le cashback et le relier à votre compte.', orderLabel: 'Numéro de commande AliExpress', orderAction: 'Envoyer le numéro de commande', orderLoading: 'Veuillez patienter...', invalidOrder: 'Saisissez le numéro indiqué dans Mes commandes : 10 à 30 chiffres.', orderError: 'Impossible de conserver ce numéro pour la connexion. Réessayez.', expired: 'Le numéro en attente a expiré. Ajoutez-le à nouveau après connexion.', authTitle: 'Connexion requise', authBody: 'Connectez-vous ou créez un compte pour associer automatiquement ce numéro. Vous n’aurez pas à le saisir à nouveau.', google: 'Continuer avec Google', telegram: 'Continuer avec Telegram', close: 'Fermer', linked: 'Le numéro de commande a été ajouté à votre compte.' },
} as const

const verificationCopy = {
  ar: { label: 'التحقق الأمني', retry: 'تعذّر التحقق الآن. حاول مجدداً؛ قد يُطلب منك إكمال تحدٍّ قصير.' },
  en: { label: 'Security verification', retry: 'Verification did not complete. Please try again; you may be asked to complete a short challenge.' },
  fr: { label: 'Vérification de sécurité', retry: 'La vérification n’a pas abouti. Réessayez ; un court contrôle peut être demandé.' },
} as const

export type ShopEstimate = { indicativePriceUsd?: string | null; estimatedCashbackUsd?: string | null }
type PublicShopResponse = ShopEstimate & { offers?: Array<{ url: string }> }

function safeOfferUrl(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (url.hostname === 'aliexpress.com' || url.hostname.endsWith('.aliexpress.com')) ? url.href : null
  } catch { return null }
}

export function renderPublicShop(locale: PublicLocale): string {
  const t = copy[locale]
  const flow = funnelCopy[locale]
  return `<section class="section public-shop-section" id="generate-link" tabindex="-1"><div class="container public-shop-journey"><div class="public-shop-card">
    <div class="public-shop-intro"><span class="eyebrow">Cashly × AliExpress</span><h2>${escapeHtml(t.title)}</h2><p>${escapeHtml(t.lead)}</p></div>
    <form data-public-shop-form aria-busy="false"><label>${escapeHtml(t.link)}<input type="url" name="productUrl" required maxlength="2048" inputmode="url" autocomplete="off" placeholder="https://www.aliexpress.com/item/…"></label><label>${escapeHtml(t.country)}<select name="countryCode" required>${DESTINATION_COUNTRIES.filter(country => country.enabled && country.providerVerified).map(country => `<option value="${country.code}"${country.code === 'DZ' ? ' selected' : ''}>${escapeHtml(country.names[locale])}</option>`).join('')}</select></label><button class="button button-primary public-shop-generate" type="submit" data-public-shop-submit>${icon('arrow')}<span data-public-shop-label>${escapeHtml(t.action)}</span></button><div class="public-turnstile" data-public-turnstile aria-label="${escapeHtml(verificationCopy[locale].label)}"></div></form>
    <p class="public-shop-example">${escapeHtml(t.example)}</p><p class="public-shop-feedback" data-public-shop-feedback role="status" aria-live="polite"></p>
    <div class="public-shop-demo" data-public-shop-demo><span class="public-shop-demo-label">${escapeHtml(flow.demo)}</span><strong>${icon('tag')}${escapeHtml(flow.phone)}</strong>${renderShopEstimate(locale, { indicativePriceUsd: '249.00', estimatedCashbackUsd: '12.45' })}</div>
    <div class="public-shop-result" data-public-shop-result aria-live="polite" hidden></div>
  </div>
  <div class="public-after-purchase" aria-label="${escapeHtml(flow.after)}"><span class="public-after-purchase-line" aria-hidden="true"></span><strong>${escapeHtml(flow.after)}</strong><small>AFTER PURCHASE</small><svg viewBox="0 0 24 43" aria-hidden="true" focusable="false"><path d="M12 2v34m-9-9 9 9 9-9"/></svg></div>
  <section class="public-order-card" id="public-order-card" aria-labelledby="public-order-title"><div class="public-order-heading">${icon('receipt')}<div><h2 id="public-order-title">${escapeHtml(flow.orderTitle)}</h2><p>${escapeHtml(flow.orderBody)}</p></div></div><form data-public-order-form aria-busy="false"><label>${escapeHtml(flow.orderLabel)}<input name="orderId" type="text" inputmode="numeric" pattern="[0-9]{10,30}" minlength="10" maxlength="30" autocomplete="off" required></label><button class="button button-primary" type="submit">${icon('receipt')}<span data-public-order-button-label>${escapeHtml(flow.orderAction)}</span></button><div class="public-turnstile" data-public-turnstile aria-label="${escapeHtml(verificationCopy[locale].label)}"></div></form><p data-public-order-feedback role="status" aria-live="polite"></p></section>
  <dialog class="public-order-dialog" data-public-order-dialog aria-labelledby="public-order-auth-title"><button class="public-order-close" type="button" data-public-order-close aria-label="${escapeHtml(flow.close)}">×</button><div class="public-order-auth-icon">${icon('account')}</div><h2 id="public-order-auth-title">${escapeHtml(flow.authTitle)}</h2><p>${escapeHtml(flow.authBody)}</p><div class="public-order-auth-actions">${publicSiteConfig.googleLoginEnabled ? `<a class="button button-primary" href="${googleAuthHref('/app/', locale)}">${escapeHtml(flow.google)}</a>` : ''}${publicSiteConfig.telegramLoginEnabled ? `<a class="button button-secondary" href="${telegramAuthHref('/app/')}">${escapeHtml(flow.telegram)}</a>` : ''}</div></dialog>
  </div></section>`
}

export function renderPublicShopResult(locale: PublicLocale, data: PublicShopResponse): string {
  const t = copy[locale]
  const offers = (data.offers ?? []).map(offer => safeOfferUrl(offer.url)).filter((url): url is string => url !== null).map((url, index) => {
    const safe = escapeHtml(url)
    return `<article class="public-shop-offer${index === 0 ? ' public-shop-offer--primary' : ''}"><strong>${icon('bag')}${escapeHtml(index === 0 ? funnelCopy[locale].primary : `${t.option} ${index + 1}`)}</strong><p dir="ltr">${safe}</p><div class="public-shop-offer-actions"><button class="button button-secondary" type="button" data-public-copy-url="${safe}">${icon('copy')}${escapeHtml(t.copy)}</button><a class="button button-primary" href="${safe}" target="_blank" rel="noopener noreferrer">${icon('external')}${escapeHtml(t.open)}</a></div></article>`
  })
  if (offers.length === 0) return ''
  const more = offers.length > 1 ? `<details class="public-shop-more"><summary>${escapeHtml(funnelCopy[locale].more)} (${offers.length - 1})</summary>${offers.slice(1).join('')}</details>` : ''
  return `<div class="public-shop-result-heading"><h3>${icon('cashback')}${escapeHtml(t.ready)}</h3></div>${renderShopEstimate(locale, data)}${offers[0]}${more}<div class="public-shop-followup"><p>${escapeHtml(t.after)}</p><a class="button button-secondary" href="#public-order-card" data-public-order-scroll>${icon('receipt')}${escapeHtml(funnelCopy[locale].orderAction)}</a></div>`
}

export function scrollToPublicOrderCard(root: ParentNode, reducedMotion: boolean): boolean {
  const card = root.querySelector<HTMLElement>('#public-order-card')
  if (!card) return false
  card.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
  return true
}

export function renderShopEstimate(locale: PublicLocale, data: ShopEstimate): string {
  const t = copy[locale]
  const money = (value: string | null | undefined) => value && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value) && Number(value) > 0
    ? `$${Number(value).toFixed(2)}` : null
  const price = money(data.indicativePriceUsd)
  const cashback = money(data.estimatedCashbackUsd)
  return `<div class="public-shop-values"><div class="public-shop-price"><span>${icon('tag')}${escapeHtml(t.price)}</span><strong dir="ltr">${price ?? '—'}</strong></div><div class="public-shop-cashback"><span>${icon('cashback')}${escapeHtml(t.cashback)}</span><strong dir="ltr">${cashback ? `~${cashback}` : '—'}</strong></div></div><p class="public-shop-caveat">${escapeHtml(cashback ? t.note : t.unavailable)}</p>`
}

export async function submitPublicShop(input: {
  form: HTMLFormElement; result: HTMLElement; feedback: HTMLElement; locale: PublicLocale; demo?: HTMLElement | null
  request?: (url: string, init: RequestInit) => Promise<Response>
  onGenerated?: () => void
  challenge?: (container: HTMLElement, action: 'public_shop' | 'pending_order') => Promise<AnonymousChallenge>
}): Promise<boolean> {
  const { form, result, feedback, locale, demo, request = fetch,
    onGenerated = () => trackMetaCashlyFunnelEvent('CashbackLinkGenerated'), challenge = challengeAnonymousAction } = input
  if (form.dataset.submitting === 'true') return false
  const t = copy[locale]
  const previouslyVisible = !result.hidden
  let generated = false
  let challengeComplete = false
  let challengeResult: AnonymousChallenge | undefined
  const submit = form.querySelector<HTMLButtonElement>('[data-public-shop-submit]')
  const submitLabel = submit?.querySelector?.<HTMLElement>('[data-public-shop-label]')
  const values = new FormData(form)
  form.dataset.submitting = 'true'
  form.setAttribute('aria-busy', 'true')
  if (submit) { submit.disabled = true; submit.classList?.add('is-loading') }
  if (submitLabel) submitLabel.textContent = t.loading
  feedback.textContent = ''
  result.hidden = true
  try {
    const container = form.querySelector<HTMLElement>('[data-public-turnstile]')
    if (!container) throw new Error('turnstile_container_missing')
    challengeResult = await challenge(container, 'public_shop')
    challengeComplete = true
    const response = await request('/api/public/shop', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productUrl: values.get('productUrl'), countryCode: values.get('countryCode'), turnstileToken: challengeResult.token }) })
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: string } | null
      feedback.textContent = response.status === 429 ? t.limited
        : error?.error === 'verification_required' ? verificationCopy[locale].retry
        : error?.error === 'invalid_link' || error?.error === 'non_affiliate' ? t.invalid : t.error
      return true
    }
    const rendered = renderPublicShopResult(locale, await response.json() as PublicShopResponse)
    if (!rendered) { feedback.textContent = t.error; return true }
    result.innerHTML = rendered
    result.hidden = false
    generated = true
    if (demo) demo.hidden = true
    try { onGenerated() } catch { /* Analytics cannot block a usable link. */ }
    return true
  } catch {
    feedback.textContent = challengeComplete ? t.error : verificationCopy[locale].retry
    return true
  } finally {
    challengeResult?.finish()
    if (!generated) result.hidden = !previouslyVisible
    form.dataset.submitting = 'false'
    form.setAttribute('aria-busy', 'false')
    if (submit) { submit.disabled = false; submit.classList?.remove('is-loading') }
    if (submitLabel) submitLabel.textContent = t.action
  }
}

export function validPublicOrderId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{10,30}$/.test(value.trim())
}

export async function submitPublicOrder(input: {
  form: HTMLFormElement; feedback: HTMLElement; dialog: HTMLDialogElement; locale: PublicLocale
  request?: (url: string, init: RequestInit) => Promise<Response>
  onCreated?: () => void; navigate?: (path: string) => void
  challenge?: (container: HTMLElement, action: 'public_shop' | 'pending_order') => Promise<AnonymousChallenge>
}): Promise<boolean> {
  const { form, feedback, dialog, locale, request = fetch,
    onCreated = () => trackMetaCashlyFunnelEvent('CashbackRefAdded'),
    navigate = path => location.assign(path), challenge = challengeAnonymousAction } = input
  if (form.dataset.submitting === 'true') return false
  const orderId = String(new FormData(form).get('orderId') ?? '').trim()
  if (!validPublicOrderId(orderId)) { feedback.textContent = funnelCopy[locale].invalidOrder; return true }
  form.dataset.submitting = 'true'
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  const buttonLabel = button?.querySelector?.<HTMLElement>('[data-public-order-button-label]')
  let challengeComplete = false
  let challengeResult: AnonymousChallenge | undefined
  form.setAttribute?.('aria-busy', 'true')
  if (button) { button.disabled = true; button.classList?.add('is-loading') }
  if (buttonLabel) buttonLabel.textContent = funnelCopy[locale].orderLoading
  feedback.textContent = ''
  try {
    const me = await request('/api/me', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null)
    const account = me?.ok ? await me.json().catch(() => null) as { destinationCountryConfirmed?: boolean } | null : null
    const csrf = typeof document === 'undefined' ? null : document.cookie.split(';').map(value => value.trim()).find(value => value.startsWith('__Host-cashly_csrf='))?.split('=')[1]
    if (account?.destinationCountryConfirmed && csrf) {
      const claim = await request('/api/customer/orders', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ orderId }) })
      if (claim.ok) {
        const data = await claim.json() as { claimCreated?: boolean }
        feedback.textContent = funnelCopy[locale].linked
        form.hidden = true
        if (claim.status === 201 && data.claimCreated === true) { try { onCreated() } catch { /* Analytics is optional. */ } }
        return true
      }
      if (claim.status !== 401 && claim.status !== 403) {
        feedback.textContent = claim.status === 422 ? funnelCopy[locale].invalidOrder : funnelCopy[locale].orderError
        return true
      }
    }
    const container = form.querySelector<HTMLElement>('[data-public-turnstile]')
    if (!container) throw new Error('turnstile_container_missing')
    challengeResult = await challenge(container, 'pending_order')
    challengeComplete = true
    const response = await request('/api/public/order-handoff', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId, turnstileToken: challengeResult.token }) })
    if (!response.ok) { feedback.textContent = response.status === 422 ? funnelCopy[locale].invalidOrder
      : response.status === 403 ? verificationCopy[locale].retry : funnelCopy[locale].orderError; return true }
    if (account && !account.destinationCountryConfirmed) {
      navigate('/auth/onboarding/country?return_to=%2Fapp%2F')
      return true
    }
    dialog.showModal()
    dialog.querySelector<HTMLElement>('.public-order-auth-actions a, [data-public-order-close]')?.focus()
    return true
  } catch { feedback.textContent = challengeComplete ? funnelCopy[locale].orderError : verificationCopy[locale].retry; return true }
  finally {
    challengeResult?.finish()
    form.dataset.submitting = 'false'
    form.setAttribute?.('aria-busy', 'false')
    if (button) { button.disabled = false; button.classList?.remove('is-loading') }
    if (buttonLabel) buttonLabel.textContent = funnelCopy[locale].orderAction
  }
}

export function pendingOrderResultText(locale: PublicLocale, result: 'success' | 'expired' | 'failure'): string {
  return result === 'success' ? funnelCopy[locale].linked : result === 'expired'
    ? funnelCopy[locale].expired : funnelCopy[locale].orderError
}
