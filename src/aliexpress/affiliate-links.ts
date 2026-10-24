import {
  callAliExpress,
  type AliExpressApiResult,
  type AliExpressBusinessParameters,
  type AliExpressEnv,
} from './client'
import { extractAliExpressProduct } from './url'
import {
  checkAffiliateEligibility,
  type AffiliateProductDetailEnv,
} from './affiliate-products'
import {
  resolveAliExpressProductLink,
  type AliExpressProductLinkError,
} from './url'

const AFFILIATE_LINK_GENERATE_METHOD = 'aliexpress.affiliate.link.generate'
export const DEFAULT_ALIEXPRESS_TRACKING_ID = 'bot'
export const DEFAULT_ALIEXPRESS_SHIP_TO_COUNTRY = 'DZ'
export const AFFILIATE_PROMOTION_LINK_TYPE = 0

export interface AffiliateLinkEnv extends AliExpressEnv {
  ALIEXPRESS_TRACKING_ID?: string
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
}

export interface GenerateAffiliateLinksRequest {
  promotionLinkType: number
  sourceValues: string
  trackingId: string
  shipToCountry?: string
}

export interface AffiliatePromotionLink {
  promotion_link?: string
  source_value?: string
}

export function affiliateLinkBusinessParameters(
  request: GenerateAffiliateLinksRequest,
): AliExpressBusinessParameters {
  const parameters: AliExpressBusinessParameters = {
    promotion_link_type: request.promotionLinkType,
    source_values: request.sourceValues,
    tracking_id: request.trackingId,
  }
  if (request.shipToCountry) parameters.ship_to_country = request.shipToCountry
  return parameters
}

export interface GeneratedAffiliateLink {
  affiliateUrl: string
  sourceValue: string | null
  trackingId: string
  shipToCountry: string
  promotionLinkType: 0
}

export const AFFILIATE_OFFER_VARIANTS = [
  { key: 'standard', label: '⭐ Standard Offer', sourceType: null },
  { key: 'source_561', label: '⚡ Super Deals', sourceType: '561' },
  { key: 'source_620', label: 'Alternative Offer', sourceType: '620' },
] as const

export interface GeneratedAffiliateOffer extends GeneratedAffiliateLink {
  key: (typeof AFFILIATE_OFFER_VARIANTS)[number]['key']
  label: (typeof AFFILIATE_OFFER_VARIANTS)[number]['label']
}

export type SmartAffiliateLinkFailure =
  | 'invalid_link'
  | 'non_affiliate'
  | 'temporary_failure'

export class SmartAffiliateLinkError extends Error {
  readonly reason: SmartAffiliateLinkFailure

  constructor(reason: SmartAffiliateLinkFailure) {
    super('AliExpress cashback offer could not be generated.')
    this.name = 'SmartAffiliateLinkError'
    this.reason = reason
  }
}

export type AffiliateLinkGenerationErrorReason =
  | 'invalid_source_url'
  | 'invalid_configuration'
  | 'request_failed'
  | 'api_rejected'
  | 'missing_promotion_link'

export class AffiliateLinkGenerationError extends Error {
  readonly reason: AffiliateLinkGenerationErrorReason

  constructor(reason: AffiliateLinkGenerationErrorReason) {
    super('AliExpress affiliate link could not be generated.')
    this.name = 'AffiliateLinkGenerationError'
    this.reason = reason
  }
}

export interface AffiliateLinkGenerateResponse {
  code?: number | string
  message?: string
  error_response?: {
    code?: number | string
    msg?: string
    sub_code?: string
    sub_msg?: string
  }
  aliexpress_affiliate_link_generate_response?: {
    resp_result?: {
      resp_code?: number | string
      resp_msg?: string
      result?: {
        promotion_links?: {
          promotion_link?: AffiliatePromotionLink[] | AffiliatePromotionLink
        }
        total_result_count?: number
        tracking_id?: string
      }
    }
  }
}

export function generateAffiliateLinks(
  env: AliExpressEnv,
  request: GenerateAffiliateLinksRequest,
): Promise<AliExpressApiResult<AffiliateLinkGenerateResponse>> {
  const businessParameters = affiliateLinkBusinessParameters(request)

  return callAliExpress<AffiliateLinkGenerateResponse>(
    AFFILIATE_LINK_GENERATE_METHOD,
    businessParameters,
    env,
    { priority: 'high' },
  )
}

function getAffiliateLinkSettings(env: AffiliateLinkEnv): {
  trackingId: string
  shipToCountry: string
} {
  const trackingId =
    env.ALIEXPRESS_TRACKING_ID?.trim() ||
    DEFAULT_ALIEXPRESS_TRACKING_ID
  const shipToCountry = (
    env.ALIEXPRESS_SHIP_TO_COUNTRY?.trim() ||
    DEFAULT_ALIEXPRESS_SHIP_TO_COUNTRY
  ).toUpperCase()

  if (
    !/^[A-Za-z0-9_-]{1,100}$/.test(trackingId) ||
    !/^[A-Z]{2}$/.test(shipToCountry)
  ) {
    throw new AffiliateLinkGenerationError('invalid_configuration')
  }

  return { trackingId, shipToCountry }
}

function getAffiliateLinkSettingsForCountry(env: AffiliateLinkEnv, requestedCountry?: string) {
  const settings = getAffiliateLinkSettings(env)
  if (requestedCountry === undefined) return settings
  const shipToCountry = requestedCountry.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(shipToCountry)) {
    throw new AffiliateLinkGenerationError('invalid_configuration')
  }
  return { ...settings, shipToCountry }
}

function getPromotionLinks(
  response: AffiliateLinkGenerateResponse,
): AffiliatePromotionLink[] {
  const promotionLinks =
    response.aliexpress_affiliate_link_generate_response?.resp_result
      ?.result?.promotion_links?.promotion_link

  if (!promotionLinks) {
    return []
  }

  return Array.isArray(promotionLinks)
    ? promotionLinks
    : [promotionLinks]
}

export async function generateAffiliateLink(
  sourceUrl: string,
  env: AffiliateLinkEnv,
  requestedCountry?: string,
): Promise<GeneratedAffiliateLink> {
  const normalizedSource = extractAliExpressProduct(sourceUrl)

  if (!normalizedSource) {
    throw new AffiliateLinkGenerationError('invalid_source_url')
  }

  const parsedSourceUrl = new URL(normalizedSource.canonicalUrl)
  try {
    const incoming = new URL(sourceUrl)
    const sourceType = incoming.searchParams.get('sourceType')
    if (sourceType && /^[A-Za-z0-9_-]{1,32}$/.test(sourceType)) {
      parsedSourceUrl.searchParams.set('sourceType', sourceType)
    }
  } catch {
    throw new AffiliateLinkGenerationError('invalid_source_url')
  }

  const { trackingId, shipToCountry } = getAffiliateLinkSettingsForCountry(env, requestedCountry)
  let apiResult: AliExpressApiResult<AffiliateLinkGenerateResponse>

  try {
    apiResult = await generateAffiliateLinks(env, {
      promotionLinkType: AFFILIATE_PROMOTION_LINK_TYPE,
      sourceValues: parsedSourceUrl.href,
      trackingId,
      shipToCountry,
    })
  } catch {
    throw new AffiliateLinkGenerationError('request_failed')
  }

  const response =
    apiResult.data.aliexpress_affiliate_link_generate_response
      ?.resp_result
  const responseCode = String(
    response?.resp_code ??
      apiResult.data.error_response?.code ??
      apiResult.data.code ??
      '',
  )

  if (apiResult.httpStatus < 200 || apiResult.httpStatus >= 300) {
    throw new AffiliateLinkGenerationError('request_failed')
  }

  if (responseCode !== '200') {
    throw new AffiliateLinkGenerationError('api_rejected')
  }

  const promotionLink = getPromotionLinks(apiResult.data)[0]
  const affiliateUrl = promotionLink?.promotion_link?.trim()

  if (!affiliateUrl) {
    throw new AffiliateLinkGenerationError('missing_promotion_link')
  }

  try {
    const parsedAffiliateUrl = new URL(affiliateUrl)
    if (parsedAffiliateUrl.protocol !== 'https:') {
      throw new Error('Affiliate URL must use HTTPS.')
    }
  } catch {
    throw new AffiliateLinkGenerationError('missing_promotion_link')
  }

  return {
    affiliateUrl,
    sourceValue: promotionLink.source_value?.trim() || null,
    trackingId,
    shipToCountry,
    promotionLinkType: AFFILIATE_PROMOTION_LINK_TYPE,
  }
}

function variantSourceUrl(productId: string, sourceType: string | null): string {
  const url = new URL(`https://www.aliexpress.com/item/${productId}.html`)
  if (sourceType) url.searchParams.set('sourceType', sourceType)
  return url.href
}

export async function generateSmartAffiliateOffers(
  sourceUrl: string,
  env: AffiliateLinkEnv,
  destinationCountryCode?: string,
): Promise<GeneratedAffiliateOffer[]> {
  return (await generateSmartAffiliateOfferResult(sourceUrl, env, destinationCountryCode)).offers
}

export async function generateSmartAffiliateOfferResult(
  sourceUrl: string,
  env: AffiliateLinkEnv,
  destinationCountryCode?: string,
): Promise<{ offers: GeneratedAffiliateOffer[]; indicativePriceUsd: string | null; ordinaryCommissionRateBps: number | null }> {
  let resolved
  try {
    resolved = await resolveAliExpressProductLink(sourceUrl)
  } catch (error) {
    if ((error as AliExpressProductLinkError).reason === 'temporary') {
      throw new SmartAffiliateLinkError('temporary_failure')
    }
    throw new SmartAffiliateLinkError('invalid_link')
  }

  const country = destinationCountryCode?.trim().toUpperCase()
    || getAffiliateLinkSettings(env).shipToCountry
  const eligibility = await checkAffiliateEligibility(resolved.productId, env, country)
  if (eligibility.kind === 'non_affiliate') {
    throw new SmartAffiliateLinkError('non_affiliate')
  }
  if (eligibility.kind !== 'eligible') {
    throw new SmartAffiliateLinkError('temporary_failure')
  }

  const generated = await Promise.all(
    AFFILIATE_OFFER_VARIANTS.map(async (variant) => {
      try {
        const link = await generateAffiliateLink(
          variantSourceUrl(resolved.productId, variant.sourceType),
          env,
          country,
        )
        return { ...link, key: variant.key, label: variant.label }
      } catch {
        return null
      }
    }),
  )
  const offers = generated.filter((value) => value !== null) as GeneratedAffiliateOffer[]
  if (offers.length === 0) {
    throw new SmartAffiliateLinkError('temporary_failure')
  }
  return { offers, indicativePriceUsd: eligibility.indicativePriceUsd,
    ordinaryCommissionRateBps: eligibility.ordinaryCommissionRateBps }
}
