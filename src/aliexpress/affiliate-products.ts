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
  | { kind: 'eligible'; productId: string }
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
  if (products.some((product) => String(product.product_id ?? '') === productId)) {
    return { kind: 'eligible', productId }
  }

  return { kind: 'non_affiliate' }
}
