import type { AccessIdentity } from './auth'

export const ADMIN_ROLES = ['read_only', 'support', 'operations', 'finance', 'owner'] as const
export type AdminRole = typeof ADMIN_ROLES[number]

export const ADMIN_CAPABILITIES = [
  'order_resync',
  'order_delete',
  'provider_sync',
  'system_controls_manage',
  'support_manage',
  'customer_pii_view',
  'customer_delete',
  'team_roles_manage',
  'promotions_manage',
  'financial_reconciliation_view',
  'financial_reconciliation_review',
  'exceptions_financial_view',
  'exceptions_operations_view',
  'exceptions_support_view',
  'withdrawal_process',
  'withdrawal_reject',
  'withdrawal_fail',
  'withdrawal_pay',
  'withdrawal_destination_reveal',
  'withdrawal_method_manage',
  'business_settings_manage',
  'business_analytics_view',
  'expense_manage',
  'funding_create',
  'funding_cancel',
  'funding_confirm',
  'notification_retry',
  'notification_acknowledge',
  'notification_suppress',
] as const
export type AdminCapability = typeof ADMIN_CAPABILITIES[number]

const capabilityRoles: Record<AdminCapability, readonly AdminRole[]> = {
  order_resync: ['finance'],
  order_delete: ['owner'],
  provider_sync: ['operations', 'finance'],
  system_controls_manage: ['operations', 'finance'],
  support_manage: ['support', 'operations'],
  customer_pii_view: ['support', 'operations', 'finance'],
  customer_delete: ['owner'],
  team_roles_manage: ['owner'],
  promotions_manage: ['owner'],
  financial_reconciliation_view: ['finance'],
  financial_reconciliation_review: ['finance'],
  exceptions_financial_view: ['finance'],
  exceptions_operations_view: ['operations'],
  exceptions_support_view: ['support', 'operations'],
  withdrawal_process: ['operations', 'finance'],
  withdrawal_reject: ['finance'],
  withdrawal_fail: ['finance'],
  withdrawal_pay: ['finance'],
  withdrawal_destination_reveal: ['finance'],
  withdrawal_method_manage: ['finance'],
  business_settings_manage: ['finance'],
  business_analytics_view: ['finance'],
  expense_manage: ['finance'],
  funding_create: ['finance'],
  funding_cancel: ['finance'],
  funding_confirm: ['finance'],
  notification_retry: ['support', 'operations'],
  notification_acknowledge: ['support', 'operations'],
  notification_suppress: ['operations'],
}

for (const capability of ADMIN_CAPABILITIES) {
  if (!capabilityRoles[capability].includes('owner')) capabilityRoles[capability] = [...capabilityRoles[capability], 'owner']
}

export interface AdminActor {
  subject: string
  email: string | null
  roles: readonly AdminRole[]
  authenticatedAt: number | null
}

export interface AdminSubjectRoleConfig {
  ADMIN_FINANCE_SUBJECTS?: string
  ADMIN_OPERATIONS_SUBJECTS?: string
  ADMIN_SUPPORT_SUBJECTS?: string
  ADMIN_READONLY_SUBJECTS?: string
}

const subjectConfigByRole: Record<Exclude<AdminRole, 'owner'>, keyof AdminSubjectRoleConfig> = {
  finance: 'ADMIN_FINANCE_SUBJECTS',
  operations: 'ADMIN_OPERATIONS_SUBJECTS',
  support: 'ADMIN_SUPPORT_SUBJECTS',
  read_only: 'ADMIN_READONLY_SUBJECTS',
}

function configuredSubjects(value: string | undefined): ReadonlySet<string> | null {
  if (value === undefined || value.trim() === '') return new Set()
  const subjects = value.split(',').map((subject) => subject.trim())
  if (subjects.some((subject) => !subject || subject.length > 256 || /[\u0000-\u001f\u007f\s]/.test(subject))) {
    return null
  }
  return new Set(subjects)
}

export function actorFromAccessIdentity(
  identity: AccessIdentity,
  config: AdminSubjectRoleConfig = {},
): AdminActor {
  const groupRoles = (identity.groups ?? [])
    .map((group) => group.trim().toLowerCase())
    .filter((group): group is AdminRole => (ADMIN_ROLES as readonly string[]).includes(group))
  const subjectRoles: AdminRole[] = []
  let configurationValid = true
  for (const role of ADMIN_ROLES.filter((value): value is Exclude<AdminRole, 'owner'> => value !== 'owner')) {
    const subjects = configuredSubjects(config[subjectConfigByRole[role]])
    if (subjects === null) {
      configurationValid = false
      break
    }
    if (identity.subject && subjects.has(identity.subject)) subjectRoles.push(role)
  }
  const resolvedRoles = [...new Set([...groupRoles, ...subjectRoles])]
  // A subject/group disagreement or multiple configured roles is ambiguous.
  // Deny every application role instead of combining privileges or guessing.
  const roles: AdminRole[] = configurationValid && resolvedRoles.length === 1 ? resolvedRoles : []
  return {
    subject: identity.subject ?? 'unknown',
    email: identity.email,
    roles,
    // The application JWT is validated on every Admin request; its issue time
    // is not an additional authorization or capability requirement.
    authenticatedAt: null,
  }
}

export function isSoleLegacyOwnerBootstrapSubject(identity: AccessIdentity, config: AdminSubjectRoleConfig): boolean {
  if (!identity.subject) return false
  const subjects = configuredSubjects(config.ADMIN_FINANCE_SUBJECTS)
  return subjects !== null && subjects.size === 1 && subjects.has(identity.subject)
}

export function isKnownAdminReader(actor: AdminActor): boolean {
  return actor.roles.some((role) => ADMIN_ROLES.includes(role))
}

const roleLabels: Record<AdminRole, string> = {
  read_only: 'Read only',
  support: 'Support',
  operations: 'Operations',
  finance: 'Finance',
  owner: 'Owner',
}

export function adminRoleLabel(actor: AdminActor): string {
  return actor.roles.length ? actor.roles.map((role) => roleLabels[role]).join(' · ') : 'Restricted'
}

export function hasCapability(actor: AdminActor, capability: AdminCapability): boolean {
  return capabilityRoles[capability].some((role) => actor.roles.includes(role))
}

export function requiredRoles(capability: AdminCapability): readonly AdminRole[] {
  return capabilityRoles[capability]
}

export interface ActionRequestContext {
  actor: AdminActor
  capability: AdminCapability
  actionType: string
  targetType: string
  targetReference: string | null
  requestId: string
  idempotencyKey: string
  reason: string | null
}

const ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const IDEMPOTENCY_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/
const DECIMAL_REGEX = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/

export function validateIdempotencyKey(value: unknown): string | null {
  return typeof value === 'string' && IDEMPOTENCY_REGEX.test(value) ? value : null
}

export function validateIdentifier(value: unknown): string | null {
  return typeof value === 'string' && ID_REGEX.test(value) ? value : null
}

export function validateExactDecimal(value: unknown): string | null {
  return typeof value === 'string' && DECIMAL_REGEX.test(value) ? value : null
}

export function validateReason(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  return typeof value === 'string' && value.trim().length <= 500 ? value.trim() : null
}

export function validateActionRequest(
  body: unknown,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'malformed_json' }
  const value = body as Record<string, unknown>
  const allowed = new Set(['idempotencyKey', 'targetReference', 'amount', 'reason'])
  if (Object.keys(value).some((key) => !allowed.has(key))) return { ok: false, error: 'unexpected_field' }
  if (!validateIdempotencyKey(value.idempotencyKey)) return { ok: false, error: 'invalid_idempotency_key' }
  if (value.targetReference !== undefined && value.targetReference !== null && !validateIdentifier(value.targetReference)) {
    return { ok: false, error: 'invalid_target' }
  }
  if (value.amount !== undefined && !validateExactDecimal(value.amount)) return { ok: false, error: 'invalid_amount' }
  if (value.reason !== undefined && validateReason(value.reason) === null && value.reason !== null && value.reason !== '') {
    return { ok: false, error: 'invalid_reason' }
  }
  return { ok: true, value }
}

export function validateActionHttpRequest(
  request: Request,
  expectedOrigin: string,
  allowedContentTypes: readonly string[] = ['application/json'],
): { ok: true } | { ok: false; error: string } {
  if (!['POST', 'PATCH', 'DELETE'].includes(request.method)) return { ok: false, error: 'invalid_method' }
  if (!allowedContentTypes.includes(request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '')) {
    return { ok: false, error: allowedContentTypes.length === 1 && allowedContentTypes[0] === 'application/json' ? 'json_required' : 'unsupported_media_type' }
  }
  const origin = request.headers.get('origin')
  if (!origin || origin !== expectedOrigin) return { ok: false, error: 'origin_required' }
  const csrfHeader = request.headers.get('x-csrf-token')
  const cookie = request.headers.get('cookie') ?? ''
  const match = cookie.match(/(?:^|;\s*)admin_csrf=([^;]+)/)
  if (!csrfHeader || !match || csrfHeader !== decodeURIComponent(match[1])) return { ok: false, error: 'csrf_required' }
  return { ok: true }
}

export function sanitizeAuditText(value: unknown, max = 500): string | null {
  if (typeof value !== 'string') return null
  const sanitized = value.replace(/[\\u0000-\\u001F\\u007F]/g, ' ').trim()
  return sanitized ? sanitized.slice(0, max) : null
}

export interface SafeAuditInput {
  actor: AdminActor
  actionType: string
  targetType: string
  targetReference?: string | null
  requestId: string
  idempotencyKey?: string | null
  reason?: string | null
  outcome: 'accepted' | 'rejected' | 'failed' | 'completed'
  beforeState?: string | null
  afterState?: string | null
  errorCategory?: string | null
}

export function buildSafeAuditRecord(input: SafeAuditInput) {
  return {
    actorSubject: sanitizeAuditText(input.actor.subject, 256) ?? 'unknown',
    actorEmail: sanitizeAuditText(input.actor.email, 320),
    actorRole: input.actor.roles.join(',') || 'read_only',
    actionType: sanitizeAuditText(input.actionType, 100) ?? 'unknown',
    targetType: sanitizeAuditText(input.targetType, 100) ?? 'unknown',
    targetReference: sanitizeAuditText(input.targetReference, 128),
    requestId: sanitizeAuditText(input.requestId, 128) ?? 'unknown',
    idempotencyKey: sanitizeAuditText(input.idempotencyKey, 128),
    reason: sanitizeAuditText(input.reason, 500),
    outcome: input.outcome,
    beforeState: sanitizeAuditText(input.beforeState, 500),
    afterState: sanitizeAuditText(input.afterState, 500),
    errorCategory: sanitizeAuditText(input.errorCategory, 100),
  }
}

