import { and, eq, inArray, sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { affiliateOrders, cashbackClaims } from '../db/schema'
import {
  enqueueOrderExpiredNotification,
} from '../notifications/service'
import {
  reconcileStoredParentOrder,
  type OrderReconciliationEnv,
} from '../orders/reconciliation'
import { providerSupportedCountryCodes } from '../countries/catalog'

export const DEFAULT_CLAIM_LOOKUP_GRACE_HOURS = 72
const MAX_CLAIM_LOOKUP_GRACE_HOURS = 24 * 365

export type ClaimStatus =
  | 'awaiting_order'
  | 'pending'
  | 'cancelled'
  | 'expired_unverified'

export interface ClaimEnv extends DatabaseEnv {
  CLAIM_LOOKUP_GRACE_HOURS?: string
}

export type ClaimOrderResultCode =
  | 'already_claimed'
  | 'existing_claim'
  | 'awaiting_order'
  | 'pending'
  | 'cancelled'

export interface ClaimOrderResult {
  claimSuccessful: boolean
  claimCreated: boolean
  result: ClaimOrderResultCode
  eligibleSubOrderCount: number
  claimStatus: ClaimStatus | null
}

export interface ResolveAwaitingClaimsResult {
  processed: number
  movedToPending: number
  movedToCancelled: number
  movedToExpiredUnverified: number
  remainedAwaitingOrder: number
}

export interface ReconcilePendingClaimsResult {
  processed: number
  movedToCancelled: number
  remainedPending: number
}

interface ExistingClaim {
  id: number
  userId: number
  status: string
}

interface EligibleOrderState {
  eligibleSubOrderCount: number
  status: Extract<ClaimStatus, 'awaiting_order' | 'pending' | 'cancelled'>
}

type ClaimDatabaseStage =
  | 'existing_claim_lookup_failed'
  | 'provider_presence_lookup_failed'
  | 'expired_claim_update_failed'
  | 'expired_claim_reload_failed'
  | 'claim_insert_failed'
  | 'claim_conflict_reload_failed'

function safeDatabaseErrorMetadata(error: unknown): Record<string, string> {
  if (!error || typeof error !== 'object') return {}

  const value = error as { code?: unknown; constraint?: unknown; name?: unknown }
  const metadata: Record<string, string> = {}
  if (typeof value.code === 'string' && /^[A-Z0-9]{5}$/.test(value.code)) {
    metadata.sqlstate = value.code
  }
  if (
    typeof value.constraint === 'string' &&
    /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value.constraint)
  ) {
    metadata.constraint = value.constraint
  }
  if (
    typeof value.name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value.name)
  ) {
    metadata.error_class = value.name
  }
  return metadata
}

async function runClaimDatabaseStage<T>(
  stage: ClaimDatabaseStage,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    console.error(JSON.stringify({
      event: 'order_claim_database_failure',
      stage,
      ...safeDatabaseErrorMetadata(error),
    }))
    throw error
  }
}

function normalizeOrderId(orderId: string | number | bigint): string {
  const normalizedOrderId = String(orderId).trim()

  if (normalizedOrderId.length === 0) {
    throw new Error('Parent order ID is required.')
  }

  return normalizedOrderId
}

function isClaimStatus(value: string): value is ClaimStatus {
  return (
    value === 'awaiting_order' ||
    value === 'pending' ||
    value === 'cancelled' ||
    value === 'expired_unverified'
  )
}

export function getClaimLookupGraceHours(env: ClaimEnv): number {
  const configuredValue = env.CLAIM_LOOKUP_GRACE_HOURS

  if (configuredValue === undefined || configuredValue.trim() === '') {
    return DEFAULT_CLAIM_LOOKUP_GRACE_HOURS
  }

  const normalizedValue = configuredValue.trim()
  if (!/^[1-9]\d*$/.test(normalizedValue)) {
    throw new Error(
      'CLAIM_LOOKUP_GRACE_HOURS must be a positive integer.',
    )
  }

  const hours = Number(normalizedValue)
  if (
    !Number.isSafeInteger(hours) ||
    hours > MAX_CLAIM_LOOKUP_GRACE_HOURS
  ) {
    throw new Error(
      `CLAIM_LOOKUP_GRACE_HOURS must be between 1 and ${MAX_CLAIM_LOOKUP_GRACE_HOURS}.`,
    )
  }

  return hours
}

export async function claimOrderForUser(
  parentOrderId: string | number | bigint,
  userId: number,
  env: ClaimEnv,
): Promise<ClaimOrderResult> {
  const normalizedOrderId = normalizeOrderId(parentOrderId)
  const db = createDatabase(env)

  async function getEligibleOrderState(): Promise<EligibleOrderState> {
    const eligibleSubOrders = await runClaimDatabaseStage(
      'provider_presence_lookup_failed',
      () => db
        .select({ orderStatus: affiliateOrders.orderStatus })
        .from(affiliateOrders)
        .where(
          and(
            eq(affiliateOrders.orderId, normalizedOrderId),
            eq(affiliateOrders.trackingId, 'bot'),
            inArray(affiliateOrders.shipToCountry, providerSupportedCountryCodes()),
          ),
        ),
    )
    const hasValidEligibleSubOrder = eligibleSubOrders.some(
      (order) => order.orderStatus !== 'Invalid',
    )

    return {
      eligibleSubOrderCount: eligibleSubOrders.length,
      status: hasValidEligibleSubOrder
        ? 'pending'
        : eligibleSubOrders.length > 0
          ? 'cancelled'
          : 'awaiting_order',
    }
  }

  async function handleExistingClaim(
    existingClaim: ExistingClaim,
  ): Promise<ClaimOrderResult> {
    if (existingClaim.userId !== userId) {
      return {
        claimSuccessful: false,
        claimCreated: false,
        result: 'already_claimed',
        eligibleSubOrderCount: 0,
        claimStatus: null,
      }
    }

    if (!isClaimStatus(existingClaim.status)) {
      throw new Error('Cashback claim has an unsupported status.')
    }

    if (existingClaim.status !== 'expired_unverified') {
      return {
        claimSuccessful: true,
        claimCreated: false,
        result: 'existing_claim',
        eligibleSubOrderCount: 0,
        claimStatus: existingClaim.status,
      }
    }

    const eligibleOrderState = await getEligibleOrderState()
    const now = new Date()
    const verificationExpiresAt = new Date(
      now.getTime() +
        getClaimLookupGraceHours(env) * 60 * 60 * 1000,
    )
    const [updatedClaim] = await runClaimDatabaseStage(
      'expired_claim_update_failed',
      () => db
        .update(cashbackClaims)
        .set({
          status: eligibleOrderState.status,
          lastCheckedAt: now,
          updatedAt: now,
          verifiedAt:
            eligibleOrderState.status === 'pending' ? now : null,
          ...(eligibleOrderState.status === 'awaiting_order'
            ? { verificationExpiresAt }
            : {}),
        })
        .where(
          and(
            eq(cashbackClaims.id, existingClaim.id),
            eq(cashbackClaims.userId, userId),
            eq(cashbackClaims.status, 'expired_unverified'),
          ),
        )
        .returning({ status: cashbackClaims.status }),
    )

    if (updatedClaim && isClaimStatus(updatedClaim.status)) {
      return {
        claimSuccessful: true,
        claimCreated: false,
        result: 'existing_claim',
        eligibleSubOrderCount:
          eligibleOrderState.eligibleSubOrderCount,
        claimStatus: updatedClaim.status,
      }
    }

    const [currentClaim] = await runClaimDatabaseStage(
      'expired_claim_reload_failed',
      () => db
        .select({ status: cashbackClaims.status })
        .from(cashbackClaims)
        .where(eq(cashbackClaims.id, existingClaim.id))
        .limit(1),
    )

    if (!currentClaim || !isClaimStatus(currentClaim.status)) {
      throw new Error('Cashback claim retry could not be completed.')
    }

    return {
      claimSuccessful: true,
      claimCreated: false,
      result: 'existing_claim',
      eligibleSubOrderCount:
        eligibleOrderState.eligibleSubOrderCount,
      claimStatus: currentClaim.status,
    }
  }

  const [existingClaim] = await runClaimDatabaseStage(
    'existing_claim_lookup_failed',
    () => db
      .select({
        id: cashbackClaims.id,
        userId: cashbackClaims.userId,
        status: cashbackClaims.status,
      })
      .from(cashbackClaims)
      .where(eq(cashbackClaims.orderId, normalizedOrderId))
      .limit(1),
  )

  if (existingClaim) {
    return handleExistingClaim(existingClaim)
  }

  const eligibleOrderState = await getEligibleOrderState()
  const now = new Date()
  const verificationExpiresAt = new Date(
    now.getTime() + getClaimLookupGraceHours(env) * 60 * 60 * 1000,
  )
  const insertResult = await runClaimDatabaseStage(
    'claim_insert_failed',
    () => db.execute<{ status: string }>(sql`
      insert into ${cashbackClaims} (
        "order_id",
        "user_id",
        "status",
        "verification_expires_at",
        "last_checked_at",
        "verified_at",
        "claimed_at",
        "updated_at"
      ) values (
        ${normalizedOrderId},
        ${userId},
        ${eligibleOrderState.status},
        ${verificationExpiresAt},
        ${now},
        ${eligibleOrderState.status === 'pending' ? now : null},
        ${now},
        ${now}
      )
      on conflict ("order_id") do nothing
      returning "status"
    `),
  )
  const claim = insertResult.rows[0]

  if (!claim) {
    const [concurrentClaim] = await runClaimDatabaseStage(
      'claim_conflict_reload_failed',
      () => db
        .select({
          id: cashbackClaims.id,
          userId: cashbackClaims.userId,
          status: cashbackClaims.status,
        })
        .from(cashbackClaims)
        .where(eq(cashbackClaims.orderId, normalizedOrderId))
        .limit(1),
    )

    if (!concurrentClaim) {
      throw new Error('Cashback claim could not be stored.')
    }

    return handleExistingClaim(concurrentClaim)
  }

  return {
    claimSuccessful: true,
    claimCreated: true,
    result: eligibleOrderState.status,
    eligibleSubOrderCount:
      eligibleOrderState.eligibleSubOrderCount,
    claimStatus: eligibleOrderState.status,
  }
}

export async function resolveAwaitingClaims(
  env: OrderReconciliationEnv,
): Promise<ResolveAwaitingClaimsResult> {
  const db = createDatabase(env)
  const awaitingClaims = await db
    .select({
      id: cashbackClaims.id,
      orderId: cashbackClaims.orderId,
      verificationExpiresAt: cashbackClaims.verificationExpiresAt,
    })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.status, 'awaiting_order'))

  const result: ResolveAwaitingClaimsResult = {
    processed: awaitingClaims.length,
    movedToPending: 0,
    movedToCancelled: 0,
    movedToExpiredUnverified: 0,
    remainedAwaitingOrder: 0,
  }

  if (awaitingClaims.length === 0) {
    return result
  }

  const now = new Date()
  for (const claim of awaitingClaims) {
    const reconciliation = await reconcileStoredParentOrder(claim.orderId, env)
    if (reconciliation) {
      if (reconciliation.claimAfter === 'pending') result.movedToPending += 1
      else if (reconciliation.claimAfter === 'cancelled') result.movedToCancelled += 1
      else result.remainedAwaitingOrder += 1
      continue
    }

    if (claim.verificationExpiresAt.getTime() <= now.getTime()) {
      const [updatedClaim] = await db
        .update(cashbackClaims)
        .set({ status: 'expired_unverified', lastCheckedAt: now, updatedAt: now })
        .where(and(eq(cashbackClaims.id, claim.id), eq(cashbackClaims.status, 'awaiting_order')))
        .returning({ id: cashbackClaims.id })
      if (!updatedClaim) continue
      result.movedToExpiredUnverified += 1
      await enqueueOrderExpiredNotification(claim.id, env)
    } else {
      result.remainedAwaitingOrder += 1
    }
  }

  return result
}

export async function reconcilePendingClaims(
  env: OrderReconciliationEnv,
): Promise<ReconcilePendingClaimsResult> {
  const db = createDatabase(env)
  const pendingClaims = await db
    .select({
      id: cashbackClaims.id,
      orderId: cashbackClaims.orderId,
    })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.status, 'pending'))
  const result: ReconcilePendingClaimsResult = {
    processed: pendingClaims.length,
    movedToCancelled: 0,
    remainedPending: 0,
  }

  if (pendingClaims.length === 0) {
    return result
  }

  for (const claim of pendingClaims) {
    const reconciliation = await reconcileStoredParentOrder(claim.orderId, env)
    if (reconciliation?.claimAfter === 'cancelled') {
      result.movedToCancelled += 1
    } else {
      result.remainedPending += 1
    }
  }

  return result
}
