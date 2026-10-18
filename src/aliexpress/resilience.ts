import {
  AliExpressClientError,
  type AliExpressApiResult,
  type AliExpressBusinessParameters,
  type AliExpressErrorKind,
} from './client'

export type AliExpressPriority = 'high' | 'normal' | 'low'

export interface AliExpressControllerRequest {
  method: string
  businessParameters: AliExpressBusinessParameters
  priority?: AliExpressPriority
}

export interface AliExpressControllerMeta {
  attempts: number
  cache: 'hit' | 'miss' | 'none'
  singleFlightJoined: boolean
  queueDelayMs: number
}

export type AliExpressControllerResponse =
  | { ok: true; result: AliExpressApiResult; meta: AliExpressControllerMeta }
  | {
      ok: false
      error: { kind: AliExpressErrorKind | 'coordinator_unavailable'; httpStatus: number | null }
      meta: AliExpressControllerMeta
    }

export interface AliExpressResilienceMetrics {
  requests: number
  providerCalls: number
  successes: number
  rateLimits: number
  retrySuccesses: number
  exhaustedRetries: number
  cacheHits: number
  cacheMisses: number
  singleFlightJoins: number
  providerCallsAvoided: number
  rejectedOverload: number
  maxObservedConcurrency: number
  queueDelayTotalMs: number
  byMethod: Record<string, {
    providerCalls: number
    successes: number
    rateLimits: number
    exhaustedRetries: number
  }>
}

interface MethodPolicy {
  maxConcurrency: number
  minimumSpacingMs: number
  positiveCacheTtlMs: number
  negativeCacheTtlMs: number
  singleFlight: boolean
}

export interface AliExpressResilienceOptions {
  invoke: (
    method: string,
    businessParameters: AliExpressBusinessParameters,
  ) => Promise<AliExpressApiResult>
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
  random?: () => number
  readSharedCooldown?: () => Promise<number>
  writeSharedCooldown?: (until: number) => Promise<void>
  log?: (event: Record<string, string | number | boolean>) => void
  policyOverrides?: Partial<Record<string, Partial<MethodPolicy>>>
  maxQueueSize?: number
  maxCacheEntries?: number
}

interface QueueTask {
  request: Required<Pick<AliExpressControllerRequest, 'method' | 'businessParameters' | 'priority'>>
  key: string
  enqueuedAt: number
  deadlineAt: number
  resolve: (response: AliExpressControllerResponse) => void
}

interface CacheEntry {
  expiresAt: number
  result: AliExpressApiResult
}

const PRODUCT_QUERY_METHOD = 'aliexpress.affiliate.product.query'
const PRODUCT_DETAIL_METHOD = 'aliexpress.affiliate.productdetail.get'
const LINK_GENERATE_METHOD = 'aliexpress.affiliate.link.generate'
const ORDER_LIST_METHOD = 'aliexpress.affiliate.order.list'
const ORDER_GET_METHOD = 'aliexpress.affiliate.order.get'
const CATEGORY_GET_METHOD = 'aliexpress.affiliate.category.get'
const FEATURED_PROMO_INFO_METHOD = 'aliexpress.affiliate.featuredpromo.get'
const FEATURED_PROMO_PRODUCTS_METHOD = 'aliexpress.affiliate.featuredpromo.products.get'

const SUPPORTED_METHODS = new Set([
  PRODUCT_QUERY_METHOD,
  PRODUCT_DETAIL_METHOD,
  LINK_GENERATE_METHOD,
  ORDER_LIST_METHOD,
  ORDER_GET_METHOD,
  CATEGORY_GET_METHOD,
  FEATURED_PROMO_INFO_METHOD,
  FEATURED_PROMO_PRODUCTS_METHOD,
])

const DEFAULT_POLICIES: Record<string, MethodPolicy> = {
  [PRODUCT_DETAIL_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 350,
    positiveCacheTtlMs: 60_000,
    negativeCacheTtlMs: 15_000,
    singleFlight: true,
  },
  [PRODUCT_QUERY_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 250,
    positiveCacheTtlMs: 30_000,
    negativeCacheTtlMs: 10_000,
    singleFlight: true,
  },
  [LINK_GENERATE_METHOD]: {
    maxConcurrency: 2,
    minimumSpacingMs: 150,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
  [ORDER_LIST_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 200,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
  [ORDER_GET_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 200,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
  [CATEGORY_GET_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 250,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
  [FEATURED_PROMO_INFO_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 350,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
  [FEATURED_PROMO_PRODUCTS_METHOD]: {
    maxConcurrency: 1,
    minimumSpacingMs: 350,
    positiveCacheTtlMs: 0,
    negativeCacheTtlMs: 0,
    singleFlight: true,
  },
}

const MAX_ATTEMPTS = 3
const MAX_TOTAL_CONCURRENCY = 4
const DEFAULT_MAX_QUEUE_SIZE = 512
const DEFAULT_MAX_CACHE_ENTRIES = 256
const MAX_CACHE_VALUE_BYTES = 64 * 1024
const MAX_PARAMETER_COUNT = 64
const MAX_PARAMETER_VALUE_LENGTH = 8_192
const QUEUE_DEADLINE_MS: Record<AliExpressPriority, number> = {
  high: 15_000,
  normal: 30_000,
  low: 45_000,
}

function emptyMetrics(): AliExpressResilienceMetrics {
  return {
    requests: 0,
    providerCalls: 0,
    successes: 0,
    rateLimits: 0,
    retrySuccesses: 0,
    exhaustedRetries: 0,
    cacheHits: 0,
    cacheMisses: 0,
    singleFlightJoins: 0,
    providerCallsAvoided: 0,
    rejectedOverload: 0,
    maxObservedConcurrency: 0,
    queueDelayTotalMs: 0,
    byMethod: {},
  }
}

function stableRequestKey(request: AliExpressControllerRequest): string {
  const values = Object.entries(request.businessParameters)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => [name, String(value)])
  return `${request.method}:${JSON.stringify(values)}`
}

function validRequest(request: AliExpressControllerRequest): boolean {
  if (!SUPPORTED_METHODS.has(request.method)) return false
  const entries = Object.entries(request.businessParameters)
  if (entries.length > MAX_PARAMETER_COUNT) return false
  return entries.every(([name, value]) =>
    /^[a-z][a-z0-9_]{0,63}$/i.test(name)
    && ['string', 'number', 'boolean'].includes(typeof value)
    && String(value).length <= MAX_PARAMETER_VALUE_LENGTH)
}

function findProviderText(value: unknown, depth = 0): string[] {
  if (depth > 5 || value === null || typeof value !== 'object') return []
  const result: string[] = []
  for (const [key, child] of Object.entries(value)) {
    if (['code', 'msg', 'message', 'sub_code', 'sub_msg', 'resp_code', 'resp_msg'].includes(key)
      && (typeof child === 'string' || typeof child === 'number')) {
      result.push(String(child))
    } else if (typeof child === 'object' && child !== null) {
      result.push(...findProviderText(child, depth + 1))
    }
  }
  return result
}

export function isAliExpressApiCallLimit(data: unknown): boolean {
  const combined = findProviderText(data).join(' ').toLowerCase()
  return combined.includes('apicalllimit')
    || combined.includes('api access frequency exceeds the limit')
}

export function aliExpressCooldownMs(data: unknown): number {
  const text = findProviderText(data).join(' ')
  const match = text.match(/ban\s+will\s+last\s+(\d+)\s+seconds?/i)
  if (!match) return 1_000
  return Math.max(1_000, Math.min(Number(match[1]) * 1_000, 5_000))
}

function productResultCount(data: unknown): number | null {
  if (data === null || typeof data !== 'object') return null
  const root = data as Record<string, unknown>
  for (const value of Object.values(root)) {
    if (value === null || typeof value !== 'object') continue
    const response = value as Record<string, unknown>
    const respResult = response.resp_result
    if (respResult === null || typeof respResult !== 'object') continue
    const result = (respResult as Record<string, unknown>).result
    if (result === null || typeof result !== 'object') continue
    const count = (result as Record<string, unknown>).current_record_count
    if (typeof count === 'number' && Number.isFinite(count)) return count
    if (typeof count === 'string' && /^\d+$/.test(count)) return Number(count)
  }
  return null
}

function hasSuccessfulProviderResponse(data: unknown): boolean {
  if (data === null || typeof data !== 'object') return false
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > 5 || value === null || typeof value !== 'object') return false
    for (const [key, child] of Object.entries(value)) {
      if (key === 'resp_code' && String(child) === '200') return true
      if (typeof child === 'object' && child !== null && visit(child, depth + 1)) return true
    }
    return false
  }
  return visit(data, 0)
}

function cacheTtl(policy: MethodPolicy, result: AliExpressApiResult): number {
  if (result.httpStatus < 200 || result.httpStatus >= 300 || isAliExpressApiCallLimit(result.data)) return 0
  if (!hasSuccessfulProviderResponse(result.data)) return 0
  const count = productResultCount(result.data)
  if (count === 0) return policy.negativeCacheTtlMs
  return policy.positiveCacheTtlMs
}

function transientKind(error: unknown): AliExpressErrorKind | null {
  if (!(error instanceof AliExpressClientError)) return null
  return ['timeout', 'rate_limited', 'transient_http', 'network_error', 'invalid_response']
    .includes(error.kind) ? error.kind : null
}

function safeRandom(random: () => number): number {
  const value = random()
  return Number.isFinite(value) ? Math.max(0, Math.min(value, 0.999999)) : 0.5
}

export class AliExpressResilienceEngine {
  private readonly now: () => number
  private readonly sleep: (milliseconds: number) => Promise<void>
  private readonly random: () => number
  private readonly policies: Record<string, MethodPolicy>
  private readonly queues: Record<AliExpressPriority, QueueTask[]> = {
    high: [], normal: [], low: [],
  }
  private readonly activeByMethod = new Map<string, number>()
  private readonly nextStartByMethod = new Map<string, number>()
  private readonly methodCooldownUntil = new Map<string, number>()
  private readonly failureStreakByMethod = new Map<string, number>()
  private readonly inFlight = new Map<string, Promise<AliExpressControllerResponse>>()
  private readonly cache = new Map<string, CacheEntry>()
  private readonly metrics = emptyMetrics()
  private sharedCooldownUntil = 0
  private active = 0
  private pumping = false
  private wakeScheduled = false

  constructor(private readonly options: AliExpressResilienceOptions) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((milliseconds) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
    this.random = options.random ?? (() => {
      const random = new Uint32Array(1)
      crypto.getRandomValues(random)
      return random[0] / 0x1_0000_0000
    })
    this.policies = Object.fromEntries(Object.entries(DEFAULT_POLICIES).map(([method, policy]) => [
      method,
      { ...policy, ...(options.policyOverrides?.[method] ?? {}) },
    ]))
  }

  async initialize(): Promise<void> {
    const stored = await this.options.readSharedCooldown?.()
    if (typeof stored === 'number' && Number.isFinite(stored)) {
      this.sharedCooldownUntil = Math.max(0, stored)
    }
  }

  snapshotMetrics(): AliExpressResilienceMetrics {
    return JSON.parse(JSON.stringify(this.metrics)) as AliExpressResilienceMetrics
  }

  async call(request: AliExpressControllerRequest): Promise<AliExpressControllerResponse> {
    this.metrics.requests += 1
    if (!validRequest(request)) {
      return this.failure('http_error', null, 0, 'none', false, 0)
    }
    const normalized = {
      method: request.method,
      businessParameters: request.businessParameters,
      priority: request.priority ?? 'normal',
    } as const
    const key = stableRequestKey(normalized)
    const policy = this.policies[normalized.method]
    const cached = this.cache.get(key)
    if (cached && cached.expiresAt > this.now()) {
      this.cache.delete(key)
      this.cache.set(key, cached)
      this.metrics.cacheHits += 1
      this.metrics.providerCallsAvoided += 1
      this.log(normalized.method, 'cache_hit', 0, 0)
      return {
        ok: true,
        result: cached.result,
        meta: { attempts: 0, cache: 'hit', singleFlightJoined: false, queueDelayMs: 0 },
      }
    }
    if (cached) this.cache.delete(key)
    const cacheable = policy.positiveCacheTtlMs > 0 || policy.negativeCacheTtlMs > 0
    if (cacheable) {
      this.metrics.cacheMisses += 1
      this.log(normalized.method, 'cache_miss', 0, 0)
    }

    if (policy.singleFlight) {
      const existing = this.inFlight.get(key)
      if (existing) {
        this.metrics.singleFlightJoins += 1
        this.metrics.providerCallsAvoided += 1
        this.log(normalized.method, 'single_flight_join', 0, 0)
        const response = await existing
        return { ...response, meta: { ...response.meta, singleFlightJoined: true } }
      }
    }

    const promise = this.enqueue(normalized, key)
    if (policy.singleFlight) this.inFlight.set(key, promise)
    try {
      const response = await promise
      if (response.ok && cacheable) this.storeCache(key, policy, response.result)
      return response
    } finally {
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key)
    }
  }

  private enqueue(request: QueueTask['request'], key: string): Promise<AliExpressControllerResponse> {
    const totalQueued = this.queues.high.length + this.queues.normal.length + this.queues.low.length
    if (totalQueued >= (this.options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE)) {
      this.metrics.rejectedOverload += 1
      this.log(request.method, 'queue_overload', 0, 0)
      return Promise.resolve(this.failure('coordinator_unavailable', null, 0, 'none', false, 0))
    }
    const promise = new Promise<AliExpressControllerResponse>((resolve) => {
      const enqueuedAt = this.now()
      this.queues[request.priority].push({
        request,
        key,
        enqueuedAt,
        deadlineAt: enqueuedAt + QUEUE_DEADLINE_MS[request.priority],
        resolve,
      })
    })
    this.schedulePump()
    return promise
  }

  private schedulePump(delayMs = 0): void {
    if (delayMs > 0) {
      if (this.wakeScheduled) return
      this.wakeScheduled = true
      void this.sleep(delayMs).then(
        () => {
          this.wakeScheduled = false
          this.schedulePump()
        },
        () => {
          this.wakeScheduled = false
          this.schedulePump()
        },
      )
      return
    }
    if (this.pumping) return
    this.pumping = true
    queueMicrotask(() => this.pump())
  }

  private pump(): void {
    try {
      while (this.active < MAX_TOTAL_CONCURRENCY) {
        const selected = this.selectTask()
        if (!selected.task) {
          if (selected.delayMs !== null && this.active === 0) {
            this.schedulePump(selected.delayMs)
          }
          return
        }
        this.queues[selected.priority].splice(selected.index, 1)
        this.active += 1
        this.activeByMethod.set(
          selected.task.request.method,
          (this.activeByMethod.get(selected.task.request.method) ?? 0) + 1,
        )
        this.metrics.maxObservedConcurrency = Math.max(
          this.metrics.maxObservedConcurrency,
          this.active,
        )
        void this.execute(selected.task).finally(() => {
          this.active -= 1
          const method = selected.task!.request.method
          this.activeByMethod.set(method, Math.max(0, (this.activeByMethod.get(method) ?? 1) - 1))
          this.schedulePump()
        })
      }
    } finally {
      this.pumping = false
    }
  }

  private selectTask(): {
    task: QueueTask | null
    priority: AliExpressPriority
    index: number
    delayMs: number | null
  } {
    const now = this.now()
    this.rejectExpiredTasks(now)
    let earliest = Number.POSITIVE_INFINITY
    const priorities: AliExpressPriority[] = this.queues.low[0]?.enqueuedAt <= now - 10_000
      ? ['low', 'high', 'normal']
      : this.queues.normal[0]?.enqueuedAt <= now - 5_000
        ? ['normal', 'high', 'low']
        : ['high', 'normal', 'low']
    for (const priority of priorities) {
      for (let index = 0; index < this.queues[priority].length; index += 1) {
        const task = this.queues[priority][index]
        const policy = this.policies[task.request.method]
        if ((this.activeByMethod.get(task.request.method) ?? 0) >= policy.maxConcurrency) continue
        const readyAt = Math.max(
          this.sharedCooldownUntil,
          this.methodCooldownUntil.get(task.request.method) ?? 0,
          this.nextStartByMethod.get(task.request.method) ?? 0,
        )
        if (readyAt <= now) return { task, priority, index, delayMs: 0 }
        earliest = Math.min(earliest, readyAt, task.deadlineAt)
      }
    }
    return {
      task: null,
      priority: 'low',
      index: -1,
      delayMs: Number.isFinite(earliest) ? Math.max(1, earliest - now) : null,
    }
  }

  private rejectExpiredTasks(now: number): void {
    for (const priority of ['high', 'normal', 'low'] as const) {
      for (let index = this.queues[priority].length - 1; index >= 0; index -= 1) {
        const task = this.queues[priority][index]
        if (task.deadlineAt > now) continue
        this.queues[priority].splice(index, 1)
        this.metrics.rejectedOverload += 1
        task.resolve(this.failure(
          'coordinator_unavailable', null, 0, 'none', false, now - task.enqueuedAt,
        ))
      }
    }
  }

  private async execute(task: QueueTask): Promise<void> {
    const queueDelayMs = Math.max(0, this.now() - task.enqueuedAt)
    this.metrics.queueDelayTotalMs += queueDelayMs
    const response = await this.attempt(task.request, queueDelayMs)
    task.resolve(response)
  }

  private async attempt(
    request: QueueTask['request'],
    queueDelayMs: number,
  ): Promise<AliExpressControllerResponse> {
    let lastKind: AliExpressErrorKind = 'network_error'
    let lastStatus: number | null = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const waitMs = this.waitUntilAllowedMs(request.method)
      if (waitMs > 0) await this.sleep(waitMs)
      this.markProviderStart(request.method)
      this.metrics.providerCalls += 1
      this.methodMetrics(request.method).providerCalls += 1
      try {
        const result = await this.options.invoke(request.method, request.businessParameters)
        if (isAliExpressApiCallLimit(result.data)) {
          lastKind = 'rate_limited'
          lastStatus = result.httpStatus
          this.metrics.rateLimits += 1
          this.methodMetrics(request.method).rateLimits += 1
          this.log(request.method, 'rate_limited', attempt, queueDelayMs)
          if (attempt < MAX_ATTEMPTS) {
            await this.applySharedCooldown(
              aliExpressCooldownMs(result.data) + this.jitter(100, 350),
            )
            continue
          }
        } else {
          this.failureStreakByMethod.set(request.method, 0)
          this.metrics.successes += 1
          this.methodMetrics(request.method).successes += 1
          if (attempt > 1) this.metrics.retrySuccesses += 1
          this.log(request.method, attempt > 1 ? 'retry_success' : 'success', attempt, queueDelayMs)
          return {
            ok: true,
            result,
            meta: { attempts: attempt, cache: 'miss', singleFlightJoined: false, queueDelayMs },
          }
        }
      } catch (error) {
        const kind = transientKind(error)
        lastKind = error instanceof AliExpressClientError ? error.kind : 'network_error'
        lastStatus = error instanceof AliExpressClientError ? error.httpStatus : null
        if (!kind || attempt >= MAX_ATTEMPTS) break
        const delay = kind === 'rate_limited'
          ? 1_000 + this.jitter(100, 350)
          : 250 * 2 ** (attempt - 1) + this.jitter(50, 200)
        if (kind === 'rate_limited') {
          this.metrics.rateLimits += 1
          this.methodMetrics(request.method).rateLimits += 1
          this.log(request.method, 'rate_limited', attempt, queueDelayMs)
          await this.applySharedCooldown(delay)
        } else {
          await this.applyMethodCooldown(request.method, delay)
        }
        continue
      }
      break
    }

    const streak = (this.failureStreakByMethod.get(request.method) ?? 0) + 1
    this.failureStreakByMethod.set(request.method, streak)
    if (streak >= 3) {
      await this.applyMethodCooldown(request.method, Math.min(1_000 * 2 ** (streak - 3), 5_000))
    }
    this.metrics.exhaustedRetries += 1
    this.methodMetrics(request.method).exhaustedRetries += 1
    this.log(request.method, 'exhausted', MAX_ATTEMPTS, queueDelayMs)
    return this.failure(lastKind, lastStatus, MAX_ATTEMPTS, 'miss', false, queueDelayMs)
  }

  private waitUntilAllowedMs(method: string): number {
    const readyAt = Math.max(
      this.sharedCooldownUntil,
      this.methodCooldownUntil.get(method) ?? 0,
      this.nextStartByMethod.get(method) ?? 0,
    )
    return Math.max(0, readyAt - this.now())
  }

  private markProviderStart(method: string): void {
    this.nextStartByMethod.set(method, this.now() + this.policies[method].minimumSpacingMs)
  }

  private async applySharedCooldown(delayMs: number): Promise<void> {
    const until = this.now() + delayMs
    if (until <= this.sharedCooldownUntil) return
    this.sharedCooldownUntil = until
    await this.options.writeSharedCooldown?.(until)
  }

  private async applyMethodCooldown(method: string, delayMs: number): Promise<void> {
    const until = this.now() + delayMs
    this.methodCooldownUntil.set(method, Math.max(
      this.methodCooldownUntil.get(method) ?? 0,
      until,
    ))
  }

  private storeCache(key: string, policy: MethodPolicy, result: AliExpressApiResult): void {
    const ttl = cacheTtl(policy, result)
    if (ttl <= 0) return
    let size = Number.POSITIVE_INFINITY
    try {
      size = new TextEncoder().encode(JSON.stringify(result)).byteLength
    } catch {
      return
    }
    if (size > MAX_CACHE_VALUE_BYTES) return
    this.cache.delete(key)
    this.cache.set(key, { expiresAt: this.now() + ttl, result })
    const maximum = this.options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES
    while (this.cache.size > maximum) {
      const oldest = this.cache.keys().next().value as string | undefined
      if (!oldest) break
      this.cache.delete(oldest)
    }
  }

  private methodMetrics(method: string) {
    return this.metrics.byMethod[method] ??= {
      providerCalls: 0, successes: 0, rateLimits: 0, exhaustedRetries: 0,
    }
  }

  private jitter(minimum: number, maximum: number): number {
    return Math.floor(minimum + safeRandom(this.random) * (maximum - minimum + 1))
  }

  private failure(
    kind: AliExpressErrorKind | 'coordinator_unavailable',
    httpStatus: number | null,
    attempts: number,
    cache: AliExpressControllerMeta['cache'],
    singleFlightJoined: boolean,
    queueDelayMs: number,
  ): AliExpressControllerResponse {
    return {
      ok: false,
      error: { kind, httpStatus },
      meta: { attempts, cache, singleFlightJoined, queueDelayMs },
    }
  }

  private log(method: string, outcome: string, attempts: number, queueDelayMs: number): void {
    this.options.log?.({
      event: 'aliexpress_provider_call', method, outcome, attempts, queue_delay_ms: queueDelayMs,
    })
    const event = outcome === 'rate_limited' ? 'provider_rate_limited'
      : outcome === 'exhausted' ? 'provider_retry_exhausted'
        : outcome === 'queue_overload' ? 'provider_queue_overload' : null
    if (event) this.options.log?.({ event, provider: 'aliexpress', operation: method, outcome })
  }
}

export const aliExpressProviderMethods = {
  productQuery: PRODUCT_QUERY_METHOD,
  productDetail: PRODUCT_DETAIL_METHOD,
  linkGenerate: LINK_GENERATE_METHOD,
  orderList: ORDER_LIST_METHOD,
  orderGet: ORDER_GET_METHOD,
  categoryGet: CATEGORY_GET_METHOD,
  featuredPromoInfo: FEATURED_PROMO_INFO_METHOD,
  featuredPromoProducts: FEATURED_PROMO_PRODUCTS_METHOD,
} as const
