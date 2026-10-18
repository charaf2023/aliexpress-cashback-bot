import { isCashlyAliExpressDestination, preserveCashlyAliExpressDestination } from '../aliexpress/url'

export type PromoLocale = 'ar' | 'en' | 'fr'
export type LocalizedPromoText = Record<PromoLocale, string>

export interface PromotionHero {
  title: LocalizedPromoText
  subtitle: LocalizedPromoText
  eyebrow: LocalizedPromoText
  ctaText: LocalizedPromoText
  ctaPath: string
  backgroundImage: string | null
  foregroundImage: string | null
  artworkOnly?: boolean
  couponSummary: boolean
  couponSummaryLabel?: LocalizedPromoText | null
  autoplay: boolean
  autoplayIntervalSeconds: number
}

export interface PromotionCoupon {
  code: string
  label: string
  minimumSpendUsd: string | null
  expiresAt: string | null
  enabled: boolean
  sortOrder: number
}

export interface PromotionProduct {
  id: string
  published: boolean
  sortOrder: number
  image: string | null
  title: LocalizedPromoText
  description: LocalizedPromoText
  oldPriceUsd: string | null
  newPriceUsd: string
  aliExpressProductUrl: string | null
  categoryKeys: string[]
  badge: string | null
  benefitLabel?: LocalizedPromoText | null
  ctaText?: LocalizedPromoText | null
  merchantTag?: string | null
  coupons: PromotionCoupon[]
  /** Internal ownership fields; deliberately omitted by public presentation mappers. */
  source?: 'manual' | 'aliexpress_auto'
  providerProductId?: string | null
  providerPromotionName?: string | null
  providerRank?: number | null
  providerLastSyncedAt?: string | null
  providerRating?: string | null
  providerVolume?: number | null
}

export interface PromotionReadinessIssue {
  code: string
  path: string
  message: string
}

export interface PromotionCategory {
  key: string
  enabled: boolean
  sortOrder: number
  name: LocalizedPromoText
  image: string | null
}

export interface PromotionTile {
  id: string
  enabled: boolean
  sortOrder: number
  title: LocalizedPromoText
  subtitle: LocalizedPromoText
  image: string | null
  ctaText: LocalizedPromoText
  ctaPath: string
}

export interface PromotionContent {
  hero: PromotionHero
  products: PromotionProduct[]
  categories: PromotionCategory[]
  tiles: PromotionTile[]
}

export function setPromotionProductsPublished(
  products: PromotionProduct[],
  productIds: readonly string[],
  published: boolean,
): PromotionProduct[] {
  const selected = new Set(productIds)
  return products.map((product) => selected.has(product.id) ? { ...product, published } : product)
}

export function publishedPromotionProductCount(products: readonly PromotionProduct[]): number {
  return products.reduce((count, product) => count + Number(product.published), 0)
}

export interface PromotionCampaignInput {
  id: number | null
  expectedVersion: number | null
  campaignName: string
  priority: number
  enabled: boolean
  published: boolean
  startsAt: string | null
  endsAt: string | null
  content: PromotionContent
}

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : null
const text = (value: unknown, max: number, required = false): string | null => {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  if (normalized.length > max || /[\u0000-\u001f\u007f]/.test(normalized) || (required && !normalized)) return null
  return normalized
}
const bool = (value: unknown): value is boolean => typeof value === 'boolean'
const order = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1000

export function parseUtcInstant(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return undefined
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString() === (value.includes('.') ? value : value.replace('Z', '.000Z')) ? value : undefined
}

export function validPromoSchedule(start: string | null, end: string | null): boolean {
  return start === null || end === null || start < end
}

export function firstPartyPromoImage(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > 2048) return undefined
  const builtIn = /^\/assets\/[A-Za-z0-9_./-]+\.(?:png|webp|svg)$/.test(value)
    && value.length <= 200 && !value.includes('..') && !value.includes('//')
  const uploaded = /^\/media\/promotions\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp)$/.test(value)
  let approvedProviderImage = false
  if (/^https:\/\//i.test(value)) {
    try {
      const parsed = new URL(value)
      approvedProviderImage = parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'ae01.alicdn.com'
        && !parsed.username && !parsed.password && !parsed.port && value.length <= 2048
    } catch { /* invalid provider URL */ }
  }
  if (!builtIn && !uploaded && !approvedProviderImage) return undefined
  return value
}

export function promoCtaPath(value: unknown): string | null {
  return typeof value === 'string' && ['/app', '/app/deals', '/app/shop', '/app/orders', '/app/balance', '/app/cashback', '/app/withdrawals', '/how-it-works'].includes(value)
    ? value : null
}

export function usdPromoPrice(value: unknown): string | null {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value)) return null
  return value
}

export function promoDiscountPercent(oldPrice: string | null, newPrice: string): number | null {
  if (!oldPrice) return null
  const cents = (value: string) => { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) }
  const oldCents = cents(oldPrice), newCents = cents(newPrice)
  if (oldCents <= newCents || oldCents === 0n) return null
  return Number((oldCents - newCents) * 100n / oldCents)
}

function localized(value: unknown, max: number, required = false): LocalizedPromoText | null {
  const item = object(value)
  if (!item || Object.keys(item).some((key) => !['ar', 'en', 'fr'].includes(key))) return null
  const ar = text(item.ar, max, required), en = text(item.en, max, required), fr = text(item.fr, max, required)
  return ar === null || en === null || fr === null ? null : { ar, en, fr }
}

function parseCoupon(value: unknown): PromotionCoupon | null {
  const item = object(value)
  if (!item) return null
  const code = text(item.code, 40, true), label = text(item.label, 80, true)
  const minimumSpendUsd = item.minimumSpendUsd === null ? null : usdPromoPrice(item.minimumSpendUsd)
  const expiresAt = parseUtcInstant(item.expiresAt)
  if (!code || !/^[A-Za-z0-9_-]{1,40}$/.test(code) || !label || minimumSpendUsd === null && item.minimumSpendUsd !== null
    || expiresAt === undefined || !bool(item.enabled) || !order(item.sortOrder)) return null
  return { code, label, minimumSpendUsd, expiresAt, enabled: item.enabled as boolean, sortOrder: item.sortOrder as number }
}

function parseProduct(value: unknown): PromotionProduct | null {
  const item = object(value)
  if (!item) return null
  const id = text(item.id, 40, true), image = firstPartyPromoImage(item.image)
  const published = item.published
  if (!bool(published)) return null
  // Item publication is an editorial state, not proof that the product is
  // customer-ready. Campaign publication validates the required commercial
  // fields; this lets Owners mark products Published while a campaign is Draft.
  // Keep incomplete editorial content readable/editable in Admin. Readiness is
  // evaluated separately and never inferred from the Published flag.
  const title = localized(item.title, 120) ?? { ar: '', en: '', fr: '' }
  const description = localized(item.description, 220) ?? { ar: '', en: '', fr: '' }
  const oldPriceUsd = item.oldPriceUsd === null ? null : usdPromoPrice(item.oldPriceUsd)
    ?? (typeof item.oldPriceUsd === 'string' ? item.oldPriceUsd.slice(0, 32) : '')
  const newPriceUsd = usdPromoPrice(item.newPriceUsd) ?? (typeof item.newPriceUsd === 'string' ? item.newPriceUsd.slice(0, 32) : '')
  if (typeof item.aliExpressProductUrl === 'string' && item.aliExpressProductUrl.length > 2048) return null
  const rawProductUrl = typeof item.aliExpressProductUrl === 'string' ? item.aliExpressProductUrl.trim() : ''
  // Keep unsupported Owner input visible in Admin so it can be corrected; it
  // is never customer-ready or exposed by the public catalog reader.
  const productUrl = rawProductUrl ? preserveCashlyAliExpressDestination(rawProductUrl) ?? rawProductUrl : null
  const badge = item.badge === null ? null : text(item.badge, 40)
  const benefitLabel = item.benefitLabel == null ? null : localized(item.benefitLabel, 80)
  const ctaText = item.ctaText == null ? null : localized(item.ctaText, 60, true)
  const merchantTag = item.merchantTag == null ? null : text(item.merchantTag, 40)
  const source = item.source === undefined ? 'manual' : item.source
  const providerProductId = item.providerProductId == null ? null : text(item.providerProductId, 80)
  const providerPromotionName = item.providerPromotionName == null ? null : text(item.providerPromotionName, 100)
  const providerRank = item.providerRank == null ? null : item.providerRank
  const providerLastSyncedAt = item.providerLastSyncedAt == null ? null : parseUtcInstant(item.providerLastSyncedAt)
  const providerRating = item.providerRating == null ? null : text(item.providerRating, 20)
  const providerVolume = item.providerVolume == null ? null : item.providerVolume
  const categoryKeys = item.categoryKeys, coupons = item.coupons
  if (!id || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)
    || badge === null && item.badge !== null || badge !== null && /[%٪]/.test(badge)
    || item.benefitLabel != null && !benefitLabel
    || item.ctaText != null && !ctaText || item.merchantTag != null && merchantTag === null
    || source !== 'manual' && source !== 'aliexpress_auto'
    || item.providerProductId != null && (!providerProductId || !/^[A-Za-z0-9_-]{1,80}$/.test(providerProductId))
    || item.providerPromotionName != null && providerPromotionName === null
    || providerRank !== null && (!Number.isSafeInteger(providerRank) || Number(providerRank) < 1 || Number(providerRank) > 500)
    || item.providerLastSyncedAt != null && providerLastSyncedAt === undefined
    || item.providerRating != null && providerRating === null
    || providerVolume !== null && (!Number.isSafeInteger(providerVolume) || Number(providerVolume) < 0)
    || benefitLabel !== null && Object.values(benefitLabel).some(value => /[%٪]/.test(value))
    || !bool(item.published) || !order(item.sortOrder)
    || !Array.isArray(categoryKeys) || categoryKeys.length > 8 || categoryKeys.some((key) => typeof key !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(key))
    || !Array.isArray(coupons) || coupons.length > 3) return null
  const parsedCoupons = coupons.map((coupon, index) => parseCoupon(coupon)
    ?? { code: '', label: '', minimumSpendUsd: null, expiresAt: null, enabled: true, sortOrder: index })
  return { id, image: image ?? null, title, description, oldPriceUsd, newPriceUsd,
    aliExpressProductUrl: productUrl,
    badge, benefitLabel, ctaText, merchantTag,
    categoryKeys, coupons: parsedCoupons.slice(0, 3),
    published: item.published as boolean, sortOrder: item.sortOrder as number, source,
    providerProductId, providerPromotionName, providerRank: providerRank as number | null,
    providerLastSyncedAt: providerLastSyncedAt as string | null, providerRating, providerVolume: providerVolume as number | null }
}

function parseCategory(value: unknown): PromotionCategory | null {
  const item = object(value)
  if (!item) return null
  const key = text(item.key, 40, true), published = item.enabled
  if (!bool(published)) return null
  const name = localized(item.name, 80) ?? { ar: '', en: '', fr: '' }
  const image = firstPartyPromoImage(item.image)
  if (!key || !/^[a-z0-9_-]{1,40}$/.test(key) || !order(item.sortOrder)) return null
  return { key, name, image: image ?? null, enabled: item.enabled as boolean, sortOrder: item.sortOrder as number }
}

function parseTile(value: unknown): PromotionTile | null {
  const item = object(value)
  if (!item) return null
  const id = text(item.id, 40, true), published = item.enabled
  if (!bool(published)) return null
  const title = localized(item.title, 100) ?? { ar: '', en: '', fr: '' }
  const subtitle = localized(item.subtitle, 200) ?? { ar: '', en: '', fr: '' }
  const ctaText = localized(item.ctaText, 60) ?? { ar: '', en: '', fr: '' }
  const ctaPath = promoCtaPath(item.ctaPath) ?? ''
  const image = firstPartyPromoImage(item.image)
  if (item.ctaPath !== null && item.ctaPath !== undefined && item.ctaPath !== '' && promoCtaPath(item.ctaPath) === null
    || !id || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)
    || !order(item.sortOrder)) return null
  return { id, title, subtitle, ctaText, ctaPath, image: image ?? null, enabled: item.enabled as boolean, sortOrder: item.sortOrder as number }
}

export function parsePromotionContent(value: unknown): PromotionContent | null {
  const item = object(value), hero = object(item?.hero)
  if (!item || !hero || !Array.isArray(item.products) || item.products.length > 30
    || !Array.isArray(item.categories) || item.categories.length > 20
    || !Array.isArray(item.tiles) || item.tiles.length > 6) return null
  const parsedHero = parsePromotionHero(hero)
  if (!parsedHero) return null
  const products = item.products.map(parseProduct), categories = item.categories.map(parseCategory), tiles = item.tiles.map(parseTile)
  if ([...products, ...categories, ...tiles].some((entry) => entry === null)) return null
  const parsedProducts = products as PromotionProduct[], parsedCategories = categories as PromotionCategory[], parsedTiles = tiles as PromotionTile[]
  if (new Set(parsedProducts.map((product) => product.id)).size !== parsedProducts.length
    || new Set(parsedCategories.map((category) => category.key)).size !== parsedCategories.length
    || new Set(parsedTiles.map((tile) => tile.id)).size !== parsedTiles.length
    || parsedProducts.some((product) => product.categoryKeys.some((key) => !parsedCategories.some((category) => category.key === key)))) return null
  return { hero: parsedHero,
  products: parsedProducts, categories: parsedCategories, tiles: parsedTiles }
}

export function parsePromotionHero(value: unknown): PromotionHero | null {
  const hero = object(value)
  if (!hero) return null
  const title = localized(hero.title, 120) ?? { ar: '', en: '', fr: '' }
  const subtitle = localized(hero.subtitle, 240) ?? { ar: '', en: '', fr: '' }
  const eyebrow = localized(hero.eyebrow, 80) ?? { ar: '', en: '', fr: '' }
  const ctaText = localized(hero.ctaText, 60) ?? { ar: '', en: '', fr: '' }
  const couponSummaryLabel = hero.couponSummaryLabel == null ? null : localized(hero.couponSummaryLabel, 80)
  const ctaPath = promoCtaPath(hero.ctaPath) ?? ''
  const backgroundImage = firstPartyPromoImage(hero.backgroundImage), foregroundImage = firstPartyPromoImage(hero.foregroundImage)
  const interval = hero.autoplayIntervalSeconds, artworkOnly = hero.artworkOnly === undefined ? false : hero.artworkOnly
  if (hero.ctaPath !== null && hero.ctaPath !== undefined && hero.ctaPath !== '' && promoCtaPath(hero.ctaPath) === null
    || hero.couponSummaryLabel != null && !couponSummaryLabel
    || !bool(hero.couponSummary) || !bool(hero.autoplay) || !bool(artworkOnly)
    || !Number.isSafeInteger(interval) || Number(interval) < 3 || Number(interval) > 30) return null
  return { title, subtitle, eyebrow, ctaText, ctaPath, backgroundImage: backgroundImage ?? null, foregroundImage: foregroundImage ?? null, artworkOnly, couponSummaryLabel,
    couponSummary: hero.couponSummary, autoplay: hero.autoplay, autoplayIntervalSeconds: Number(interval) }
}

export function parsePromotionCampaignInput(value: unknown): PromotionCampaignInput | null {
  const item = object(value)
  if (!item) return null
  const id = item.id === null ? null : item.id
  const expectedVersion = item.expectedVersion === null ? null : item.expectedVersion
  const campaignName = text(item.campaignName, 120, true)
  const startsAt = parseUtcInstant(item.startsAt), endsAt = parseUtcInstant(item.endsAt)
  const content = parsePromotionContent(item.content)
  if (id !== null && (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) || expectedVersion !== null && (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
    || id === null !== (expectedVersion === null) || !campaignName || !order(item.priority)
    || !bool(item.enabled) || !bool(item.published) || startsAt === undefined || endsAt === undefined
    || !validPromoSchedule(startsAt, endsAt) || !content) return null
  return { id: id as number | null, expectedVersion: expectedVersion as number | null, campaignName, priority: item.priority as number,
    enabled: item.enabled as boolean, published: item.published as boolean, startsAt, endsAt, content }
}

function presentationContent(content: PromotionContent, at: string, includeDrafts: boolean) {
  const products = content.products.filter((product) => includeDrafts || product.published && isValidPublishedPromotionProduct(product))
    .sort((a, b) => (a.source === 'aliexpress_auto' ? 1 : 0) - (b.source === 'aliexpress_auto' ? 1 : 0)
      || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((product) => ({ title: product.title, description: product.description, image: product.image,
      oldPriceUsd: product.oldPriceUsd, newPriceUsd: product.newPriceUsd, aliExpressProductUrl: product.aliExpressProductUrl,
      badge: product.badge,
      ...(includeDrafts ? { published: product.published } : {}),
      benefitLabel: product.benefitLabel ?? null, ctaText: product.ctaText ?? null, merchantTag: product.merchantTag ?? null,
      categoryKeys: product.categoryKeys,
      coupons: product.coupons.filter((coupon) => includeDrafts || coupon.enabled && (coupon.expiresAt === null || at < coupon.expiresAt))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)).slice(0, 3)
        .map((coupon) => ({ code: coupon.code, label: coupon.label, minimumSpendUsd: coupon.minimumSpendUsd, expiresAt: coupon.expiresAt })) }))
  const categories = content.categories.filter((category) => includeDrafts || category.enabled).sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
    .map((category) => ({ key: category.key, name: category.name, image: category.image, ...(includeDrafts ? { published: category.enabled } : {}) }))
  const tiles = content.tiles.filter((tile) => includeDrafts || tile.enabled).sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((tile) => ({ title: tile.title, subtitle: tile.subtitle, image: tile.image, ctaText: tile.ctaText, ctaPath: tile.ctaPath, ...(includeDrafts ? { published: tile.enabled } : {}) }))
  return { hero: content.hero, products, categories, tiles, activeCouponCount: products.reduce((count, product) => count + product.coupons.length, 0) }
}

export function activePromotionContent(content: PromotionContent, at: string) {
  return presentationContent(content, at, false)
}

export function previewPromotionContent(content: PromotionContent, at: string) {
  return presentationContent(content, at, true)
}

export function isValidPublishedPromotionProduct(product: PromotionProduct): boolean {
  return promotionProductReadinessIssues(product).length === 0
}

export function validatePublishedPromotionContent(content: PromotionContent): boolean {
  return content.products.filter((product) => product.published).every((product) => promotionProductReadinessIssues(product).length === 0)
    && content.categories.filter((category) => category.enabled).every((category) => localizedIssues(category.name, 80, `categories.${category.key}.name`).length === 0)
    && content.tiles.filter((tile) => tile.enabled).every((tile) => promotionTileReadinessIssues(tile).length === 0)
}

function localizedIssues(value: LocalizedPromoText, max: number, path: string): PromotionReadinessIssue[] {
  return (['en', 'ar', 'fr'] as const).flatMap((locale) => text(value[locale], max, true) === null
    ? [{ code: 'localized_text_required', path: `${path}.${locale}`, message: `${locale.toUpperCase()} text is required.` }]
    : [])
}

function positiveUsd(value: string): boolean {
  const valid = usdPromoPrice(value)
  if (valid === null) return false
  const [whole, fraction = ''] = valid.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) > 0n
}

export function promotionProductReadinessIssues(product: PromotionProduct): PromotionReadinessIssue[] {
  const path = `products.${product.id}`
  return [
    ...localizedIssues(product.title, 120, `${path}.title`),
    ...(!positiveUsd(product.newPriceUsd) ? [{ code: 'invalid_sale_price', path: `${path}.newPriceUsd`, message: `Product “${product.title.en || product.id}”: sale price must be greater than $0.00 USD.` }] : []),
    ...(product.oldPriceUsd !== null && usdPromoPrice(product.oldPriceUsd) === null ? [{ code: 'invalid_old_price', path: `${path}.oldPriceUsd`, message: `Product “${product.title.en || product.id}”: original price must be a valid USD amount.` }] : []),
    ...(product.aliExpressProductUrl === null || !isCashlyAliExpressDestination(product.aliExpressProductUrl) ? [{ code: 'invalid_destination', path: `${path}.aliExpressProductUrl`, message: `Product “${product.title.en || product.id}”: a valid AliExpress product destination is required.` }] : []),
    ...(product.coupons.length > 3 || product.coupons.some((coupon) => parseCoupon(coupon) === null) ? [{ code: 'invalid_coupons', path: `${path}.coupons`, message: `Product “${product.title.en || product.id}”: coupons must be valid and limited to three.` }] : []),
  ]
}

export function promotionTileReadinessIssues(tile: PromotionTile): PromotionReadinessIssue[] {
  const path = `tiles.${tile.id}`
  return [
    ...localizedIssues(tile.title, 100, `${path}.title`),
    ...localizedIssues(tile.subtitle, 200, `${path}.subtitle`),
    ...localizedIssues(tile.ctaText, 60, `${path}.ctaText`),
    ...(promoCtaPath(tile.ctaPath) === null ? [{ code: 'invalid_destination', path: `${path}.ctaPath`, message: `Promotional tile “${tile.title.en || tile.id}”: a supported Cashly destination is required.` }] : []),
  ]
}

export function promotionReadinessIssues(content: PromotionContent): PromotionReadinessIssue[] {
  const hero = content.hero
  const heroIssues = [
    ...localizedIssues(hero.title, 120, 'hero.title'),
    ...localizedIssues(hero.subtitle, 240, 'hero.subtitle'),
    ...localizedIssues(hero.ctaText, 60, 'hero.ctaText'),
    ...(hero.backgroundImage === null ? [{ code: 'hero_image_missing', path: 'hero.backgroundImage', message: 'Hero image is missing.' }] : []),
    ...(promoCtaPath(hero.ctaPath) === null ? [{ code: 'invalid_destination', path: 'hero.ctaPath', message: 'Hero CTA destination is missing or unsupported.' }] : []),
  ]
  const products = content.products.filter((product) => product.published).flatMap(promotionProductReadinessIssues)
  const categories = content.categories.filter((category) => category.enabled).flatMap((category) => localizedIssues(category.name, 80, `categories.${category.key}.name`))
  const tiles = content.tiles.filter((tile) => tile.enabled).flatMap(promotionTileReadinessIssues)
  return [...heroIssues, ...products, ...categories, ...tiles]
}

export function promotionCampaignReadinessIssues(campaign: Pick<PromotionCampaignInput, 'campaignName' | 'enabled' | 'startsAt' | 'endsAt' | 'content'>): PromotionReadinessIssue[] {
  return [
    ...(!campaign.campaignName.trim() ? [{ code: 'campaign_name_required', path: 'campaignName', message: 'Campaign name is required.' }] : []),
    ...(!campaign.enabled ? [{ code: 'campaign_disabled', path: 'enabled', message: 'Enable the campaign before making it LIVE.' }] : []),
    ...(!validPromoSchedule(campaign.startsAt, campaign.endsAt) ? [{ code: 'invalid_schedule', path: 'schedule', message: 'Campaign end time must be later than its start time.' }] : []),
    ...promotionReadinessIssues(campaign.content),
  ]
}
