export type PhaseBLiteRateLimitBinding =
  | 'AUTH_START_IP_LIMITER'
  | 'SHOP_IP_LIMITER'
  | 'ORDER_CLAIM_IP_LIMITER'
  | 'FINANCIAL_IP_LIMITER'
  | 'IDENTITY_DECISION_IP_LIMITER'
  | 'CUSTOMER_MUTATION_IP_LIMITER'
  | 'CUSTOMER_API_IP_LIMITER'

export type PhaseBLiteRateLimitEnv = Pick<Cloudflare.Env, PhaseBLiteRateLimitBinding>

export type PreSessionRateLimitCategory =
  | 'auth_start'
  | 'shop'
  | 'order_claim'
  | 'financial'
  | 'identity_decision'
  | 'customer_mutation'
  | 'customer_api'

const bindings = (env: PhaseBLiteRateLimitEnv): Record<PreSessionRateLimitCategory, RateLimit> => ({
  auth_start: env.AUTH_START_IP_LIMITER,
  shop: env.SHOP_IP_LIMITER,
  order_claim: env.ORDER_CLAIM_IP_LIMITER,
  financial: env.FINANCIAL_IP_LIMITER,
  identity_decision: env.IDENTITY_DECISION_IP_LIMITER,
  customer_mutation: env.CUSTOMER_MUTATION_IP_LIMITER,
  customer_api: env.CUSTOMER_API_IP_LIMITER,
})

function trustedSourceIp(request: Request): string | null {
  const value = request.headers.get('cf-connecting-ip')?.trim()
  return value && value.length <= 64 && /^[0-9a-f:.]+$/i.test(value) ? value : null
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function rateLimitedResponse(): Response {
  return Response.json({ error: 'rate_limited' }, {
    status: 429,
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * Applies generous source-IP backstops before session/database resolution.
 * Workers Rate Limiting is per Cloudflare location and eventually consistent;
 * this is availability protection, not authorization or exact accounting.
 */
export async function applyPreSessionRateLimits(input: {
  request: Request
  env: PhaseBLiteRateLimitEnv
  categories: readonly PreSessionRateLimitCategory[]
}): Promise<Response | null> {
  if (input.categories.length === 0) return null
  const sourceIp = trustedSourceIp(input.request)
  if (!sourceIp) {
    console.warn(JSON.stringify({
      event: 'pre_session_source_ip_unavailable',
      category: input.categories[0],
    }))
    return null
  }

  let hashedIp: string
  try {
    hashedIp = await sha256Hex(sourceIp)
  } catch {
    console.error(JSON.stringify({
      event: 'pre_session_rate_limit_error',
      category: input.categories[0],
    }))
    return null
  }
  const configured = bindings(input.env)
  const decisions = await Promise.all(input.categories.map(async category => {
    try {
      return (await configured[category].limit({ key: `${category}:${hashedIp}` })).success
    } catch {
      console.error(JSON.stringify({
        event: 'pre_session_rate_limit_error',
        category,
      }))
      return true
    }
  }))
  return decisions.every(Boolean) ? null : rateLimitedResponse()
}
