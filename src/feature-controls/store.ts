import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { FEATURE_CONTROL_IDS, isFeatureControlId, type FeatureControlId } from './registry'

export interface FeatureControlState {
  featureId: FeatureControlId
  enabled: boolean
  version: number
  effectiveAt: string
  disabledUntil: string | null
}

export interface FeatureControlSnapshot {
  controls: Record<FeatureControlId, FeatureControlState>
  loadedAt: number
}

export async function expireDueFeatureControls(env: DatabaseEnv): Promise<FeatureControlId[]> {
  const result = await createDatabase(env).execute<Record<string, unknown>>(sql`
    select feature_id from cashly_runtime_api.expire_feature_controls()
  `)
  const expired: FeatureControlId[] = []
  for (const row of result.rows) {
    if (!isFeatureControlId(row.feature_id)) throw new Error('Feature-control expiry returned an invalid identifier.')
    expired.push(row.feature_id)
  }
  return expired
}

export async function loadFeatureControlSnapshot(env: DatabaseEnv): Promise<FeatureControlSnapshot> {
  const result = await createDatabase(env).execute<Record<string, unknown>>(sql`
    select feature_id,enabled,version,effective_at,disabled_until
    from cashly_runtime_api.read_feature_controls()
  `)
  const controls = {} as Record<FeatureControlId, FeatureControlState>
  for (const row of result.rows) {
    if (!isFeatureControlId(row.feature_id) || typeof row.enabled !== 'boolean') {
      throw new Error('Feature control snapshot contains an invalid row.')
    }
    const version = Number(row.version)
    const effectiveAt = new Date(String(row.effective_at))
    if (!Number.isSafeInteger(version) || version < 1 || Number.isNaN(effectiveAt.valueOf())) {
      throw new Error('Feature control snapshot contains invalid metadata.')
    }
    controls[row.feature_id] = {
      featureId: row.feature_id,
      enabled: row.enabled,
      version,
      effectiveAt: effectiveAt.toISOString(),
      disabledUntil: row.disabled_until === null ? null : new Date(String(row.disabled_until)).toISOString(),
    }
  }
  if (FEATURE_CONTROL_IDS.some((featureId) => !controls[featureId])) {
    throw new Error('Feature control snapshot is incomplete.')
  }
  return { controls, loadedAt: Date.now() }
}
