import type { FeatureControlId } from './registry'

export const EMERGENCY_OVERRIDE_NAMES = [
  'EMERGENCY_DISABLE_CUSTOMER_MUTATIONS',
  'EMERGENCY_DISABLE_SHOP',
  'EMERGENCY_DISABLE_ORDER_CLAIMS',
  'EMERGENCY_DISABLE_WITHDRAWALS',
  'EMERGENCY_DISABLE_PROVIDER_SYNC',
] as const

export type EmergencyOverrideName = typeof EMERGENCY_OVERRIDE_NAMES[number]

export type EmergencyOverrideEnv = Partial<Record<EmergencyOverrideName, string>>

export interface EmergencyOverrideState {
  name: EmergencyOverrideName
  enabled: boolean
  valid: boolean
}

const CUSTOMER_MUTATION_FEATURES = new Set<FeatureControlId>([
  'CUSTOMER_MUTATIONS',
  'SHOP_LINK_GENERATION',
  'ORDER_CLAIM_SUBMISSION',
  'NEW_ACCOUNT_CREATION',
  'IDENTITY_LINKING',
  'COUNTRY_CHANGES',
  'LOCALE_CHANGES',
  'SUPPORT_TICKET_CREATION',
  'SUPPORT_REPLIES',
  'WITHDRAWAL_SUBMISSION',
  'PAYOUT_DESTINATION_REPLACEMENT',
  'TELEGRAM_CUSTOMER_MUTATIONS',
])

const PROVIDER_SYNC_FEATURES = new Set<FeatureControlId>([
  'SINGLE_ORDER_RECHECK',
  'MANUAL_FULL_SYNC',
  'SCHEDULED_PAYMENT_DISCOVERY',
  'SCHEDULED_LIFECYCLE_SYNC',
  'SCHEDULED_INVALID_RECONCILIATION',
])

export function parseEmergencyOverride(value: string | undefined): Pick<EmergencyOverrideState, 'enabled' | 'valid'> {
  if (value === undefined || value === 'false') return { enabled: false, valid: true }
  if (value === 'true') return { enabled: true, valid: true }
  // A malformed configured emergency switch is safer as disabled-with-incident
  // than as an accidental force-enable. Missing remains the explicit safe default.
  return { enabled: true, valid: false }
}

export function readEmergencyOverrides(env: EmergencyOverrideEnv): EmergencyOverrideState[] {
  return EMERGENCY_OVERRIDE_NAMES.map((name) => ({ name, ...parseEmergencyOverride(env[name]) }))
}

export function emergencyOverrideForFeature(
  featureId: FeatureControlId,
  env: EmergencyOverrideEnv,
): EmergencyOverrideState | null {
  const names: EmergencyOverrideName[] = []
  if (CUSTOMER_MUTATION_FEATURES.has(featureId)) names.push('EMERGENCY_DISABLE_CUSTOMER_MUTATIONS')
  if (featureId === 'SHOP_LINK_GENERATION') names.push('EMERGENCY_DISABLE_SHOP')
  if (featureId === 'ORDER_CLAIM_SUBMISSION') names.push('EMERGENCY_DISABLE_ORDER_CLAIMS')
  if (featureId === 'WITHDRAWAL_SUBMISSION') names.push('EMERGENCY_DISABLE_WITHDRAWALS')
  if (PROVIDER_SYNC_FEATURES.has(featureId)) names.push('EMERGENCY_DISABLE_PROVIDER_SYNC')
  for (const name of names) {
    const parsed = parseEmergencyOverride(env[name])
    if (parsed.enabled) return { name, ...parsed }
  }
  return null
}
