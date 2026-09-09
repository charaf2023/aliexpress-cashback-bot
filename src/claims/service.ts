import { and, eq, inArray } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { affiliateOrders, cashbackClaims } from '../db/schema'
import {
  enqueueOrderDetectedNotification,
  enqueueOrderExpiredNotification,
} from '../notifications/service'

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
    const eligibleSubOrders = await db
      .select({ orderStatus: affiliateOrders.orderStatus })
      .from(affiliateOrders)
      .where(
        and(
          eq(affiliateOrders.orderId, normalizedOrderId),
          eq(affiliateOrders.trackingId, 'bot'),
          eq(affiliateOrders.shipToCountry, 'DZ'),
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
    const [updatedClaim] = await db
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
      .returning({ status: cashbackClaims.status })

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

    const [currentClaim] = await db
      .select({ status: cashbackClaims.status })
      .from(cashbackClaims)
      .where(eq(cashbackClaims.id, existingClaim.id))
      .limit(1)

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

  const [existingClaim] = await db
    .select({
      id: cashbackClaims.id,
      userId: cashbackClaims.userId,
      status: cashbackClaims.status,
    })
    .from(cashbackClaims)
    .where(eq(cashbackClaims.orderId, normalizedOrderId))
    .limit(1)

  if (existingClaim) {
    return handleExistingClaim(existingClaim)
  }

  const eligibleOrderState = await getEligibleOrderState()
  const now = new Date()
  const verificationExpiresAt = new Date(
    now.getTime() + getClaimLookupGraceHours(env) * 60 * 60 * 1000,
  )
  const [claim] = await db
    .insert(cashbackClaims)
    .values({
      orderId: normalizedOrderId,
      userId,
      status: eligibleOrderState.status,
      verificationExpiresAt,
      lastCheckedAt: now,
      verifiedAt:
        eligibleOrderState.status === 'pending' ? now : null,
      claimedAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: cashbackClaims.orderId })
    .returning({ status: cashbackClaims.status })

  if (!claim) {
    const [concurrentClaim] = await db
      .select({
        id: cashbackClaims.id,
        userId: cashbackClaims.userId,
        status: cashbackClaims.status,
      })
      .from(cashbackClaims)
      .where(eq(cashbackClaims.orderId, normalizedOrderId))
      .limit(1)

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
  env: DatabaseEnv,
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

  const eligibleSubOrders = await db
    .select({
      orderId: affiliateOrders.orderId,
      orderStatus: affiliateOrders.orderStatus,
    })
    .from(affiliateOrders)
    .where(
      and(
        inArray(
          affiliateOrders.orderId,
          awaitingClaims.map((claim) => claim.orderId),
        ),
        eq(affiliateOrders.trackingId, 'bot'),
        eq(affiliateOrders.shipToCountry, 'DZ'),
      ),
    )
  const statusesByOrderId = new Map<string, string[]>()

  for (const order of eligibleSubOrders) {
    const statuses = statusesByOrderId.get(order.orderId) ?? []
    statuses.push(order.orderStatus)
    statusesByOrderId.set(order.orderId, statuses)
  }

  const now = new Date()
  for (const claim of awaitingClaims) {
    const orderStatuses = statusesByOrderId.get(claim.orderId) ?? []
    const hasValidEligibleSubOrder = orderStatuses.some(
      (status) => status !== 'Invalid',
    )
    const hasOnlyInvalidEligibleSubOrders =
      orderStatuses.length > 0 && !hasValidEligibleSubOrder
    let nextStatus: ClaimStatus = 'awaiting_order'

    if (hasValidEligibleSubOrder) {
      nextStatus = 'pending'
    } else if (hasOnlyInvalidEligibleSubOrders) {
      nextStatus = 'cancelled'
    } else if (claim.verificationExpiresAt.getTime() <= now.getTime()) {
      nextStatus = 'expired_unverified'
    }

    const [updatedClaim] = await db
      .update(cashbackClaims)
      .set({
        status: nextStatus,
        lastCheckedAt: now,
        updatedAt: now,
        ...(nextStatus === 'pending' ? { verifiedAt: now } : {}),
      })
      .where(
        and(
          eq(cashbackClaims.id, claim.id),
          eq(cashbackClaims.status, 'awaiting_order'),
        ),
      )
      .returning({ id: cashbackClaims.id })

    if (!updatedClaim) {
      continue
    }

    if (nextStatus === 'pending') {
      result.movedToPending += 1
      await enqueueOrderDetectedNotification(claim.id, env)
    } else if (nextStatus === 'cancelled') {
      result.movedToCancelled += 1
    } else if (nextStatus === 'expired_unverified') {
      result.movedToExpiredUnverified += 1
      await enqueueOrderExpiredNotification(claim.id, env)
    } else {
      result.remainedAwaitingOrder += 1
    }
  }

  return result
}

export async function reconcilePendingClaims(
  env: DatabaseEnv,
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

  const eligibleSubOrders = await db
    .select({
      orderId: affiliateOrders.orderId,
      orderStatus: affiliateOrders.orderStatus,
    })
    .from(affiliateOrders)
    .where(
      and(
        inArray(
          affiliateOrders.orderId,
          pendingClaims.map((claim) => claim.orderId),
        ),
        eq(affiliateOrders.trackingId, 'bot'),
        eq(affiliateOrders.shipToCountry, 'DZ'),
      ),
    )
  const statusesByOrderId = new Map<string, string[]>()

  for (const order of eligibleSubOrders) {
    const statuses = statusesByOrderId.get(order.orderId) ?? []
    statuses.push(order.orderStatus)
    statusesByOrderId.set(order.orderId, statuses)
  }

  const now = new Date()
  for (const claim of pendingClaims) {
    const statuses = statusesByOrderId.get(claim.orderId) ?? []
    const allKnownEligibleSubOrdersInvalid =
      statuses.length > 0 &&
      statuses.every((status) => status === 'Invalid')
    const nextStatus = allKnownEligibleSubOrdersInvalid
      ? 'cancelled'
      : 'pending'
    const [updatedClaim] = await db
      .update(cashbackClaims)
      .set({
        status: nextStatus,
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(cashbackClaims.id, claim.id),
          eq(cashbackClaims.status, 'pending'),
        ),
      )
      .returning({ status: cashbackClaims.status })

    if (!updatedClaim) {
      continue
    }

    if (updatedClaim.status === 'cancelled') {
      result.movedToCancelled += 1
    } else {
      result.remainedPending += 1
    }
  }

  return result
}
