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
}
