import { DurableObject } from 'cloudflare:workers'
import { callAliExpressDirect, type AliExpressEnv } from './client'
import {
  AliExpressResilienceEngine,
  type AliExpressControllerRequest,
  type AliExpressControllerResponse,
  type AliExpressResilienceMetrics,
} from './resilience'

type ProviderControllerEnv = AliExpressEnv

const SHARED_COOLDOWN_KEY = 'shared-cooldown-until'
const ORDER_SYNC_LEASE_KEY = 'order-sync-lease'
interface OrderSyncLease { token: string; expiresAt: number }

export class AliExpressProviderController extends DurableObject<ProviderControllerEnv> {
  private readonly engine: AliExpressResilienceEngine

  constructor(ctx: DurableObjectState, env: ProviderControllerEnv) {
    super(ctx, env)
    this.engine = new AliExpressResilienceEngine({
      invoke: (method, parameters) => callAliExpressDirect(method, parameters, env),
      readSharedCooldown: async () =>
        (await this.ctx.storage.get<number>(SHARED_COOLDOWN_KEY)) ?? 0,
      writeSharedCooldown: async (until) => {
        await this.ctx.storage.put(SHARED_COOLDOWN_KEY, until)
      },
      log: (event) => console.log(JSON.stringify(event)),
    })
    ctx.blockConcurrencyWhile(() => this.engine.initialize())
  }

  call(request: AliExpressControllerRequest): Promise<AliExpressControllerResponse> {
    return this.engine.call(request)
  }

  metrics(): AliExpressResilienceMetrics {
    return this.engine.snapshotMetrics()
  }

  async tryAcquireOrderSyncLease(token: string, nowMs: number, ttlMs: number): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(token) || !Number.isSafeInteger(nowMs)
      || !Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 60 * 60_000) return false
    const current = await this.ctx.storage.get<OrderSyncLease>(ORDER_SYNC_LEASE_KEY)
    if (current && current.expiresAt > nowMs) return false
    await this.ctx.storage.put(ORDER_SYNC_LEASE_KEY, { token, expiresAt: nowMs + ttlMs })
    return true
  }

  async releaseOrderSyncLease(token: string): Promise<void> {
    const current = await this.ctx.storage.get<OrderSyncLease>(ORDER_SYNC_LEASE_KEY)
    if (current?.token === token) await this.ctx.storage.delete(ORDER_SYNC_LEASE_KEY)
  }
}
