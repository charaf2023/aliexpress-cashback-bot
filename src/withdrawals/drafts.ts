import { and, eq, gt, lte } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { PROCESSOR_FIELDS, normalizeManualDestination, normalizeManualFieldAnswer } from './method-presentation'
import {
  withdrawalDrafts,
  type WithdrawalDraft,
} from '../db/schema'
import {
  addExactUsd,
  compareExactUsd,
  isPositiveExactUsd,
  normalizeExactUsd,
  subtractExactUsd,
} from './exact-decimal'
import type {
  CustomerPaymentMethod,
  SupportedDestinationType,
} from './payment-methods'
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
  | 'enter_manual_field'
  | 'confirm'

export interface WithdrawalDraftLookup {
  draft: WithdrawalDraft | null
  expired: boolean
}

export interface WithdrawalDraftAllocation {
  paymentMethodId: number
  methodCode: string
  displayName: string
  amountUsd: string
  destinationType: SupportedDestinationType
  destinationData: Record<string, string>
  presentationRevision?: number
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
        currentPaymentMethodId: null,
        pendingAllocationAmountUsd: null,
        allocationPlan: [],
        pendingDestinationData: {},
        pendingFieldIndex: 0,
        pendingPresentationRevision: null,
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

function safeDestinationData(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entries = Object.entries(value)
  if (
    entries.length < 1
    || entries.some(([key, item]) =>
      !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(key)
      || typeof item !== 'string'
      || item.trim().length < 1
      || item.length > 256
      || /[\u0000-\u001f\u007f]/.test(item))
  ) return null
  return Object.fromEntries(
    entries.map(([key, item]) => [key, (item as string).trim()]),
  )
}

export function parseWithdrawalDraftAllocations(
  value: unknown,
): WithdrawalDraftAllocation[] {
  if (!Array.isArray(value) || value.length > 5) return []
  const parsed: WithdrawalDraftAllocation[] = []
  const methodIds = new Set<number>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    const paymentMethodId = row.paymentMethodId
    const destinationType = row.destinationType
    const destinationData = safeDestinationData(row.destinationData)
    if (
      !Number.isSafeInteger(paymentMethodId)
      || (paymentMethodId as number) <= 0
      || methodIds.has(paymentMethodId as number)
      || typeof row.methodCode !== 'string'
      || !/^[a-z][a-z0-9_]{1,31}$/.test(row.methodCode)
      || typeof row.displayName !== 'string'
      || row.displayName.trim().length < 1
      || row.displayName.length > 80
      || (destinationType !== 'usdt_wallet'
        && destinationType !== 'mobile_topup' && destinationType !== 'manual_payout')
      || destinationData === null
      || destinationType === 'manual_payout' && (!Number.isSafeInteger(row.presentationRevision) || (row.presentationRevision as number) < 1)
      || (destinationType === 'usdt_wallet' || destinationType === 'mobile_topup')
        && (Object.keys(destinationData).length !== PROCESSOR_FIELDS[destinationType].length
          || PROCESSOR_FIELDS[destinationType].some(field => !(field.key in destinationData)))
    ) return []
    let amountUsd: string
    try {
      amountUsd = normalizeExactUsd(row.amountUsd)
      if (!isPositiveExactUsd(amountUsd)) return []
    } catch {
      return []
    }
    methodIds.add(paymentMethodId as number)
    parsed.push({
      paymentMethodId: paymentMethodId as number,
      methodCode: row.methodCode,
      displayName: row.displayName.trim(),
      amountUsd,
      destinationType,
      destinationData,
      ...(destinationType === 'manual_payout' ? { presentationRevision: row.presentationRevision as number } : {}),
    })
  }
  return parsed
}

export function withdrawalDraftRemainingUsd(
  draft: WithdrawalDraft,
): string {
  if (!draft.expectedAmountUsd) throw new Error('Draft amount is missing.')
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  if (
    Array.isArray(draft.allocationPlan)
    && draft.allocationPlan.length !== allocations.length
  ) throw new Error('Draft allocations are invalid.')
  return subtractExactUsd(
    normalizeExactUsd(draft.expectedAmountUsd),
    addExactUsd(allocations.map((allocation) => allocation.amountUsd)),
  )
}

export async function resetWithdrawalAllocationDraft(
  userId: number,
  expectedAmountUsd: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const normalizedUserId = normalizeUserId(userId)
  const amount = normalizeWithdrawalExpectedAmountUsd(expectedAmountUsd)
  const db = createDatabase(env)
  const [draft] = await db
    .insert(withdrawalDrafts)
    .values({
      userId: normalizedUserId,
      stage: 'choose_method',
      expectedAmountUsd: amount,
      allocationPlan: [],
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
        expectedAmountUsd: amount,
        currentPaymentMethodId: null,
        pendingAllocationAmountUsd: null,
        allocationPlan: [],
        pendingDestinationData: {},
        pendingFieldIndex: 0,
        pendingPresentationRevision: null,
        expiresAt: nextExpiry(),
        updatedAt: new Date(),
      },
    })
    .returning()
  if (!draft) throw new Error('Withdrawal draft could not be created.')
  return draft
}

export async function startWithdrawalDraftAllocation(
  userId: number,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const lookup = await getWithdrawalDraftForUser(userId, env)
  const draft = lookup.draft
  if (!draft || draft.stage !== 'choose_method') {
    throw new Error('Withdrawal draft is not ready for a method.')
  }
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  const remaining = withdrawalDraftRemainingUsd(draft)
  if (
    allocations.length >= 5
    || allocations.some((allocation) =>
      allocation.paymentMethodId === method.id)
    || compareExactUsd(remaining, method.minimumAllocationUsd) < 0
  ) throw new Error('Payment method cannot be added to this withdrawal.')
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      stage: 'enter_allocation_amount',
      payoutMethod: method.code,
      currentPaymentMethodId: method.id,
      pendingAllocationAmountUsd: null,
      walletNetwork: null,
      walletAddress: null,
      phoneNumber: null,
      mobileOperator: null,
      pendingDestinationData: {},
      pendingFieldIndex: 0,
      pendingPresentationRevision: null,
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(withdrawalDrafts.userId, normalizeUserId(userId)),
      eq(withdrawalDrafts.stage, 'choose_method'),
      gt(withdrawalDrafts.expiresAt, new Date()),
    ))
    .returning()
  return requireUpdatedDraft(updated)
}

export async function saveWithdrawalDraftAllocationAmount(
  userId: number,
  amountUsd: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const lookup = await getWithdrawalDraftForUser(userId, env)
  const draft = lookup.draft
  if (
    !draft
    || draft.stage !== 'enter_allocation_amount'
    || draft.currentPaymentMethodId !== method.id
  ) throw new Error('Withdrawal draft is not ready for an amount.')
  const amount = normalizeExactUsd(amountUsd)
  const remaining = withdrawalDraftRemainingUsd(draft)
  if (
    !isPositiveExactUsd(amount)
    || compareExactUsd(amount, remaining) > 0
    || compareExactUsd(amount, method.minimumAllocationUsd) < 0
    || (method.maximumAllocationUsd !== null
      && compareExactUsd(amount, method.maximumAllocationUsd) > 0)
  ) throw new Error('Allocation amount is outside the allowed range.')
  const stage = method.destinationType === 'usdt_wallet'
    ? 'enter_usdt_network'
    : method.destinationType === 'mobile_topup' ? 'enter_phone_number' : 'enter_manual_field'
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      stage,
      pendingAllocationAmountUsd: amount,
      pendingDestinationData: {},
      pendingFieldIndex: 0,
      pendingPresentationRevision: method.destinationType === 'manual_payout' ? method.presentationRevision : null,
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(withdrawalDrafts.userId, normalizeUserId(userId)),
      eq(withdrawalDrafts.currentPaymentMethodId, method.id),
      eq(withdrawalDrafts.stage, 'enter_allocation_amount'),
      gt(withdrawalDrafts.expiresAt, new Date()),
    ))
    .returning()
  return requireUpdatedDraft(updated)
}

async function completeDraftAllocation(
  draft: WithdrawalDraft,
  method: CustomerPaymentMethod,
  destinationData: Record<string, string>,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  if (
    draft.currentPaymentMethodId !== method.id
    || !draft.pendingAllocationAmountUsd
    || method.destinationType === 'manual_payout' && draft.pendingPresentationRevision !== method.presentationRevision
  ) throw new Error('Withdrawal allocation is incomplete.')
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  if (allocations.some((allocation) =>
    allocation.paymentMethodId === method.id)) {
    throw new Error('Payment method is already allocated.')
  }
  const nextPlan: WithdrawalDraftAllocation[] = [...allocations, {
    paymentMethodId: method.id,
    methodCode: method.code,
    displayName: method.displayName,
    amountUsd: normalizeExactUsd(draft.pendingAllocationAmountUsd),
    destinationType: method.destinationType,
    destinationData,
    ...(method.destinationType === 'manual_payout' ? { presentationRevision: method.presentationRevision } : {}),
  }]
  const expected = normalizeExactUsd(draft.expectedAmountUsd)
  const allocated = addExactUsd(
    nextPlan.map((allocation) => allocation.amountUsd),
  )
  if (compareExactUsd(allocated, expected) > 0) {
    throw new Error('Withdrawal allocations exceed the full balance.')
  }
  const stage = compareExactUsd(allocated, expected) === 0
    ? 'confirm'
    : 'choose_method'
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      stage,
      payoutMethod: null,
      currentPaymentMethodId: null,
      pendingAllocationAmountUsd: null,
      allocationPlan: nextPlan,
      walletNetwork: null,
      walletAddress: null,
      phoneNumber: null,
      mobileOperator: null,
      pendingDestinationData: {},
      pendingFieldIndex: 0,
      pendingPresentationRevision: null,
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(withdrawalDrafts.id, draft.id),
      eq(withdrawalDrafts.userId, draft.userId),
      gt(withdrawalDrafts.expiresAt, new Date()),
    ))
    .returning()
  return requireUpdatedDraft(updated)
}

export async function saveAllocationUsdtNetwork(
  userId: number,
  network: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      walletNetwork: normalizeUsdtNetwork(network),
      stage: 'enter_usdt_address',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(withdrawalDrafts.userId, normalizeUserId(userId)),
      eq(withdrawalDrafts.currentPaymentMethodId, method.id),
      eq(withdrawalDrafts.stage, 'enter_usdt_network'),
      gt(withdrawalDrafts.expiresAt, new Date()),
    ))
    .returning()
  return requireUpdatedDraft(updated)
}

export async function completeUsdtDraftAllocation(
  userId: number,
  address: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const lookup = await getWithdrawalDraftForUser(userId, env)
  const draft = lookup.draft
  if (
    !draft
    || draft.stage !== 'enter_usdt_address'
    || !draft.walletNetwork
  ) throw new Error('USDT allocation is incomplete.')
  return completeDraftAllocation(draft, method, {
    walletNetwork: normalizeUsdtNetwork(draft.walletNetwork),
    walletAddress: normalizeUsdtWalletAddress(address),
  }, env)
}

export async function saveAllocationMobileNumber(
  userId: number,
  phoneNumber: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const db = createDatabase(env)
  const updated = await db
    .update(withdrawalDrafts)
    .set({
      phoneNumber: normalizeMobilePhoneNumber(phoneNumber),
      stage: 'enter_mobile_operator',
      expiresAt: nextExpiry(),
      updatedAt: new Date(),
    })
    .where(and(
      eq(withdrawalDrafts.userId, normalizeUserId(userId)),
      eq(withdrawalDrafts.currentPaymentMethodId, method.id),
      eq(withdrawalDrafts.stage, 'enter_phone_number'),
      gt(withdrawalDrafts.expiresAt, new Date()),
    ))
    .returning()
  return requireUpdatedDraft(updated)
}

export async function completeMobileDraftAllocation(
  userId: number,
  operator: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  const lookup = await getWithdrawalDraftForUser(userId, env)
  const draft = lookup.draft
  if (
    !draft
    || draft.stage !== 'enter_mobile_operator'
    || !draft.phoneNumber
  ) throw new Error('Mobile allocation is incomplete.')
  return completeDraftAllocation(draft, method, {
    phoneNumber: normalizeMobilePhoneNumber(draft.phoneNumber),
    mobileOperator: normalizeMobileOperator(operator),
  }, env)
}

export async function saveManualDraftField(
  userId: number,
  answer: string,
  method: CustomerPaymentMethod,
  env: DatabaseEnv,
): Promise<{ draft: WithdrawalDraft; nextFieldKey: string | null }> {
  const lookup = await getWithdrawalDraftForUser(userId, env)
  const draft = lookup.draft
  if (!draft || draft.stage !== 'enter_manual_field' || draft.currentPaymentMethodId !== method.id
    || method.destinationType !== 'manual_payout' || method.presentation.version !== 2
    || draft.pendingPresentationRevision !== method.presentationRevision) {
    throw new Error('Manual payout draft is unavailable.')
  }
  const fields = [...method.presentation.fields].sort((a, b) => a.order - b.order)
  const index = draft.pendingFieldIndex
  const field = fields[index]
  if (!field) throw new Error('Manual payout field is unavailable.')
  const value = normalizeManualFieldAnswer(field, answer)
  const destination = { ...draft.pendingDestinationData }
  if (value !== null) destination[field.key] = value
  if (index + 1 === fields.length) {
    const accepted = normalizeManualDestination(method.presentation, destination)
    return { draft: await completeDraftAllocation(draft, method, accepted, env), nextFieldKey: null }
  }
  const db = createDatabase(env)
  const updated = await db.update(withdrawalDrafts).set({
    pendingDestinationData: destination,
    pendingFieldIndex: index + 1,
    expiresAt: nextExpiry(), updatedAt: new Date(),
  }).where(and(
    eq(withdrawalDrafts.id, draft.id),
    eq(withdrawalDrafts.userId, normalizeUserId(userId)),
    eq(withdrawalDrafts.stage, 'enter_manual_field'),
    eq(withdrawalDrafts.pendingFieldIndex, index),
    gt(withdrawalDrafts.expiresAt, new Date()),
  )).returning()
  return { draft: await requireUpdatedDraft(updated), nextFieldKey: fields[index + 1].key }
}

export async function restartWithdrawalDraftAllocations(
  userId: number,
  expectedAmountUsd: string,
  env: DatabaseEnv,
): Promise<WithdrawalDraft> {
  return resetWithdrawalAllocationDraft(userId, expectedAmountUsd, env)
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
