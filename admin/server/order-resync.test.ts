import { describe, expect, it, vi } from 'vitest'
import { AliExpressClientError } from '../../src/aliexpress/client'
import { fetchOrderThroughMainWorker, parseOrderResyncBody, resyncKnownOrder } from './order-resync'

const observedAt = new Date('2026-09-29T10:00:00.000Z')
const env = {
  ADMIN_ACTIONS_DATABASE_URL: 'unused', ALIEXPRESS_APP_KEY: 'unused',
  ALIEXPRESS_APP_SECRET: 'unused', ALIEXPRESS_TRACKING_ID: 'bot',
  ALIEXPRESS_SHIP_TO_COUNTRY: 'DZ',
  MAIN_WORKER: { fetchAliExpressOrderById: vi.fn() },
}
const providerOrder = (overrides: Record<string, unknown> = {}) => ({
  sub_order_id: '123456789012', order_id: '987654321098', tracking_id: 'bot',
  ship_to_country: 'DZ', order_status: 'Payment Completed',
  paid_amount: '10.27', estimated_paid_commission: '1.25',
  ...overrides,
})
const response = (orders: Record<string, unknown>[] = [providerOrder()]) => ({
  httpStatus: 200,
  data: { aliexpress_affiliate_order_get_response: { resp_result: {
    resp_code: 200, result: { current_record_count: orders.length, orders: { order: orders } },
  } } },
})
const completed = {
  resultCode: 'NO_CHANGE' as const, replayed: false, claimBefore: 'pending', claimAfter: 'pending',
  changedOrderCount: 1, itemsCreated: 0, itemsSettled: 0, itemsCancelled: 0,
  itemsReversed: 0, settlementIssues: 0, warnings: [], changedFields: ['last_synced_at'],
}

function dependencies() {
  return {
    prepare: vi.fn().mockResolvedValue({ resultCode:'ready', attemptId:7, storedOutcome:null, cooldownUntil:null }),
    fetchOrder: vi.fn().mockResolvedValue(response()),
    complete: vi.fn().mockResolvedValue(completed),
    fail: vi.fn().mockResolvedValue({ resultCode:'PROVIDER_UNAVAILABLE', replayed:false }),
    getBusinessConfig: vi.fn().mockResolvedValue({
      customerCommissionShareBps:3000, customerCommissionSharePercent:'30',
      customerMinimumWithdrawalUsd:'5', customerCommissionShareVersionId:1, minimumWithdrawalVersionId:1,
    }),
    now: () => observedAt,
  }
}

const input = {
  orderId: '987654321098', actorSubject: 'verified-access-subject',
  actorEmail: 'finance@example.test', requestId: 'request-123',
  body: { idempotencyKey:'order-resync-key-00001', reason:'Customer reported stale order status', confirmResync:true as const },
}

describe('single-order resync service', () => {
  it('strictly parses the finance request body', () => {
    expect(parseOrderResyncBody(input.body)).toEqual(input.body)
    expect(parseOrderResyncBody({ ...input.body, confirmResync:false })).toBeNull()
    expect(parseOrderResyncBody({ ...input.body, amount:'10.27' })).toBeNull()
    expect(parseOrderResyncBody({ ...input.body, reason:'x' })).toBeNull()
  })

  it('fetches before invoking the guarded completion with exact normalized data', async () => {
    const deps = dependencies()
    const result = await resyncKnownOrder(input, env, deps)
    expect(result.resultCode).toBe('NO_CHANGE')
    expect(deps.fetchOrder).toHaveBeenCalledWith(env, input.orderId)
    expect(deps.complete).toHaveBeenCalledWith(expect.objectContaining({
      attemptId:7, observedAt, expectedTrackingId:'bot', expectedShipToCountry:'DZ',
      customerShareBps:3000, responseHash:expect.stringMatching(/^[0-9a-f]{64}$/),
      orders:[expect.objectContaining({ orderId:input.orderId, paidAmount:'10.27' })],
    }), env)
  })

  it('uses the Main Worker provider binding in the default production path', async () => {
    const mainWorker = vi.fn().mockResolvedValue(response().data)
    const defaultEnv = { ...env, MAIN_WORKER: { fetchAliExpressOrderById: mainWorker } }
    const result = await fetchOrderThroughMainWorker(defaultEnv, input.orderId)
    expect(result).toEqual({ data: response().data })
    expect(mainWorker).toHaveBeenCalledOnce()
    expect(mainWorker).toHaveBeenCalledWith(input.orderId)
  })

  it('normalizes multiple sub-orders deterministically', async () => {
    const deps = dependencies()
    deps.fetchOrder.mockResolvedValue(response([
      providerOrder({ sub_order_id:'223456789012' }),
      providerOrder({ sub_order_id:'123456789012' }),
    ]))
    await resyncKnownOrder(input, env, deps)
    const call = deps.complete.mock.calls[0][0]
    expect(call.orders.map((order: { subOrderId:string }) => order.subOrderId))
      .toEqual(['123456789012','223456789012'])
  })

  it('preserves a provider-verified non-DZ historical destination during resync', async () => {
    const deps = dependencies()
    deps.fetchOrder.mockResolvedValue(response([providerOrder({ ship_to_country:'FR' })]))
    await resyncKnownOrder(input, env, deps)
    expect(deps.complete).toHaveBeenCalledWith(expect.objectContaining({ expectedShipToCountry:'FR' }), env)
  })

  it.each([
    [new AliExpressClientError('timeout','timeout'), 'PROVIDER_UNAVAILABLE'],
    [new AliExpressClientError('rate_limited','limited',429), 'RATE_LIMITED'],
    [new AliExpressClientError('invalid_response','invalid',200), 'MALFORMED_PROVIDER_RESPONSE'],
  ] as const)('records provider failure %s without reconciliation', async (failure, outcome) => {
    const deps = dependencies()
    deps.fetchOrder.mockRejectedValue(failure)
    deps.fail.mockResolvedValue({ resultCode:outcome, replayed:false })
    const result = await resyncKnownOrder(input, env, deps)
    expect(result.resultCode).toBe(outcome)
    expect(deps.complete).not.toHaveBeenCalled()
    expect(deps.fail).toHaveBeenCalledWith(expect.objectContaining({ resultCode:outcome }), env)
  })

  it.each([
    [{ aliexpress_affiliate_order_get_response:{resp_result:{resp_code:405}} }, 'NOT_FOUND'],
    [{ aliexpress_affiliate_order_get_response:{resp_result:{resp_code:200,result:{orders:{order:[providerOrder({ paid_amount:'1e3' })]}}}} }, 'MALFORMED_PROVIDER_RESPONSE'],
    [{ aliexpress_affiliate_order_get_response:{resp_result:{resp_code:200,result:{orders:{order:[providerOrder({ order_id:'111111111111' })]}}}} }, 'IDENTITY_CONFLICT'],
    [{ aliexpress_affiliate_order_get_response:{resp_result:{resp_code:200,result:{orders:{order:[providerOrder(),providerOrder()]}}}} }, 'MALFORMED_PROVIDER_RESPONSE'],
  ] as const)('rejects unsafe provider response as %s', async (data, outcome) => {
    const deps = dependencies()
    deps.fetchOrder.mockResolvedValue({ httpStatus:200, data })
    deps.fail.mockResolvedValue({ resultCode:outcome, replayed:false })
    const result = await resyncKnownOrder(input, env, deps)
    expect(result.resultCode).toBe(outcome)
    expect(deps.complete).not.toHaveBeenCalled()
  })

  it('returns a stored replay without calling AliExpress', async () => {
    const deps = dependencies()
    deps.prepare.mockResolvedValue({ resultCode:'duplicate', attemptId:7, storedOutcome:'UPDATED', cooldownUntil:null })
    const result = await resyncKnownOrder(input, env, deps)
    expect(result).toMatchObject({ resultCode:'UPDATED', replayed:true })
    expect(deps.fetchOrder).not.toHaveBeenCalled()
  })

  it('enforces the pre-fetch per-order cooldown', async () => {
    const deps = dependencies()
    deps.prepare.mockResolvedValue({ resultCode:'cooldown', attemptId:8, storedOutcome:'COOLDOWN', cooldownUntil:'2026-09-29T10:01:00Z' })
    const result = await resyncKnownOrder(input, env, deps)
    expect(result.resultCode).toBe('COOLDOWN')
    expect(deps.fetchOrder).not.toHaveBeenCalled()
  })
})
