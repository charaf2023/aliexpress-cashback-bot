import { DurableObject } from 'cloudflare:workers'
import type { DatabaseEnv } from '../db/client'
import { expireDueFeatureControls, loadFeatureControlSnapshot, type FeatureControlSnapshot } from './store'
import { nextFeatureControlAlarmAt } from './expiry'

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
      await this.scheduleExpiryAlarm(this.snapshot)
    })
  }

  private async scheduleExpiryAlarm(snapshot: FeatureControlSnapshot | null): Promise<void> {
    const nextAlarm = nextFeatureControlAlarmAt(snapshot)
    if (nextAlarm === null) {
      await this.ctx.storage.deleteAlarm()
      return
    }
    await this.ctx.storage.setAlarm(nextAlarm)
  }

  private async reload(): Promise<FeatureControlSnapshot> {
    const snapshot = await loadFeatureControlSnapshot(this.env)
    await this.ctx.storage.put(SNAPSHOT_STORAGE_KEY, snapshot)
    this.snapshot = snapshot
    await this.scheduleExpiryAlarm(snapshot)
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

  async alarm(): Promise<void> {
    try {
      const reenabled = await expireDueFeatureControls(this.env)
      for (const featureId of reenabled) {
        console.info(JSON.stringify({
          event: 'feature_control_auto_reenabled',
          feature_id: featureId,
          route_category: 'feature_control_expiry',
          outcome: 'enabled',
        }))
      }
      await this.reload()
    } catch {
      console.error(JSON.stringify({
        event: 'feature_control_store_error',
        route_category: 'feature_control_expiry',
        outcome: 'alarm_failed',
      }))
      throw new Error('Feature-control automatic expiry failed.')
    }
  }
}
