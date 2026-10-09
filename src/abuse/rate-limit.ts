type PhaseARateLimitBinding =
  | 'CUSTOMER_READ_BURST_LIMITER'
  | 'CUSTOMER_READ_MINUTE_LIMITER'
  | 'SHOP_BURST_LIMITER'
  | 'SHOP_MINUTE_LIMITER'
  | 'ORDER_CLAIM_BURST_LIMITER'
  | 'ORDER_CLAIM_MINUTE_LIMITER'
  | 'SUPPORT_CREATE_BURST_LIMITER'
  | 'SUPPORT_CREATE_MINUTE_LIMITER'
  | 'SUPPORT_REPLY_BURST_LIMITER'
  | 'SUPPORT_REPLY_MINUTE_LIMITER'
  | 'ACCOUNT_MUTATION_BURST_LIMITER'
  | 'ACCOUNT_MUTATION_MINUTE_LIMITER'
  | 'FINANCIAL_MUTATION_BURST_LIMITER'
  | 'FINANCIAL_MUTATION_MINUTE_LIMITER'
  | 'LOGOUT_MINUTE_LIMITER'
  | 'IDENTITY_DECISION_BURST_LIMITER'
  | 'IDENTITY_DECISION_MINUTE_LIMITER'

export type PhaseARateLimitEnv = Pick<Cloudflare.Env, PhaseARateLimitBinding>

export type RateLimitCategory =
  | 'customer_read'
  | 'shop'
  | 'order_claim'
  | 'support_create'
  | 'support_reply'
  | 'account_mutation'
  | 'financial_mutation'
  | 'logout'
  | 'identity_decision'

export type ApplicationRateLimitDecision = 'allowed' | 'denied' | 'unavailable'

export async function applyApplicationRateLimit(input: {
  category: RateLimitCategory
  subject: string
  burst?: RateLimit
  minute: RateLimit
}): Promise<ApplicationRateLimitDecision> {
  try {
    const key = `${input.category}:${input.subject}`
    if (input.burst && !(await input.burst.limit({ key })).success) return 'denied'
    if (!(await input.minute.limit({ key })).success) return 'denied'
    return 'allowed'
  } catch {
    console.error(JSON.stringify({
      event: 'application_rate_limit_error',
      category: input.category,
    }))
    return 'unavailable'
  }
}

export function applicationRateLimitResponse(decision: Exclude<ApplicationRateLimitDecision, 'allowed'>): Response {
  return Response.json({ error: decision === 'denied' ? 'rate_limited' : 'unavailable' }, {
    status: decision === 'denied' ? 429 : 503,
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  })
}
