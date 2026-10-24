import { generateSmartAffiliateOfferResult, SmartAffiliateLinkError, type AffiliateLinkEnv, type GeneratedAffiliateOffer } from '../aliexpress/affiliate-links'
import { parseAliExpressOrderId } from '../aliexpress/order-id'
import { getUserUsdCashbackBalance } from '../cashback/balance'
import { claimOrderForUser, type ClaimEnv } from '../claims/service'
import type { DatabaseEnv } from '../db/client'
import { isCustomerLocale, type CustomerLocale } from '../i18n/customer'
import {
  createCustomerWebSupportTicket,
  getCustomerSupportTicket,
  isSupportCategory,
  listCustomerSupportTickets,
  recordCustomerWebSupportReply,
  type SupportCategory,
} from '../support/service'
import { setTelegramUserLocale } from '../users/service'
import {
  createCustomerShoppingOffersForDestination,
  getCustomerDestination,
  setCustomerDestination,
  CustomerDestinationError,
} from '../countries/service'
import { isProviderSupportedDestinationCountry } from '../countries/catalog'
import { listEnabledPaymentMethods } from '../withdrawals/payment-methods'
import { customerMethodPresentation } from '../withdrawals/method-presentation'
import {
  confirmReplacementForUser,
  listReplacementRequestsForUser,
  type ReplacementBotEnv,
} from '../withdrawals/replacement-bot'
import {
  createWithdrawalRequest,
  type WithdrawalAllocationInput,
  type WithdrawalEnv,
} from '../withdrawals/service'
import { getCustomerWebOrderDetail } from './service'
import { recordShoppingOfferGenerated } from '../acquisition/service'

export type CustomerActionEnv = DatabaseEnv & AffiliateLinkEnv & WithdrawalEnv & ReplacementBotEnv & ClaimEnv

export type CustomerShoppingDependencies = {
  generate: typeof createCustomerShoppingOffersForDestination
  record: typeof recordShoppingOfferGenerated
}

const generateCustomerShoppingOffers: typeof createCustomerShoppingOffersForDestination =
  (userId, productUrl, env) => createCustomerShoppingOffersForDestination(userId, productUrl, env)

export async function submitCustomerOrderClaim(
  userId: number,
  orderId: unknown,
  env: CustomerActionEnv,
) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid_customer')
  if (typeof orderId !== 'string') throw new Error('invalid_order_id')
  const parentOrderId = parseAliExpressOrderId(orderId)
  if (!parentOrderId) throw new Error('invalid_order_id')
  return claimOrderForUser(parentOrderId, userId, env)
}

export async function createCustomerShoppingOffers(
  userId: number,
  productUrl: string,
  env: CustomerActionEnv,
  dependencies: CustomerShoppingDependencies = {
    generate: generateCustomerShoppingOffers,
    record: recordShoppingOfferGenerated,
  },
) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid_customer')
  if (typeof productUrl !== 'string' || productUrl.length > 2048) throw new Error('invalid_link')
  try {
    const offers = await dependencies.generate(userId, productUrl, env)
    const safeOffers = safeShoppingOffers(offers)
    try {
      await dependencies.record(userId, 'web', safeOffers.length, env)
    } catch {
      console.warn('Web shopping activity capture failed.', { error_category: 'acquisition_storage' })
    }
    return safeOffers
  } catch (error) {
    if (error instanceof SmartAffiliateLinkError) throw new Error(error.reason)
    if (error instanceof CustomerDestinationError) throw new Error(error.reason)
    throw new Error('temporary_failure')
  }
}

function safeShoppingOffers(offers: readonly GeneratedAffiliateOffer[]) {
  return offers.map((offer) => {
    const url = new URL(offer.affiliateUrl)
    if (url.protocol !== 'https:'
      || !(url.hostname === 'aliexpress.com' || url.hostname.endsWith('.aliexpress.com'))) {
      throw new Error('temporary_failure')
    }
    return { key: offer.key, label: offer.label, url: url.href }
  })
}

/** Website result variant; shares the exact provider preflight and destination rules. */
export async function createCustomerShoppingOfferResult(userId: number, productUrl: string, env: CustomerActionEnv) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('invalid_customer')
  if (typeof productUrl !== 'string' || productUrl.length > 2048) throw new Error('invalid_link')
  try {
    const destination = await getCustomerDestination(userId, env)
    if (!destination.confirmed) throw new CustomerDestinationError('onboarding_required')
    if (!isProviderSupportedDestinationCountry(destination.code)) throw new CustomerDestinationError('unsupported')
    const result = await generateSmartAffiliateOfferResult(productUrl, env, destination.code)
    const offers = safeShoppingOffers(result.offers)
    try { await recordShoppingOfferGenerated(userId, 'web', offers.length, env) }
    catch { console.warn('Web shopping activity capture failed.', { error_category: 'acquisition_storage' }) }
    return { offers, indicativePriceUsd: result.indicativePriceUsd,
      ordinaryCommissionRateBps: result.ordinaryCommissionRateBps }
  } catch (error) {
    if (error instanceof SmartAffiliateLinkError) throw new Error(error.reason)
    if (error instanceof CustomerDestinationError) throw new Error(error.reason)
    throw new Error('temporary_failure')
  }
}

export async function getCustomerCountry(userId: number, env: CustomerActionEnv) {
  return getCustomerDestination(userId, env)
}

export async function updateCustomerCountry(userId: number, code: unknown, env: CustomerActionEnv) {
  return setCustomerDestination(userId, code, env)
}

export async function getCustomerOrderDetail(
  userId: number,
  locale: CustomerLocale,
  reference: string,
  env: CustomerActionEnv,
) {
  return getCustomerWebOrderDetail(userId, locale, reference, env)
}

export async function getCustomerWithdrawalOptions(userId: number, locale: CustomerLocale, env: CustomerActionEnv) {
  const [balance, methods] = await Promise.all([
    getUserUsdCashbackBalance(userId, env),
    listEnabledPaymentMethods(env),
  ])
  return {
    availableUsd: balance.availableUsd,
    minimumUsd: balance.minimumWithdrawalUsd,
    canRequest: balance.canRequestWithdrawal,
    remainingUsd: balance.remainingToMinimumUsd,
    methods: methods.map((method) => ({
      id: method.id,
      code: method.code,
      ...customerMethodPresentation(method.presentation, method.destinationType, locale),
      payoutCurrency: method.payoutCurrency,
      minimumAllocationUsd: method.minimumAllocationUsd,
      maximumAllocationUsd: method.maximumAllocationUsd,
      destinationType: method.destinationType,
      presentationRevision: method.presentationRevision,
    })),
  }
}

export async function submitCustomerWithdrawal(
  input: {
    userId: number
    expectedAmountUsd: string
    allocations: readonly WithdrawalAllocationInput[]
    idempotencyKey: string
  },
  env: CustomerActionEnv,
) {
  const result = await createWithdrawalRequest({
    userId: input.userId,
    expectedAmountUsd: input.expectedAmountUsd,
    allocations: input.allocations,
    idempotencyKey: input.idempotencyKey,
  }, env)
  return {
    successful: result.successful,
    result: result.result,
    requestedAmountUsd: result.requestedAmountUsd,
    availableUsd: result.availableUsd,
    minimumUsd: result.minimumUsd,
    remainingUsd: result.remainingUsd,
  }
}

export async function getCustomerReplacementOptions(userId: number, locale: CustomerLocale, env: CustomerActionEnv) {
  const [requests, methods] = await Promise.all([
    listReplacementRequestsForUser(userId, env),
    listEnabledPaymentMethods(env),
  ])
  return {
    requests,
    methods: methods.filter(method => method.destinationType !== 'manual_payout').map((method) => ({
      id: method.id,
      code: method.code,
      ...customerMethodPresentation(method.presentation, method.destinationType, locale),
      payoutCurrency: method.payoutCurrency,
      destinationType: method.destinationType,
    })),
  }
}

export async function submitCustomerReplacement(
  input: {
    userId: number
    reference: string
    paymentMethodId: number
    destinationData: Record<string, string>
    idempotencyKey: string
  },
  env: CustomerActionEnv,
) {
  return confirmReplacementForUser(
    input.userId,
    input.reference,
    input.paymentMethodId,
    input.destinationData,
    input.idempotencyKey,
    env,
  )
}

export async function updateCustomerLocale(
  userId: number,
  locale: unknown,
  env: CustomerActionEnv,
): Promise<{ locale: CustomerLocale }> {
  if (!isCustomerLocale(locale)) throw new Error('invalid_locale')
  const user = await setTelegramUserLocale(userId, locale, env)
  return { locale: user.locale as CustomerLocale }
}

export async function listCustomerWebSupport(userId: number, env: CustomerActionEnv) {
  return { items: await listCustomerSupportTickets(userId, env) }
}

export async function getCustomerWebSupport(
  userId: number,
  reference: string,
  env: CustomerActionEnv,
  afterSequence = 0,
) {
  return getCustomerSupportTicket(userId, reference, env, afterSequence)
}

export async function createCustomerWebSupport(
  input: {
    userId: number; locale: CustomerLocale; category: string; body: string; idempotencyKey: string
  },
  env: CustomerActionEnv,
) {
  if (!isSupportCategory(input.category)) throw new Error('invalid_category')
  return createCustomerWebSupportTicket({
    ...input,
    category: input.category as SupportCategory,
  }, env)
}

export async function replyCustomerWebSupport(
  input: { userId: number; reference: string; body: string; idempotencyKey: string },
  env: CustomerActionEnv,
) {
  return recordCustomerWebSupportReply(input, env)
}
