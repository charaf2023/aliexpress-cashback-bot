import type { FeatureControlCoordinator } from './coordinator'
import { FEATURE_CONTROL_REGISTRY, type FeatureControlId } from './registry'
import type { FeatureControlSnapshot } from './store'
import {
  emergencyOverrideForFeature,
  type EmergencyOverrideEnv,
  type EmergencyOverrideName,
} from './emergency-overrides'

export interface FeatureControlEnv extends EmergencyOverrideEnv {
  FEATURE_CONTROL_COORDINATOR?: DurableObjectNamespace<FeatureControlCoordinator>
}

export interface FeatureControlDecision {
  featureId: FeatureControlId
  enabled: boolean
  effectiveSource: 'authoritative' | 'last_known_good' | 'fail_policy' | 'emergency_override'
  disabledUntil: string | null
  masterOverride: boolean
  emergencyOverride: EmergencyOverrideName | null
}

export function isFeatureControlEffectivelyEnabled(
  control: Pick<FeatureControlSnapshot['controls'][FeatureControlId], 'enabled' | 'disabledUntil'>,
  now = Date.now(),
): boolean {
  if (control.enabled) return true
  if (!control.disabledUntil) return false
  const expiry = Date.parse(control.disabledUntil)
  return Number.isFinite(expiry) && expiry <= now
}

export const FEATURE_CONTROL_ISOLATE_TTL_MS = 2_500
const COORDINATOR_NAME = 'cashly-feature-controls-v1'
let isolateSnapshot: FeatureControlSnapshot | null = null
let isolateSnapshotReadAt = 0
let isolateSnapshotSource: 'authoritative' | 'last_known_good' = 'last_known_good'
let snapshotRequest: Promise<{ snapshot: FeatureControlSnapshot; source: 'authoritative' | 'last_known_good' }> | null = null
const lastStoreErrorByFeature = new Map<FeatureControlId, number>()
const lastRejectionByFeature = new Map<FeatureControlId, number>()
const lastEmergencyConfigError = new Map<EmergencyOverrideName, number>()

function logCoalesced(
  event: 'feature_control_store_error' | 'feature_disabled_rejection',
  featureId: FeatureControlId,
  routeCategory: string,
): void {
  const cache = event === 'feature_control_store_error' ? lastStoreErrorByFeature : lastRejectionByFeature
  const now = Date.now()
  if (now - (cache.get(featureId) ?? 0) < 60_000) return
  cache.set(featureId, now)
  console.warn(JSON.stringify({ event, feature_id: featureId, route_category: routeCategory, outcome: event === 'feature_disabled_rejection' ? 'rejected' : 'unavailable' }))
}

async function readSnapshot(env: FeatureControlEnv): Promise<{ snapshot: FeatureControlSnapshot; source: 'authoritative' | 'last_known_good' }> {
  const now = Date.now()
  if (isolateSnapshot && now - isolateSnapshotReadAt < FEATURE_CONTROL_ISOLATE_TTL_MS) {
    return { snapshot: isolateSnapshot, source: isolateSnapshotSource }
  }
  if (!env.FEATURE_CONTROL_COORDINATOR) throw new Error('Feature control binding is unavailable.')
  if (!snapshotRequest) {
    const stub = env.FEATURE_CONTROL_COORDINATOR.getByName(COORDINATOR_NAME)
    snapshotRequest = stub.getSnapshot().finally(() => { snapshotRequest = null })
  }
  try {
    const { snapshot, source } = await snapshotRequest
    isolateSnapshot = snapshot
    isolateSnapshotReadAt = Date.now()
    isolateSnapshotSource = source
    return { snapshot, source }
  } catch (error) {
    if (isolateSnapshot) {
      isolateSnapshotReadAt = Date.now()
      isolateSnapshotSource = 'last_known_good'
      return { snapshot: isolateSnapshot, source: 'last_known_good' }
    }
    throw error
  }
}

export async function refreshFeatureControlSnapshot(env: FeatureControlEnv): Promise<FeatureControlSnapshot> {
  if (!env.FEATURE_CONTROL_COORDINATOR) throw new Error('Feature control binding is unavailable.')
  const snapshot = await env.FEATURE_CONTROL_COORDINATOR.getByName(COORDINATOR_NAME).refresh()
  isolateSnapshot = snapshot
  isolateSnapshotReadAt = Date.now()
  isolateSnapshotSource = 'authoritative'
  return snapshot
}

export async function checkFeatureControl(
  featureId: FeatureControlId,
  env: FeatureControlEnv,
  routeCategory = 'customer_mutation',
): Promise<FeatureControlDecision> {
  const emergencyOverride = emergencyOverrideForFeature(featureId, env)
  if (emergencyOverride) {
    if (!emergencyOverride.valid) {
      const now = Date.now()
      if (now - (lastEmergencyConfigError.get(emergencyOverride.name) ?? 0) >= 60_000) {
        lastEmergencyConfigError.set(emergencyOverride.name, now)
        console.error(JSON.stringify({
          event: 'emergency_override_configuration_error',
          component: 'system_controls',
          operation: emergencyOverride.name,
          outcome: 'fail_safe_disabled',
        }))
      }
    }
    logCoalesced('feature_disabled_rejection', featureId, routeCategory)
    return {
      featureId,
      enabled: false,
      effectiveSource: 'emergency_override',
      disabledUntil: null,
      masterOverride: emergencyOverride.name === 'EMERGENCY_DISABLE_CUSTOMER_MUTATIONS',
      emergencyOverride: emergencyOverride.name,
    }
  }
  try {
    const { snapshot, source } = await readSnapshot(env)
    const control = snapshot.controls[featureId]
    const master = snapshot.controls.CUSTOMER_MUTATIONS
    const now = Date.now()
    const masterEnabled = isFeatureControlEffectivelyEnabled(master, now)
    const masterOverride = FEATURE_CONTROL_REGISTRY[featureId].overriddenByCustomerMutations && !masterEnabled
    const enabled = isFeatureControlEffectivelyEnabled(control, now) && !masterOverride
    if (!enabled) logCoalesced('feature_disabled_rejection', featureId, routeCategory)
    return { featureId, enabled, effectiveSource: source, disabledUntil: control.disabledUntil, masterOverride, emergencyOverride: null }
  } catch {
    logCoalesced('feature_control_store_error', featureId, routeCategory)
    return {
      featureId,
      enabled: FEATURE_CONTROL_REGISTRY[featureId].failPolicy === 'open',
      effectiveSource: 'fail_policy',
      disabledUntil: null,
      masterOverride: false,
      emergencyOverride: null,
    }
  }
}

export function featureTemporarilyUnavailableResponse(): Response {
  return Response.json({ error: 'feature_temporarily_unavailable' }, {
    status: 503,
    headers: { 'cache-control': 'no-store' },
  })
}

export function resetFeatureControlCacheForTest(): void {
  isolateSnapshot = null
  isolateSnapshotReadAt = 0
  isolateSnapshotSource = 'last_known_good'
  snapshotRequest = null
  lastStoreErrorByFeature.clear()
  lastRejectionByFeature.clear()
  lastEmergencyConfigError.clear()
}
