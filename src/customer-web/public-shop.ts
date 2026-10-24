import { generateSmartAffiliateOfferResult, SmartAffiliateLinkError, type AffiliateLinkEnv } from '../aliexpress/affiliate-links'
import { isProviderSupportedDestinationCountry } from '../countries/catalog'
import { configuredRequestOrigin } from '../auth/http'
import { requireCustomerWebOrigin, type CustomerAuthEnv } from '../auth/config'
import { parseJsonObject, readBoundedBody } from '../http/bounded-body'
import { checkFeatureControl, type FeatureControlEnv } from '../feature-controls/service'
import { applyApplicationRateLimit, applicationRateLimitResponse, type PhaseARateLimitEnv } from '../abuse/rate-limit'
import { getCashbackBusinessConfig } from '../cashback/config'
import { estimatedPrepurchaseCashbackUsd } from '../cashback/prepurchase-estimate'
import type { DatabaseEnv } from '../db/client'
import { verifyPublicTurnstile, type PublicTurnstileEnv } from './turnstile'
import { isAliExpressHostname } from '../aliexpress/url'

type PublicShopEnv = AffiliateLinkEnv & PublicTurnstileEnv & FeatureControlEnv & PhaseARateLimitEnv & DatabaseEnv
const MAX_BODY_BYTES = 4608

function json(body: object, status: number): Response {
  return Response.json(body, { status, headers: {
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  } })
}

/** Public generation has no customer identity, order claim, or financial mutation. */
export async function postPublicShop(request: Request, env: PublicShopEnv): Promise<Response> {
  let origin: string
  try { origin = requireCustomerWebOrigin(env) } catch { return json({ error: 'unavailable' }, 503) }
  if (!configuredRequestOrigin(request, origin) || request.headers.get('origin') !== origin) {
    return json({ error: 'invalid_origin' }, 403)
  }
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: 'invalid_request' }, 415)
  }
  let bounded: Awaited<ReturnType<typeof readBoundedBody>>
  try { bounded = await readBoundedBody(request, MAX_BODY_BYTES) }
  catch { return json({ error: 'invalid_request' }, 400) }
  if (!bounded.ok) return json({ error: 'payload_too_large' }, 413)
  const body = parseJsonObject(bounded.bytes)
  if (!body || !Object.keys(body).every(key => key === 'productUrl' || key === 'countryCode' || key === 'turnstileToken')
    || typeof body.productUrl !== 'string'
    || body.productUrl.length > 2048 || typeof body.countryCode !== 'string'
    || !isProviderSupportedDestinationCountry(body.countryCode)) return json({ error: 'invalid_request' }, 400)
  if (typeof body.turnstileToken !== 'string' || body.turnstileToken.length < 1
    || body.turnstileToken.length > 2048) return json({ error: 'verification_required' }, 403)
  try {
    const url = new URL(body.productUrl.trim())
    if (url.protocol !== 'https:' || !isAliExpressHostname(url.hostname) || url.username || url.password || url.port) {
      return json({ error: 'invalid_link' }, 422)
    }
  } catch { return json({ error: 'invalid_link' }, 422) }

  try {
    const sourceIp = request.headers.get('cf-connecting-ip')?.trim()
    const identity = sourceIp && sourceIp.length <= 64 && /^[0-9a-f:.]+$/i.test(sourceIp) ? sourceIp : 'unknown'
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
    const subject = `public:${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
    const limited = await applyApplicationRateLimit({ category: 'shop', subject,
      burst: env.SHOP_BURST_LIMITER, minute: env.SHOP_MINUTE_LIMITER })
    if (limited !== 'allowed') return applicationRateLimitResponse(limited)
    if (!await verifyPublicTurnstile(body.turnstileToken, 'public_shop', request, env)) {
      return json({ error: 'verification_required' }, 403)
    }
    const feature = await checkFeatureControl('SHOP_LINK_GENERATION', env, 'shop')
    if (!feature.enabled) return json({ error: 'feature_temporarily_unavailable' }, 503)
    const result = await generateSmartAffiliateOfferResult(body.productUrl, env, body.countryCode)
    const offers = result.offers.map((offer) => {
      const url = new URL(offer.affiliateUrl)
      if (url.protocol !== 'https:' || !(url.hostname === 'aliexpress.com' || url.hostname.endsWith('.aliexpress.com'))) {
        throw new Error('invalid_generated_link')
      }
      return { key: offer.key, label: offer.label, url: url.href }
    })
    let estimatedCashbackUsd: string | null = null
    if (result.indicativePriceUsd && result.ordinaryCommissionRateBps) {
      try {
        const business = await getCashbackBusinessConfig(env)
        estimatedCashbackUsd = estimatedPrepurchaseCashbackUsd({
          indicativePriceUsd: result.indicativePriceUsd,
          ordinaryCommissionRateBps: result.ordinaryCommissionRateBps,
          customerShareBps: business.customerCommissionShareBps,
        })
      } catch { /* Missing business settings must never block a usable link. */ }
    }
    return json({
      offers,
      indicativePriceUsd: result.indicativePriceUsd,
      estimatedCashbackUsd,
    }, 200)
  } catch (error) {
    if (error instanceof SmartAffiliateLinkError && (error.reason === 'invalid_link' || error.reason === 'non_affiliate')) {
      return json({ error: error.reason }, 422)
    }
    console.error('Public shopping-link generation failed.', { error_category: 'affiliate_unavailable' })
    return json({ error: 'unavailable' }, 503)
  }
}
