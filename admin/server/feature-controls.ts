import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import {
  FEATURE_CONTROL_IDS,
  FEATURE_CONTROL_REGISTRY,
  isFeatureControlId,
  type FeatureControlId,
} from '../../src/feature-controls/registry'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'
import { isFeatureControlEffectivelyEnabled } from '../../src/feature-controls/service'

export interface AdminFeatureControl {
  featureId: FeatureControlId
  enabled: boolean
  effectiveEnabled: boolean
  masterOverride: boolean
  version: number
  effectiveAt: string
  disabledUntil: string | null
  changedBy: string
  changedByRole: string
  reason: string
  transitionSource: string
  label: string
  group: string
  description: string
  temporarilyDisabled: boolean
  autoReenablePending: boolean
}

function date(value: unknown): string {
  const parsed = new Date(String(value))
  if (Number.isNaN(parsed.valueOf())) throw new Error('Feature control timestamp is invalid.')
  return parsed.toISOString()
}

export async function listFeatureControls(env: DatabaseEnv): Promise<AdminFeatureControl[]> {
  const result = await createDatabase(env).execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.read_feature_controls()
  `)
  const rows = new Map(result.rows.map((row) => [String(row.feature_id), row]))
  const master = rows.get('CUSTOMER_MUTATIONS')
  if (!master || typeof master.enabled !== 'boolean') throw new Error('Feature control master is unavailable.')
  const now = Date.now()
  const masterEnabled = isFeatureControlEffectivelyEnabled({
    enabled: master.enabled,
    disabledUntil: master.disabled_until === null ? null : date(master.disabled_until),
  }, now)
  return FEATURE_CONTROL_IDS.map((featureId) => {
    const row = rows.get(featureId)
    const definition = FEATURE_CONTROL_REGISTRY[featureId]
    if (!row || typeof row.enabled !== 'boolean') throw new Error('Feature control state is incomplete.')
    const version = Number(row.version)
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Feature control version is invalid.')
    const disabledUntil = row.disabled_until === null ? null : date(row.disabled_until)
    const storedEffective = isFeatureControlEffectivelyEnabled({ enabled: row.enabled, disabledUntil }, now)
    const masterOverride = definition.overriddenByCustomerMutations && !masterEnabled
    return {
      featureId,
      enabled: row.enabled,
      effectiveEnabled: storedEffective && !masterOverride,
      masterOverride,
      version,
      effectiveAt: date(row.effective_at),
      disabledUntil,
      changedBy: row.actor_email === null ? String(row.actor_subject) : String(row.actor_email),
      changedByRole: String(row.actor_role),
      reason: String(row.reason),
      transitionSource: String(row.transition_source),
      label: definition.adminLabel,
      group: definition.group,
      description: definition.description,
      temporarilyDisabled: !row.enabled && disabledUntil !== null && Date.parse(disabledUntil) > now,
      autoReenablePending: !row.enabled && disabledUntil !== null && Date.parse(disabledUntil) <= now,
    }
  })
}

export interface FeatureControlChangeInput {
  featureId: FeatureControlId
  enabled: boolean
  expectedVersion: number
  idempotencyKey: string
  reason: string
  confirmed: true
  disableDuration: '15m' | '1h' | '6h' | 'manual' | null
}

export function parseFeatureControlChange(body: unknown): FeatureControlChangeInput | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const row = body as Record<string, unknown>
  const allowed = ['featureId', 'enabled', 'expectedVersion', 'idempotencyKey', 'reason', 'confirmed', 'disableDuration']
  if (Object.keys(row).some((key) => !allowed.includes(key)) || !isFeatureControlId(row.featureId)
    || typeof row.enabled !== 'boolean' || !Number.isSafeInteger(row.expectedVersion)
    || Number(row.expectedVersion) < 1 || row.confirmed !== true) return null
  const idempotencyKey = validateIdempotencyKey(row.idempotencyKey)
  const reason = validateReason(row.reason)
  if (!idempotencyKey || !reason || reason.length < 3 || /[\u0000-\u001f\u007f]/.test(reason)) return null
  const disableDuration = row.enabled === true ? null : row.disableDuration
  if (disableDuration !== null && disableDuration !== '15m' && disableDuration !== '1h'
    && disableDuration !== '6h' && disableDuration !== 'manual') return null
  return {
    featureId: row.featureId,
    enabled: row.enabled,
    expectedVersion: Number(row.expectedVersion),
    idempotencyKey,
    reason,
    confirmed: true,
    disableDuration,
  }
}

export async function changeFeatureControl(
  input: FeatureControlChangeInput & {
    actorSubject: string
    actorEmail: string | null
    actorRole: string
    requestId: string
  },
  env: AdminActionDatabaseEnv,
): Promise<Record<string, unknown>> {
  const durationSeconds = input.disableDuration === '15m' ? 900
    : input.disableDuration === '1h' ? 3600
      : input.disableDuration === '6h' ? 21600 : null
  const result = await createActionDatabase(env).execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.set_feature_control(
      ${input.featureId}::text,${input.enabled}::boolean,${input.expectedVersion}::integer,
      ${input.actorSubject}::text,${input.actorEmail}::text,${input.actorRole}::text,
      ${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text,true::boolean,
      ${durationSeconds}::integer)
  `)
  if (!result.rows[0]) throw new Error('Feature control action returned no result.')
  return result.rows[0]
}
