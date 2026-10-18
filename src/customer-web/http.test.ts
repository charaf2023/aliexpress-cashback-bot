import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerSessionResolution } from '../auth/http'
import type { UserUsdCashbackBalance } from '../cashback/balance'
import {
  getCustomerAccount,
  getCustomerCashback,
  getCustomerDashboard,
  getCustomerDeals,
  getCustomerHomePromotions,
  getCustomerNotifications,
  getCustomerOrders,
  getCustomerWithdrawals,
  type CustomerWebHttpDependencies,
  type CustomerWebHttpEnv,
} from './http'
import type { CustomerWebServiceDependencies } from './service'

const origin = 'https://cashly.example'
const allow = { limit: vi.fn(async () => ({ success: true })) }
const env = {
  DATABASE_URL: 'unused',
  CASHLY_WEB_ORIGIN: origin,
  TELEGRAM_OIDC_CLIENT_ID: '123456789',
  TELEGRAM_OIDC_CLIENT_SECRET: 'unused-secret',
  TELEGRAM_OIDC_CALLBACK_URL: `${origin}/auth/telegram/callback`,
  CUSTOMER_READ_BURST_LIMITER: allow, CUSTOMER_READ_MINUTE_LIMITER: allow,
  SHOP_BURST_LIMITER: allow, SHOP_MINUTE_LIMITER: allow,
  ORDER_CLAIM_BURST_LIMITER: allow, ORDER_CLAIM_MINUTE_LIMITER: allow,
  SUPPORT_CREATE_BURST_LIMITER: allow, SUPPORT_CREATE_MINUTE_LIMITER: allow,
  SUPPORT_REPLY_BURST_LIMITER: allow, SUPPORT_REPLY_MINUTE_LIMITER: allow,
  ACCOUNT_MUTATION_BURST_LIMITER: allow, ACCOUNT_MUTATION_MINUTE_LIMITER: allow,
  FINANCIAL_MUTATION_BURST_LIMITER: allow, FINANCIAL_MUTATION_MINUTE_LIMITER: allow,
  LOGOUT_MINUTE_LIMITER: allow,
  IDENTITY_DECISION_BURST_LIMITER: allow, IDENTITY_DECISION_MINUTE_LIMITER: allow,
} as CustomerWebHttpEnv

const balance: UserUsdCashbackBalance = {
  pendingUsd: '1.00', waitingForFundingUsd: '2.00', availableUsd: '3.00',
  reservedForWithdrawalUsd: '4.00', paidUsd: '5.00', minimumWithdrawalUsd: '5.00',
  canRequestWithdrawal: false, remainingToMinimumUsd: '2.00', excludedNonUsdItemCount: 0,
}

describe('authenticated customer web HTTP reads', () => {
  let observedUserIds: number[]
  let deps: CustomerWebHttpDependencies

  beforeEach(() => {
    env.CUSTOMER_READ_BURST_LIMITER = allow as RateLimit
    env.CUSTOMER_READ_MINUTE_LIMITER = allow as RateLimit
    observedUserIds = []
    const services: CustomerWebServiceDependencies = {
      getDestination: async (userId) => { observedUserIds.push(userId); return { code: 'DZ', confirmed: true, confirmedAt: new Date(0), providerSupported: true } },
      getBalance: async (userId) => { observedUserIds.push(userId); return balance },
      getCounts: async (userId) => { observedUserIds.push(userId); return { trackedOrderCount: 1, withdrawalCount: 0 } },
      getEstimatedEarnings: async (userId) => { observedUserIds.push(userId); return '0.075' },
      getOrders: async (userId, page, _locale, _env, limit) => {
        observedUserIds.push(userId)
        return { page, totalPages: 1, total: 0, items: [], limit } as never
      },
      getWithdrawals: async (userId) => { observedUserIds.push(userId); return [] },
      getNotifications: async (userId, _locale, page) => { observedUserIds.push(userId); return { items: [], page, totalPages: 1, total: 0 } },
    }
    deps = {
      resolveSession: async () => ({ ok: true, session: { userId: 71, locale: 'fr', destinationCountryCode: 'DZ', destinationCountryConfirmed: true } }),
      services,
    }
  })

  it('keeps Home promotions authenticated, query-free, and private', async () => {
    const request = new Request(`${origin}/api/customer/home-promotions`, { headers: { cookie: 'cashly_promo_preview=forged' } })
    deps.homePromotions = async () => ({ generatedAt: '2026-10-15T00:00:00.000Z', campaign: null })
    const allowed = await getCustomerHomePromotions(request, env, deps)
    expect(allowed.status).toBe(200)
    expect(allowed.headers.get('cache-control')).toBe('private, no-store')
    await expect(allowed.json()).resolves.toEqual({ generatedAt: '2026-10-15T00:00:00.000Z', campaign: null })
    expect((await getCustomerHomePromotions(new Request(`${origin}/api/customer/home-promotions?userId=1`), env, deps)).status).toBe(400)
    expect((await getCustomerHomePromotions(new Request(`${origin}/api/customer/home-promotions?cashly_preview=promotions`), env, deps)).status).toBe(400)
    deps.resolveSession = async () => ({ ok: false, error: 'unauthenticated' })
    expect((await getCustomerHomePromotions(request, env, deps)).status).toBe(401)
  })

  it('serves only shared promotion catalog data through the authenticated Deals read', async () => {
    deps.dealsCatalog = async () => ({ generatedAt: '2026-10-15T00:00:00.000Z', cacheState: 'CACHE_HIT', campaign: null })
    const result = await getCustomerDeals(new Request(`${origin}/api/customer/deals`), env, deps)
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('private, no-store')
    expect(result.headers.get('x-cashly-promotion-cache')).toBe('CACHE_HIT')
    await expect(result.json()).resolves.toMatchObject({ campaign: null, cacheState: 'CACHE_HIT' })
    expect((await getCustomerDeals(new Request(`${origin}/api/customer/deals?userId=71`), env, deps)).status).toBe(400)
  })

  it('fails closed for missing, expired or revoked sessions', async () => {
    for (const resolution of [
      { ok: false, error: 'unauthenticated' },
      { ok: false, error: 'authentication_unavailable' },
    ] satisfies CustomerSessionResolution[]) {
      deps.resolveSession = async () => resolution
      const response = await getCustomerDashboard(new Request(`${origin}/api/customer/dashboard`), env, deps)
      expect(response.status).toBe(resolution.error === 'unauthenticated' ? 401 : 503)
    }
    expect(observedUserIds).toEqual([])
  })

  it('rate-limits only after session resolution and before customer reads', async () => {
    env.CUSTOMER_READ_BURST_LIMITER = { limit: async () => ({ success: false }) } as RateLimit
    const response = await getCustomerDashboard(new Request(`${origin}/api/customer/dashboard`), env, deps)
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'rate_limited' })
    expect(observedUserIds).toEqual([])
  })

  it('derives customer authority only from the session', async () => {
    const response = await getCustomerDashboard(new Request(`${origin}/api/customer/dashboard`), env, deps)
    expect(response.status).toBe(200)
    expect(observedUserIds).toEqual([71, 71, 71, 71])
    expect(await response.json()).toMatchObject({ locale: 'fr', counts: { trackedOrderCount: 1 }, estimatedEarningsUsd: '0.075' })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('rejects client-supplied customer authority and abusive pagination', async () => {
    const forbidden = await getCustomerOrders(
      new Request(`${origin}/api/customer/orders?user_id=999`), env, deps,
    )
    expect(forbidden.status).toBe(400)
    const invalidPage = await getCustomerOrders(
      new Request(`${origin}/api/customer/orders?page=0&limit=100`), env, deps,
    )
    expect(invalidPage.status).toBe(400)
    expect(observedUserIds).toEqual([])
  })

  it('bounds pagination and returns no customer identifiers', async () => {
    const response = await getCustomerOrders(
      new Request(`${origin}/api/customer/orders?page=2&limit=10`), env, deps,
    )
    expect(response.status).toBe(200)
    expect(observedUserIds).toEqual([71])
    const serialized = JSON.stringify(await response.json())
    expect(serialized).not.toContain('userId')
    expect(serialized).not.toContain('telegram')
  })

  it('uses only the canonical session user for the notification inbox', async () => {
    const response = await getCustomerNotifications(new Request(`${origin}/api/customer/notifications?page=1&limit=10`), env, deps)
    expect(response.status).toBe(200)
    expect(observedUserIds).toEqual([71])
    expect(JSON.stringify(await response.json())).not.toMatch(/telegram|attempt|dedupe|lastError|userId/i)
  })

  it('serves every C1 read endpoint without creating a mutation surface', async () => {
    const handlers = [getCustomerCashback, getCustomerWithdrawals, getCustomerAccount]
    for (const [index, handler] of handlers.entries()) {
      const paths = ['cashback', 'withdrawals', 'account']
      const response = await handler(new Request(`${origin}/api/customer/${paths[index]}`), env, deps)
      expect(response.status).toBe(200)
    }
    expect(observedUserIds).toEqual([71, 71, 71, 71, 71])
  })

  it('does not leak raw failures or exception text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    deps.services!.getBalance = async () => { throw new Error('sensitive-database-detail') }
    const response = await getCustomerCashback(new Request(`${origin}/api/customer/cashback`), env, deps)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive-database-detail')
    log.mockRestore()
  })
})
