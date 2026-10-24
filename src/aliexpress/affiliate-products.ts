import {
  callAliExpress,
  type AliExpressApiResult,
  type AliExpressBusinessParameters,
  type AliExpressEnv,
} from './client'

const PRODUCT_DETAIL_METHOD = 'aliexpress.affiliate.productdetail.get'

export interface AffiliateProductDetailEnv extends AliExpressEnv {
  ALIEXPRESS_TRACKING_ID?: string
}

interface AffiliateProduct {
  product_id?: string | number
  product_title?: string
  promotion_link?: string
  commission_rate?: string
  hot_product_commission_rate?: string
  target_sale_price?: string
  target_sale_price_currency?: string
}

export interface AffiliateProductDetailResponse {
  aliexpress_affiliate_productdetail_get_response?: {
    resp_result?: {
      resp_code?: number | string
      resp_msg?: string
      result?: {
        current_record_count?: number | string
        products?: { product?: AffiliateProduct | AffiliateProduct[] }
      }
    }
  }
  error_response?: { code?: number | string; msg?: string }
}

export type AffiliateEligibility =
  | { kind: 'eligible'; productId: string; indicativePriceUsd: string | null; ordinaryCommissionRateBps: number | null }
  | { kind: 'non_affiliate' }
  | { kind: 'temporary_failure' }

export function affiliateProductDetailParameters(
  productId: string,
  env: AffiliateProductDetailEnv,
  destinationCountryCode: string,
): AliExpressBusinessParameters | null {
  if (!/^[A-Z]{2}$/.test(destinationCountryCode)) return null
  return {
    product_ids: productId,
    target_currency: 'USD',
    target_language: 'EN',
    tracking_id: env.ALIEXPRESS_TRACKING_ID?.trim() || 'bot',
    country: destinationCountryCode,
    fields: 'product_id,product_title,promotion_link,commission_rate,hot_product_commission_rate,target_sale_price,target_sale_price_currency',
  }
}

/** AliExpress documents product-detail rates as percent strings (for example, "3.5%").
 * Unmarked decimals are ambiguous and deliberately not interpreted. */
export function parseOrdinaryCommissionRateBps(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?%$/.exec(value.trim())
  if (!match) return null
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0')
  return bps > 0 && bps <= 10_000 ? bps : null
}

export async function checkAffiliateEligibility(
  productId: string,
  env: AffiliateProductDetailEnv,
  destinationCountryCode = 'DZ',
): Promise<AffiliateEligibility> {
  const parameters = affiliateProductDetailParameters(productId, env, destinationCountryCode)
  if (!parameters) return { kind: 'temporary_failure' }

  let result: AliExpressApiResult<AffiliateProductDetailResponse>
  try {
    result = await callAliExpress(PRODUCT_DETAIL_METHOD, parameters, env, {
      priority: 'high',
    })
  } catch {
    return { kind: 'temporary_failure' }
  }

  if (result.httpStatus < 200 || result.httpStatus >= 300) {
    return { kind: 'temporary_failure' }
  }

  const response = result.data.aliexpress_affiliate_productdetail_get_response?.resp_result
  if (!response || String(response.resp_code ?? '') !== '200') {
    return { kind: 'temporary_failure' }
  }

  const raw = response.result?.products?.product
  const products = Array.isArray(raw) ? raw : raw ? [raw] : []
  const product = products.find((item) => String(item.product_id ?? '') === productId)
  if (product) {
    const price = product.target_sale_price?.trim()
    const indicativePriceUsd = product.target_sale_price_currency?.toUpperCase() === 'USD'
      && price && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(price) && Number(price) > 0
      ? price : null
    return { kind: 'eligible', productId, indicativePriceUsd,
      ordinaryCommissionRateBps: parseOrdinaryCommissionRateBps(product.commission_rate) }
  }

  return { kind: 'non_affiliate' }
}
