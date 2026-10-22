import {
  generateSmartAffiliateOffers,
  SmartAffiliateLinkError,
  type AffiliateLinkEnv,
  type GeneratedAffiliateOffer,
  type GeneratedAffiliateLink,
} from '../aliexpress/affiliate-links'
import { parseAliExpressOrderId } from '../aliexpress/order-id'
import {
  isTelegramAdmin,
  normalizeTelegramUserId,
  type TelegramAdminEnv,
} from '../admin/auth'
import {
  getAdminWithdrawal,
  listAdminWithdrawals,
  markWithdrawalFailed,
  markWithdrawalPaid,
  markWithdrawalProcessing,
  markWithdrawalRejected,
  parseAdminWithdrawalRequestId,
  type AdminWithdrawalActionResult,
  type AdminWithdrawalDetails,
  type AdminWithdrawalSummary,
} from '../admin/withdrawals'
import {
  exactDecimalAmountsEqual,
  formatUsdForDisplay,
  getUserUsdCashbackBalance,
  type CashbackBalanceEnv,
  type UserUsdCashbackBalance,
} from '../cashback/balance'
import {
  claimOrderForUser,
  type ClaimEnv,
  type ClaimOrderResult,
} from '../claims/service'
import type { DatabaseEnv } from '../db/client'
import { getCustomerEstimatedEarnings } from '../history/service'
import {
  DEFAULT_DESTINATION_COUNTRY_CODE,
  destinationCountryFlag,
  destinationCountryName,
  isProviderSupportedDestinationCountry,
  providerSupportedCountryCodes,
} from '../countries/catalog'
import {
  CustomerDestinationError,
  setCustomerDestination,
} from '../countries/service'
import { createCustomerWebHandoff } from '../auth/http'
import { createTelegramToGoogleLink } from '../auth/google-http'
import type { CustomerAuthEnv } from '../auth/config'
import type { WithdrawalDraft } from '../db/schema'
import {
  findOrCreateTelegramUser,
  findTelegramUser,
  setTelegramUserLocale,
} from '../users/service'
import {
  completeMobileDraftAllocation,
  completeUsdtDraftAllocation,
  deleteWithdrawalDraft,
  getWithdrawalDraftForUser,
  parseWithdrawalDraftAllocations,
  resetWithdrawalAllocationDraft,
  restartWithdrawalDraftAllocations,
  saveAllocationMobileNumber,
  saveAllocationUsdtNetwork,
  saveManualDraftField,
  saveWithdrawalDraftAllocationAmount,
  startWithdrawalDraftAllocation,
  withdrawalDraftRemainingUsd,
} from '../withdrawals/drafts'
import {
  getEnabledPaymentMethod,
  getEnabledPaymentMethodByCode,
  listEnabledPaymentMethods,
  type CustomerPaymentMethod,
} from '../withdrawals/payment-methods'
import { compareExactUsd } from '../withdrawals/exact-decimal'
import {
  clearReplacementDraft,
  confirmReplacement,
  getActiveReplacementDraft,
  getReplacementRequestForCustomer,
  listEnabledReplacementMethods,
  saveReplacementDraft,
  type ReplacementMethod,
} from '../withdrawals/replacement-bot'
import {
  createWithdrawalRequest,
  hasActiveWithdrawalRequest,
  normalizeMobileOperator,
  normalizeMobilePhoneNumber,
  normalizeUsdtNetwork,
  normalizeUsdtWalletAddress,
  type CreateWithdrawalRequestInput,
  type CreateWithdrawalRequestResult,
  type WithdrawalEnv,
} from '../withdrawals/service'
import {
  createTelegramClient,
  type TelegramEnv,
  type TelegramSendMessageOptions,
} from './client'
import type {
  TelegramCallbackQuery,
  TelegramChatMember,
  TelegramForumTopic,
  TelegramInlineKeyboardMarkup,
  TelegramUpdate,
} from './types'
import {
  renderCustomerOrderHistory,
  renderCustomerOrderHistoryChunks,
  renderCustomerWithdrawalHistory,
  renderCustomerWithdrawalHistoryChunks,
} from './history'
import {
  PREVIEW_ORDER_HISTORY,
  PREVIEW_WITHDRAWAL_HISTORY,
} from './history-preview'
import {
  getCustomerActivityCounts,
  getCustomerOrder,
  listCustomerOrdersPage,
  listCustomerWithdrawals,
} from '../history/service'
import { renderCustomerOrderDetail } from './history'
import { renderNotification, type CustomerNotification } from '../notifications/render'
import {
  deliverCustomerNotifications,
} from '../notifications/service'
import {
  normalizeCustomerLocale,
  t,
  type CustomerLocale,
} from '../i18n/customer'
import {
  createLanguageKeyboard,
  createMainReplyKeyboard,
  createMembershipKeyboard,
  createOffersKeyboard,
  createOrdersPaginationKeyboard,
  createSupportCategoryKeyboard,
  localeDisplayName,
  renderBelowMinimum,
  renderCashbackBalance,
  renderWithdrawalIntro,
  resolveCustomerMenuAction,
} from './customer-ui'
import {
  checkOfficialChannelMembership,
  getCashlyChannelLinks,
  getOfficialChannelUsername,
  type TelegramChannelEnv,
} from './membership'
import {
  cancelSupportDraft,
  closeSupportTicket,
  deliverSupportOutbox,
  getSupportConversationState,
  isSupportCategory,
  isSupportStaff,
  recordCustomerSupportMessage,
  recordStaffSupportMessage,
  saveSupportDraft,
  type SupportEnv,
} from '../support/service'
import { checkFeatureControl, type FeatureControlEnv } from '../feature-controls/service'
import type { FeatureControlId } from '../feature-controls/registry'
import { parseTelegramAcquisitionPayload } from '../acquisition/normalization'
import {
  bindPendingTelegramAcquisition,
  captureTelegramAcquisition,
  recordShoppingOfferGenerated,
  type AcquisitionEnv,
} from '../acquisition/service'

export const TELEGRAM_WELCOME_TEXT =
  'Welcome to AliExpress Cashback\n\nEarn cashback when you shop on AliExpress.\n\n1. Send an AliExpress product link\n2. Choose a cashback offer\n3. Buy normally on AliExpress\n4. Send your AliExpress Order ID\n5. Track your cashback here\n\nWhat would you like to do?'
export const TELEGRAM_HELP_TEXT =
  'How AliExpress Cashback Works\n\n1. Send an AliExpress product link.\n2. Open one of the cashback offers I generate.\n3. Complete your purchase on AliExpress.\n4. Send me your AliExpress Order ID.\n5. Track your cashback with My Orders.\n6. Once cashback is ready, withdraw it.\n\nBalance — see your cashback\n\u2705 My Orders — track purchases\nWithdraw — request payout\n\u23F3 Withdrawals — payout history'
/*
  '\u2753 How AliExpress Cashback Works\n\n1. Send an AliExpress product link.\n2. Open one of the cashback offers I generate.\n3. Complete your purchase on AliExpress.\n4. Send me your AliExpress Order ID.\n5. Track your cashback with My Orders.\n6. Once cashback is ready, withdraw it.\n\nBalance — see your cashback\nMy Orders — track purchases\nWithdraw — request payout\nWithdrawals — payout history'
*/
export const TELEGRAM_AFFILIATE_LINK_ERROR_TEXT =
  "\u26A0\uFE0F I couldn't create the cashback link right now. Please try again in a moment."
export const TELEGRAM_ORDER_PENDING_TEXT =
  '\u2705 Order verified.\n\nYour cashback is pending while AliExpress completes the order and commission settlement.'
export const TELEGRAM_ORDER_AWAITING_TEXT =
  "\u23F3 Order saved.\n\nAliExpress hasn't reported this purchase to us yet. This can take several minutes and may take longer during major promotions.\n\nWe'll keep checking automatically. You don't need to send the Order ID again."
export const TELEGRAM_ORDER_EXISTING_PENDING_TEXT =
  '\u2705 This order is already verified and your cashback is pending.'
export const TELEGRAM_ORDER_ALREADY_CLAIMED_TEXT =
  '\u26A0\uFE0F This Order ID has already been claimed.'
export const TELEGRAM_ORDER_CANCELLED_TEXT =
  "\u274C AliExpress marked this order as invalid, so it isn't eligible for cashback."
export const TELEGRAM_ORDER_EXPIRED_TEXT =
  "\u26A0\uFE0F We couldn't verify this order before the verification window ended. You can send the Order ID again to retry."
export const TELEGRAM_ORDER_ERROR_TEXT =
  "\u26A0\uFE0F I couldn't save this Order ID right now. Please try again in a moment."
export const TELEGRAM_BALANCE_ERROR_TEXT =
  "\u26A0\uFE0F I couldn't load your cashback balance right now. Please try again in a moment."
export const TELEGRAM_WITHDRAWAL_ERROR_TEXT =
  "\u26A0\uFE0F I couldn't update your withdrawal setup right now. Please try again in a moment."
export const TELEGRAM_WITHDRAWAL_ACTIVE_TEXT =
  '\u23F3 You already have a withdrawal request being processed.'
export const TELEGRAM_WITHDRAWAL_EXPIRED_TEXT =
  'Your withdrawal setup expired. Use /withdraw to start again.'
export const TELEGRAM_WITHDRAWAL_CANCELLED_TEXT =
  'Withdrawal setup cancelled. No cashback was reserved.'
export const TELEGRAM_WITHDRAWAL_NO_DRAFT_TEXT =
  'There is no active withdrawal setup. Use /withdraw to start.'
export const TELEGRAM_ORDER_NOT_FOUND_TEXT =
  "⚠️ I couldn't find that cashback order in your account.\n\nCheck the Order ID and try again."

export const WITHDRAWAL_CANCEL_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [[{ text: '\u274C Cancel Withdrawal', callback_data: 'withdraw:cancel' }]],
}

const NAV = {
  balance: 'nav:balance',
  orders: 'nav:orders',
  withdraw: 'nav:withdraw',
  withdrawals: 'nav:withdrawals',
  cashback: 'nav:cashback',
  help: 'nav:help',
  home: 'nav:home',
} as const

const MAIN_MENU_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: 'Balance', callback_data: NAV.balance }, { text: '\u2705 My Orders', callback_data: NAV.orders }],
    [{ text: 'Withdraw', callback_data: NAV.withdraw }, { text: '\u23F3 Withdrawals', callback_data: NAV.withdrawals }],
    [{ text: 'Cashback Link', callback_data: NAV.cashback }],
    [{ text: 'Help', callback_data: NAV.help }],
  ],
}

const HOME_ONLY_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [[{ text: 'Main Menu', callback_data: NAV.home }]],
}

const ORDERS_NAV_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: 'Balance', callback_data: NAV.balance }, { text: 'Withdraw', callback_data: NAV.withdraw }],
    [{ text: 'Withdrawals', callback_data: NAV.withdrawals }, { text: 'Main Menu', callback_data: NAV.home }],
  ],
}

const ORDER_DETAIL_NAV_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: '\u2705 My Orders', callback_data: NAV.orders }, { text: 'Balance', callback_data: NAV.balance }],
    [{ text: 'Main Menu', callback_data: NAV.home }],
  ],
}

const WITHDRAWALS_NAV_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: 'Withdraw', callback_data: NAV.withdraw }, { text: 'Balance', callback_data: NAV.balance }],
    [{ text: '\u2705 My Orders', callback_data: NAV.orders }, { text: 'Main Menu', callback_data: NAV.home }],
  ],
}

const WITHDRAWAL_CONFIRM_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [
      { text: '\u2705 Confirm', callback_data: 'withdraw:confirm' },
      { text: 'Edit', callback_data: 'withdraw:edit' },
      { text: '\u274C Cancel', callback_data: 'withdraw:cancel' },
    ],
  ],
}

const REPLACEMENT_CANCEL_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [[{ text: 'Cancel replacement', callback_data: 'replace:cancel' }]],
}

export type TelegramHandlerEnv = TelegramEnv &
  DatabaseEnv &
  AffiliateLinkEnv &
  ClaimEnv &
  CashbackBalanceEnv &
  WithdrawalEnv &
  TelegramAdminEnv &
  TelegramChannelEnv &
  SupportEnv &
  CustomerAuthEnv &
  FeatureControlEnv &
  AcquisitionEnv

export interface TelegramMessageTransport {
  sendMessage(
    chatId: string,
    text: string,
    options?: TelegramSendMessageOptions,
  ): Promise<unknown>
  answerCallbackQuery?(callbackQueryId: string): Promise<unknown>
  getChatMember?(
    chatId: string,
    userId: string | number,
  ): Promise<TelegramChatMember>
  createForumTopic?(
    chatId: string,
    name: string,
  ): Promise<TelegramForumTopic>
}

export interface TelegramUpdateResult {
  handled: boolean
  responseSent: boolean
  responseType:
    | 'welcome'
    | 'help'
    | 'language'
    | 'country_onboarding'
    | 'country_changed'
    | 'country_error'
    | 'identity_onboarding'
    | 'identity_link'
    | 'identity_link_error'
    | 'membership_required'
    | 'membership_unavailable'
    | 'offers'
    | 'account'
    | 'support_preview'
    | 'support_prompt'
    | 'support_message'
    | 'support_staff_reply'
    | 'support_closed'
    | 'support_cancelled'
    | 'support_error'
    | 'affiliate_link'
    | 'affiliate_link_error'
    | 'balance'
    | 'balance_error'
    | 'claim_pending'
    | 'claim_existing_pending'
    | 'claim_awaiting_order'
    | 'claim_existing_awaiting_order'
    | 'claim_cancelled'
    | 'claim_expired_unverified'
    | 'claim_already_claimed'
    | 'claim_error'
    | 'withdrawal_choose_method'
    | 'withdrawal_enter_allocation_amount'
    | 'withdrawal_add_method'
    | 'withdrawal_enter_usdt_network'
    | 'withdrawal_enter_usdt_address'
    | 'withdrawal_enter_phone_number'
    | 'withdrawal_enter_mobile_operator'
    | 'withdrawal_enter_manual_field'
    | 'withdrawal_confirm'
    | 'withdrawal_requested'
    | 'withdrawal_below_minimum'
    | 'withdrawal_active_request'
    | 'withdrawal_balance_changed_reconfirm'
    | 'withdrawal_balance_changed_reallocate'
    | 'withdrawal_cancelled'
    | 'withdrawal_expired'
    | 'withdrawal_no_draft'
    | 'withdrawal_invalid_input'
    | 'withdrawal_error'
    | 'replacement_methods'
    | 'replacement_destination'
    | 'replacement_summary'
    | 'replacement_completed'
    | 'replacement_expired'
    | 'replacement_cancelled'
    | 'replacement_error'
    | 'myid'
    | 'preview_history'
    | 'preview_history_unauthorized'
    | 'orders'
    | 'orders_error'
    | 'order_detail'
    | 'order_not_found'
    | 'withdrawals'
    | 'withdrawals_error'
    | 'admin_unauthorized'
    | 'admin_list'
    | 'admin_detail'
    | 'admin_processing'
    | 'admin_rejected'
    | 'admin_failed'
    | 'admin_paid'
    | 'admin_already_paid'
    | 'admin_status_conflict'
    | 'admin_invalid_command'
    | 'admin_error'
    | 'feature_disabled'
    | null
}

export type AffiliateLinkGenerator = (
  sourceUrl: string,
  env: AffiliateLinkEnv,
  destinationCountryCode?: string,
) => Promise<GeneratedAffiliateLink | GeneratedAffiliateOffer[]>

function createCountryKeyboard(locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  const supported = providerSupportedCountryCodes()
  const buttons = supported.map((code) => ({
    text: `${destinationCountryFlag(code)} ${destinationCountryName(code, locale)}`,
    callback_data: `country:set:${code}`,
  }))
  const rows: TelegramInlineKeyboardMarkup['inline_keyboard'] = []
  for (let index = 0; index < buttons.length; index += 2) rows.push(buttons.slice(index, index + 2))
  return { inline_keyboard: rows }
}

async function sendCountryPrompt(
  chatId: string,
  locale: CustomerLocale,
  transport: TelegramMessageTransport,
): Promise<void> {
  await transport.sendMessage(chatId, t(locale, 'country.choose'), {
    replyMarkup: createCountryKeyboard(locale),
  })
}

function createOfferKeyboard(
  offers: GeneratedAffiliateOffer[],
  locale: CustomerLocale,
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [...offers.map((offer) => [
      { text: offer.label, url: offer.affiliateUrl },
    ]), [
      { text: t(locale, 'claim.shortcut'), callback_data: 'claim:start' },
    ]],
  }
}

function isLinkCandidate(text: string): boolean {
  return /^https:\/\//i.test(text)
}

function isSmartAffiliateFailure(
  error: unknown,
  reason: SmartAffiliateLinkError['reason'],
): boolean {
  if (error instanceof SmartAffiliateLinkError) {
    return error.reason === reason
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'SmartAffiliateLinkError' &&
    (error as { reason?: unknown }).reason === reason
  )
}

export type OrderClaimService = (
  parentOrderId: string,
  userId: number,
  env: ClaimEnv,
) => Promise<ClaimOrderResult>

export type CashbackBalanceService = (
  userId: number,
  env: CashbackBalanceEnv,
) => Promise<UserUsdCashbackBalance>

export type WithdrawalRequestService = (
  input: CreateWithdrawalRequestInput,
  env: WithdrawalEnv,
) => Promise<CreateWithdrawalRequestResult>

export type ShoppingActivityRecorder = typeof recordShoppingOfferGenerated

function result(responseType: TelegramUpdateResult['responseType']): TelegramUpdateResult {
  return { handled: true, responseSent: true, responseType }
}

function unhandled(): TelegramUpdateResult {
  return { handled: false, responseSent: false, responseType: null }
}

async function rejectDisabledTelegramFeature(
  featureId: FeatureControlId,
  locale: CustomerLocale,
  chatId: string,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<TelegramUpdateResult | null> {
  if (featureId !== 'TELEGRAM_CUSTOMER_MUTATIONS') {
    const overlay = await checkFeatureControl('TELEGRAM_CUSTOMER_MUTATIONS', env, 'telegram_customer_mutation')
    if (!overlay.enabled) {
      await transport.sendMessage(chatId, t(locale, 'common.feature_unavailable'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('feature_disabled')
    }
  }
  const decision = await checkFeatureControl(featureId, env, 'telegram_customer_mutation')
  if (decision.enabled) return null
  await transport.sendMessage(chatId, t(locale, 'common.feature_unavailable'), {
    replyMarkup: createMainReplyKeyboard(locale),
  })
  return result('feature_disabled')
}

async function sendCustomerOrdersPage(
  userId: number,
  page: number,
  chatId: string,
  locale: CustomerLocale,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<void> {
  const orderPage = await listCustomerOrdersPage(userId, page, locale, env)
  const chunks = renderCustomerOrderHistoryChunks(orderPage.items, locale)
  const pagination = createOrdersPaginationKeyboard(locale, orderPage.page, orderPage.totalPages)
  for (let index = 0; index < chunks.length; index += 1) {
    await transport.sendMessage(
      chatId,
      chunks[index],
      index === chunks.length - 1
        ? { replyMarkup: pagination ?? createMainReplyKeyboard(locale) }
        : undefined,
    )
  }
}

async function requireOfficialMembership(
  telegramUserId: string | number,
  chatId: string,
  locale: CustomerLocale,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<TelegramUpdateResult | null> {
  const membership = transport.getChatMember
    ? await checkOfficialChannelMembership(telegramUserId, env, transport as Required<Pick<TelegramMessageTransport, 'getChatMember'>>)
    : { status: 'unavailable' as const, category: 'configuration' as const }
  if (membership.status === 'member') return null
  if (membership.status === 'unavailable') {
    console.warn(JSON.stringify({
      event: 'telegram_membership_check_failed',
      category: membership.category,
      channel: 'official',
    }))
    await transport.sendMessage(chatId, t(locale, 'membership.unavailable'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('membership_unavailable')
  }
  await transport.sendMessage(chatId, t(locale, 'membership.required'), {
    replyMarkup: createMembershipKeyboard(locale, getOfficialChannelUsername(env)),
  })
  return result('membership_required')
}

function replacementMethodsKeyboard(requestId: number, methods: readonly ReplacementMethod[], locale: CustomerLocale): TelegramInlineKeyboardMarkup {
  return { inline_keyboard: [
    ...methods.map((method) => [{ text: method.presentation.name[locale], callback_data: `replace:method:${requestId}:${method.id}` }]),
    [{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${requestId}` }],
  ] }
}

function maskReplacementDestination(data: Record<string, string>): string {
  return Object.entries(data).map(([key, value]) => {
    const normalized = value.trim()
    const visible = normalized.length <= 4 ? normalized : `${normalized.slice(0, 3)}••••${normalized.slice(-2)}`
    return `${key}: ${visible}`
  }).join('\n')
}

function replacementDestinationPrompt(method: ReplacementMethod, amountUsd: string, locale: CustomerLocale): string {
  const firstKey = method.destinationType === 'usdt_wallet' ? 'walletNetwork' : 'phoneNumber'
  return `${method.presentation.name[locale]} · $${formatUsdForDisplay(amountUsd)}\n${configuredDestinationPrompt(method, firstKey, locale)}`
}

async function startReplacementFlow(
  requestId: number,
  telegramReference: string,
  chatId: string,
  locale: CustomerLocale,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<TelegramUpdateResult> {
  const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
  if (!request || request.status === 'expired') {
    await transport.sendMessage(chatId, t(locale, 'replacement.expired'))
    return result('replacement_expired')
  }
  if (request.status !== 'pending_customer') {
    await transport.sendMessage(chatId, t(locale, 'replacement.expired'))
    return result('replacement_error')
  }
  const methods = await listEnabledReplacementMethods(env)
  if (methods.length === 0) throw new Error('No enabled replacement methods.')
  await transport.sendMessage(chatId, t(locale, 'replacement.choose', { amount: `$${formatUsdForDisplay(request.amountUsd)}` }), { replyMarkup: replacementMethodsKeyboard(requestId, methods, locale) })
  return result('replacement_methods')
}

function createTelegramBalanceText(
  balance: UserUsdCashbackBalance,
): string {
  const available = formatUsdForDisplay(balance.availableUsd)
  const reserved = formatUsdForDisplay(balance.reservedForWithdrawalUsd)
  const waiting = formatUsdForDisplay(balance.waitingForFundingUsd)
  const pending = formatUsdForDisplay(balance.pendingUsd)
  const paid = formatUsdForDisplay(balance.paidUsd)
  const minimum = formatUsdForDisplay(balance.minimumWithdrawalUsd)
  const reservedLine = exactDecimalAmountsEqual(
    balance.reservedForWithdrawalUsd,
    '0',
  )
    ? ''
    : `\nWithdrawal in progress: $${reserved}`
  const paidLine = exactDecimalAmountsEqual(balance.paidUsd, '0')
    ? ''
    : `\nPaid history: $${paid}`
  const eligibilityText = balance.canRequestWithdrawal
    ? '\u2705 Your available balance has reached the withdrawal minimum.'
    : `You need $${formatUsdForDisplay(balance.remainingToMinimumUsd)} more available cashback to reach the withdrawal minimum.`

  return `Cashback Balance\n\nAvailable: $${available}${reservedLine}\nWaiting for funding: $${waiting}\nPending: $${pending}${paidLine}\n\nMinimum withdrawal: $${minimum}\n\n${eligibilityText}`
}

function createBelowMinimumText(balance: UserUsdCashbackBalance): string {
  return `Your available cashback is $${formatUsdForDisplay(balance.availableUsd)}.\n\nMinimum withdrawal: $${formatUsdForDisplay(balance.minimumWithdrawalUsd)}.\nYou need $${formatUsdForDisplay(balance.remainingToMinimumUsd)} more available cashback before you can withdraw.`
}

function createChooseMethodText(balance: UserUsdCashbackBalance): string {
  return `Withdraw Cashback\n\nAvailable to withdraw: $${formatUsdForDisplay(balance.availableUsd)}\n\nChoose how you'd like to receive it:`
}

function createConfirmationText(draft: WithdrawalDraft, locale: CustomerLocale): string {
  if (!draft.expectedAmountUsd) {
    throw new Error('Withdrawal confirmation amount is missing.')
  }
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  if (allocations.length === 0 || compareExactUsd(withdrawalDraftRemainingUsd(draft), '0') !== 0) {
    throw new Error('Withdrawal allocations are incomplete.')
  }
  const lines = allocations.map((allocation) =>
    `${allocation.displayName}: $${formatUsdForDisplay(allocation.amountUsd)}`,
  )
  return `${t(locale, 'withdraw.confirm_title')}\n\n${lines.join('\n')}\n\n${t(locale, 'withdraw.confirm_total', { amount: `$${formatUsdForDisplay(draft.expectedAmountUsd)}` })}\n\n${t(locale, 'withdraw.confirm_notice')}`
}

function createRequestedText(
  amountUsd: string,
  draft: WithdrawalDraft,
  locale: CustomerLocale,
): string {
  const methods = parseWithdrawalDraftAllocations(draft.allocationPlan)
    .map((allocation) => `${allocation.displayName}: $${formatUsdForDisplay(allocation.amountUsd)}`)
    .join('\n')
  return t(locale, 'withdraw.requested', {
    amount: `$${formatUsdForDisplay(amountUsd)}`,
    methods,
  })
}

function methodKeyboard(
  methods: readonly CustomerPaymentMethod[],
  draft: WithdrawalDraft,
  locale: CustomerLocale,
): TelegramInlineKeyboardMarkup {
  const used = new Set(parseWithdrawalDraftAllocations(draft.allocationPlan)
    .map((allocation) => allocation.paymentMethodId))
  const hasAllocations = used.size > 0
  const remaining = withdrawalDraftRemainingUsd(draft)
  const buttons = methods
    .filter((method) => !used.has(method.id)
      && compareExactUsd(method.minimumAllocationUsd, remaining) <= 0)
      .map((method) => [{ text: method.presentation.name[locale], callback_data: `withdraw:method:${method.id}` }])
  return {
    inline_keyboard: [
      ...buttons,
      ...(hasAllocations ? [[{ text: t(locale, 'common.edit'), callback_data: 'withdraw:edit' }]] : []),
      [{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }],
    ],
  }
}

export function configuredDestinationPrompt(method: Pick<CustomerPaymentMethod, 'presentation'>, key: string, locale: CustomerLocale): string {
  const field = method.presentation.fields.find(item => item.key === key)
  if (!field) throw new Error('Required processor field is not configured.')
  const optional = method.presentation.version === 2 && !method.presentation.fields.find(item => item.key === key)?.required
    ? `\n${locale === 'ar' ? 'حقل اختياري: أرسل - للتخطي.' : locale === 'fr' ? 'Facultatif : envoyez - pour ignorer.' : 'Optional: send - to skip.'}` : ''
  const choices = method.presentation.version === 2
    ? method.presentation.fields.find(item => item.key === key)?.options?.map(option => `${option.value}: ${option.label[locale]}`).join('\n')
    : undefined
  return `${field.label[locale]}\n${field.help[locale]}${choices ? `\n${choices}` : ''}${optional}`
}

function allocationProgressText(draft: WithdrawalDraft, locale: CustomerLocale): string {
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  const summary = allocations.length === 0
    ? t(locale, 'withdraw.no_allocations')
    : allocations.map((allocation) =>
      `${allocation.displayName}: $${formatUsdForDisplay(allocation.amountUsd)}`,
    ).join('\n')
  return `${t(locale, 'withdraw.allocation')}\n\n${summary}\n\n${t(locale, 'withdraw.remaining', { amount: `$${formatUsdForDisplay(withdrawalDraftRemainingUsd(draft))}` })}\n\n${t(locale, 'withdraw.choose_another')}`
}

async function sendMethodChoice(
  chatId: string,
  draft: WithdrawalDraft,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
  locale: CustomerLocale,
): Promise<void> {
  const methods = await listEnabledPaymentMethods(env)
  const keyboard = methodKeyboard(methods, draft, locale)
  if (keyboard.inline_keyboard.length === 1) {
    throw new Error('No enabled payment method can cover the remaining amount.')
  }
  await transport.sendMessage(chatId, allocationProgressText(draft, locale), { replyMarkup: keyboard })
}

async function callbackPaymentMethod(
  data: string | undefined,
  env: TelegramHandlerEnv,
): Promise<CustomerPaymentMethod | null> {
  if (!data) return null
  const match = /^withdraw:method:(\d+)$/.exec(data)
  const methodId = match?.[1]
  if (methodId) return getEnabledPaymentMethod(Number(methodId), env)
  if (data === 'withdraw:usdt') return getEnabledPaymentMethodByCode('usdt_wallet', env)
  if (data === 'withdraw:topup') return getEnabledPaymentMethodByCode('mobile_topup', env)
  return null
}

async function safelyAnswerCallbackQuery(
  transport: TelegramMessageTransport,
  callbackQueryId: string,
): Promise<void> {
  try {
    await transport.answerCallbackQuery?.(callbackQueryId)
  } catch {
    // The conversational response remains safe even if Telegram cannot clear
    // the callback loading indicator.
  }
}

async function sendConfirmation(
  chatId: string,
  draft: WithdrawalDraft,
  transport: TelegramMessageTransport,
  locale: CustomerLocale,
): Promise<void> {
  await transport.sendMessage(chatId, createConfirmationText(draft, locale), {
    replyMarkup: { inline_keyboard: [[
      { text: t(locale, 'common.confirm'), callback_data: 'withdraw:confirm' },
      { text: t(locale, 'common.edit'), callback_data: 'withdraw:edit' },
      { text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' },
    ]] },
  })
}

async function handleWithdrawalCallback(
  callback: TelegramCallbackQuery,
  chatId: string,
  userId: number,
  locale: CustomerLocale,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
  balanceService: CashbackBalanceService,
  withdrawalRequestService: WithdrawalRequestService,
): Promise<TelegramUpdateResult> {
  await safelyAnswerCallbackQuery(transport, callback.id)
  const lookup = await getWithdrawalDraftForUser(userId, env)

  if (lookup.expired) {
    await transport.sendMessage(chatId, t(locale, 'withdraw.expired'))
    return result('withdrawal_expired')
  }

  const draft = lookup.draft
  if (!draft) {
    await transport.sendMessage(chatId, t(locale, 'withdraw.no_draft'))
    return result('withdrawal_no_draft')
  }

  if (callback.data === 'withdraw:cancel') {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, t(locale, 'withdraw.cancelled'), { replyMarkup: createMainReplyKeyboard(locale) })
    return result('withdrawal_cancelled')
  }

  if (callback.data === 'withdraw:edit') {
    try {
      if (!draft.expectedAmountUsd) throw new Error('Missing full balance.')
      const updated = await restartWithdrawalDraftAllocations(userId, draft.expectedAmountUsd, env)
      await sendMethodChoice(chatId, updated, env, transport, locale)
      return result('withdrawal_choose_method')
    } catch {
      await transport.sendMessage(chatId, t(locale, 'withdraw.error'))
      return result('withdrawal_error')
    }
  }

  const method = await callbackPaymentMethod(callback.data, env)
  if (method) {
    try {
      const updated = await startWithdrawalDraftAllocation(userId, method, env)
      const maximum = method.maximumAllocationUsd
        ? t(locale, 'withdraw.maximum', { amount: `$${formatUsdForDisplay(method.maximumAllocationUsd)}` })
        : ''
      await transport.sendMessage(
        chatId,
        t(locale, 'withdraw.enter_amount', {
            method: method.presentation.name[locale],
          remaining: `$${formatUsdForDisplay(withdrawalDraftRemainingUsd(updated))}`,
          minimum: `$${formatUsdForDisplay(method.minimumAllocationUsd)}`,
          maximum,
        }),
        { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } },
      )
      return result('withdrawal_enter_allocation_amount')
    } catch {
      await transport.sendMessage(chatId, t(locale, 'withdraw.method_unavailable'))
      return result('withdrawal_invalid_input')
    }
  }

  if (callback.data !== 'withdraw:confirm' || draft.stage !== 'confirm') {
    await transport.sendMessage(chatId, t(locale, 'withdraw.no_draft'))
    return result('withdrawal_no_draft')
  }

  const featureBlocked = await rejectDisabledTelegramFeature(
    'WITHDRAWAL_SUBMISSION', locale, chatId, env, transport,
  )
  if (featureBlocked) return featureBlocked

  if (!draft.expectedAmountUsd) {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, t(locale, 'withdraw.error'))
    return result('withdrawal_error')
  }

  const balance = await balanceService(userId, env)
  if (!balance.canRequestWithdrawal) {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, renderBelowMinimum(locale, balance), { replyMarkup: createMainReplyKeyboard(locale) })
    return result('withdrawal_below_minimum')
  }

  if (
    !exactDecimalAmountsEqual(
      balance.availableUsd,
      draft.expectedAmountUsd,
    )
  ) {
    const updated = await restartWithdrawalDraftAllocations(
      userId,
      balance.availableUsd,
      env,
    )
    await transport.sendMessage(chatId, t(locale, 'withdraw.balance_changed'))
    await sendMethodChoice(chatId, updated, env, transport, locale)
    return result('withdrawal_balance_changed_reallocate')
  }

  let requestResult: CreateWithdrawalRequestResult
  try {
    requestResult = await withdrawalRequestService(
      {
        userId,
        allocations: parseWithdrawalDraftAllocations(draft.allocationPlan).map((allocation) => ({
          paymentMethodId: allocation.paymentMethodId,
          amountUsd: allocation.amountUsd,
          destinationType: allocation.destinationType,
          destinationData: allocation.destinationData,
          ...(allocation.presentationRevision === undefined ? {} : { presentationRevision: allocation.presentationRevision }),
        })),
        expectedAmountUsd: draft.expectedAmountUsd,
      },
      env,
    )
  } catch {
    await transport.sendMessage(chatId, t(locale, 'withdraw.error'))
    return result('withdrawal_error')
  }

  if (
    requestResult.successful &&
    requestResult.requestedAmountUsd !== null
  ) {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(
      chatId,
      createRequestedText(
        requestResult.requestedAmountUsd,
        draft,
        locale,
      ),
      { replyMarkup: createMainReplyKeyboard(locale) },
    )
    return result('withdrawal_requested')
  }

  if (requestResult.result === 'balance_changed') {
    const updated = await restartWithdrawalDraftAllocations(
      userId,
      requestResult.availableUsd,
      env,
    )
    await transport.sendMessage(chatId, t(locale, 'withdraw.balance_changed'))
    await sendMethodChoice(chatId, updated, env, transport, locale)
    return result('withdrawal_balance_changed_reallocate')
  }

  if (requestResult.result === 'invalid_allocations') {
    const updated = await restartWithdrawalDraftAllocations(userId, balance.availableUsd, env)
    await transport.sendMessage(chatId, t(locale, 'withdraw.methods_changed'))
    await sendMethodChoice(chatId, updated, env, transport, locale)
    return result('withdrawal_balance_changed_reallocate')
  }

  if (requestResult.result === 'active_request') {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, t(locale, 'withdraw.active'))
    return result('withdrawal_active_request')
  }

  await deleteWithdrawalDraft(userId, env)
  const latestBalance = await balanceService(userId, env)
  await transport.sendMessage(chatId, renderBelowMinimum(locale, latestBalance), { replyMarkup: createMainReplyKeyboard(locale) })
  return result('withdrawal_below_minimum')
}

async function handleWithdrawalConversationInput(
  draft: WithdrawalDraft,
  text: string,
  chatId: string,
  userId: number,
  locale: CustomerLocale,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
  balanceService: CashbackBalanceService,
): Promise<TelegramUpdateResult> {
  if (draft.stage === 'choose_method') {
    await sendMethodChoice(chatId, draft, env, transport, locale)
    return result('withdrawal_choose_method')
  }

  if (draft.stage === 'confirm') {
    await sendConfirmation(chatId, draft, transport, locale)
    return result('withdrawal_confirm')
  }

  try {
    if (draft.stage === 'enter_allocation_amount') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method) throw new Error('Payment method is no longer enabled.')
      await saveWithdrawalDraftAllocationAmount(userId, text, method, env)
      if (method.destinationType === 'usdt_wallet') {
        await transport.sendMessage(chatId, configuredDestinationPrompt(method, 'walletNetwork', locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } })
        return result('withdrawal_enter_usdt_network')
      }
      if (method.destinationType === 'manual_payout' && method.presentation.version === 2) {
        const first = [...method.presentation.fields].sort((a, b) => a.order - b.order)[0]
        await transport.sendMessage(chatId, configuredDestinationPrompt(method, first.key, locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } })
        return result('withdrawal_enter_manual_field')
      }
      await transport.sendMessage(chatId, configuredDestinationPrompt(method, 'phoneNumber', locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } })
      return result('withdrawal_enter_phone_number')
    }

    if (draft.stage === 'enter_manual_field') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method || method.destinationType !== 'manual_payout' || method.presentation.version !== 2) throw new Error('Payment method is unavailable.')
      const updated = await saveManualDraftField(userId, text === '-' ? '' : text, method, env)
      if (updated.nextFieldKey) {
        await transport.sendMessage(chatId, configuredDestinationPrompt(method, updated.nextFieldKey, locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } })
        return result('withdrawal_enter_manual_field')
      }
      if (updated.draft.stage === 'confirm') {
        await sendConfirmation(chatId, updated.draft, transport, locale)
        return result('withdrawal_confirm')
      }
      await sendMethodChoice(chatId, updated.draft, env, transport, locale)
      return result('withdrawal_add_method')
    }

    if (draft.stage === 'enter_usdt_network') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method || method.destinationType !== 'usdt_wallet') throw new Error('Payment method is unavailable.')
      await saveAllocationUsdtNetwork(userId, text, method, env)
      await transport.sendMessage(
        chatId,
        configuredDestinationPrompt(method, 'walletAddress', locale),
        { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } },
      )
      return result('withdrawal_enter_usdt_address')
    }

    if (draft.stage === 'enter_phone_number') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method || method.destinationType !== 'mobile_topup') throw new Error('Payment method is unavailable.')
      await saveAllocationMobileNumber(userId, text, method, env)
      await transport.sendMessage(chatId, configuredDestinationPrompt(method, 'mobileOperator', locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: 'withdraw:cancel' }]] } })
      return result('withdrawal_enter_mobile_operator')
    }

    if (
      draft.stage === 'enter_usdt_address' ||
      draft.stage === 'enter_mobile_operator'
    ) {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method) throw new Error('Payment method is no longer enabled.')
      const updated = draft.stage === 'enter_usdt_address'
        ? await completeUsdtDraftAllocation(userId, text, method, env)
        : await completeMobileDraftAllocation(userId, text, method, env)
      if (updated.stage === 'confirm') {
        await sendConfirmation(chatId, updated, transport, locale)
        return result('withdrawal_confirm')
      }
      await sendMethodChoice(chatId, updated, env, transport, locale)
      return result('withdrawal_add_method')
    }
  } catch {
    const prompt =
      draft.stage === 'enter_allocation_amount'
        ? t(locale, 'withdraw.invalid_amount')
        : draft.stage === 'enter_usdt_network'
        ? t(locale, 'withdraw.invalid_network')
        : draft.stage === 'enter_usdt_address'
          ? t(locale, 'withdraw.invalid_wallet')
          : draft.stage === 'enter_phone_number'
            ? t(locale, 'withdraw.invalid_phone')
          : draft.stage === 'enter_manual_field'
            ? t(locale, 'withdraw.error')
            : t(locale, 'withdraw.invalid_operator')
    await transport.sendMessage(chatId, prompt)
    return result('withdrawal_invalid_input')
  }

  await transport.sendMessage(chatId, t(locale, 'withdraw.error'))
  return result('withdrawal_error')
}

const ADMIN_COMMANDS = new Set([
  '/admin_withdrawals',
  '/admin_withdrawal',
  '/admin_process',
  '/admin_reject',
  '/admin_fail',
  '/admin_paid_usdt',
  '/admin_paid_topup',
])

function adminPayoutMethodLabel(payoutMethod: string): string {
  return payoutMethod === 'usdt_wallet'
    ? 'USDT'
    : payoutMethod === 'mobile_topup'
      ? 'Mobile Top-up'
      : 'Unknown'
}

function createAdminWithdrawalListText(
  withdrawals: AdminWithdrawalSummary[],
): string {
  if (withdrawals.length === 0) {
    return 'No requested or processing withdrawals.'
  }

  return withdrawals
    .map(
      (withdrawal) =>
        `#${withdrawal.id} — $${formatUsdForDisplay(withdrawal.requestedAmountUsd)} — ${adminPayoutMethodLabel(withdrawal.payoutMethod)} — ${withdrawal.status.toUpperCase()} — ${withdrawal.requestedAt.toISOString()}`,
    )
    .join('\n')
}

function createAdminWithdrawalDetailsText(
  withdrawal: AdminWithdrawalDetails,
): string {
  const common = `Withdrawal #${withdrawal.id}\nAmount: $${formatUsdForDisplay(withdrawal.requestedAmountUsd)} USD\nStatus: ${withdrawal.status.toUpperCase()}\nMethod: ${adminPayoutMethodLabel(withdrawal.payoutMethod)}\nRequested: ${withdrawal.requestedAt.toISOString()}`

  if (withdrawal.payoutMethod === 'usdt_wallet') {
    return `${common}\nNetwork: ${withdrawal.walletNetwork ?? 'Not provided'}\nWallet: ${withdrawal.walletAddress ?? 'Not provided'}`
  }

  if (withdrawal.payoutMethod === 'mobile_topup') {
    return `${common}\nPhone: ${withdrawal.phoneNumber ?? 'Not provided'}\nOperator: ${withdrawal.mobileOperator ?? 'Not provided'}`
  }

  return common
}

function adminActionConflictText(
  action: AdminWithdrawalActionResult,
): string {
  if (action.outcome === 'not_found') {
    return 'Withdrawal request was not found.'
  }
  if (action.outcome === 'wrong_method') {
    return 'Withdrawal payout method does not match this command.'
  }

  return 'Withdrawal request is not in the required status.'
}

async function handleAdminCommand(
  command: string,
  text: string,
  chatId: string,
  adminTelegramUserId: string,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<TelegramUpdateResult> {
  const argumentsList = text.split(/\s+/).slice(1)

  try {
    if (command === '/admin_withdrawals') {
      if (argumentsList.length !== 0) {
        throw new Error('Invalid admin command syntax.')
      }
      const withdrawals = await listAdminWithdrawals(env)
      await transport.sendMessage(
        chatId,
        createAdminWithdrawalListText(withdrawals),
      )
      return result('admin_list')
    }

    if (command === '/admin_withdrawal') {
      if (argumentsList.length !== 1) {
        throw new Error('Invalid admin command syntax.')
      }
      const requestId = parseAdminWithdrawalRequestId(argumentsList[0])
      const withdrawal = await getAdminWithdrawal(requestId, env)
      await transport.sendMessage(
        chatId,
        withdrawal
          ? createAdminWithdrawalDetailsText(withdrawal)
          : 'Withdrawal request was not found.',
      )
      return result('admin_detail')
    }

    if (
      command === '/admin_process' ||
      command === '/admin_reject' ||
      command === '/admin_fail'
    ) {
      if (argumentsList.length !== 1) {
        throw new Error('Invalid admin command syntax.')
      }
      const requestId = parseAdminWithdrawalRequestId(argumentsList[0])
      const action =
        command === '/admin_process'
          ? await markWithdrawalProcessing(requestId, env)
          : command === '/admin_reject'
            ? await markWithdrawalRejected(requestId, env)
            : await markWithdrawalFailed(requestId, env)

      if (
        action.outcome !== 'updated' &&
        action.outcome !== 'already_processing' &&
        action.outcome !== 'already_rejected' &&
        action.outcome !== 'already_failed'
      ) {
        await transport.sendMessage(chatId, adminActionConflictText(action))
        return result('admin_status_conflict')
      }

      if (action.outcome === 'updated' && action.requestedAmountUsd) {
        await deliverCustomerNotifications(env, 1)
      }

      const actionLabel =
        command === '/admin_process'
          ? 'processing'
          : command === '/admin_reject'
            ? 'rejected'
            : 'failed'
      await transport.sendMessage(
        chatId,
        `Withdrawal #${requestId} is ${actionLabel}.`,
      )
      return result(
        command === '/admin_process'
          ? 'admin_processing'
          : command === '/admin_reject'
            ? 'admin_rejected'
            : 'admin_failed',
      )
    }

    if (
      command === '/admin_paid_usdt' ||
      command === '/admin_paid_topup'
    ) {
      const minimumArguments =
        command === '/admin_paid_usdt' ? 2 : 3
      const maximumArguments = minimumArguments + 1
      if (
        argumentsList.length < minimumArguments ||
        argumentsList.length > maximumArguments
      ) {
        throw new Error('Invalid admin command syntax.')
      }
      const requestId = parseAdminWithdrawalRequestId(argumentsList[0])
      const action =
        command === '/admin_paid_usdt'
          ? await markWithdrawalPaid(
              {
                payoutMethod: 'usdt_wallet',
                requestId,
                actualUsdtAmount: argumentsList[1],
                externalReference: argumentsList[2],
                processedByAdminTelegramUserId: adminTelegramUserId,
              },
              env,
            )
          : await markWithdrawalPaid(
              {
                payoutMethod: 'mobile_topup',
                requestId,
                exchangeRateUsdToDzd: argumentsList[1],
                actualDzdDelivered: argumentsList[2],
                externalReference: argumentsList[3],
                processedByAdminTelegramUserId: adminTelegramUserId,
              },
              env,
            )

      if (
        action.outcome !== 'updated' &&
        action.outcome !== 'already_paid'
      ) {
        await transport.sendMessage(chatId, adminActionConflictText(action))
        return result('admin_status_conflict')
      }

      if (action.outcome === 'updated' && action.requestedAmountUsd) {
        await deliverCustomerNotifications(env, 1)
      }

      await transport.sendMessage(
        chatId,
        action.outcome === 'already_paid'
          ? `Withdrawal #${requestId} was already paid.`
          : `Withdrawal #${requestId} marked paid.`,
      )
      return result(
        action.outcome === 'already_paid'
          ? 'admin_already_paid'
          : 'admin_paid',
      )
    }

    await transport.sendMessage(chatId, 'Unsupported admin command.')
    return result('admin_invalid_command')
  } catch {
    await transport.sendMessage(
      chatId,
      'Admin command could not be completed. Check the command syntax and request status.',
    )
    return result('admin_error')
  }
}

async function handleSupportStaffUpdate(
  update: TelegramUpdate,
  env: TelegramHandlerEnv,
  injectedTransport?: TelegramMessageTransport,
): Promise<TelegramUpdateResult | null> {
  const message = update.message
  const configuredChatId = env.TELEGRAM_SUPPORT_CHAT_ID?.trim()
  if (!message || message.chat.type !== 'supergroup' || !configuredChatId
    || String(message.chat.id).trim() !== configuredChatId) {
    return null
  }
  if (!message.from || message.from.is_bot || typeof message.text !== 'string'
    || !Number.isSafeInteger(message.message_thread_id)
    || (message.message_thread_id ?? 0) <= 0) {
    return unhandled()
  }

  const transport = injectedTransport ?? createTelegramClient(env)
  if (!transport.getChatMember) {
    console.error('Support staff validation unavailable.', {
      error_category: 'telegram_transport_configuration',
    })
    return result('support_error')
  }
  try {
    const member = await transport.getChatMember(configuredChatId, message.from.id)
    if (!isSupportStaff(member) || !isTelegramAdmin(message.from.id, env)) return unhandled()
    const operatorReference = `telegram:${String(message.from.id)}`
    const text = message.text.trim()
    if (text.split(/\s+/, 1)[0].split('@', 1)[0].toLowerCase() === '/close') {
      const ticketId = await closeSupportTicket(
        message.message_thread_id!,
        message.message_id,
        operatorReference,
        env,
      )
      if (ticketId === null) return unhandled()
      await deliverSupportOutbox(env, 3)
      return result('support_closed')
    }
    if (text.length === 0 || text.startsWith('/')) return unhandled()
    const recorded = await recordStaffSupportMessage({
      topicThreadId: message.message_thread_id!,
      sourceMessageId: message.message_id,
      body: text,
      operatorReference,
    }, env)
    if (!recorded) return unhandled()
    await deliverSupportOutbox(env, 3)
    return result('support_staff_reply')
  } catch (error) {
    console.error('Support staff update failed.', {
      error_category: error instanceof Error ? 'support_processing' : 'unexpected',
    })
    return result('support_error')
  }
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  env: TelegramHandlerEnv,
  transport?: TelegramMessageTransport,
  affiliateLinkGenerator: AffiliateLinkGenerator = generateSmartAffiliateOffers,
  orderClaimService: OrderClaimService = claimOrderForUser,
  balanceService: CashbackBalanceService = getUserUsdCashbackBalance,
  withdrawalRequestService: WithdrawalRequestService =
    createWithdrawalRequest,
  shoppingActivityRecorder: ShoppingActivityRecorder = recordShoppingOfferGenerated,
): Promise<TelegramUpdateResult> {
  const supportStaffResult = await handleSupportStaffUpdate(update, env, transport)
  if (supportStaffResult) return supportStaffResult

  const callback = update.callback_query

  if (callback) {
    if (
      typeof callback.data !== 'string' ||
      !callback.message ||
      callback.message.chat.type !== 'private'
    ) {
      return unhandled()
    }

    const chatId = String(callback.message.chat.id).trim()
    if (chatId.length === 0) {
      return unhandled()
    }

    let telegramUser = await findTelegramUser(callback.from.id, env)
    const messageTransport = transport ?? createTelegramClient(env)
    if (!telegramUser) {
      if (callback.data === 'identity:new:telegram') {
        await safelyAnswerCallbackQuery(messageTransport, callback.id)
        const featureBlocked = await rejectDisabledTelegramFeature(
          'NEW_ACCOUNT_CREATION', 'ar', chatId, env, messageTransport,
        )
        if (featureBlocked) return featureBlocked
        telegramUser = await findOrCreateTelegramUser(callback.from, env)
        try {
          await bindPendingTelegramAcquisition(telegramUser.id, String(callback.from.id), env)
        } catch {
          console.warn('Pending Telegram acquisition binding failed.', { error_category: 'acquisition_storage' })
        }
        const locale = normalizeCustomerLocale(telegramUser.locale)
        await messageTransport.sendMessage(chatId, t(locale, 'start.welcome'), { replyMarkup: createMainReplyKeyboard(locale) })
        await sendCountryPrompt(chatId, locale, messageTransport)
        return result('country_onboarding')
      }
      if (callback.data === 'identity:link:google') {
        await safelyAnswerCallbackQuery(messageTransport, callback.id)
        const featureBlocked = await rejectDisabledTelegramFeature(
          'IDENTITY_LINKING', 'ar', chatId, env, messageTransport,
        )
        if (featureBlocked) return featureBlocked
        try {
          const url = await createTelegramToGoogleLink({ telegramUserId: String(callback.from.id),
            username: callback.from.username?.trim() || null, locale: 'ar' }, env)
          await messageTransport.sendMessage(chatId, t('ar', 'identity.telegram_link_sent'), {
            replyMarkup: { inline_keyboard: [[{ text: t('ar', 'identity.telegram_link_google'), url }]] },
          })
          return result('identity_link')
        } catch {
          await messageTransport.sendMessage(chatId, t('ar', 'common.error'))
          return result('identity_link_error')
        }
      }
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      await messageTransport.sendMessage(chatId, t('ar', 'identity.telegram_question'), {
        replyMarkup: { inline_keyboard: [[{ text: t('ar', 'identity.telegram_link_google'), callback_data: 'identity:link:google' }],
          [{ text: t('ar', 'identity.telegram_create_new'), callback_data: 'identity:new:telegram' }]] },
      })
      return result('identity_onboarding')
    }
    let locale = normalizeCustomerLocale(telegramUser.locale)

    const localeSelection = /^locale:(ar|en|fr)$/.exec(callback.data)
    if (localeSelection) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const featureBlocked = await rejectDisabledTelegramFeature(
        'LOCALE_CHANGES', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      locale = localeSelection[1] as CustomerLocale
      await setTelegramUserLocale(telegramUser.id, locale, env)
      await messageTransport.sendMessage(chatId, t(locale, 'language.changed'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('language')
    }

    const countrySelection = /^country:set:([A-Z]{2})$/.exec(callback.data)
    if (countrySelection) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const featureBlocked = await rejectDisabledTelegramFeature(
        'COUNTRY_CHANGES', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      try {
        const destination = await setCustomerDestination(telegramUser.id, countrySelection[1], env)
        await messageTransport.sendMessage(chatId, t(locale, 'country.changed', {
          country: destinationCountryName(destination.code, locale),
        }), { replyMarkup: createMainReplyKeyboard(locale) })
        return result('country_changed')
      } catch (error) {
        await messageTransport.sendMessage(chatId, t(locale,
          error instanceof CustomerDestinationError && error.reason === 'unsupported'
            ? 'country.unavailable' : 'common.error'))
        return result('country_error')
      }
    }
    if (callback.data === 'claim:start') {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const blocked = await requireOfficialMembership(callback.from.id, chatId, locale, env, messageTransport)
      if (blocked) return blocked
      await messageTransport.sendMessage(chatId, t(locale, 'claim.prompt'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('help')
    }
    if (callback.data === 'country:change') {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      await sendCountryPrompt(chatId, locale, messageTransport)
      return result('country_onboarding')
    }

    if (callback.data === 'membership:recheck') {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const blocked = await requireOfficialMembership(
        callback.from.id,
        chatId,
        locale,
        env,
        messageTransport,
      )
      if (blocked) return blocked
      await messageTransport.sendMessage(chatId, t(locale, 'menu.title'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('help')
    }

    const supportCategory = /^support:preview:(order|cashback|withdrawal|other)$/.exec(callback.data)?.[1]
    if (supportCategory && isSupportCategory(supportCategory)) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const featureBlocked = await rejectDisabledTelegramFeature(
        'SUPPORT_TICKET_CREATION', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      try {
        await saveSupportDraft(telegramUser.id, supportCategory, env)
        await messageTransport.sendMessage(chatId, t(locale, 'support.message_prompt'), {
          replyMarkup: createMainReplyKeyboard(locale),
        })
        return result('support_prompt')
      } catch {
        await messageTransport.sendMessage(chatId, t(locale, 'support.unavailable'), {
          replyMarkup: createMainReplyKeyboard(locale),
        })
        return result('support_error')
      }
    }

    const orderPageCallback = /^orders:page:(\d+)$/.exec(callback.data)
    if (orderPageCallback) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      const blocked = await requireOfficialMembership(
        callback.from.id,
        chatId,
        locale,
        env,
        messageTransport,
      )
      if (blocked) return blocked
      try {
        await sendCustomerOrdersPage(
          telegramUser.id,
          Number(orderPageCallback[1]),
          chatId,
          locale,
          env,
          messageTransport,
        )
        return result('orders')
      } catch {
        await messageTransport.sendMessage(chatId, t(locale, 'orders.error'), {
          replyMarkup: createMainReplyKeyboard(locale),
        })
        return result('orders_error')
      }
    }

    if (Object.values(NAV).includes(callback.data as (typeof NAV)[keyof typeof NAV])) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      if (callback.data !== NAV.help) {
        const blocked = await requireOfficialMembership(
          callback.from.id,
          chatId,
          locale,
          env,
          messageTransport,
        )
        if (blocked) return blocked
      }
      if (callback.data === NAV.home) {
        await messageTransport.sendMessage(chatId, t(locale, 'menu.title'), { replyMarkup: createMainReplyKeyboard(locale) })
        return result('help')
      }
      if (callback.data === NAV.help) {
        await messageTransport.sendMessage(chatId, t(locale, 'help.text'), { replyMarkup: createMainReplyKeyboard(locale) })
        return result('help')
      }
      if (callback.data === NAV.cashback) {
        await messageTransport.sendMessage(chatId, t(locale, 'shop.prompt'), { replyMarkup: createMainReplyKeyboard(locale) })
        return result('help')
      }
      if (callback.data === NAV.withdraw) {
        return handleTelegramUpdate(
          { update_id: 0, message: { message_id: 0, chat: callback.message.chat, from: callback.from, text: '/withdraw' } },
          env,
          messageTransport,
          affiliateLinkGenerator,
          orderClaimService,
          balanceService,
          withdrawalRequestService,
          shoppingActivityRecorder,
        )
      }
      if (callback.data === NAV.balance) {
        try {
          const balance = await balanceService(telegramUser.id, env)
          const estimated = balanceService === getUserUsdCashbackBalance ? await getCustomerEstimatedEarnings(telegramUser.id, env) : '0'
          await messageTransport.sendMessage(chatId, renderCashbackBalance(locale, balance, estimated), { replyMarkup: createMainReplyKeyboard(locale) })
          return result('balance')
        } catch {
          await messageTransport.sendMessage(chatId, t(locale, 'balance.error'), { replyMarkup: createMainReplyKeyboard(locale) })
          return result('balance_error')
        }
      }
      if (callback.data === NAV.orders) {
        try {
          await sendCustomerOrdersPage(telegramUser.id, 1, chatId, locale, env, messageTransport)
          return result('orders')
        } catch {
          await messageTransport.sendMessage(chatId, t(locale, 'orders.error'), { replyMarkup: createMainReplyKeyboard(locale) })
          return result('orders_error')
        }
      }
      if (callback.data === NAV.withdrawals) {
        try {
          const chunks = renderCustomerWithdrawalHistoryChunks(await listCustomerWithdrawals(telegramUser.id, env), locale)
          for (let index = 0; index < chunks.length; index += 1) {
            await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: createMainReplyKeyboard(locale) } : undefined)
          }
          return result('withdrawals')
        } catch {
          await messageTransport.sendMessage(chatId, t(locale, 'withdraw.error'), { replyMarkup: createMainReplyKeyboard(locale) })
          return result('withdrawals_error')
        }
      }
    }

    const telegramReference = normalizeTelegramUserId(callback.from.id)
    const replacementStart = /^replace:start:(\d+)$/.exec(callback.data)
    if (replacementStart && telegramReference) {
      const featureBlocked = await rejectDisabledTelegramFeature(
        'PAYOUT_DESTINATION_REPLACEMENT', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      return startReplacementFlow(Number(replacementStart[1]), telegramReference, chatId, locale, env, messageTransport)
    }
    const replacementMethod = /^replace:method:(\d+):(\d+)$/.exec(callback.data)
    if (replacementMethod && telegramReference) {
      const featureBlocked = await rejectDisabledTelegramFeature(
        'PAYOUT_DESTINATION_REPLACEMENT', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      const requestId = Number(replacementMethod[1])
      const methodId = Number(replacementMethod[2])
      const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
      const methods = await listEnabledReplacementMethods(env)
      const method = methods.find((item) => item.id === methodId)
      if (!request || request.status !== 'pending_customer' || !method) {
        await messageTransport.sendMessage(chatId, t(locale, 'replacement.expired'))
        return result('replacement_error')
      }
      const saved = await saveReplacementDraft(requestId, telegramReference, methodId, {}, env)
      if (saved !== 'saved') throw new Error('Replacement draft could not be saved.')
      await messageTransport.sendMessage(chatId, replacementDestinationPrompt(method, request.amountUsd, locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${requestId}` }]] } })
      return result('replacement_destination')
    }
    const replacementConfirm = /^replace:confirm:(\d+)$/.exec(callback.data)
    if (replacementConfirm && telegramReference) {
      const featureBlocked = await rejectDisabledTelegramFeature(
        'PAYOUT_DESTINATION_REPLACEMENT', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      const requestId = Number(replacementConfirm[1])
      const draft = await getActiveReplacementDraft(telegramReference, env)
      const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
      if (!draft || draft.requestId !== requestId || !request || request.status !== 'pending_customer') {
        await messageTransport.sendMessage(chatId, t(locale, 'replacement.expired'))
        return result('replacement_expired')
      }
      const confirmation = await confirmReplacement(requestId, telegramReference, draft.paymentMethodId, draft.destinationData, crypto.randomUUID(), env)
      if (confirmation.code === 'created' || confirmation.code === 'duplicate') {
        await messageTransport.sendMessage(chatId, t(locale, 'replacement.completed', { amount: `$${formatUsdForDisplay(request.amountUsd)}` }), { replyMarkup: createMainReplyKeyboard(locale) })
        return result('replacement_completed')
      }
      await messageTransport.sendMessage(chatId, t(locale, 'replacement.invalid'))
      return result('replacement_error')
    }
    const replacementCancel = /^replace:cancel(?::(\d+))?$/.exec(callback.data)
    if (replacementCancel && telegramReference) {
      const requestId = replacementCancel[1] ? Number(replacementCancel[1]) : (await getActiveReplacementDraft(telegramReference, env))?.requestId
      if (requestId) await clearReplacementDraft(requestId, telegramReference, env)
      await messageTransport.sendMessage(chatId, t(locale, 'replacement.cancelled'), { replyMarkup: createMainReplyKeyboard(locale) })
      return result('replacement_cancelled')
    }

    try {
      return await handleWithdrawalCallback(
        callback,
        chatId,
        telegramUser.id,
        locale,
        env,
        messageTransport,
        balanceService,
        withdrawalRequestService,
      )
    } catch {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'withdraw.error'),
      )
      return result('withdrawal_error')
    }
  }

  const message = update.message
  if (
    !message ||
    typeof message.text !== 'string' ||
    message.chat.type !== 'private' ||
    !message.from
  ) {
    return unhandled()
  }

  const chatId = String(message.chat.id).trim()
  if (chatId.length === 0) {
    return unhandled()
  }

  const messageTransport = transport ?? createTelegramClient(env)
  const text = message.text.trim()
  let command = text.split(/\s+/, 1)[0].split('@', 1)[0].toLowerCase()
  const requestingTelegramUserId = normalizeTelegramUserId(
    message.from.id,
  )

  if (command === '/start' && requestingTelegramUserId) {
    const acquisition = parseTelegramAcquisitionPayload(text.split(/\s+/, 2)[1] ?? null)
    if (acquisition) {
      try {
        const existingCustomer = await findTelegramUser(message.from.id, env)
        await captureTelegramAcquisition(
          requestingTelegramUserId,
          existingCustomer?.id ?? null,
          acquisition,
          env,
        )
      } catch {
        console.warn('Telegram acquisition capture failed.', { error_category: 'acquisition_storage' })
      }
    }
  }

  if (command === '/myid') {
    if (!requestingTelegramUserId) {
      await messageTransport.sendMessage(chatId, t('ar', 'help.text'))
      return result('help')
    }

    await messageTransport.sendMessage(
      chatId,
      `Your Telegram user ID: ${requestingTelegramUserId}`,
    )
    return result('myid')
  }

  if (command === '/preview_history') {
    if (!requestingTelegramUserId || !isTelegramAdmin(requestingTelegramUserId, env)) {
      await messageTransport.sendMessage(chatId, 'Unsupported command.')
      return result('preview_history_unauthorized')
    }

    await messageTransport.sendMessage(
      chatId,
      renderCustomerOrderHistory(PREVIEW_ORDER_HISTORY),
    )
    await messageTransport.sendMessage(
      chatId,
      renderCustomerWithdrawalHistory(PREVIEW_WITHDRAWAL_HISTORY),
    )
    return result('preview_history')
  }

  if (command === '/preview_notifications') {
    if (!requestingTelegramUserId || !isTelegramAdmin(requestingTelegramUserId, env)) {
      await messageTransport.sendMessage(chatId, 'Unsupported command.')
      return result('help')
    }
    const previews: CustomerNotification[] = [
      { kind: 'order_detected', orderSuffix: '8782', amount: '2.41' },
      { kind: 'settled', orderSuffix: '4537', amount: '4.18' },
      { kind: 'available', orderSuffix: '9012', amount: '6.25' },
      { kind: 'expired', orderSuffix: '6629' },
      { kind: 'invalid', orderSuffix: '7730' },
      { kind: 'withdrawal_paid', amount: '12.40', method: 'USDT' },
      { kind: 'withdrawal_failed', amount: '5.30' },
      { kind: 'withdrawal_rejected', amount: '6.10' },
    ]
    for (const preview of previews) {
      const rendered = renderNotification(preview)
      await messageTransport.sendMessage(chatId, rendered.text, { replyMarkup: rendered.replyMarkup })
    }
    return result('help')
  }

  if (!ADMIN_COMMANDS.has(command)) {
    const existingCustomer = await findTelegramUser(message.from.id, env)
    if (!existingCustomer) {
      await messageTransport.sendMessage(chatId, t('ar', 'identity.telegram_question'), {
        replyMarkup: { inline_keyboard: [
          [{ text: t('ar', 'identity.telegram_link_google'), callback_data: 'identity:link:google' }],
          [{ text: t('ar', 'identity.telegram_create_new'), callback_data: 'identity:new:telegram' }],
        ] },
      })
      return result('identity_onboarding')
    }
  }

  if (command === '/start') {
    const user = await findOrCreateTelegramUser(message.from, env)
    const locale = normalizeCustomerLocale(user.locale)
    await messageTransport.sendMessage(chatId, t(locale, 'start.welcome'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    if (user.destinationCountryConfirmedAt === null) {
      await sendCountryPrompt(chatId, locale, messageTransport)
      return result('country_onboarding')
    }
    const blocked = await requireOfficialMembership(
      message.from.id,
      chatId,
      locale,
      env,
      messageTransport,
    )
    if (blocked) return blocked
    return result('welcome')
  }

  if (command === '/menu') {
    const user = await findOrCreateTelegramUser(message.from, env)
    const locale = normalizeCustomerLocale(user.locale)
    const blocked = await requireOfficialMembership(
      message.from.id,
      chatId,
      locale,
      env,
      messageTransport,
    )
    if (blocked) return blocked
    await messageTransport.sendMessage(chatId, t(locale, 'menu.title'), { replyMarkup: createMainReplyKeyboard(locale) })
    return result('help')
  }

  if (command === '/help') {
    const user = await findOrCreateTelegramUser(message.from, env)
    const locale = normalizeCustomerLocale(user.locale)
    await messageTransport.sendMessage(chatId, t(locale, 'help.text'), { replyMarkup: createMainReplyKeyboard(locale) })
    return result('help')
  }

  if (command === '/language') {
    const user = await findOrCreateTelegramUser(message.from, env)
    const locale = normalizeCustomerLocale(user.locale)
    await messageTransport.sendMessage(chatId, t(locale, 'language.title'), {
      replyMarkup: createLanguageKeyboard(),
    })
    return result('language')
  }

  if (ADMIN_COMMANDS.has(command)) {
    if (
      !requestingTelegramUserId ||
      !isTelegramAdmin(requestingTelegramUserId, env)
    ) {
      await messageTransport.sendMessage(chatId, 'Unsupported command.')
      return result('admin_unauthorized')
    }

    return handleAdminCommand(
      command,
      text,
      chatId,
      requestingTelegramUserId,
      env,
      messageTransport,
    )
  }

  const telegramUser = await findOrCreateTelegramUser(message.from, env)
  const locale = normalizeCustomerLocale(telegramUser.locale)
  const telegramReference = normalizeTelegramUserId(message.from.id)
  const menuAction = resolveCustomerMenuAction(text)

  if (menuAction === 'language') {
    await messageTransport.sendMessage(chatId, t(locale, 'language.title'), {
      replyMarkup: createLanguageKeyboard(),
    })
    return result('language')
  }
  if (menuAction === 'offers') {
    await messageTransport.sendMessage(chatId, t(locale, 'offers.title'), {
      replyMarkup: createOffersKeyboard(locale, getCashlyChannelLinks(env)),
    })
    return result('offers')
  }
  if (menuAction === 'support') {
    await messageTransport.sendMessage(chatId, t(locale, 'support.title'), {
      replyMarkup: createSupportCategoryKeyboard(locale),
    })
    return result('support_preview')
  }
  if (menuAction === 'how') {
    await messageTransport.sendMessage(chatId, t(locale, 'help.text'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('help')
  }
  if (menuAction === 'claim') {
    await messageTransport.sendMessage(chatId, t(locale, 'claim.prompt'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('help')
  }
  if (menuAction === 'back') command = '/menu'
  else if (menuAction === 'cancel') command = '/cancel'
  else if (menuAction === 'orders') command = '/orders'
  else if (menuAction === 'balance') command = '/balance'
  else if (menuAction === 'withdraw') command = '/withdraw'

  if (command !== '/cancel') {
    const blocked = await requireOfficialMembership(
      message.from.id,
      chatId,
      locale,
      env,
      messageTransport,
    )
    if (blocked) return blocked
  }

  if (menuAction === 'back') {
    await messageTransport.sendMessage(chatId, t(locale, 'menu.title'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('help')
  }

  if (menuAction === 'shop') {
    if (telegramUser.destinationCountryConfirmedAt === null) {
      await sendCountryPrompt(chatId, locale, messageTransport)
      return result('country_onboarding')
    }
    await messageTransport.sendMessage(chatId, t(locale, 'shop.prompt'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('help')
  }

  if (menuAction === 'account') {
    try {
      const [counts, balance, destination] = await Promise.all([
        getCustomerActivityCounts(telegramUser.id, env),
        balanceService(telegramUser.id, env),
        Promise.resolve({
          code: telegramUser.destinationCountryCode ?? DEFAULT_DESTINATION_COUNTRY_CODE,
          confirmed: telegramUser.destinationCountryConfirmedAt !== null,
        }),
      ])
      await messageTransport.sendMessage(chatId, [
        t(locale, 'account.title'),
        t(locale, 'account.language', { language: localeDisplayName(locale) }),
        t(locale, 'account.orders', { count: counts.trackedOrderCount }),
        t(locale, 'account.available', { amount: `$${formatUsdForDisplay(balance.availableUsd)}` }),
        t(locale, 'account.withdrawals', { count: counts.withdrawalCount }),
        t(locale, 'account.destination', { country: destinationCountryName(destination.code, locale) }),
      ].join('\n\n'), { replyMarkup: {
        inline_keyboard: [[{ text: t(locale, 'country.change'), callback_data: 'country:change' }]],
      } })
      if (env.CASHLY_WEB_ORIGIN?.trim()) {
        try {
          const handoffUrl = await createCustomerWebHandoff(telegramUser.id, env)
          await messageTransport.sendMessage(chatId, t(locale, 'account.open_web'), {
            replyMarkup: { inline_keyboard: [[{ text: t(locale, 'account.open_web'), url: handoffUrl }]] },
          })
        } catch {
          console.error('Customer web handoff could not be created.', { error_category: 'handoff_unavailable' })
        }
      }
      return result('account')
    } catch {
      await messageTransport.sendMessage(chatId, t(locale, 'common.error'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('balance_error')
    }
  }

  if (command === '/replace' && telegramReference) {
    const featureBlocked = await rejectDisabledTelegramFeature(
      'PAYOUT_DESTINATION_REPLACEMENT', locale, chatId, env, messageTransport,
    )
    if (featureBlocked) return featureBlocked
    const rawRequestId = text.split(/\s+/, 2)[1]
    const requestId = rawRequestId && /^\d+$/.test(rawRequestId) ? Number(rawRequestId) : 0
    if (!requestId) {
      await messageTransport.sendMessage(chatId, t(locale, 'replacement.expired'))
      return result('replacement_error')
    }
    return startReplacementFlow(requestId, telegramReference, chatId, locale, env, messageTransport)
  }

  if (telegramReference) {
    const replacementDraft = await getActiveReplacementDraft(telegramReference, env)
    if (replacementDraft) {
      const featureBlocked = await rejectDisabledTelegramFeature(
        'PAYOUT_DESTINATION_REPLACEMENT', locale, chatId, env, messageTransport,
      )
      if (featureBlocked) return featureBlocked
      const request = await getReplacementRequestForCustomer(replacementDraft.requestId, telegramReference, env)
      const methods = await listEnabledReplacementMethods(env)
      const method = methods.find((item) => item.id === replacementDraft.paymentMethodId)
      if (!request || request.status !== 'pending_customer' || !method) {
        await messageTransport.sendMessage(chatId, t(locale, 'replacement.expired'))
        return result('replacement_expired')
      }
      try {
        let destination = replacementDraft.destinationData
        if (method.destinationType === 'usdt_wallet') {
          if (!destination.walletNetwork) {
            destination = { walletNetwork: normalizeUsdtNetwork(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, configuredDestinationPrompt(method, 'walletAddress', locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_destination')
          }
          if (!destination.walletAddress) {
            destination = { walletNetwork: normalizeUsdtNetwork(destination.walletNetwork), walletAddress: normalizeUsdtWalletAddress(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, `${t(locale, 'withdraw.available', { amount: `$${formatUsdForDisplay(request.amountUsd)}` })}\n\n${method.presentation.name[locale]}\n${destination.walletNetwork}\n${maskReplacementDestination({ walletAddress: destination.walletAddress })}`, { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'replacement.confirm'), callback_data: `replace:confirm:${replacementDraft.requestId}` }], [{ text: t(locale, 'replacement.change'), callback_data: `replace:start:${replacementDraft.requestId}` }, { text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_summary')
          }
        } else {
          if (!destination.phoneNumber) {
            destination = { phoneNumber: normalizeMobilePhoneNumber(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, configuredDestinationPrompt(method, 'mobileOperator', locale), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_destination')
          }
          if (!destination.mobileOperator) {
            destination = { phoneNumber: normalizeMobilePhoneNumber(destination.phoneNumber), mobileOperator: normalizeMobileOperator(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, `${t(locale, 'withdraw.available', { amount: `$${formatUsdForDisplay(request.amountUsd)}` })}\n\n${method.presentation.name[locale]}\n${maskReplacementDestination(destination)}`, { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'replacement.confirm'), callback_data: `replace:confirm:${replacementDraft.requestId}` }], [{ text: t(locale, 'replacement.change'), callback_data: `replace:start:${replacementDraft.requestId}` }, { text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_summary')
          }
        }
      } catch {
        await messageTransport.sendMessage(chatId, t(locale, 'replacement.invalid'), { replyMarkup: { inline_keyboard: [[{ text: t(locale, 'common.cancel'), callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
        return result('replacement_error')
      }
    }
  }

  let supportState: Awaited<ReturnType<typeof getSupportConversationState>>
  try {
    supportState = await getSupportConversationState(telegramUser.id, env)
  } catch {
    supportState = { hasDraft: false, activeTicketId: null, waitingCustomer: false }
  }

  if (command === '/cancel' && supportState.hasDraft) {
    await cancelSupportDraft(telegramUser.id, env)
    await messageTransport.sendMessage(chatId, t(locale, 'support.cancelled'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('support_cancelled')
  }

  if (menuAction === null && !text.startsWith('/')
    && (supportState.hasDraft || supportState.activeTicketId !== null)) {
    const supportFeature = supportState.hasDraft ? 'SUPPORT_TICKET_CREATION' : 'SUPPORT_REPLIES'
    const featureBlocked = await rejectDisabledTelegramFeature(
      supportFeature, locale, chatId, env, messageTransport,
    )
    if (featureBlocked) return featureBlocked
    try {
      const supportMessage = await recordCustomerSupportMessage({
        userId: telegramUser.id,
        locale,
        sourceMessageId: message.message_id,
        body: text,
      }, env)
      try {
        await deliverSupportOutbox(env, 5)
      } catch {
        // The durable delivery remains queued for the next existing scheduled run.
        console.error('Immediate support delivery deferred.', {
          error_category: 'support_delivery_deferred',
        })
      }
      await messageTransport.sendMessage(
        chatId,
        t(locale, supportMessage.created ? 'support.created' : 'support.updated', {
          ticket: supportMessage.ticketId,
        }),
        { replyMarkup: createMainReplyKeyboard(locale) },
      )
      return result('support_message')
    } catch {
      await messageTransport.sendMessage(chatId, t(locale, 'support.unavailable'), {
        replyMarkup: createMainReplyKeyboard(locale),
      })
      return result('support_error')
    }
  }

  const draftLookup = await getWithdrawalDraftForUser(
    telegramUser.id,
    env,
  )

  if (command === '/orders') {
    try {
      await sendCustomerOrdersPage(telegramUser.id, 1, chatId, locale, env, messageTransport)
      return result('orders')
    } catch {
      await messageTransport.sendMessage(chatId, t(locale, 'orders.error'), { replyMarkup: createMainReplyKeyboard(locale) })
      return result('orders_error')
    }
  }

  if (command === '/withdrawals') {
    try {
      const withdrawals = await listCustomerWithdrawals(telegramUser.id, env)
      const chunks = renderCustomerWithdrawalHistoryChunks(withdrawals, locale)
      for (let index = 0; index < chunks.length; index += 1) {
        await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: createMainReplyKeyboard(locale) } : undefined)
      }
      return result('withdrawals')
    } catch {
      await messageTransport.sendMessage(chatId, t(locale, 'withdraw.error'), { replyMarkup: createMainReplyKeyboard(locale) })
      return result('withdrawals_error')
    }
  }

  if (command === '/order') {
    const submittedOrderId = text.split(/\s+/, 2)[1]
    const parsedOrderId = submittedOrderId ? parseAliExpressOrderId(submittedOrderId) : null
    if (!parsedOrderId) {
      await messageTransport.sendMessage(chatId, t(locale, 'orders.not_found'))
      return result('order_not_found')
    }
    try {
      const order = await getCustomerOrder(telegramUser.id, parsedOrderId, env)
      await messageTransport.sendMessage(chatId, order ? renderCustomerOrderDetail(order, locale) : t(locale, 'orders.not_found'), { replyMarkup: createMainReplyKeyboard(locale) })
      return result(order ? 'order_detail' : 'order_not_found')
    } catch {
      await messageTransport.sendMessage(chatId, t(locale, 'orders.not_found'), { replyMarkup: createMainReplyKeyboard(locale) })
      return result('order_not_found')
    }
  }

  if (command === '/balance') {
    try {
      const balance = await balanceService(telegramUser.id, env)
      const estimated = balanceService === getUserUsdCashbackBalance ? await getCustomerEstimatedEarnings(telegramUser.id, env) : '0'
      const balanceText = renderCashbackBalance(locale, balance, estimated)
      await messageTransport.sendMessage(chatId, balanceText, { replyMarkup: createMainReplyKeyboard(locale) })
      return result('balance')
    } catch {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'balance.error'),
        { replyMarkup: createMainReplyKeyboard(locale) },
      )
      return result('balance_error')
    }
  }

  if (command === '/withdraw') {
    const featureBlocked = await rejectDisabledTelegramFeature(
      'WITHDRAWAL_SUBMISSION', locale, chatId, env, messageTransport,
    )
    if (featureBlocked) return featureBlocked
    try {
      if (await hasActiveWithdrawalRequest(telegramUser.id, env)) {
        await deleteWithdrawalDraft(telegramUser.id, env)
        await messageTransport.sendMessage(
          chatId,
          t(locale, 'withdraw.active'),
        )
        return result('withdrawal_active_request')
      }

      const balance = await balanceService(telegramUser.id, env)
      if (!balance.canRequestWithdrawal) {
        await deleteWithdrawalDraft(telegramUser.id, env)
        await messageTransport.sendMessage(
          chatId,
          renderBelowMinimum(locale, balance),
        )
        return result('withdrawal_below_minimum')
      }

      const draft = await resetWithdrawalAllocationDraft(
        telegramUser.id,
        balance.availableUsd,
        env,
      )
      await messageTransport.sendMessage(chatId, renderWithdrawalIntro(locale, balance))
      await sendMethodChoice(chatId, draft, env, messageTransport, locale)
      return result('withdrawal_choose_method')
    } catch {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'withdraw.error'),
      )
      return result('withdrawal_error')
    }
  }

  if (command === '/cancel') {
    if (draftLookup.expired) {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'withdraw.expired'),
      )
      return result('withdrawal_expired')
    }

    if (draftLookup.draft) {
      await deleteWithdrawalDraft(telegramUser.id, env)
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'withdraw.cancelled'),
        { replyMarkup: createMainReplyKeyboard(locale) },
      )
      return result('withdrawal_cancelled')
    }

    await messageTransport.sendMessage(
      chatId,
      t(locale, 'withdraw.no_draft'),
    )
    return result('withdrawal_no_draft')
  }

  if (isLinkCandidate(text)) {
    const featureBlocked = await rejectDisabledTelegramFeature(
      'SHOP_LINK_GENERATION', locale, chatId, env, messageTransport,
    )
    if (featureBlocked) return featureBlocked
    try {
      const destination = {
        code: telegramUser.destinationCountryCode ?? DEFAULT_DESTINATION_COUNTRY_CODE,
        confirmed: telegramUser.destinationCountryConfirmedAt !== null,
        providerSupported: isProviderSupportedDestinationCountry(
          telegramUser.destinationCountryCode ?? DEFAULT_DESTINATION_COUNTRY_CODE,
        ),
      }
      if (!destination.confirmed) {
        await sendCountryPrompt(chatId, locale, messageTransport)
        return result('country_onboarding')
      }
      if (!destination.providerSupported) throw new CustomerDestinationError('unsupported')
      const generated = await affiliateLinkGenerator(text, env, destination.code)
      const offers: GeneratedAffiliateOffer[] = Array.isArray(generated)
        ? (generated as GeneratedAffiliateOffer[])
        : [{ ...generated, key: 'standard', label: '⭐ Standard Offer' }]
      try {
        await shoppingActivityRecorder(telegramUser.id, 'telegram', offers.length, env)
      } catch {
        console.warn('Telegram shopping activity capture failed.', { error_category: 'acquisition_storage' })
      }
      await messageTransport.sendMessage(chatId, t(locale, 'shop.found'), {
        replyMarkup: createOfferKeyboard(offers, locale),
      })
      return result('affiliate_link')
    } catch (error) {
      if (error instanceof CustomerDestinationError) {
        await messageTransport.sendMessage(chatId, t(locale,
          error.reason === 'onboarding_required' ? 'country.choose' : 'country.unavailable'))
        return result('affiliate_link_error')
      }
      if (isSmartAffiliateFailure(error, 'non_affiliate')) {
        await messageTransport.sendMessage(
          chatId,
          t(locale, 'shop.unavailable'),
        )
        return result('affiliate_link_error')
      }
      if (isSmartAffiliateFailure(error, 'invalid_link')) {
        await messageTransport.sendMessage(
          chatId,
          t(locale, 'shop.invalid_link'),
        )
        return result('affiliate_link_error')
      }
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'shop.error'),
      )
      return result('affiliate_link_error')
    }
  }

  const orderId = parseAliExpressOrderId(text)
  if (orderId) {
    const featureBlocked = await rejectDisabledTelegramFeature(
      'ORDER_CLAIM_SUBMISSION', locale, chatId, env, messageTransport,
    )
    if (featureBlocked) return featureBlocked
    let claimResult: ClaimOrderResult
    try {
      claimResult = await orderClaimService(
        orderId,
        telegramUser.id,
        env,
      )
    } catch {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'claim.error'),
      )
      return result('claim_error')
    }

    if (claimResult.result === 'already_claimed') {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'claim.already_claimed'),
      )
      return result('claim_already_claimed')
    }
    if (claimResult.claimStatus === 'pending') {
      const existing = claimResult.result === 'existing_claim'
      await messageTransport.sendMessage(
        chatId,
        existing
          ? t(locale, 'claim.existing_pending')
          : t(locale, 'claim.pending'),
      )
      return result(existing ? 'claim_existing_pending' : 'claim_pending')
    }
    if (claimResult.claimStatus === 'awaiting_order') {
      const existing = claimResult.result === 'existing_claim'
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'claim.awaiting'),
      )
      return result(
        existing
          ? 'claim_existing_awaiting_order'
          : 'claim_awaiting_order',
      )
    }
    if (claimResult.claimStatus === 'cancelled') {
      await messageTransport.sendMessage(
        chatId,
        t(locale, 'claim.cancelled'),
      )
      return result('claim_cancelled')
    }

    await messageTransport.sendMessage(chatId, t(locale, 'claim.expired'))
    return result('claim_expired_unverified')
  }

  if (draftLookup.expired) {
    await messageTransport.sendMessage(
      chatId,
      t(locale, 'withdraw.expired'),
    )
    return result('withdrawal_expired')
  }

  if (draftLookup.draft) {
    return handleWithdrawalConversationInput(
      draftLookup.draft,
      text,
      chatId,
      telegramUser.id,
      locale,
      env,
      messageTransport,
      balanceService,
    )
  }

  if (/^\d+$/.test(text.trim())) {
    await messageTransport.sendMessage(chatId, t(locale, 'claim.invalid'), {
      replyMarkup: createMainReplyKeyboard(locale),
    })
    return result('claim_error')
  }

  await messageTransport.sendMessage(chatId, t(locale, 'common.unknown'), {
    replyMarkup: createMainReplyKeyboard(locale),
  })
  return result('help')
}
