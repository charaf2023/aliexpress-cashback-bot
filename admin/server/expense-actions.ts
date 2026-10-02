import { sql } from 'drizzle-orm'
import { createActionDatabase, type AdminActionDatabaseEnv } from './action-db'
import { validateIdempotencyKey, validateReason } from './action-security'

const MONEY = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/
const RATE = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,12})?$/
const CURRENCY = /^[A-Z]{3,12}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const CATEGORY_CODE = /^[a-z][a-z0-9_]{1,49}$/
const EXPENSE_TYPES = ['fixed', 'variable', 'one_time'] as const
const RECURRENCE_TYPES = ['none', 'monthly', 'yearly', 'variable'] as const

export interface ExpenseFields {
  expenseName: string
  categoryId: number
  amount: string
  currency: string
  reportingAmountUsd: string
  exchangeRateToUsd: string | null
  conversionDate: string | null
  conversionSourceNote: string | null
  incurredAt: string
  servicePeriodStart: string | null
  servicePeriodEnd: string | null
  expenseType: typeof EXPENSE_TYPES[number]
  recurrenceType: typeof RECURRENCE_TYPES[number]
  vendor: string | null
  campaignName: string | null
  marketingChannel: string | null
  relatedWithdrawalId: number | null
  relatedAllocationId: number | null
  notes: string | null
  reason: string
  idempotencyKey: string
  confirm: true
}

function object(input: unknown): Record<string, unknown> | null {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : null
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized.length >= min && normalized.length <= max && !/[\u0000-\u001f\u007f]/.test(normalized)
    ? normalized
    : null
}

function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null || value === '') return null
  return text(value, 1, max) ?? undefined
}

function positiveId(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return null
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647
    ? value
    : undefined
}

function validDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !DATE.test(value)) return undefined
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined
}

function canonicalDecimal(value: string): string {
  const [whole, fraction = ''] = value.split('.')
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.replace(/0+$/, '')}`
}

export function parseExpenseMutation(input: unknown): ExpenseFields | null {
  const value = object(input)
  const allowed = new Set([
    'expenseName','categoryId','amount','currency','reportingAmountUsd','exchangeRateToUsd',
    'conversionDate','conversionSourceNote','incurredAt','servicePeriodStart','servicePeriodEnd',
    'expenseType','recurrenceType','vendor','campaignName','marketingChannel',
    'relatedWithdrawalId','relatedAllocationId','notes','reason','idempotencyKey','confirm',
  ])
  if (!value || Object.keys(value).some((key) => !allowed.has(key))) return null
  const expenseName = text(value.expenseName, 2, 120)
  const categoryId = positiveId(value.categoryId)
  const amount = typeof value.amount === 'string' && MONEY.test(value.amount) && /[1-9]/.test(value.amount) ? value.amount : null
  const currency = typeof value.currency === 'string' ? value.currency.trim().toUpperCase() : ''
  const reportingAmountUsd = typeof value.reportingAmountUsd === 'string' && MONEY.test(value.reportingAmountUsd) && /[1-9]/.test(value.reportingAmountUsd)
    ? value.reportingAmountUsd : null
  const exchangeRateToUsd = value.exchangeRateToUsd === undefined || value.exchangeRateToUsd === null || value.exchangeRateToUsd === ''
    ? null : typeof value.exchangeRateToUsd === 'string' && RATE.test(value.exchangeRateToUsd) && /[1-9]/.test(value.exchangeRateToUsd)
      ? value.exchangeRateToUsd : undefined
  const conversionDate = validDate(value.conversionDate)
  const conversionSourceNote = optionalText(value.conversionSourceNote, 500)
  const incurredAt = validDate(value.incurredAt)
  const servicePeriodStart = validDate(value.servicePeriodStart)
  const servicePeriodEnd = validDate(value.servicePeriodEnd)
  const vendor = optionalText(value.vendor, 120)
  const campaignName = optionalText(value.campaignName, 120)
  const marketingChannel = optionalText(value.marketingChannel, 80)
  const relatedWithdrawalId = positiveId(value.relatedWithdrawalId)
  const relatedAllocationId = positiveId(value.relatedAllocationId)
  const notes = optionalText(value.notes, 2000)
  const reason = validateReason(value.reason)
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  if (!expenseName || !categoryId || !amount || !CURRENCY.test(currency) || !reportingAmountUsd
    || exchangeRateToUsd === undefined || conversionDate === undefined || conversionSourceNote === undefined
    || !incurredAt || servicePeriodStart === undefined || servicePeriodEnd === undefined
    || vendor === undefined || campaignName === undefined || marketingChannel === undefined
    || relatedWithdrawalId === undefined || relatedAllocationId === undefined || notes === undefined
    || !EXPENSE_TYPES.includes(value.expenseType as typeof EXPENSE_TYPES[number])
    || !RECURRENCE_TYPES.includes(value.recurrenceType as typeof RECURRENCE_TYPES[number])
    || !reason || reason.length < 3 || !idempotencyKey || value.confirm !== true) return null
  if (servicePeriodEnd && (!servicePeriodStart || servicePeriodEnd < servicePeriodStart)) return null
  if (currency === 'USD') {
    if (exchangeRateToUsd !== null || conversionDate !== null || conversionSourceNote !== null
      || canonicalDecimal(amount) !== canonicalDecimal(reportingAmountUsd)) return null
  } else if (!exchangeRateToUsd || !conversionDate || !conversionSourceNote || conversionSourceNote.length < 3) return null
  return {
    expenseName, categoryId, amount, currency, reportingAmountUsd, exchangeRateToUsd,
    conversionDate, conversionSourceNote, incurredAt, servicePeriodStart, servicePeriodEnd,
    expenseType: value.expenseType as ExpenseFields['expenseType'],
    recurrenceType: value.recurrenceType as ExpenseFields['recurrenceType'],
    vendor, campaignName, marketingChannel, relatedWithdrawalId, relatedAllocationId,
    notes, reason, idempotencyKey, confirm: true,
  }
}

export function parseVoidExpense(input: unknown) {
  const value = object(input)
  if (!value || Object.keys(value).some((key) => !['reason','idempotencyKey','confirm'].includes(key))) return null
  const reason = validateReason(value.reason)
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  return reason && reason.length >= 3 && idempotencyKey && value.confirm === true
    ? { reason, idempotencyKey, confirm: true as const }
    : null
}

export function parseCreateExpenseCategory(input: unknown) {
  const value = object(input)
  if (!value || Object.keys(value).some((key) => !['code','displayName','reason','idempotencyKey','confirm'].includes(key))) return null
  const code = typeof value.code === 'string' ? value.code.trim() : ''
  const displayName = text(value.displayName, 2, 80)
  const reason = validateReason(value.reason)
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  return CATEGORY_CODE.test(code) && displayName && reason && reason.length >= 3 && idempotencyKey && value.confirm === true
    ? { code, displayName, reason, idempotencyKey, confirm: true as const }
    : null
}

export function parseUpdateExpenseCategory(input: unknown) {
  const value = object(input)
  if (!value || Object.keys(value).some((key) => !['displayName','enabled','expectedUpdatedAt','reason','idempotencyKey','confirm'].includes(key))) return null
  const displayName = text(value.displayName, 2, 80)
  const expected = typeof value.expectedUpdatedAt === 'string' ? new Date(value.expectedUpdatedAt) : null
  const reason = validateReason(value.reason)
  const idempotencyKey = validateIdempotencyKey(value.idempotencyKey)
  return displayName && typeof value.enabled === 'boolean' && expected && !Number.isNaN(expected.getTime())
    && reason && reason.length >= 3 && idempotencyKey && value.confirm === true
    ? { displayName, enabled: value.enabled, expectedUpdatedAt: expected.toISOString(), reason, idempotencyKey, confirm: true as const }
    : null
}

interface ActorInput { actorSubject: string; actorEmail: string | null; requestId: string }

function safeId(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(String(value))
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function expenseArguments(input: ExpenseFields & ActorInput) {
  return [
    input.expenseName, input.categoryId, input.amount, input.currency, input.reportingAmountUsd,
    input.exchangeRateToUsd, input.conversionDate, input.conversionSourceNote,
    `${input.incurredAt}T00:00:00.000Z`, input.servicePeriodStart, input.servicePeriodEnd,
    input.expenseType, input.recurrenceType, input.vendor, input.campaignName,
    input.marketingChannel, input.relatedWithdrawalId, input.relatedAllocationId, input.notes,
    input.actorSubject, input.actorEmail, input.requestId, input.idempotencyKey, input.reason,
  ] as const
}

export async function createExpense(input: ExpenseFields & ActorInput, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const a = expenseArguments(input)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.create_business_expense(
      ${a[0]}::text,${a[1]}::integer,${a[2]}::numeric,${a[3]}::text,${a[4]}::numeric,
      ${a[5]}::numeric,${a[6]}::date,${a[7]}::text,${a[8]}::timestamptz,${a[9]}::date,
      ${a[10]}::date,${a[11]}::text,${a[12]}::text,${a[13]}::text,${a[14]}::text,
      ${a[15]}::text,${a[16]}::integer,${a[17]}::integer,${a[18]}::text,${a[19]}::text,
      ${a[20]}::text,'finance'::text,${a[21]}::text,${a[22]}::text,${a[23]}::text,true::boolean)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Expense creation returned no result.')
  return { resultCode: String(row.result_code), expenseId: safeId(row.expense_id), status: row.resulting_status == null ? null : String(row.resulting_status) }
}

export async function correctExpense(originalExpenseId: number, input: ExpenseFields & ActorInput, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const a = expenseArguments(input)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.correct_business_expense(
      ${originalExpenseId}::integer,${a[0]}::text,${a[1]}::integer,${a[2]}::numeric,${a[3]}::text,${a[4]}::numeric,
      ${a[5]}::numeric,${a[6]}::date,${a[7]}::text,${a[8]}::timestamptz,${a[9]}::date,
      ${a[10]}::date,${a[11]}::text,${a[12]}::text,${a[13]}::text,${a[14]}::text,
      ${a[15]}::text,${a[16]}::integer,${a[17]}::integer,${a[18]}::text,${a[19]}::text,
      ${a[20]}::text,'finance'::text,${a[21]}::text,${a[22]}::text,${a[23]}::text,true::boolean)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Expense correction returned no result.')
  return { resultCode: String(row.result_code), expenseId: safeId(row.expense_id), status: row.resulting_status == null ? null : String(row.resulting_status) }
}

export async function voidExpense(expenseId: number, input: ReturnType<typeof parseVoidExpense> & ActorInput, env: AdminActionDatabaseEnv) {
  if (!input) throw new Error('Expense void input is required.')
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.void_business_expense(
      ${expenseId}::integer,${input.actorSubject}::text,${input.actorEmail}::text,'finance'::text,
      ${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text,true::boolean)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Expense void returned no result.')
  return { resultCode: String(row.result_code), expenseId: safeId(row.expense_id), status: row.resulting_status == null ? null : String(row.resulting_status), voidedAt: row.voided_at == null ? null : new Date(String(row.voided_at)).toISOString() }
}

export async function createExpenseCategory(input: NonNullable<ReturnType<typeof parseCreateExpenseCategory>> & ActorInput, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.create_expense_category(
      ${input.code}::text,${input.displayName}::text,${input.actorSubject}::text,${input.actorEmail}::text,
      'finance'::text,${input.requestId}::text,${input.idempotencyKey}::text,${input.reason}::text,true::boolean)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Expense category creation returned no result.')
  return { resultCode: String(row.result_code), categoryId: safeId(row.category_id), enabled: row.enabled === true }
}

export async function updateExpenseCategory(categoryId: number, input: NonNullable<ReturnType<typeof parseUpdateExpenseCategory>> & ActorInput, env: AdminActionDatabaseEnv) {
  const db = createActionDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select * from admin_actions_api.update_expense_category(
      ${categoryId}::integer,${input.displayName}::text,${input.enabled}::boolean,${input.expectedUpdatedAt}::timestamptz,
      ${input.actorSubject}::text,${input.actorEmail}::text,'finance'::text,${input.requestId}::text,
      ${input.idempotencyKey}::text,${input.reason}::text,true::boolean)
  `)
  const row = result.rows[0]
  if (!row) throw new Error('Expense category update returned no result.')
  return { resultCode: String(row.result_code), categoryId: safeId(row.category_id), enabled: row.enabled === true, updatedAt: row.updated_at == null ? null : new Date(String(row.updated_at)).toISOString() }
}
