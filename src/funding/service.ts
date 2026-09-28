import { and, count, eq, isNotNull, lte, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  cashbackItems,
  fundingBatchItems,
  fundingBatches,
} from '../db/schema'
import { enqueueOrderAvailableNotification } from '../notifications/service'

export type FundingBatchStatus = 'draft' | 'confirmed' | 'cancelled'

export interface CreateFundingBatchInput {
  currency: string
  eligibilityCutoffAt: Date | string
  grossWithdrawalAmount?: string | null
  withdrawalFee?: string | null
  netReceivedAmount: string
  receivedAt: Date | string
  note?: string | null
}

export interface CreatedFundingBatch {
  id: number
  status: 'draft'
  currency: string
}

export interface FundingBatchPreview {
  batchId: number
  batchStatus: FundingBatchStatus
  currency: string
  eligibleItemCount: number
  totalCashbackRequired: string
  coverageSufficient: boolean
}

export interface FundingBatchConfirmation {
  batchId: number
  status: 'confirmed'
  currency: string
  fundedCashbackTotal: string
  itemCount: number
  alreadyConfirmed: boolean
}

interface ConfirmationRow extends Record<string, unknown> {
  batch_id: number
  status: string
  currency: string
  funded_cashback_total: string
  item_count: number
}

const MAX_DECIMAL_INTEGER_DIGITS = 30
const MAX_DECIMAL_SCALE = 12
const MAX_NOTE_LENGTH = 2000

function normalizeBatchId(batchId: number): number {
  if (!Number.isSafeInteger(batchId) || batchId <= 0) {
    throw new Error('A valid funding batch ID is required.')
  }

  return batchId
}

function normalizeCurrency(value: string): string {
  const currency = value.trim().toUpperCase()

  if (!/^[A-Z]{3,12}$/.test(currency)) {
    throw new Error('Funding currency is invalid.')
  }

  return currency
}

function normalizeDate(value: Date | string, fieldName: string): Date {
  const date = value instanceof Date ? new Date(value) : new Date(value)

  if (Number.isNaN(date.getTime())) {
    throw new Error(`${fieldName} is invalid.`)
  }

  return date
}

function normalizeNonNegativeDecimal(
  value: string,
  fieldName: string,
): string {
  const decimal = value.trim()
  const pattern = new RegExp(
    `^(?:0|[1-9]\\d{0,${MAX_DECIMAL_INTEGER_DIGITS - 1}})(?:\\.\\d{1,${MAX_DECIMAL_SCALE}})?$`,
  )

  if (!pattern.test(decimal)) {
    throw new Error(`${fieldName} must be a non-negative exact decimal.`)
  }

  return decimal
}

function optionalNonNegativeDecimal(
  value: string | null | undefined,
  fieldName: string,
): string | null {
  return value === null || value === undefined
    ? null
    : normalizeNonNegativeDecimal(value, fieldName)
}

function normalizeNote(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null
  }

  const note = value.trim()

  if (note.length > MAX_NOTE_LENGTH) {
    throw new Error('Funding batch note is too long.')
  }

  return note.length > 0 ? note : null
}

function isFundingBatchStatus(value: string): value is FundingBatchStatus {
  return value === 'draft' || value === 'confirmed' || value === 'cancelled'
}

export async function createFundingBatch(
  input: CreateFundingBatchInput,
  env: DatabaseEnv,
): Promise<CreatedFundingBatch> {
  const currency = normalizeCurrency(input.currency)
  const eligibilityCutoffAt = normalizeDate(
    input.eligibilityCutoffAt,
    'eligibilityCutoffAt',
  )
  const receivedAt = normalizeDate(input.receivedAt, 'receivedAt')
  const grossWithdrawalAmount = optionalNonNegativeDecimal(
    input.grossWithdrawalAmount,
    'grossWithdrawalAmount',
  )
  const withdrawalFee = optionalNonNegativeDecimal(
    input.withdrawalFee,
    'withdrawalFee',
  )
  const netReceivedAmount = normalizeNonNegativeDecimal(
    input.netReceivedAmount,
    'netReceivedAmount',
  )
  const db = createDatabase(env)
  const [batch] = await db
    .insert(fundingBatches)
    .values({
      status: 'draft',
      source: 'aliexpress',
      currency,
      grossWithdrawalAmount,
      withdrawalFee,
      netReceivedAmount,
      receivedAt,
      eligibilityCutoffAt,
      note: normalizeNote(input.note),
    })
    .returning({
      id: fundingBatches.id,
      status: fundingBatches.status,
      currency: fundingBatches.currency,
    })

  if (!batch || batch.status !== 'draft') {
    throw new Error('Funding batch could not be created.')
  }

  return { id: batch.id, status: 'draft', currency: batch.currency }
}

export async function previewFundingBatch(
  batchId: number,
  env: DatabaseEnv,
): Promise<FundingBatchPreview> {
  const normalizedBatchId = normalizeBatchId(batchId)
  const db = createDatabase(env)
  const [batch] = await db
    .select({
      id: fundingBatches.id,
      status: fundingBatches.status,
      currency: fundingBatches.currency,
      netReceivedAmount: fundingBatches.netReceivedAmount,
      eligibilityCutoffAt: fundingBatches.eligibilityCutoffAt,
    })
    .from(fundingBatches)
    .where(eq(fundingBatches.id, normalizedBatchId))
    .limit(1)

  if (!batch || !isFundingBatchStatus(batch.status)) {
    throw new Error('Funding batch was not found.')
  }

  if (batch.status === 'cancelled') {
    throw new Error('Cancelled funding batches cannot be previewed.')
  }

  if (batch.status === 'confirmed') {
    const [confirmed] = await db
      .select({
        eligibleItemCount: fundingBatches.itemCount,
        totalCashbackRequired: sql<string>`coalesce(${fundingBatches.fundedCashbackTotal}, 0)::text`,
        coverageSufficient: sql<boolean>`${fundingBatches.fundedCashbackTotal} <= ${fundingBatches.netReceivedAmount}`,
      })
      .from(fundingBatches)
      .where(eq(fundingBatches.id, normalizedBatchId))
      .limit(1)

    return {
      batchId: batch.id,
      batchStatus: 'confirmed',
      currency: batch.currency,
      eligibleItemCount: confirmed?.eligibleItemCount ?? 0,
      totalCashbackRequired:
        confirmed?.totalCashbackRequired ?? '0',
      coverageSufficient: confirmed?.coverageSufficient ?? false,
    }
  }

  if (batch.netReceivedAmount === null) {
    throw new Error('Funding batch net received amount is required.')
  }

  const [preview] = await db
    .select({
      eligibleItemCount: count(),
      totalCashbackRequired: sql<string>`coalesce(sum(${cashbackItems.cashbackAmount}), 0)::text`,
      coverageSufficient: sql<boolean>`coalesce(sum(${cashbackItems.cashbackAmount}), 0) <= cast(${batch.netReceivedAmount} as numeric)`,
    })
    .from(cashbackItems)
    .leftJoin(
      fundingBatchItems,
      eq(fundingBatchItems.cashbackItemId, cashbackItems.id),
    )
    .where(
      and(
        eq(cashbackItems.state, 'settled_waiting_withdrawal'),
        eq(cashbackItems.sourceCurrency, batch.currency),
        lte(cashbackItems.settledAt, batch.eligibilityCutoffAt),
        isNotNull(cashbackItems.cashbackAmount),
        sql`${cashbackItems.cashbackAmount} >= 0`,
        sql`${cashbackItems.cashbackAmount} <> 'NaN'::numeric`,
        sql`${fundingBatchItems.id} is null`,
      ),
    )

  return {
    batchId: batch.id,
    batchStatus: 'draft',
    currency: batch.currency,
    eligibleItemCount: preview?.eligibleItemCount ?? 0,
    totalCashbackRequired: preview?.totalCashbackRequired ?? '0',
    coverageSufficient: preview?.coverageSufficient ?? false,
  }
}

async function confirmedBatchResult(
  batchId: number,
  env: DatabaseEnv,
): Promise<FundingBatchConfirmation | null> {
  const db = createDatabase(env)
  const [batch] = await db
    .select({
      id: fundingBatches.id,
      status: fundingBatches.status,
      currency: fundingBatches.currency,
      fundedCashbackTotal: fundingBatches.fundedCashbackTotal,
      itemCount: fundingBatches.itemCount,
    })
    .from(fundingBatches)
    .where(eq(fundingBatches.id, batchId))
    .limit(1)

  if (
    batch?.status !== 'confirmed' ||
    batch.fundedCashbackTotal === null
  ) {
    return null
  }

  return {
    batchId: batch.id,
    status: 'confirmed',
    currency: batch.currency,
    fundedCashbackTotal: batch.fundedCashbackTotal,
    itemCount: batch.itemCount,
    alreadyConfirmed: true,
  }
}

export async function confirmFundingBatch(
  batchId: number,
  env: DatabaseEnv,
): Promise<FundingBatchConfirmation> {
  const normalizedBatchId = normalizeBatchId(batchId)
  const alreadyConfirmed = await confirmedBatchResult(
    normalizedBatchId,
    env,
  )

  if (alreadyConfirmed) {
    return alreadyConfirmed
  }

  const db = createDatabase(env)
  const result = await db.execute<ConfirmationRow>(sql`
    with batch as materialized (
      select
        id,
        status,
        currency,
        net_received_amount,
        received_at,
        eligibility_cutoff_at
      from funding_batches
      where id = ${normalizedBatchId}
      for update
    ),
    eligible_parent_orders as materialized (
      select distinct claim.order_id
      from cashback_items item
      inner join cashback_claims claim on claim.id = item.claim_id
      cross join batch b
      where b.status = 'draft'
        and item.state = 'settled_waiting_withdrawal'
        and item.source_currency = b.currency
        and item.settled_at <= b.eligibility_cutoff_at
      order by claim.order_id
    ),
    order_locks as materialized (
      select pg_advisory_xact_lock(hashtextextended('order-reconciliation:' || order_id, 0))
      from eligible_parent_orders order by order_id
    ),
    eligible as materialized (
      select
        ci.id,
        ci.cashback_amount,
        ci.source_currency
      from cashback_items ci
      cross join batch b
      cross join (select count(*) from order_locks) locked
      where b.status = 'draft'
        and ci.state = 'settled_waiting_withdrawal'
        and ci.source_currency = b.currency
        and ci.settled_at <= b.eligibility_cutoff_at
        and ci.cashback_amount is not null
        and ci.cashback_amount >= 0
        and ci.cashback_amount <> 'NaN'::numeric
        and not exists (
          select 1
          from funding_batch_items existing
          where existing.cashback_item_id = ci.id
        )
      for update of ci
    ),
    totals as (
      select
        count(*)::integer as item_count,
        coalesce(sum(cashback_amount), 0) as funded_cashback_total
      from eligible
    ),
    confirmation_guard as (
      select
        b.id,
        b.currency,
        t.item_count,
        t.funded_cashback_total
      from batch b
      cross join totals t
      where b.status = 'draft'
        and b.net_received_amount is not null
        and b.received_at is not null
        and t.item_count > 0
        and t.funded_cashback_total <= b.net_received_amount
    ),
    inserted_mappings as (
      insert into funding_batch_items (
        funding_batch_id,
        cashback_item_id,
        cashback_amount,
        currency
      )
      select
        guard.id,
        eligible.id,
        eligible.cashback_amount,
        guard.currency
      from eligible
      cross join confirmation_guard guard
      on conflict (cashback_item_id) do nothing
      returning cashback_item_id
    ),
    funded_items as (
      update cashback_items item
      set
        state = 'available',
        funded_at = now(),
        updated_at = now()
      from inserted_mappings mapping
      where item.id = mapping.cashback_item_id
        and item.state = 'settled_waiting_withdrawal'
      returning item.id
    ),
    confirmation_assertion as (
      select
        1 / case
          when guard.id is null then 1
          when (select count(*) from inserted_mappings) = guard.item_count
            and (select count(*) from funded_items) = guard.item_count
          then 1
          else 0
        end as safety_check
      from (select 1) singleton
      left join confirmation_guard guard on true
    ),
    confirmed_batch as (
      update funding_batches funding_batch
      set
        status = 'confirmed',
        funded_cashback_total = guard.funded_cashback_total,
        item_count = guard.item_count,
        confirmed_at = now(),
        updated_at = now()
      from confirmation_guard guard
      where funding_batch.id = guard.id
        and (select safety_check from confirmation_assertion) = 1
      returning
        funding_batch.id as batch_id,
        funding_batch.status,
        funding_batch.currency,
        funding_batch.funded_cashback_total,
        funding_batch.item_count
    )
    select * from confirmed_batch
  `)
  const confirmed = result.rows[0]

  if (confirmed?.status === 'confirmed') {
    const db = createDatabase(env)
    const fundedClaims = await db
      .select({ claimId: cashbackItems.claimId })
      .from(fundingBatchItems)
      .innerJoin(cashbackItems, eq(cashbackItems.id, fundingBatchItems.cashbackItemId))
      .where(eq(fundingBatchItems.fundingBatchId, confirmed.batch_id))
    for (const claim of new Map(fundedClaims.map((row) => [row.claimId, row])).values()) {
      await enqueueOrderAvailableNotification(claim.claimId, confirmed.batch_id, env)
    }
    return {
      batchId: confirmed.batch_id,
      status: 'confirmed',
      currency: confirmed.currency,
      fundedCashbackTotal: confirmed.funded_cashback_total,
      itemCount: confirmed.item_count,
      alreadyConfirmed: false,
    }
  }

  const concurrentlyConfirmed = await confirmedBatchResult(
    normalizedBatchId,
    env,
  )

  if (concurrentlyConfirmed) {
    return concurrentlyConfirmed
  }

  const preview = await previewFundingBatch(normalizedBatchId, env)

  if (preview.eligibleItemCount === 0) {
    throw new Error('Funding batch has no eligible cashback items.')
  }

  if (!preview.coverageSufficient) {
    throw new Error(
      'Funding batch net received amount is insufficient.',
    )
  }

  throw new Error('Funding batch could not be confirmed safely.')
}
