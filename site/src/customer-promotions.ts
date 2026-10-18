import type { PublicLocale } from './i18n'

type Localized = Record<PublicLocale, string>
type Coupon = { code: string; label: string; minimumSpendUsd: string | null; expiresAt: string | null }
type Product = { title: Localized; description: Localized; image: string | null; oldPriceUsd: string | null; newPriceUsd: string; aliExpressProductUrl: string | null; published?: boolean; badge: string | null; benefitLabel?: Localized | null; ctaText?: Localized | null; merchantTag?: string | null; categoryKeys: string[]; coupons: Coupon[] }
type Category = { key: string; name: Localized; image: string | null }
type Tile = { title: Localized; subtitle: Localized; image: string | null; ctaText: Localized; ctaPath: string }
export type HomePromotionsResponse = { generatedAt: string; developmentFixture?: boolean; adminPreview?: { campaignId: number; campaignName: string; state: 'LIVE' | 'DRAFT' }; campaign: null | { content: {
  hero: { title: Localized; subtitle: Localized; eyebrow: Localized; ctaText: Localized; ctaPath: string; backgroundImage: string | null; foregroundImage: string | null; artworkOnly?: boolean; couponSummary: boolean; couponSummaryLabel?: Localized | null; autoplay: boolean; autoplayIntervalSeconds: number }
  products: Product[]; categories: Array<Category & { published?: boolean }>; tiles: Array<Tile & { published?: boolean }>; activeCouponCount: number
} } }
export type HomePromotionHeroResponse = { generatedAt: string; campaign: null | { content: { hero: NonNullable<HomePromotionsResponse['campaign']>['content']['hero'] } } }

const words = {
  ar: { eyebrow: 'تسوّق عبر Cashly', title: 'اكتشف عروض AliExpress', subtitle: 'ابدأ التسوق عبر Cashly واسترجع جزءًا من مشترياتك.', cta: 'ابدأ التسوق', deals: 'أفضل العروض لك', categories: 'تصفح حسب الفئة', view: 'عرض المنتج', cashback: 'كاش باك متاح', empty: 'ستظهر العروض المختارة هنا عند توفرها.', coupons: 'كوبونات متاحة', previous: 'السابق', next: 'التالي', close: 'إغلاق', result: 'رابط التسوق عبر Cashly', unavailable: 'تعذر إنشاء رابط التسوق الآن. حاول مجددًا.', loading: 'جارٍ تجهيز رابط التسوق…' },
  en: { eyebrow: 'Shop through Cashly', title: 'Discover AliExpress deals', subtitle: 'Shop through Cashly and earn cashback on eligible purchases.', cta: 'Start shopping', deals: 'Best deals for you', categories: 'Browse by category', view: 'View product', cashback: 'Cashback available', empty: 'Selected deals will appear here when available.', coupons: 'coupons available', previous: 'Previous', next: 'Next', close: 'Close', result: 'Your Cashly shopping link', unavailable: 'Unable to create a shopping link right now. Please try again.', loading: 'Creating your shopping link…' },
  fr: { eyebrow: 'Acheter avec Cashly', title: 'Découvrez les offres AliExpress', subtitle: 'Achetez avec Cashly et récupérez du cashback sur les achats éligibles.', cta: 'Commencer mes achats', deals: 'Les meilleures offres pour vous', categories: 'Parcourir par catégorie', view: 'Voir le produit', cashback: 'Cashback disponible', empty: 'Les offres sélectionnées apparaîtront ici dès qu’elles seront disponibles.', coupons: 'coupons disponibles', previous: 'Précédent', next: 'Suivant', close: 'Fermer', result: 'Votre lien d’achat Cashly', unavailable: 'Impossible de créer le lien d’achat pour le moment. Réessayez.', loading: 'Création du lien d’achat…' },
} as const
const escape = (value: string | number) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const money = (value: string) => { const [whole, fraction = ''] = value.split('.'); return `USD $${whole}.${fraction.padEnd(2, '0')}` }
function discount(oldPrice: string | null, price: string): string | null {
  if (!oldPrice) return null
  const cents = (value: string) => { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) }
  const old = cents(oldPrice), current = cents(price)
  return old > current && old > 0n ? `-${(old - current) * 100n / old}%` : null
}
const labels = {
  ar: { allDeals: 'عرض كل العروض', allCategories: 'كل الفئات', search: 'ابحث في العروض', filter: 'الفئة', sort: 'الترتيب', curated: 'اختيارات Cashly', low: 'السعر: من الأقل', high: 'السعر: من الأعلى', noResults: 'لا توجد عروض تطابق البحث.', fire: 'عروض مختارة', dealsIntro: 'اكتشف عروض AliExpress المختارة وتسوّق عبر Cashly.', coupon: 'كوبون', copy: 'انسخ الكوبون', copied: 'تم نسخ الكوبون', copyManually: 'يمكنك نسخ رمز الكوبون يدويًا', page: 'موضع العروض' },
  en: { allDeals: 'View all deals', allCategories: 'All categories', search: 'Search deals', filter: 'Category', sort: 'Sort', curated: 'Cashly picks', low: 'Price: low to high', high: 'Price: high to low', noResults: 'No deals match your search.', fire: 'Selected deals', dealsIntro: 'Discover selected AliExpress deals and shop through Cashly.', coupon: 'Coupon', copy: 'Copy coupon', copied: 'Coupon copied', copyManually: 'You can copy the coupon code manually', page: 'Deals position' },
  fr: { allDeals: 'Voir toutes les offres', allCategories: 'Toutes les catégories', search: 'Rechercher des offres', filter: 'Catégorie', sort: 'Trier', curated: 'Sélection Cashly', low: 'Prix croissant', high: 'Prix décroissant', noResults: 'Aucune offre ne correspond à votre recherche.', fire: 'Offres sélectionnées', dealsIntro: 'Découvrez des offres AliExpress sélectionnées et achetez via Cashly.', coupon: 'Coupon', copy: 'Copier le coupon', copied: 'Coupon copié', copyManually: 'Vous pouvez copier le code manuellement', page: 'Position des offres' },
} as const
const categoryGlyph: Record<string,string> = { phones: '📱', bags: '👜', beauty: '✨', home: '🛋️', tools: '🛠️', clothing: '👕', gaming: '🎮', electronics: '🎧', audio: '🎧' }
const previewWords = {
  ar: { notice: 'معاينة تطوير محلية · محتوى ترويجي تجريبي', action: 'معاينة فقط · التسوق غير متاح' },
  en: { notice: 'Local development preview · sample promotion content', action: 'Preview only · shopping disabled' },
  fr: { notice: 'Aperçu de développement local · contenu exemple', action: 'Aperçu uniquement · achat désactivé' },
} as const
const dealsEmpty = {
  ar: 'ستتوفر عروض جديدة قريبًا.',
  en: 'New deals are coming soon.',
  fr: 'De nouvelles offres arrivent bientôt.',
} as const

function previewDealsPath(response: HomePromotionsResponse): string {
  return response.adminPreview ? `/home-promotions/${response.adminPreview.campaignId}/preview/deals` : '/app/deals'
}

function previewDestination(response: HomePromotionsResponse, target: string): string {
  if (!response.adminPreview) return target
  return target.startsWith('/app') ? previewDealsPath(response) : `https://cash-ly.com${target}`
}

function renderProductCard(locale: PublicLocale, product: Product, index: number, deals = false, preview = false): string {
  const sale = discount(product.oldPriceUsd, product.newPriceUsd)
  const benefit = product.benefitLabel?.[locale] || words[locale].cashback
  const title = product.title[locale]
  return `<article class="promo-product customer-neon-card${preview && product.published === false ? ' promo-admin-preview-draft' : ''}"${deals ? ` data-deal-item data-deal-title="${escape(`${title} ${product.description[locale]}`.toLocaleLowerCase(locale))}" data-deal-price="${escape(product.newPriceUsd)}"` : ''} data-promo-category="${escape(product.categoryKeys.join(' '))}">
    <div class="promo-product-image">${product.image ? `<img src="${escape(product.image)}" alt="${escape(title)}" loading="lazy" width="320" height="260">` : `<span class="promo-image-fallback" aria-hidden="true">✦</span>`}${sale ? `<b class="promo-discount">${escape(sale)}</b>` : product.badge ? `<b class="promo-discount">${escape(product.badge)}</b>` : ''}${product.merchantTag ? `<span class="promo-merchant-tag">${escape(product.merchantTag)}</span>` : ''}</div>
    <div class="promo-product-body"><h3>${escape(title)}${preview && product.published === false ? ' <small class="promo-preview-draft-label">DRAFT</small>' : ''}</h3>${product.description[locale] ? `<p>${escape(product.description[locale])}</p>` : ''}<div class="promo-prices" dir="ltr">${sale && product.oldPriceUsd ? `<s>${escape(money(product.oldPriceUsd))}</s>` : ''}<strong>${product.newPriceUsd ? escape(money(product.newPriceUsd)) : '—'}</strong></div>
    ${product.coupons.length ? `<div class="promo-coupons" aria-label="${labels[locale].coupon}">${product.coupons.map((coupon) => `<button type="button" data-promo-coupon-code="${escape(coupon.code)}" title="${escape(coupon.label)}" aria-label="${labels[locale].copy}: ${escape(coupon.code)}">${escape(coupon.code)}</button>`).join('')}</div>` : ''}<span class="promo-cashback">✦ ${escape(benefit)}</span>
    ${preview || !product.aliExpressProductUrl
      ? `<button class="customer-button promo-product-cta" type="button" disabled>${previewWords[locale].action}</button>`
      : `<button class="customer-button promo-product-cta" type="button" data-featured-product="${escape(product.aliExpressProductUrl)}">${escape(product.ctaText?.[locale] || words[locale].view)} <span aria-hidden="true">↗</span></button>`}</div></article>`
}

function renderHero(locale: PublicLocale, content: { hero: NonNullable<HomePromotionsResponse['campaign']>['content']['hero']; activeCouponCount?: number } | undefined, titleId: string, response?: HomePromotionsResponse): string {
  const hero = content?.hero, w = words[locale]
  const ctaPath = response ? previewDestination(response, hero?.ctaPath ?? '/app/deals') : hero?.ctaPath ?? '/app/deals'
  const background = hero?.backgroundImage ? `<img class="promo-hero-background" src="${escape(hero.backgroundImage)}" alt="" width="1920" height="640">` : ''
  if (hero?.artworkOnly && background) {
    return `<section class="promo-hero promo-hero--artwork-only customer-neon-card" aria-labelledby="${titleId}"><h1 class="sr-only" id="${titleId}">${escape(hero.title[locale])}</h1>${background}<a class="promo-hero-artwork-link" href="${escape(ctaPath)}" aria-label="${escape(hero.ctaText[locale])}">${escape(hero.ctaText[locale])} <span aria-hidden="true">↗</span></a></section>`
  }
  const foreground = hero?.foregroundImage || (!background ? '/assets/cashly-mascot-medium.webp' : null)
  const couponCount = hero?.couponSummary && content?.activeCouponCount ? `<span class="promo-coupon-count">✦ ${content.activeCouponCount} ${escape(hero.couponSummaryLabel?.[locale] || w.coupons)}</span>` : ''
  return `<section class="promo-hero customer-neon-card${background ? ' promo-hero--illustrated' : ''}" aria-labelledby="${titleId}">${background}<div class="promo-hero-copy"><p class="customer-eyebrow">${escape(hero?.eyebrow[locale] ?? w.eyebrow)}</p><h1 id="${titleId}">${escape(hero?.title[locale] ?? w.title)}</h1><p class="promo-hero-subtitle">${escape(hero?.subtitle[locale] ?? w.subtitle)}</p><div class="promo-hero-actions"><a class="customer-button customer-button--primary" href="${escape(ctaPath)}">${escape(hero?.ctaText[locale] ?? w.cta)} <span aria-hidden="true">↗</span></a>${couponCount}</div></div>${foreground ? `<img class="promo-hero-mascot" src="${escape(foreground)}" alt="" width="260" height="260">` : ''}</section>`
}

const shopDialog = (locale: PublicLocale) => `<div class="promo-shop-status" data-promo-shop-status role="status" aria-live="polite"></div><dialog class="promo-shop-dialog customer-neon-card" data-promo-shop-dialog aria-label="${words[locale].result}"><button type="button" data-promo-shop-close aria-label="${words[locale].close}">×</button><h2>${words[locale].result}</h2><div data-promo-shop-result></div></dialog>`
export function renderPromotionsHome(locale: PublicLocale, response: HomePromotionsResponse): string {
  const w = words[locale], content = response.campaign?.content
  const products = content?.products ?? []
  const categories = content?.categories ?? [], tiles = content?.tiles ?? []
  return `<div class="promo-home">
    ${response.developmentFixture && !response.adminPreview ? `<div class="promo-owner-preview" role="status">${previewWords[locale].notice}</div>` : ''}
    ${renderHero(locale, content, 'promo-home-title', response)}
    <section class="promo-section promo-deals-section" aria-labelledby="promo-deals-title">
      <div class="promo-section-heading"><div><p class="customer-eyebrow">${labels[locale].fire}</p><h2 id="promo-deals-title"><span class="promo-fire" aria-hidden="true">🔥</span> ${w.deals}</h2></div><div class="promo-deals-toolbar">${products.length > 1 ? `<div class="promo-carousel-dots" role="group" aria-label="${labels[locale].page}">${[0,1,2,3].map(index => `<button type="button" data-promo-dot="${index}" aria-label="${labels[locale].page} ${index+1}" aria-current="${index===0}"></button>`).join('')}</div>` : ''}<a class="promo-view-all" href="${escape(previewDealsPath(response))}">${labels[locale].allDeals} <span aria-hidden="true">↗</span></a></div></div>
      ${products.length ? `<div class="promo-carousel-shell"><div class="promo-carousel" data-promo-carousel data-autoplay="${content?.hero.autoplay === true}" data-interval="${content?.hero.autoplayIntervalSeconds ?? 5}">${products.map((product,index) => renderProductCard(locale,product,index,false,Boolean(response.adminPreview||response.developmentFixture))).join('')}</div>${products.length > 1 ? `<div class="promo-carousel-controls"><button type="button" data-promo-prev aria-label="${w.previous}">‹</button><button type="button" data-promo-next aria-label="${w.next}">›</button></div>` : ''}</div>` : `<p class="promo-empty customer-neon-card">${w.empty} <a href="${escape(previewDealsPath(response))}">${labels[locale].allDeals}</a></p>`}
    </section>
    ${categories.length ? `<section class="promo-section" aria-labelledby="promo-category-title"><h2 id="promo-category-title">${w.categories}</h2><div class="promo-categories">${categories.map(category => `<a class="promo-category${response.adminPreview && category.published === false ? ' promo-admin-preview-draft' : ''}" href="${escape(`${previewDealsPath(response)}?category=${encodeURIComponent(category.key)}`)}"><span class="promo-category-art">${category.image ? `<img src="${escape(category.image)}" alt="" loading="lazy" width="64" height="64">` : `<span aria-hidden="true">${categoryGlyph[category.key] ?? '✦'}</span>`}</span><span>${escape(category.name[locale])}</span>${response.adminPreview && category.published === false ? '<small class="promo-preview-draft-label">DRAFT</small>' : ''}</a>`).join('')}<a class="promo-category promo-category--all" href="${escape(previewDealsPath(response))}"><span class="promo-category-art" aria-hidden="true">▦</span><span>${labels[locale].allCategories}</span></a></div></section>` : ''}
    ${tiles.length ? `<section class="promo-tiles" aria-label="Cashly">${tiles.map((tile,index) => `<article class="promo-tile promo-tile--${index%3} customer-neon-card${response.adminPreview && tile.published === false ? ' promo-admin-preview-draft' : ''}">${tile.image ? `<img class="promo-tile-art" src="${escape(tile.image)}" alt="" loading="lazy" width="960" height="480">` : ''}<div class="promo-tile-copy"><h2>${escape(tile.title[locale])}</h2>${response.adminPreview && tile.published === false ? '<small class="promo-preview-draft-label">DRAFT</small>' : ''}<p>${escape(tile.subtitle[locale])}</p><a href="${escape(previewDestination(response, tile.ctaPath))}">${escape(tile.ctaText[locale])} <span aria-hidden="true">↗</span></a></div></article>`).join('')}</section>` : ''}
    ${shopDialog(locale)}
  </div>`
}
export function renderPromotionHeroHome(locale: PublicLocale, response: HomePromotionHeroResponse): string {
  return `<div class="promo-home promo-home-hero">${renderHero(locale, response.campaign?.content, 'promo-home-title')}</div>`
}
export function renderDealsPage(locale: PublicLocale, response: HomePromotionsResponse): string {
  const content = response.campaign?.content
  const products = content?.products ?? []
  const categories = content?.categories ?? []
  return `<div class="promo-home promo-all-deals">${response.developmentFixture && !response.adminPreview ? `<div class="promo-owner-preview" role="status">${previewWords[locale].notice}</div>` : ''}${renderHero(locale, content, 'promo-all-title', response)}
    <section class="promo-section" aria-labelledby="promo-all-heading"><div class="promo-section-heading"><div><p class="customer-eyebrow">${labels[locale].fire}</p><h2 id="promo-all-heading"><span class="promo-fire" aria-hidden="true">🔥</span> ${labels[locale].allDeals}</h2><p>${labels[locale].dealsIntro}</p></div></div>
    ${products.length ? `<div class="promo-deals-filters"><label>${labels[locale].search}<input type="search" data-deals-search placeholder="${labels[locale].search}" autocomplete="off"></label><label>${labels[locale].filter}<select data-deals-category><option value="">${labels[locale].allCategories}</option>${categories.map(category => `<option value="${escape(category.key)}">${escape(category.name[locale])}</option>`).join('')}</select></label><label>${labels[locale].sort}<select data-deals-sort><option value="curated">${labels[locale].curated}</option><option value="low">${labels[locale].low}</option><option value="high">${labels[locale].high}</option></select></label></div><div class="promo-deals-grid" data-deals-grid>${products.map((product,index) => renderProductCard(locale,product,index,true,Boolean(response.adminPreview||response.developmentFixture))).join('')}</div><p class="promo-empty customer-neon-card" data-deals-empty hidden>${labels[locale].noResults}</p>` : `<p class="promo-empty customer-neon-card">${dealsEmpty[locale]}</p>`}</section>${shopDialog(locale)}</div>`
}
export function promoWords(locale: PublicLocale) { return { ...words[locale], ...labels[locale] } }
