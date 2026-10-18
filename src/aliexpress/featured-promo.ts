import { callAliExpress, type AliExpressBusinessParameters, type AliExpressEnv } from './client'
import { preserveCashlyAliExpressDestination } from './url'

export const FEATURED_PROMO_METHOD = 'aliexpress.affiliate.featuredpromo.products.get'
export const FEATURED_PROMO_INFO_METHOD = 'aliexpress.affiliate.featuredpromo.get'
export const FEATURED_PROMO_SORTS = ['volumeDesc','volumeAsc','discountDesc','discountAsc','priceAsc','priceDesc','ratingDesc','ratingAsc','commissionDesc','commissionAsc'] as const
export type FeaturedPromoSort = typeof FEATURED_PROMO_SORTS[number]

export interface FeaturedPromoInput {
  promotionName: string
  categoryId: string | null
  country: string
  currency: string
  language: string
  sort: FeaturedPromoSort
  pageCount: number
  pageSize: number
}

export interface FeaturedPromoItem {
  providerProductId: string
  title: string
  image: string | null
  salePrice: string
  priceCurrency: string
  originalPriceUsd: string | null
  destinationUrl: string
  rating: string | null
  volume: number | null
  categoryId: string | null
  couponCode: string | null
  promotionName: string
  providerRank: number
}

export function parseFeaturedPromoItems(value: unknown): FeaturedPromoItem[] | null {
  if (!Array.isArray(value) || value.length > 500) return null
  const parsed: FeaturedPromoItem[] = []
  for (const raw of value) {
    const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null
    if (!item || Object.keys(item).some(key => !['providerProductId','title','image','salePrice','priceCurrency','originalPriceUsd','destinationUrl','rating','volume','categoryId','couponCode','promotionName','providerRank'].includes(key))) return null
    const providerProductId = typeof item.providerProductId === 'string' && /^\d{1,30}$/.test(item.providerProductId) ? item.providerProductId : null
    const title = typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 120 ? item.title.trim() : null
    const destinationUrl = typeof item.destinationUrl === 'string' ? preserveCashlyAliExpressDestination(item.destinationUrl) : null
    const salePrice = typeof item.salePrice === 'string' && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(item.salePrice) ? item.salePrice : null
    const priceCurrency = typeof item.priceCurrency === 'string' && /^[A-Z]{3}$/.test(item.priceCurrency) ? item.priceCurrency : null
    const originalPriceUsd = item.originalPriceUsd === null || typeof item.originalPriceUsd === 'string' && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(item.originalPriceUsd) ? item.originalPriceUsd as string | null : undefined
    const image = item.image === null || typeof item.image === 'string' && (() => { try { const url = new URL(item.image as string); return url.protocol === 'https:' && url.hostname === 'ae01.alicdn.com' && !url.username && !url.password } catch { return false } })() ? item.image as string | null : undefined
    const rating = item.rating === null || typeof item.rating === 'string' && item.rating.length <= 20 ? item.rating as string | null : undefined
    const volume = item.volume === null || Number.isSafeInteger(item.volume) && Number(item.volume) >= 0 ? item.volume as number | null : undefined
    const categoryId = item.categoryId === null || typeof item.categoryId === 'string' && /^\d{1,20}$/.test(item.categoryId) ? item.categoryId as string | null : undefined
    const couponCode = item.couponCode === null || typeof item.couponCode === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(item.couponCode) ? item.couponCode as string | null : undefined
    const promotionName = typeof item.promotionName === 'string' && item.promotionName.length <= 200 ? item.promotionName : null
    const providerRank = Number.isSafeInteger(item.providerRank) && Number(item.providerRank) >= 1 && Number(item.providerRank) <= 500 ? Number(item.providerRank) : null
    if (!providerProductId || !title || !destinationUrl || salePrice === null || !priceCurrency || originalPriceUsd === undefined || image === undefined
      || rating === undefined || volume === undefined || categoryId === undefined || couponCode === undefined || promotionName === null || providerRank === null) return null
    parsed.push({ providerProductId, title, image, salePrice, priceCurrency, originalPriceUsd, destinationUrl, rating, volume, categoryId, couponCode, promotionName, providerRank })
  }
  return parsed
}

export type FeaturedPromoFetchResult = { items: FeaturedPromoItem[]; pagesFetched: number }

export interface FeaturedPromotion {
  promoName: string
  promoDescription: string | null
  productCount: number
}

export type FeaturedPromotionsResult = { promotions: FeaturedPromotion[] }

/** Parse only the public discovery fields; never retain or return the raw provider payload. */
export function parseFeaturedPromotions(data: unknown): FeaturedPromotionsResult {
  const root = asObject(data)
  const response = asObject(root?.aliexpress_affiliate_featuredpromo_get_response)
  if (root?.error_response || !response) throw new Error('AliExpress returned an unexpected Featured Promotions response.')
  const envelope = asObject(response.resp_result)
  if (!envelope || String(envelope.resp_code ?? '200') !== '200') {
    const error = asObject(envelope?.result)
    throw new Error(typeof error?.resp_msg === 'string' ? error.resp_msg : 'AliExpress could not load Featured Promotions.')
  }
  const result = asObject(envelope.result)
  const promosContainer = asObject(result?.promos)
  const recordCount = Number(result?.current_record_count ?? 0)
  if (!result || !Number.isSafeInteger(recordCount) || recordCount < 0) {
    throw new Error('AliExpress returned an unexpected Featured Promotions response.')
  }
  if (!promosContainer && recordCount === 0) return { promotions: [] }
  if (!promosContainer || !('promo' in promosContainer)) throw new Error('AliExpress returned an unexpected Featured Promotions response.')
  const rawPromos = promosContainer.promo
  const values = Array.isArray(rawPromos) ? rawPromos : rawPromos === null || rawPromos === undefined ? [] : [rawPromos]
  const promotions: FeaturedPromotion[] = []
  for (const raw of values) {
    const promo = asObject(raw)
    if (!promo || typeof promo.promo_name !== 'string' || !promo.promo_name.trim() || promo.promo_name.length > 200) {
      throw new Error('AliExpress returned an invalid Featured Promotion.')
    }
    const productCount = typeof promo.product_num === 'number' ? promo.product_num
      : typeof promo.product_num === 'string' && /^\d+$/.test(promo.product_num) ? Number(promo.product_num) : NaN
    if (!Number.isSafeInteger(productCount) || productCount < 0) throw new Error('AliExpress returned an invalid Featured Promotion count.')
    const description = typeof promo.promo_desc === 'string' ? promo.promo_desc.slice(0, 1000) : null
    promotions.push({ promoName: promo.promo_name, promoDescription: description, productCount })
  }
  return { promotions }
}

export async function fetchFeaturedPromotions(
  env: AliExpressEnv & { ALIEXPRESS_TRACKING_ID?: string },
): Promise<FeaturedPromotionsResult> {
  const result = await callAliExpress(FEATURED_PROMO_INFO_METHOD, {
    tracking_id: (env.ALIEXPRESS_TRACKING_ID ?? '').trim() || 'bot',
  }, env, { retryTransientRead: true })
  if (result.httpStatus < 200 || result.httpStatus >= 300) throw new Error('AliExpress Featured Promotions request failed.')
  return parseFeaturedPromotions(result.data)
}

export function parseFeaturedPromoInput(value: unknown): FeaturedPromoInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Record<string, unknown>
  // The provider's exact promo_name is sent back to its products endpoint.
  const promotionName = typeof item.promotionName === 'string' ? item.promotionName : ''
  const categoryId = item.categoryId === '' || item.categoryId === null ? null : typeof item.categoryId === 'string' ? item.categoryId.trim() : null
  const country = typeof item.country === 'string' ? item.country.trim().toUpperCase() : ''
  const currency = typeof item.currency === 'string' ? item.currency.trim().toUpperCase() : ''
  const language = typeof item.language === 'string' ? item.language.trim().toUpperCase() : ''
  const sort = item.sort
  const pageCount = item.pageCount, pageSize = item.pageSize
  if (Object.keys(item).some(key => !['promotionName','categoryId','country','currency','language','sort','pageCount','pageSize'].includes(key))
    || !promotionName.trim() || promotionName.length > 200 || !/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency)
    || !/^[A-Z]{2}$/.test(language) || !FEATURED_PROMO_SORTS.includes(sort as FeaturedPromoSort)
    || !Number.isInteger(pageCount) || Number(pageCount) < 1 || Number(pageCount) > 10
    || !Number.isInteger(pageSize) || Number(pageSize) < 1 || Number(pageSize) > 50
    || categoryId !== null && (!/^\d{1,20}$/.test(categoryId))) return null
  return { promotionName, categoryId, country, currency, language, sort: sort as FeaturedPromoSort, pageCount: Number(pageCount), pageSize: Number(pageSize) }
}

export function featuredPromoPageParameters(input: FeaturedPromoInput, page: number, trackingId: string): AliExpressBusinessParameters {
  return {
    page_no: page, page_size: input.pageSize, country: input.country,
    target_currency: input.currency, target_language: input.language,
    sort: input.sort, tracking_id: trackingId.trim() || 'bot',
    fields: 'product_id,product_title,product_main_image_url,product_detail_url,promotion_link,target_sale_price,target_original_price,product_video_url,evaluate_rate,volume,first_level_category_id,promo_code_info,promotion_name',
    ...(input.categoryId ? { category_id: input.categoryId } : {}),
    ...(input.promotionName ? { promotion_name: input.promotionName } : {}),
  }
}

type ApiProduct = Record<string, unknown>
type ApiEnvelope = Record<string, unknown>
const asObject = (value: unknown): ApiEnvelope | null => value && typeof value === 'object' && !Array.isArray(value) ? value as ApiEnvelope : null
const text = (value: unknown): string | null => typeof value === 'string' || typeof value === 'number' ? String(value).trim() || null : null
const decimal = (value: unknown): string | null => {
  const raw = text(value)?.replace(/,/g, '')
  if (!raw) return null
  const match = raw.match(/(?:^|[^\d])((?:0|[1-9]\d{0,7})(?:\.\d{1,2})?)(?:$|[^\d])/)
  return match?.[1] ?? null
}
function extractApiProducts(data: unknown): ApiProduct[] {
  const root = asObject(data)
  const response = asObject(root?.aliexpress_affiliate_featuredpromo_products_get_response)
  if (root?.error_response || (response && response.resp_result && String(asObject(response.resp_result)?.resp_code ?? '200') !== '200')) {
    const error = asObject(root?.error_response) ?? asObject(asObject(response?.resp_result)?.result)
    throw new Error(typeof error?.resp_msg === 'string' ? error.resp_msg : 'AliExpress returned an error response.')
  }
  const result = asObject(asObject(response?.resp_result)?.result)
  const products = asObject(result?.products)
  const raw = products?.product
  return Array.isArray(raw) ? raw.map(asObject).filter((item): item is ApiProduct => item !== null) : asObject(raw) ? [asObject(raw)!] : []
}

function normalizeApiProduct(raw: ApiProduct, promotionName: string, rank: number, currency: string): FeaturedPromoItem | null {
  const providerProductId = text(raw.product_id)
  const title = text(raw.product_title)
  const destination = preserveCashlyAliExpressDestination(text(raw.promotion_link) ?? '')
    ?? (!raw.promotion_link ? preserveCashlyAliExpressDestination(text(raw.product_detail_url) ?? '') : null)
  const salePrice = decimal(raw.target_sale_price)
  if (!providerProductId || !/^\d{1,30}$/.test(providerProductId) || !title || title.length > 120 || !destination || !salePrice) return null
  const rawImage = text(raw.product_main_image_url)
  let image: string | null = null
  if (rawImage) {
    try {
      const parsed = new URL(rawImage)
      if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'ae01.alicdn.com' && !parsed.username && !parsed.password) image = rawImage
    } catch { /* provider image is optional; imported item will need attention */ }
  }
  const volume = Number(text(raw.lastest_volume ?? raw.volume))
  return {
    providerProductId, title, image, salePrice, priceCurrency: currency,
    originalPriceUsd: decimal(raw.target_original_price), destinationUrl: destination,
    rating: text(raw.evaluate_rate), volume: Number.isSafeInteger(volume) && volume >= 0 ? volume : null,
    categoryId: text(raw.first_level_category_id),
    couponCode: text(asObject(raw.promo_code_info)?.promo_code), promotionName, providerRank: rank,
  }
}

export async function fetchFeaturedPromoProducts(
  input: FeaturedPromoInput, env: AliExpressEnv & { ALIEXPRESS_TRACKING_ID?: string },
): Promise<FeaturedPromoFetchResult> {
  const items: FeaturedPromoItem[] = []
  for (let page = 1; page <= input.pageCount; page += 1) {
    const result = await callAliExpress(FEATURED_PROMO_METHOD, featuredPromoPageParameters(input, page, env.ALIEXPRESS_TRACKING_ID ?? 'bot'), env, { retryTransientRead: true })
    if (result.httpStatus < 200 || result.httpStatus >= 300) throw new Error('AliExpress promo fetch failed.')
    const products = extractApiProducts(result.data)
    products.forEach((product, index) => {
      const normalized = normalizeApiProduct(product, input.promotionName, (page - 1) * input.pageSize + index + 1, input.currency)
      if (normalized) items.push(normalized)
    })
  }
  const unique = new Map<string, FeaturedPromoItem>()
  for (const item of items) if (!unique.has(item.providerProductId)) unique.set(item.providerProductId, item)
  return { items: [...unique.values()], pagesFetched: input.pageCount }
}
