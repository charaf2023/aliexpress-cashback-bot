import { DurableObject } from 'cloudflare:workers'
import type { DatabaseEnv } from '../db/client'
import { loadFeatureControlSnapshot, type FeatureControlSnapshot } from './store'

const SNAPSHOT_STORAGE_KEY = 'feature-control-last-known-good-v1'
export const FEATURE_CONTROL_DO_FRESHNESS_MS = 2_000

export interface FeatureControlCoordinatorSnapshot {
  snapshot: FeatureControlSnapshot
  source: 'authoritative' | 'last_known_good'
}

export class FeatureControlCoordinator extends DurableObject<DatabaseEnv> {
  private snapshot: FeatureControlSnapshot | null = null

  constructor(ctx: DurableObjectState, env: DatabaseEnv) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      this.snapshot = (await ctx.storage.get<FeatureControlSnapshot>(SNAPSHOT_STORAGE_KEY)) ?? null
    })
  }

  private async reload(): Promise<FeatureControlSnapshot> {
    const snapshot = await loadFeatureControlSnapshot(this.env)
    await this.ctx.storage.put(SNAPSHOT_STORAGE_KEY, snapshot)
    this.snapshot = snapshot
    return snapshot
  }

  async getSnapshot(): Promise<FeatureControlCoordinatorSnapshot> {
    if (this.snapshot && Date.now() - this.snapshot.loadedAt < FEATURE_CONTROL_DO_FRESHNESS_MS) {
      return { snapshot: this.snapshot, source: 'authoritative' }
    }
    try {
      return { snapshot: await this.reload(), source: 'authoritative' }
    } catch {
      if (this.snapshot) return { snapshot: this.snapshot, source: 'last_known_good' }
      throw new Error('Feature control authority is unavailable.')
    }
  }

  refresh(): Promise<FeatureControlSnapshot> {
    return this.reload()
  }
}
