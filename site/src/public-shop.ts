import { DESTINATION_COUNTRIES } from '../../src/countries/catalog'
import type { PublicLocale } from './i18n'
import { escapeHtml } from './shared'
import { trackMetaCashlyFunnelEvent } from './meta-pixel'

const copy = {
  ar: { title: 'أنشئ رابط الكاش باك الآن', lead: 'ألصق رابط منتج من AliExpress وأنشئ رابط التسوق قبل الشراء.', country: 'بلد التوصيل', link: 'رابط منتج AliExpress', action: 'إنشاء رابط الكاش باك', loading: 'جارٍ إنشاء الرابط…', example: 'مثال: https://www.aliexpress.com/item/1005000000000000.html', ready: 'رابط التسوق جاهز', price: 'السعر التقريبي', cashback: 'الكاش باك المتوقع', unavailable: 'سيظهر بعد تأكيد الطلب.', note: 'القيمة تقديرية وقد تختلف بعد تأكيد الطلب.', signIn: 'سجّل الدخول لتتبع طلباتك', after: 'بعد الشراء، سجّل الدخول وأضف رقم المرجع لتتابع الكاش باك.', copy: 'نسخ الرابط', open: 'افتح في AliExpress', error: 'تعذّر إنشاء الرابط الآن. تحقق من الرابط وحاول مجدداً.', invalid: 'أدخل رابط منتج AliExpress صالحاً.', limited: 'طلبات كثيرة خلال فترة قصيرة. حاول لاحقاً.', option: 'رابط التسوق' },
  en: { title: 'Generate a cashback link', lead: 'Paste an AliExpress product link and create your shopping link before buying.', country: 'Delivery country', link: 'AliExpress product link', action: 'Generate cashback link', loading: 'Generating link…', example: 'Example: https://www.aliexpress.com/item/1005000000000000.html', ready: 'Your shopping link is ready', price: 'Indicative AliExpress price', cashback: 'Estimated cashback', unavailable: 'Available after your order is confirmed.', note: 'This is an estimate and may change after order confirmation.', signIn: 'Sign in to track your orders', after: 'After buying, sign in and add your Ref. Number to follow cashback.', copy: 'Copy link', open: 'Open in AliExpress', error: 'We could not generate the link. Check it and try again.', invalid: 'Enter a valid AliExpress product link.', limited: 'Too many requests. Please try again later.', option: 'Shopping link' },
  fr: { title: 'Créez un lien cashback', lead: 'Collez le lien d’un produit AliExpress et créez votre lien avant l’achat.', country: 'Pays de livraison', link: 'Lien du produit AliExpress', action: 'Créer un lien cashback', loading: 'Création du lien…', example: 'Exemple : https://www.aliexpress.com/item/1005000000000000.html', ready: 'Votre lien est prêt', price: 'Prix AliExpress indicatif', cashback: 'Cashback estimé', unavailable: 'Disponible après confirmation de votre commande.', note: 'Cette estimation peut changer après confirmation de la commande.', signIn: 'Connectez-vous pour suivre vos commandes', after: 'Après l’achat, connectez-vous et ajoutez le numéro de référence pour suivre le cashback.', copy: 'Copier le lien', open: 'Ouvrir sur AliExpress', error: 'Impossible de créer le lien. Vérifiez-le et réessayez.', invalid: 'Saisissez un lien de produit AliExpress valide.', limited: 'Trop de demandes. Réessayez plus tard.', option: 'Lien d’achat' },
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
  return `<section class="section public-shop-section" id="generate-link"><div class="container"><div class="public-shop-card">
    <div class="public-shop-intro"><span class="eyebrow">Cashly × AliExpress</span><h2>${escapeHtml(t.title)}</h2><p>${escapeHtml(t.lead)}</p></div>
    <form data-public-shop-form aria-busy="false"><label>${escapeHtml(t.link)}<input type="url" name="productUrl" required maxlength="2048" inputmode="url" autocomplete="off" placeholder="https://www.aliexpress.com/item/…"></label><label>${escapeHtml(t.country)}<select name="countryCode" required>${DESTINATION_COUNTRIES.filter(country => country.enabled && country.providerVerified).map(country => `<option value="${country.code}"${country.code === 'DZ' ? ' selected' : ''}>${escapeHtml(country.names[locale])}</option>`).join('')}</select></label><button class="button button-primary" type="submit" data-public-shop-submit>${escapeHtml(t.action)}</button></form>
    <p class="public-shop-example" data-public-shop-example>${escapeHtml(t.example)}</p><p class="public-shop-feedback" data-public-shop-feedback role="status" aria-live="polite"></p><div class="public-shop-result" data-public-shop-result aria-live="polite" hidden></div>
  </div></div></section>`
}

export function renderPublicShopResult(locale: PublicLocale, data: PublicShopResponse): string {
  const t = copy[locale]
  const offers = (data.offers ?? []).map((offer, index) => {
    const url = safeOfferUrl(offer.url)
    if (!url) return ''
    const safe = escapeHtml(url)
    return `<article class="public-shop-offer"><strong>${escapeHtml(t.option)} ${index + 1}</strong><p dir="ltr">${safe}</p><div class="public-shop-offer-actions"><button class="button button-secondary" type="button" data-public-copy-url="${safe}">${escapeHtml(t.copy)}</button><a class="button button-primary" href="${safe}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.open)}</a></div></article>`
  }).filter(Boolean)
  if (offers.length === 0) return ''
  return `<div class="public-shop-result-heading"><h3>${escapeHtml(t.ready)}</h3></div>${renderShopEstimate(locale, data)}${offers.join('')}<div class="public-shop-followup"><p>${escapeHtml(t.after)}</p><a class="button button-secondary" href="/app/">${escapeHtml(t.signIn)}</a></div>`
}

export function renderShopEstimate(locale: PublicLocale, data: ShopEstimate): string {
  const t = copy[locale]
  const money = (value: string | null | undefined) => value && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value) && Number(value) > 0
    ? `$${Number(value).toFixed(2)}` : null
  const price = money(data.indicativePriceUsd)
  const cashback = money(data.estimatedCashbackUsd)
  return `<div class="public-shop-values"><div><span>${escapeHtml(t.price)}</span><strong dir="ltr">${price ?? '—'}</strong></div><div><span>${escapeHtml(t.cashback)}</span><strong dir="ltr">${cashback ? `~${cashback}` : '—'}</strong></div></div><p class="public-shop-caveat">${escapeHtml(cashback ? t.note : t.unavailable)}</p>`
}

export async function submitPublicShop(input: {
  form: HTMLFormElement; result: HTMLElement; feedback: HTMLElement; locale: PublicLocale
  request?: (url: string, init: RequestInit) => Promise<Response>
  onGenerated?: () => void
}): Promise<boolean> {
  const { form, result, feedback, locale, request = fetch,
    onGenerated = () => trackMetaCashlyFunnelEvent('CashbackLinkGenerated') } = input
  if (form.dataset.submitting === 'true') return false
  const t = copy[locale]
  const submit = form.querySelector<HTMLButtonElement>('[data-public-shop-submit]')
  const values = new FormData(form)
  form.dataset.submitting = 'true'
  form.setAttribute('aria-busy', 'true')
  if (submit) { submit.disabled = true; submit.textContent = t.loading }
  feedback.textContent = ''
  result.hidden = true
  try {
    const response = await request('/api/public/shop', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productUrl: values.get('productUrl'), countryCode: values.get('countryCode') }) })
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: string } | null
      feedback.textContent = response.status === 429 ? t.limited
        : error?.error === 'invalid_link' || error?.error === 'non_affiliate' ? t.invalid : t.error
      return true
    }
    const rendered = renderPublicShopResult(locale, await response.json() as PublicShopResponse)
    if (!rendered) { feedback.textContent = t.error; return true }
    result.innerHTML = rendered
    result.hidden = false
    try { onGenerated() } catch { /* Analytics cannot block a usable link. */ }
    return true
  } catch {
    feedback.textContent = t.error
    return true
  } finally {
    form.dataset.submitting = 'false'
    form.setAttribute('aria-busy', 'false')
    if (submit) { submit.disabled = false; submit.textContent = t.action }
  }
}
