import {
  resolveCustomerSession,
  type CustomerSessionResolution,
} from '../auth/http'
import type { CustomerAuthEnv } from '../auth/config'
import { readCustomerDealsCatalog, readCustomerHomePromotion } from '../promotions/read-service'
import {
  applicationRateLimitResponse,
  applyApplicationRateLimit,
  type PhaseARateLimitEnv,
} from '../abuse/rate-limit'
import {
  getCustomerWebAccount,
  getCustomerWebCashback,
  getCustomerWebDashboard,
  getCustomerWebNotifications,
  getCustomerWebOrders,
  getCustomerWebWithdrawals,
  type CustomerWebEnv,
  type CustomerWebServiceDependencies,
} from './service'

export type CustomerWebHttpEnv = CustomerAuthEnv & CustomerWebEnv & PhaseARateLimitEnv & { PROMO_MEDIA?: R2Bucket }

export interface CustomerWebHttpDependencies {
  resolveSession(request: Request, env: CustomerWebHttpEnv): Promise<CustomerSessionResolution>
  services?: CustomerWebServiceDependencies
  homePromotions?: typeof readCustomerHomePromotion
  dealsCatalog?: typeof readCustomerDealsCatalog
}

const defaultDependencies: CustomerWebHttpDependencies = {
  resolveSession: resolveCustomerSession,
}

type EndpointName = 'dashboard' | 'orders' | 'cashback' | 'withdrawals' | 'account' | 'notifications' | 'home-promotions' | 'deals'

function response(body: object, status: number): Response {
  return Response.json(body, {
    status,
    headers: {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  })
}

function sharedPromotionResponse(body: object & { cacheState?: string }): Response {
  const result = response(body, 200)
  if (body.cacheState) result.headers.set('x-cashly-promotion-cache', body.cacheState)
  return result
}

function sessionError(resolution: Exclude<CustomerSessionResolution, { ok: true }>): Response {
  if (resolution.error === 'invalid_origin') return response({ error: resolution.error }, 403)
  if (resolution.error === 'unauthenticated') return response({ error: resolution.error }, 401)
  return response({ error: 'authentication_unavailable' }, 503)
}

function strictPositiveInteger(value: string | null, fallback: number, maximum: number): number | null {
  if (value === null) return fallback
  if (!/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null
}

function pagination(request: Request): { page: number; limit: number } | null {
  const url = new URL(request.url)
  if ([...url.searchParams.keys()].some((key) => key !== 'page' && key !== 'limit')) return null
  const page = strictPositiveInteger(url.searchParams.get('page'), 1, 1000)
  const limit = strictPositiveInteger(url.searchParams.get('limit'), 5, 10)
  return page && limit ? { page, limit } : null
}

function hasUnexpectedQuery(request: Request): boolean {
  return new URL(request.url).searchParams.size > 0
}

async function handleCustomerRead(
  endpoint: EndpointName,
  request: Request,
  env: CustomerWebHttpEnv,
  overrides: CustomerWebHttpDependencies = defaultDependencies,
): Promise<Response> {
  const resolution = await overrides.resolveSession(request, env)
  if (!resolution.ok) return sessionError(resolution)

  const { userId, locale } = resolution.session
  const limited = await applyApplicationRateLimit({
    category: 'customer_read',
    subject: String(userId),
    burst: env.CUSTOMER_READ_BURST_LIMITER,
    minute: env.CUSTOMER_READ_MINUTE_LIMITER,
  })
  if (limited !== 'allowed') return applicationRateLimitResponse(limited)
  try {
    if (endpoint === 'orders' || endpoint === 'notifications') {
      const requested = pagination(request)
      if (!requested) return response({ error: 'invalid_request' }, 400)
      if (endpoint === 'notifications') {
        const service = overrides.services?.getNotifications ?? getCustomerWebNotifications
        return response(await service(userId, locale, requested.page, env, requested.limit), 200)
      }
      return response(await getCustomerWebOrders(
        userId,
        locale,
        requested.page,
        requested.limit,
        env,
        overrides.services,
      ), 200)
    }
    if (hasUnexpectedQuery(request)) return response({ error: 'invalid_request' }, 400)
    if (endpoint === 'home-promotions') {
      return sharedPromotionResponse(await (overrides.homePromotions ?? readCustomerHomePromotion)(env, new Date(), { requestUrl: request.url }))
    }
    if (endpoint === 'deals') {
      return sharedPromotionResponse(await (overrides.dealsCatalog ?? readCustomerDealsCatalog)(env, new Date(), { requestUrl: request.url }))
    }
    if (endpoint === 'dashboard') {
      return response(await getCustomerWebDashboard(userId, locale, env, overrides.services), 200)
    }
    if (endpoint === 'cashback') {
      return response(await getCustomerWebCashback(userId, locale, env, overrides.services), 200)
    }
    if (endpoint === 'withdrawals') {
      return response(await getCustomerWebWithdrawals(userId, locale, env, overrides.services), 200)
    }
    return response(await getCustomerWebAccount(userId, locale, env, overrides.services), 200)
  } catch {
    console.error('Customer web read failed.', {
      endpoint,
      error_category: 'customer_read_unavailable',
    })
    return response({ error: 'unavailable' }, 503)
  }
}

export function getCustomerDashboard(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('dashboard', request, env, dependencies)
}

export function getCustomerHomePromotions(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('home-promotions', request, env, dependencies)
}

export function getCustomerDeals(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('deals', request, env, dependencies)
}

export function getCustomerOrders(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('orders', request, env, dependencies)
}

export function getCustomerCashback(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('cashback', request, env, dependencies)
}

export function getCustomerWithdrawals(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('withdrawals', request, env, dependencies)
}

export function getCustomerAccount(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('account', request, env, dependencies)
}

export function getCustomerNotifications(
  request: Request,
  env: CustomerWebHttpEnv,
  dependencies?: CustomerWebHttpDependencies,
): Promise<Response> {
  return handleCustomerRead('notifications', request, env, dependencies)
}
