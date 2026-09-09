import { and, eq, gt, lte } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import {
  withdrawalDrafts,
  type WithdrawalDraft,
} from '../db/schema'
import {
  normalizeMobileOperator,
  normalizeMobilePhoneNumber,
  normalizeUsdtNetwork,
  normalizeUsdtWalletAddress,
  normalizeWithdrawalExpectedAmountUsd,
  type WithdrawalPayoutMethod,
} from './service'

export const WITHDRAWAL_DRAFT_LIFETIME_MINUTES = 30

export type WithdrawalDraftStage =
  | 'choose_method'
  | 'enter_usdt_network'
  | 'enter_usdt_address'
  | 'enter_phone_number'
  | 'enter_mobile_operator'
  | 'confirm'

export interface WithdrawalDraftLookup {
  draft: WithdrawalDraft | null
  expired: boolean
}

function normalizeUserId(userId: number): number {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('A valid internal user ID is required.')
  }

  return userId
}

function nextExpiry(): Date {
  return new Date(
    Date.now() + WITHDRAWAL_DRAFT_LIFETIME_MINUTES * 60 * 1000,
  )
}

async function requireUpdatedDraft(
  rows: WithdrawalDraft[],
): Promise<WithdrawalDraft> {
  const draft = rows[0]
  if (!draft) {
    throw new Error('Withdrawal draft is not available.')
  }

  return draft
}

export async function getWithdrawalDraftForUser(
  userId: number,
  env: DatabaseEnv,
): Promise<WithdrawalDraftLookup> {
  const normalizedUserId = normalizeUserId(userId)
  const db = createDatabase(env)
  const now = new Date()
  const expired = await db
    .delete(withdrawalDrafts)
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        lte(withdrawalDrafts.expiresAt, now),
      ),
    )
    .returning({ id: withdrawalDrafts.id })

  if (expired.length > 0) {
    return { draft: null, expired: true }
  }

  const [draft] = await db
    .select()
    .from(withdrawalDrafts)
    .where(eq(withdrawalDrafts.userId, normalizedUserId))
    .limit(1)

  return { draft: draft ?? null, expired: false }
}

export async function resetWithdrawalDraft(
  userId: number,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const db = createDatabase(env)
  const [draft] = await db
    .insert(withdrawalDrafts)
    .values({
      userId: normalizedUserId,
      stage: 'choose_method',
      expiresAt: nextExpiry(),
    })
    .onConflictDoUpdate({
      target: withdrawalDrafts.userId,
      set: {
        stage: 'choose_method',
        payoutMethod: null,
        walletNetwork: null,
        walletAddress: null,
        phoneNumber: null,
        mobileOperator: null,
        expectedAmountUsd: null,
        expiresAt: nextExpiry(),
        updatedAt: new Date(),
      },
    })
    .returning()

  if (!draft) {
    throw new Error('Withdrawal draft could not be created.')
  }

  return draft
}

export async function deleteWithdrawalDraft(
  userId: number,
  env: DatabaseEnv,
): Promise<boolean> {
  const db = createDatabase(env)
  const deleted = await db
    .delete(withdrawalDrafts)
    .where(eq(withdrawalDrafts.userId, normalizeUserId(userId)))
    .returning({ id: withdrawalDrafts.id })

  return deleted.length > 0
}

export async function chooseWithdrawalMethod(
  userId: number,
  payoutMethod: WithdrawalPayoutMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const nextStage: WithdrawalDraftStage =
    payoutMethod === 'usdt_wallet'
      ? 'enter_usdt_network'
      : 'enter_phone_number'
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      payoutMethod,
      stage: nextStage,
      walletNetwork: null,
      walletAddress: null,
      phoneNumber: null,
      mobileOperator: null,
      expectedAmountUsd: null,
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.stage, 'choose_method'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}

export async function saveUsdtNetwork(
  userId: number,
  walletNetwork: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const normalizedNetwork = normalizeUsdtNetwork(walletNetwork)
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      walletNetwork: normalizedNetwork,
      stage: 'enter_usdt_address',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.payoutMethod, 'usdt_wallet'),
        eq(withdrawalDrafts.stage, 'enter_usdt_network'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}

export async function saveUsdtAddressAndConfirmAmount(
  userId: number,
  walletAddress: string,
  expectedAmountUsd: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const normalizedAddress = normalizeUsdtWalletAddress(walletAddress)
  const normalizedAmount =
    normalizeWithdrawalExpectedAmountUsd(expectedAmountUsd)
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      walletAddress: normalizedAddress,
      expectedAmountUsd: normalizedAmount,
      stage: 'confirm',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.payoutMethod, 'usdt_wallet'),
        eq(withdrawalDrafts.stage, 'enter_usdt_address'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}

export async function saveMobilePhoneNumber(
  userId: number,
  phoneNumber: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const normalizedPhoneNumber = normalizeMobilePhoneNumber(phoneNumber)
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      phoneNumber: normalizedPhoneNumber,
      stage: 'enter_mobile_operator',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.payoutMethod, 'mobile_topup'),
        eq(withdrawalDrafts.stage, 'enter_phone_number'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}

export async function saveMobileOperatorAndConfirmAmount(
  userId: number,
  mobileOperator: string,
  expectedAmountUsd: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const normalizedOperator = normalizeMobileOperator(mobileOperator)
  const normalizedAmount =
    normalizeWithdrawalExpectedAmountUsd(expectedAmountUsd)
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      mobileOperator: normalizedOperator,
      expectedAmountUsd: normalizedAmount,
      stage: 'confirm',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.payoutMethod, 'mobile_topup'),
        eq(withdrawalDrafts.stage, 'enter_mobile_operator'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}

export async function updateWithdrawalDraftExpectedAmount(
  userId: number,
  expectedAmountUsd: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const normalizedAmount =
    normalizeWithdrawalExpectedAmountUsd(expectedAmountUsd)
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      expectedAmountUsd: normalizedAmount,
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(withdrawalDrafts.userId, normalizedUserId),
        eq(withdrawalDrafts.stage, 'confirm'),
        gt(withdrawalDrafts.expiresAt, new Date()),
      ),
    )
    .returning()

  return requireUpdatedDraft(updated)
}
