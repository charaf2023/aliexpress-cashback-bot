import { AliExpressClientError, callAliExpress, type AliExpressBusinessParameters, type AliExpressEnv } from './client'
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
    const image = item.image === null || approvedProviderImage(item.image) !== null ? item.image as string | null : undefined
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

export type FeaturedPromoImageDiagnostic = {
  providerProductId: string
  mainImagePresent: boolean
  mainImageLocation: { scheme: string; hostname: string | null }
  smallImageCount: number
  smallImageSchemes: string[]
  smallImageHostCounts: { hostname: string; count: number }[]
  selectedApprovedImageUrl: string | null
}
export type FeaturedPromoFetchResult = { items: FeaturedPromoItem[]; pagesFetched: number; imageDiagnostics: FeaturedPromoImageDiagnostic[] }

export interface FeaturedPromotion {
  promoName: string
  promoDescription: string | null
  productCount: number
}

export type FeaturedPromotionsResult = { promotions: FeaturedPromotion[]; providerResponseCode: string | null; requestId: string | null }

export interface FeaturedPromoDiscoveryErrorData {
  stage: 'aliExpress_client' | 'provider_response' | 'response_parser'
  code: string
  message: string
  providerResponseCode: string | null
  providerResponseMessage: string | null
  requestId: string | null
}

export type FeaturedPromoDiscoveryOutcome =
  | ({ ok: true } & FeaturedPromotionsResult)
  | { ok: false; error: FeaturedPromoDiscoveryErrorData }

export class FeaturedPromoDiscoveryError extends Error {
  constructor(readonly diagnostic: FeaturedPromoDiscoveryErrorData) {
    super(diagnostic.message)
    this.name = 'FeaturedPromoDiscoveryError'
  }
}

function safeProviderText(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).replace(/[\r\n\t]+/g, ' ').trim()
  if (!text) return null
  return text
    .replace(/(["']?)(app[_ -]?secret|app[_ -]?key|access[_ -]?token|refresh[_ -]?token|authorization|sign(?:ature)?)(?:\1)\s*[:=]\s*(["']?)[^\s,;"'}]+\3/gi, '$2=[redacted]')
    .slice(0, 300)
}

function providerResponseMetadata(data: unknown): { code: string | null; message: string | null; requestId: string | null; envelope: Record<string, unknown> | null; error: Record<string, unknown> | null } {
  const root = asObject(data)
  const response = asObject(root?.aliexpress_affiliate_featuredpromo_get_response)
  const envelope = asObject(response?.resp_result)
  const error = asObject(root?.error_response)
  const code = safeProviderText(envelope?.resp_code ?? error?.code ?? error?.sub_code)
  const message = safeProviderText(envelope?.resp_msg ?? error?.msg ?? error?.message ?? error?.sub_msg)
  const requestId = safeProviderText(root?.request_id ?? root?.requestId ?? response?.request_id ?? response?.requestId ?? envelope?.request_id ?? error?.request_id)
  return { code, message, requestId, envelope, error }
}

function discoveryError(
  stage: FeaturedPromoDiscoveryErrorData['stage'], code: string, message: string,
  providerResponseCode: string | null = null, providerResponseMessage: string | null = null, requestId: string | null = null,
): FeaturedPromoDiscoveryError {
  return new FeaturedPromoDiscoveryError({ stage, code, message, providerResponseCode, providerResponseMessage, requestId })
}

/** Parse only the public discovery fields; never retain or return the raw provider payload. */
export function parseFeaturedPromotions(data: unknown): FeaturedPromotionsResult {
  const root = asObject(data)
  const response = asObject(root?.aliexpress_affiliate_featuredpromo_get_response)
  const metadata = providerResponseMetadata(data)
  if (!response && root?.error_response) {
    const noData = metadata.message && /^(?:no data(?: found)?|no active featured promotions?)$/i.test(metadata.message)
    if (noData) return { promotions: [], providerResponseCode: metadata.code, requestId: metadata.requestId }
    throw discoveryError('provider_response', 'featured_promo_provider_rejected', metadata.message
      ? `AliExpress Featured Promotions request failed: provider code ${metadata.code ?? 'unknown'} — ${metadata.message}`
      : 'AliExpress rejected the Featured Promotions request.', metadata.code, metadata.message, metadata.requestId)
  }
  if (!response) throw discoveryError('response_parser', 'featured_promo_unexpected_response', 'AliExpress returned an unexpected Featured Promo response.', metadata.code, metadata.message, metadata.requestId)
  const envelope = asObject(response.resp_result)
  if (!envelope || String(envelope.resp_code ?? '200') !== '200') {
    const noData = metadata.message && /^(?:no data(?: found)?|no active featured promotions?)$/i.test(metadata.message)
    if (noData) return { promotions: [], providerResponseCode: metadata.code, requestId: metadata.requestId }
    throw discoveryError('provider_response', 'featured_promo_provider_rejected', metadata.message
      ? `AliExpress Featured Promotions request failed: provider code ${metadata.code ?? 'unknown'} — ${metadata.message}`
      : 'AliExpress rejected the Featured Promotions request.', metadata.code, metadata.message, metadata.requestId)
  }
  const result = asObject(envelope.result)
  const noData = metadata.message && /^(?:no data(?: found)?|no active featured promotions?)$/i.test(metadata.message)
  if (!result && noData) return { promotions: [], providerResponseCode: metadata.code, requestId: metadata.requestId }
  const promosContainer = asObject(result?.promos)
  const recordCount = Number(result?.current_record_count ?? 0)
  if (!result || !Number.isSafeInteger(recordCount) || recordCount < 0) {
    throw discoveryError('response_parser', 'featured_promo_unexpected_response', 'AliExpress returned an unexpected Featured Promo response.', metadata.code, metadata.message, metadata.requestId)
  }
  if (!promosContainer && recordCount === 0) return { promotions: [], providerResponseCode: metadata.code, requestId: metadata.requestId }
  if (!promosContainer || !('promo' in promosContainer)) throw discoveryError('response_parser', 'featured_promo_unexpected_response', 'AliExpress returned an unexpected Featured Promo response.', metadata.code, metadata.message, metadata.requestId)
  const rawPromos = promosContainer.promo
  const values = Array.isArray(rawPromos) ? rawPromos : rawPromos === null || rawPromos === undefined ? [] : [rawPromos]
  const promotions: FeaturedPromotion[] = []
  for (const raw of values) {
    const promo = asObject(raw)
    if (!promo || typeof promo.promo_name !== 'string' || !promo.promo_name.trim() || promo.promo_name.length > 200) {
      throw discoveryError('response_parser', 'featured_promo_unexpected_response', 'AliExpress returned an unexpected Featured Promo response.', metadata.code, metadata.message, metadata.requestId)
    }
    const productCount = typeof promo.product_num === 'number' ? promo.product_num
      : typeof promo.product_num === 'string' && /^\d+$/.test(promo.product_num) ? Number(promo.product_num) : NaN
    if (!Number.isSafeInteger(productCount) || productCount < 0) throw discoveryError('response_parser', 'featured_promo_unexpected_response', 'AliExpress returned an unexpected Featured Promo response.', metadata.code, metadata.message, metadata.requestId)
    const description = typeof promo.promo_desc === 'string' ? promo.promo_desc.slice(0, 1000) : null
    promotions.push({ promoName: promo.promo_name, promoDescription: description, productCount })
  }
  return { promotions, providerResponseCode: metadata.code, requestId: metadata.requestId }
}

export async function fetchFeaturedPromotions(
  env: AliExpressEnv & { ALIEXPRESS_TRACKING_ID?: string },
): Promise<FeaturedPromoDiscoveryOutcome> {
  try {
    const result = await callAliExpress(FEATURED_PROMO_INFO_METHOD, {
      tracking_id: (env.ALIEXPRESS_TRACKING_ID ?? '').trim() || 'bot',
    }, env, { retryTransientRead: true })
    if (result.httpStatus < 200 || result.httpStatus >= 300) {
      return { ok: false, error: { stage: 'aliExpress_client', code: 'http_error', message: 'Unable to reach AliExpress. Try again.', providerResponseCode: null, providerResponseMessage: null, requestId: null } }
    }
    return { ok: true, ...parseFeaturedPromotions(result.data) }
  } catch (error) {
    if (error instanceof FeaturedPromoDiscoveryError) return { ok: false, error: error.diagnostic }
    const kind = error instanceof AliExpressClientError ? error.kind : 'provider_error'
    const message = kind === 'coordinator_unavailable' ? 'AliExpress provider coordination is unavailable.'
      : kind === 'timeout' ? 'Unable to reach AliExpress. Try again.'
        : kind === 'http_error' ? 'AliExpress rejected the Featured Promotions request.'
          : 'Unable to reach AliExpress. Try again.'
    return { ok: false, error: { stage: 'aliExpress_client', code: kind, message, providerResponseCode: null, providerResponseMessage: null, requestId: null } }
  }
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
    fields: 'product_id,product_title,product_main_image_url,product_small_image_urls,product_detail_url,promotion_link,target_sale_price,target_original_price,product_video_url,evaluate_rate,volume,first_level_category_id,promo_code_info,promotion_name',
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

function approvedProviderImage(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'ae01.alicdn.com' && !url.port && !url.username && !url.password ? value : null
  } catch { return null }
}

function firstApprovedProviderImage(raw: ApiProduct): string | null {
  const main = approvedProviderImage(raw.product_main_image_url)
  if (main) return main
  for (const candidate of smallProviderImages(raw)) {
    const image = approvedProviderImage(candidate)
    if (image) return image
  }
  return null
}

function smallProviderImages(raw: ApiProduct): unknown[] {
  const small = raw.product_small_image_urls
  const values = Array.isArray(small) ? small : asObject(small)?.string
  return Array.isArray(values) ? values : values === undefined || values === null ? [] : [values]
}

// Diagnostics intentionally omit image paths, query strings and raw URLs.
// Discovery of a hostname does not itself approve that image source.
function providerImageLocation(value: unknown): { scheme: string; hostname: string | null } {
  if (typeof value !== 'string' || !value.trim()) return { scheme: 'missing', hostname: null }
  const candidate = value.trim()
  const protocolRelative = candidate.startsWith('//')
  try {
    const url = new URL(protocolRelative ? `https:${candidate}` : candidate)
    return {
      scheme: protocolRelative ? 'protocol-relative' : url.protocol.slice(0, -1).toLowerCase(),
      hostname: url.hostname.toLowerCase() || null,
    }
  } catch {
    return { scheme: 'malformed', hostname: null }
  }
}

function smallImageLocationSummary(values: unknown[]): Pick<FeaturedPromoImageDiagnostic, 'smallImageSchemes' | 'smallImageHostCounts'> {
  const schemes = new Set<string>()
  const hosts = new Map<string, number>()
  for (const value of values) {
    const location = providerImageLocation(value)
    schemes.add(location.scheme)
    if (location.hostname) hosts.set(location.hostname, (hosts.get(location.hostname) ?? 0) + 1)
  }
  return {
    smallImageSchemes: [...schemes].sort(),
    smallImageHostCounts: [...hosts].sort(([a], [b]) => a.localeCompare(b)).map(([hostname, count]) => ({ hostname, count })),
  }
}

function normalizeApiProduct(raw: ApiProduct, promotionName: string, rank: number, currency: string): FeaturedPromoItem | null {
  const providerProductId = text(raw.product_id)
  const title = text(raw.product_title)
  const destination = preserveCashlyAliExpressDestination(text(raw.promotion_link) ?? '')
    ?? (!raw.promotion_link ? preserveCashlyAliExpressDestination(text(raw.product_detail_url) ?? '') : null)
  const salePrice = decimal(raw.target_sale_price)
  if (!providerProductId || !/^\d{1,30}$/.test(providerProductId) || !title || title.length > 120 || !destination || !salePrice) return null
  const image = firstApprovedProviderImage(raw)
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
  const imageDiagnostics: FeaturedPromoImageDiagnostic[] = []
  for (let page = 1; page <= input.pageCount; page += 1) {
    const result = await callAliExpress(FEATURED_PROMO_METHOD, featuredPromoPageParameters(input, page, env.ALIEXPRESS_TRACKING_ID ?? 'bot'), env, { retryTransientRead: true })
    if (result.httpStatus < 200 || result.httpStatus >= 300) throw new Error('AliExpress promo fetch failed.')
    const products = extractApiProducts(result.data)
    products.forEach((product, index) => {
      const normalized = normalizeApiProduct(product, input.promotionName, (page - 1) * input.pageSize + index + 1, input.currency)
      if (normalized) {
        items.push(normalized)
        imageDiagnostics.push({
          providerProductId: normalized.providerProductId,
          mainImagePresent: typeof product.product_main_image_url === 'string' && product.product_main_image_url.trim().length > 0,
          mainImageLocation: providerImageLocation(product.product_main_image_url),
          smallImageCount: smallProviderImages(product).length,
          ...smallImageLocationSummary(smallProviderImages(product)),
          selectedApprovedImageUrl: normalized.image,
        })
      }
    })
  }
  const unique = new Map<string, FeaturedPromoItem>()
  for (const item of items) if (!unique.has(item.providerProductId)) unique.set(item.providerProductId, item)
  const uniqueDiagnostics = new Map<string, FeaturedPromoImageDiagnostic>()
  for (const item of imageDiagnostics) if (!uniqueDiagnostics.has(item.providerProductId)) uniqueDiagnostics.set(item.providerProductId, item)
  return { items: [...unique.values()], pagesFetched: input.pageCount, imageDiagnostics: [...uniqueDiagnostics.values()] }
}
