import { describe, expect, it, vi } from 'vitest'
import { AliExpressClientError, callAliExpress } from './client'
import {
  AliExpressResilienceEngine,
  aliExpressProviderMethods,
  isAliExpressApiCallLimit,
  type AliExpressControllerRequest,
} from './resilience'

const detail = (productId = '1005001234567890') => ({
  httpStatus: 200,
  data: {
    aliexpress_affiliate_productdetail_get_response: {
      resp_result: {
        resp_code: 200,
        result: {
          current_record_count: 1,
          products: { product: [{ product_id: productId }] },
        },
      },
    },
  },
})

const emptyDetail = () => ({
  httpStatus: 200,
  data: {
    aliexpress_affiliate_productdetail_get_response: {
      resp_result: {
        resp_code: 200,
        result: { current_record_count: 0, products: {} },
      },
    },
  },
})

const limited = () => ({
  httpStatus: 200,
  data: {
    error_response: {
      code: 'ApiCallLimit',
      msg: 'Api access frequency exceeds the limit. this ban will last 1 seconds',
    },
  },
})

const request = (
  productId: string,
  country = 'DZ',
  priority: AliExpressControllerRequest['priority'] = 'high',
): AliExpressControllerRequest => ({
  method: aliExpressProviderMethods.productDetail,
  businessParameters: {
    product_ids: productId,
    country,
    target_currency: 'USD',
    target_language: 'EN',
    tracking_id: 'bot',
  },
  priority,
})

const linkRequest = (productId: string, country: string, sourceType: string | null): AliExpressControllerRequest => ({
  method: aliExpressProviderMethods.linkGenerate,
  businessParameters: {
    promotion_link_type: 0,
    source_values: `https://www.aliexpress.com/item/${productId}.html${sourceType ? `?sourceType=${sourceType}` : ''}`,
    ship_to_country: country,
    tracking_id: 'bot',
  },
  priority: 'high',
})

const noWaitPolicy = {
  [aliExpressProviderMethods.productDetail]: { minimumSpacingMs: 0 },
  [aliExpressProviderMethods.productQuery]: { minimumSpacingMs: 0 },
  [aliExpressProviderMethods.linkGenerate]: { minimumSpacingMs: 0 },
  [aliExpressProviderMethods.orderList]: { minimumSpacingMs: 0 },
}

describe('AliExpress shared resilience engine', () => {
  it('permits Featured Promotion info and products methods through the shared provider controller', async () => {
    const invoke = vi.fn(async (method: string) => ({ httpStatus: 200, data: { method } }))
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: {
      [aliExpressProviderMethods.featuredPromoInfo]: { minimumSpacingMs: 0 },
      [aliExpressProviderMethods.featuredPromoProducts]: { minimumSpacingMs: 0 },
    } })
    for (const method of [aliExpressProviderMethods.featuredPromoInfo, aliExpressProviderMethods.featuredPromoProducts]) {
      const response = await engine.call({ method, businessParameters: { tracking_id: 'bot' } })
      expect(response).toMatchObject({ ok: true, result: { httpStatus: 200, data: { method } } })
    }
    expect(invoke.mock.calls.map(([method]) => method)).toEqual([
      'aliexpress.affiliate.featuredpromo.get',
      'aliexpress.affiliate.featuredpromo.products.get',
    ])
  })

  it('recognizes ApiCallLimit and retries after a shared cooldown plus jitter', async () => {
    let now = 1_000
    const sleeps: number[] = []
    const persisted: number[] = []
    const invoke = vi.fn()
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(detail())
    const engine = new AliExpressResilienceEngine({
      invoke,
      now: () => now,
      sleep: async (milliseconds) => { sleeps.push(milliseconds); now += milliseconds },
      random: () => 0,
      writeSharedCooldown: async (until) => { persisted.push(until) },
      policyOverrides: noWaitPolicy,
    })

    const result = await engine.call(request('1005001234567890'))
    expect(result).toMatchObject({ ok: true, meta: { attempts: 2 } })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(sleeps).toEqual([1_100])
    expect(persisted).toEqual([2_100])
    expect(engine.snapshotMetrics()).toMatchObject({ rateLimits: 1, retrySuccesses: 1 })
  })

  it('bounds repeated throttling to three attempts and never negative-caches it', async () => {
    let now = 0
    const invoke = vi.fn().mockResolvedValue(limited())
    const engine = new AliExpressResilienceEngine({
      invoke,
      now: () => now,
      sleep: async (milliseconds) => { now += milliseconds },
      random: () => 0,
      writeSharedCooldown: async () => undefined,
      policyOverrides: noWaitPolicy,
    })
    await expect(engine.call(request('1005000000000001'))).resolves.toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' },
      meta: { attempts: 3 },
    })
    await engine.call(request('1005000000000001'))
    expect(invoke).toHaveBeenCalledTimes(6)
  })

  it('bounds a provider outage and recovers shared cooldown state after restart', async () => {
    let now = 10_000
    const sleeps: number[] = []
    const unavailable = vi.fn().mockRejectedValue(
      new AliExpressClientError('network_error', 'normalized provider failure'),
    )
    const outage = new AliExpressResilienceEngine({
      invoke: unavailable,
      now: () => now,
      sleep: async (milliseconds) => { sleeps.push(milliseconds); now += milliseconds },
      random: () => 0,
      policyOverrides: noWaitPolicy,
    })
    await expect(outage.call(request('1005000000000011'))).resolves.toMatchObject({
      ok: false,
      error: { kind: 'network_error' },
      meta: { attempts: 3 },
    })
    expect(unavailable).toHaveBeenCalledTimes(3)

    const recoveredInvoke = vi.fn().mockResolvedValue(detail())
    const recovered = new AliExpressResilienceEngine({
      invoke: recoveredInvoke,
      now: () => now,
      sleep: async (milliseconds) => { sleeps.push(milliseconds); now += milliseconds },
      readSharedCooldown: async () => now + 750,
      policyOverrides: noWaitPolicy,
    })
    await recovered.initialize()
    await recovered.call(request('1005000000000012'))
    expect(sleeps.at(-1)).toBe(750)
    expect(recoveredInvoke).toHaveBeenCalledOnce()
  })

  it('collapses 100 same-product/country requests to one provider detail call', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const invoke = vi.fn(async () => { await gate; return detail() })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const pending = Array.from({ length: 100 }, () => engine.call(request('1005000000000002', 'DZ')))
    release()
    const results = await Promise.all(pending)
    expect(results.every((result) => result.ok)).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(engine.snapshotMetrics()).toMatchObject({
      requests: 100,
      singleFlightJoins: 99,
      providerCallsAvoided: 99,
      maxObservedConcurrency: 1,
    })
  })

  it('collapses 100 complete identical shopping actions from 400 calls to four', async () => {
    const invoke = vi.fn(async (method: string, parameters: Record<string, string | number | boolean>) => {
      await Promise.resolve()
      return method === aliExpressProviderMethods.productDetail
        ? detail(String(parameters.product_ids))
        : { httpStatus: 200, data: { promotion_link: `https://s.click.aliexpress.com/e/${parameters.source_values}` } }
    })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const shop = async () => {
      await engine.call(request('1005000000000010', 'DZ'))
      return Promise.all([null, '561', '620'].map((sourceType) =>
        engine.call(linkRequest('1005000000000010', 'DZ', sourceType))))
    }
    const results = await Promise.all(Array.from({ length: 100 }, shop))
    expect(results.flat().every((result) => result.ok)).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(4)
    expect(engine.snapshotMetrics()).toMatchObject({
      requests: 400,
      providerCalls: 4,
      providerCallsAvoided: 396,
    })
  })

  it('keeps a 100-different-product burst bounded by the method concurrency policy', async () => {
    let active = 0
    let maximum = 0
    const invoke = vi.fn(async (_method: string, parameters: Record<string, string | number | boolean>) => {
      active += 1
      maximum = Math.max(maximum, active)
      await Promise.resolve()
      active -= 1
      return detail(String(parameters.product_ids))
    })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const results = await Promise.all(Array.from({ length: 100 }, (_, index) =>
      engine.call(request(`10050000000${String(index).padStart(3, '0')}`))))
    expect(results.every((result) => result.ok)).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(100)
    expect(maximum).toBe(1)
    expect(engine.snapshotMetrics()).toMatchObject({ maxObservedConcurrency: 1 })
  })

  it('smooths 100 complete different-product shopping actions without an unbounded queue', async () => {
    let active = 0
    let maximum = 0
    const invoke = vi.fn(async (method: string, parameters: Record<string, string | number | boolean>) => {
      active += 1
      maximum = Math.max(maximum, active)
      await Promise.resolve()
      active -= 1
      return method === aliExpressProviderMethods.productDetail
        ? detail(String(parameters.product_ids))
        : { httpStatus: 200, data: { promotion_link: 'https://s.click.aliexpress.com/e/test' } }
    })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const shop = async (index: number) => {
      const productId = `10050000002${String(index).padStart(3, '0')}`
      await engine.call(request(productId, 'FR'))
      return Promise.all([null, '561', '620'].map((sourceType) =>
        engine.call(linkRequest(productId, 'FR', sourceType))))
    }
    const results = await Promise.all(Array.from({ length: 100 }, (_, index) => shop(index)))
    expect(results.flat().every((result) => result.ok)).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(400)
    expect(maximum).toBeLessThanOrEqual(3)
    expect(engine.snapshotMetrics()).toMatchObject({ providerCalls: 400, rejectedOverload: 0 })
  })

  it('short-caches safe positive and negative product responses and expires them', async () => {
    let now = 0
    const invoke = vi.fn()
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(emptyDetail())
    const engine = new AliExpressResilienceEngine({
      invoke,
      now: () => now,
      policyOverrides: noWaitPolicy,
    })
    const positive = request('1005000000000003')
    await engine.call(positive)
    expect(await engine.call(positive)).toMatchObject({ ok: true, meta: { cache: 'hit' } })
    now = 60_001
    await engine.call(positive)

    const negative = request('1005000000000004')
    await engine.call(negative)
    expect(await engine.call(negative)).toMatchObject({ ok: true, meta: { cache: 'hit' } })
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('does not cache malformed provider responses', async () => {
    const invoke = vi.fn().mockResolvedValue({ httpStatus: 200, data: { malformed: true } })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const input = request('1005000000000005')
    await engine.call(input)
    await engine.call(input)
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('short-caches product.query with all provider-relevant inputs in its key', async () => {
    const invoke = vi.fn().mockResolvedValue({
      httpStatus: 200,
      data: {
        aliexpress_affiliate_product_query_response: {
          resp_result: { resp_code: 200, result: { current_record_count: 1, products: { product: [] } } },
        },
      },
    })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const query: AliExpressControllerRequest = {
      method: aliExpressProviderMethods.productQuery,
      businessParameters: { keywords: 'phone case', country: 'DZ', page_no: 1 },
      priority: 'high',
    }
    await engine.call(query)
    expect(await engine.call(query)).toMatchObject({ ok: true, meta: { cache: 'hit' } })
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('isolates product cache and single-flight across representative countries', async () => {
    const invoke = vi.fn().mockResolvedValue(detail())
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    for (const country of ['DZ', 'FR', 'SA', 'AE', 'GB']) {
      await engine.call(request('1005000000000006', country))
      await engine.call(request('1005000000000006', country))
    }
    expect(invoke).toHaveBeenCalledTimes(5)
  })

  it('never shares final-link attribution across different tracking inputs', async () => {
    const invoke = vi.fn(async (_method: string, parameters: Record<string, string | number | boolean>) => ({
      httpStatus: 200,
      data: { tracking_context: String(parameters.tracking_id) },
    }))
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const base = {
      method: aliExpressProviderMethods.linkGenerate,
      priority: 'high' as const,
      businessParameters: {
        promotion_link_type: 0,
        source_values: 'https://www.aliexpress.com/item/1005000000000007.html',
        ship_to_country: 'DZ',
      },
    }
    const [customerA, customerB] = await Promise.all([
      engine.call({ ...base, businessParameters: { ...base.businessParameters, tracking_id: 'customer-a' } }),
      engine.call({ ...base, businessParameters: { ...base.businessParameters, tracking_id: 'customer-b' } }),
    ])
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(customerA).toMatchObject({ ok: true, result: { data: { tracking_context: 'customer-a' } } })
    expect(customerB).toMatchObject({ ok: true, result: { data: { tracking_context: 'customer-b' } } })
  })

  it('services queued customer work before queued background work', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const order: string[] = []
    let first = true
    const invoke = vi.fn(async (method: string) => {
      order.push(method)
      if (first) { first = false; await gate }
      return method === aliExpressProviderMethods.productDetail ? detail() : { httpStatus: 200, data: {} }
    })
    const engine = new AliExpressResilienceEngine({ invoke, policyOverrides: noWaitPolicy })
    const background = {
      method: aliExpressProviderMethods.orderList,
      businessParameters: { start_time: '2026-01-01', end_time: '2026-01-02', status: 'Payment Completed' },
      priority: 'normal' as const,
    }
    const firstBackground = engine.call(background)
    await Promise.resolve()
    const secondBackground = engine.call({ ...background, businessParameters: { ...background.businessParameters, page_no: 2 } })
    const customer = engine.call(request('1005000000000008'))
    release()
    await Promise.all([firstBackground, secondBackground, customer])
    expect(order[1]).toBe(aliExpressProviderMethods.productDetail)
  })

  it('rejects new work safely when the bounded queue is full', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const invoke = vi.fn(async () => { await gate; return detail() })
    const engine = new AliExpressResilienceEngine({
      invoke,
      maxQueueSize: 1,
      policyOverrides: noWaitPolicy,
    })

    const active = engine.call(request('1005000000000020'))
    await Promise.resolve()
    const queued = engine.call(request('1005000000000021'))
    await expect(engine.call(request('1005000000000022'))).resolves.toMatchObject({
      ok: false,
      error: { kind: 'coordinator_unavailable' },
      meta: { attempts: 0 },
    })
    release()
    await expect(Promise.all([active, queued])).resolves.toHaveLength(2)
    expect(engine.snapshotMetrics()).toMatchObject({ rejectedOverload: 1 })
  })

  it('expires queued customer work instead of retaining an unbounded wait', async () => {
    let now = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let invocation = 0
    const invoke = vi.fn(async () => {
      invocation += 1
      if (invocation === 1) await gate
      return detail()
    })
    const engine = new AliExpressResilienceEngine({
      invoke,
      now: () => now,
      policyOverrides: noWaitPolicy,
    })

    const active = engine.call(request('1005000000000023'))
    await Promise.resolve()
    const expired = engine.call(request('1005000000000024'))
    now = 15_001
    release()
    await active
    await expect(expired).resolves.toMatchObject({
      ok: false,
      error: { kind: 'coordinator_unavailable' },
      meta: { attempts: 0 },
    })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(engine.snapshotMetrics()).toMatchObject({ rejectedOverload: 1 })
  })

  it('spreads concurrent rate-limit retries instead of retrying as one stampede', async () => {
    let now = 0
    const attempts = new Map<string, number>()
    const retryTimes: number[] = []
    const invoke = vi.fn(async (_method: string, parameters: Record<string, string | number | boolean>) => {
      const id = String(parameters.product_ids)
      const count = (attempts.get(id) ?? 0) + 1
      attempts.set(id, count)
      if (count === 1) return limited()
      retryTimes.push(now)
      return detail(id)
    })
    const engine = new AliExpressResilienceEngine({
      invoke,
      now: () => now,
      sleep: async (milliseconds) => { now += milliseconds },
      random: () => 0.5,
      writeSharedCooldown: async () => undefined,
      policyOverrides: noWaitPolicy,
    })
    const results = await Promise.all(Array.from({ length: 10 }, (_, index) =>
      engine.call(request(`10050000001${String(index).padStart(3, '0')}`))))
    expect(results.every((result) => result.ok)).toBe(true)
    expect(new Set(retryTimes).size).toBe(10)
    expect(engine.snapshotMetrics()).toMatchObject({ rateLimits: 10, retrySuccesses: 10 })
  })

  it('fails closed when the shared coordinator binding is absent', async () => {
    await expect(callAliExpress(
      aliExpressProviderMethods.productDetail,
      { product_ids: '1005000000000009', country: 'DZ' },
      { ALIEXPRESS_APP_KEY: 'test', ALIEXPRESS_APP_SECRET: 'test' },
    )).rejects.toMatchObject({ kind: 'coordinator_unavailable' } satisfies Partial<AliExpressClientError>)
  })

  it('recognizes the observed AliExpress throttle wording without exposing payloads', () => {
    expect(isAliExpressApiCallLimit(limited().data)).toBe(true)
    expect(isAliExpressApiCallLimit(detail().data)).toBe(false)
  })
})
