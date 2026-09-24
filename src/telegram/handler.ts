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
import type { WithdrawalDraft } from '../db/schema'
import { findOrCreateTelegramUser } from '../users/service'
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
  getCustomerOrder,
  listCustomerOrders,
  listCustomerWithdrawals,
} from '../history/service'
import { renderCustomerOrderDetail } from './history'
import { renderNotification, type CustomerNotification } from '../notifications/render'
import {
  deliverCustomerNotifications,
  enqueueNotificationForTelegramUser,
} from '../notifications/service'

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

export const WITHDRAWAL_BELOW_MINIMUM_KEYBOARD: TelegramInlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: 'Balance', callback_data: 'nav:balance' }, { text: '\u2705 My Orders', callback_data: 'nav:orders' }],
    [{ text: '\u23F3 Withdrawals', callback_data: 'nav:withdrawals' }, { text: 'Main Menu', callback_data: 'nav:home' }],
  ],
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
  TelegramAdminEnv

export interface TelegramMessageTransport {
  sendMessage(
    chatId: string,
    text: string,
    options?: TelegramSendMessageOptions,
  ): Promise<unknown>
  answerCallbackQuery?(callbackQueryId: string): Promise<unknown>
}

export interface TelegramUpdateResult {
  handled: boolean
  responseSent: boolean
  responseType:
    | 'welcome'
    | 'help'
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
    | null
}

export type AffiliateLinkGenerator = (
  sourceUrl: string,
  env: AffiliateLinkEnv,
) => Promise<GeneratedAffiliateLink | GeneratedAffiliateOffer[]>

function createOfferKeyboard(
  offers: GeneratedAffiliateOffer[],
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: [...offers.map((offer) => [
      { text: offer.label, url: offer.affiliateUrl },
    ]), [
      { text: '\u2705 My Orders', callback_data: NAV.orders },
      { text: 'Balance', callback_data: NAV.balance },
    ], [{ text: 'Main Menu', callback_data: NAV.home }]],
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

function result(responseType: TelegramUpdateResult['responseType']): TelegramUpdateResult {
  return { handled: true, responseSent: true, responseType }
}

function unhandled(): TelegramUpdateResult {
  return { handled: false, responseSent: false, responseType: null }
}

function replacementMethodsKeyboard(requestId: number, methods: readonly ReplacementMethod[]): TelegramInlineKeyboardMarkup {
  return { inline_keyboard: [
    ...methods.map((method) => [{ text: method.displayName, callback_data: `replace:method:${requestId}:${method.id}` }]),
    [{ text: 'Cancel replacement', callback_data: `replace:cancel:${requestId}` }],
  ] }
}

function maskReplacementDestination(data: Record<string, string>): string {
  return Object.entries(data).map(([key, value]) => {
    const normalized = value.trim()
    const visible = normalized.length <= 4 ? normalized : `${normalized.slice(0, 3)}••••${normalized.slice(-2)}`
    return `${key}: ${visible}`
  }).join('\n')
}

function replacementDestinationPrompt(method: ReplacementMethod, amountUsd: string): string {
  return method.destinationType === 'usdt_wallet'
    ? `Replacement amount: $${formatUsdForDisplay(amountUsd)}\n\n${method.displayName}\nSend the network (for example, TRC20), then send the wallet address.`
    : `Replacement amount: $${formatUsdForDisplay(amountUsd)}\n\n${method.displayName}\nSend the phone number, then the mobile operator.`
}

async function startReplacementFlow(
  requestId: number,
  telegramReference: string,
  chatId: string,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<TelegramUpdateResult> {
  const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
  if (!request || request.status === 'expired') {
    await transport.sendMessage(chatId, 'This replacement request has expired or is no longer available.')
    return result('replacement_expired')
  }
  if (request.status !== 'pending_customer') {
    await transport.sendMessage(chatId, 'This replacement request has already been completed or cancelled.')
    return result('replacement_error')
  }
  const methods = await listEnabledReplacementMethods(env)
  if (methods.length === 0) throw new Error('No enabled replacement methods.')
  await transport.sendMessage(chatId, `We couldn’t complete one part of your withdrawal.\n\nAmount needing a new payout method: $${formatUsdForDisplay(request.amountUsd)}\n\nChoose a new payment method. The amount is fixed and cashback remains reserved.`, { replyMarkup: replacementMethodsKeyboard(requestId, methods) })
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

function createConfirmationText(draft: WithdrawalDraft): string {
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
  return `Confirm withdrawal\n\n${lines.join('\n')}\n\nTOTAL: $${formatUsdForDisplay(draft.expectedAmountUsd)} USD\nRemaining: $0.00\n\nYour full available cashback balance will be reserved for this withdrawal request.`
}

function createRequestedText(
  amountUsd: string,
  draft: WithdrawalDraft,
): string {
  const methods = parseWithdrawalDraftAllocations(draft.allocationPlan)
    .map((allocation) => `${allocation.displayName}: $${formatUsdForDisplay(allocation.amountUsd)}`)
    .join('\n')
  return `\u2705 Withdrawal request received.\n\nAmount: $${formatUsdForDisplay(amountUsd)} USD\n${methods}\nStatus: Requested\n\nYour full available cashback balance has been reserved while the payout is reviewed.`
}

function methodKeyboard(
  methods: readonly CustomerPaymentMethod[],
  draft: WithdrawalDraft,
): TelegramInlineKeyboardMarkup {
  const used = new Set(parseWithdrawalDraftAllocations(draft.allocationPlan)
    .map((allocation) => allocation.paymentMethodId))
  const hasAllocations = used.size > 0
  const remaining = withdrawalDraftRemainingUsd(draft)
  const buttons = methods
    .filter((method) => !used.has(method.id)
      && compareExactUsd(method.minimumAllocationUsd, remaining) <= 0)
    .map((method) => [{ text: method.displayName, callback_data: `withdraw:method:${method.id}` }])
  return {
    inline_keyboard: [
      ...buttons,
      ...(hasAllocations ? [[{ text: 'Edit allocations', callback_data: 'withdraw:edit' }]] : []),
      [{ text: '\u274C Cancel Withdrawal', callback_data: 'withdraw:cancel' }],
    ],
  }
}

function allocationProgressText(draft: WithdrawalDraft): string {
  const allocations = parseWithdrawalDraftAllocations(draft.allocationPlan)
  const summary = allocations.length === 0
    ? 'No payout allocations yet.'
    : allocations.map((allocation) =>
      `${allocation.displayName}: $${formatUsdForDisplay(allocation.amountUsd)}`,
    ).join('\n')
  return `Withdrawal allocation\n\n${summary}\n\nRemaining: $${formatUsdForDisplay(withdrawalDraftRemainingUsd(draft))}\n\nChoose another payment method:`
}

async function sendMethodChoice(
  chatId: string,
  draft: WithdrawalDraft,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
): Promise<void> {
  const methods = await listEnabledPaymentMethods(env)
  const keyboard = methodKeyboard(methods, draft)
  if (keyboard.inline_keyboard.length === 1) {
    throw new Error('No enabled payment method can cover the remaining amount.')
  }
  await transport.sendMessage(chatId, allocationProgressText(draft), { replyMarkup: keyboard })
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
): Promise<void> {
  await transport.sendMessage(chatId, createConfirmationText(draft), {
    replyMarkup: WITHDRAWAL_CONFIRM_KEYBOARD,
  })
}

async function handleWithdrawalCallback(
  callback: TelegramCallbackQuery,
  chatId: string,
  userId: number,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
  balanceService: CashbackBalanceService,
  withdrawalRequestService: WithdrawalRequestService,
): Promise<TelegramUpdateResult> {
  await safelyAnswerCallbackQuery(transport, callback.id)
  const lookup = await getWithdrawalDraftForUser(userId, env)

  if (lookup.expired) {
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_EXPIRED_TEXT)
    return result('withdrawal_expired')
  }

  const draft = lookup.draft
  if (!draft) {
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_NO_DRAFT_TEXT)
    return result('withdrawal_no_draft')
  }

  if (callback.data === 'withdraw:cancel') {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_CANCELLED_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
    return result('withdrawal_cancelled')
  }

  if (callback.data === 'withdraw:edit') {
    try {
      if (!draft.expectedAmountUsd) throw new Error('Missing full balance.')
      const updated = await restartWithdrawalDraftAllocations(userId, draft.expectedAmountUsd, env)
      await sendMethodChoice(chatId, updated, env, transport)
      return result('withdrawal_choose_method')
    } catch {
      await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT)
      return result('withdrawal_error')
    }
  }

  const method = await callbackPaymentMethod(callback.data, env)
  if (method) {
    try {
      const updated = await startWithdrawalDraftAllocation(userId, method, env)
      const maximum = method.maximumAllocationUsd
        ? ` Maximum: $${formatUsdForDisplay(method.maximumAllocationUsd)}.`
        : ''
      await transport.sendMessage(
        chatId,
        `Enter the USD amount for ${method.displayName}.\n\nRemaining: $${formatUsdForDisplay(withdrawalDraftRemainingUsd(updated))}\nMinimum: $${formatUsdForDisplay(method.minimumAllocationUsd)}.${maximum}`,
        { replyMarkup: WITHDRAWAL_CANCEL_KEYBOARD },
      )
      return result('withdrawal_enter_allocation_amount')
    } catch {
      await transport.sendMessage(chatId, 'That payment method is unavailable or cannot be added to this withdrawal.')
      return result('withdrawal_invalid_input')
    }
  }

  if (callback.data !== 'withdraw:confirm' || draft.stage !== 'confirm') {
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_NO_DRAFT_TEXT)
    return result('withdrawal_no_draft')
  }

  if (!draft.expectedAmountUsd) {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT)
    return result('withdrawal_error')
  }

  const balance = await balanceService(userId, env)
  if (!balance.canRequestWithdrawal) {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, createBelowMinimumText(balance), { replyMarkup: WITHDRAWAL_BELOW_MINIMUM_KEYBOARD })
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
    await transport.sendMessage(chatId, 'Your available balance changed. Please allocate the new full balance again.')
    await sendMethodChoice(chatId, updated, env, transport)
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
        })),
        expectedAmountUsd: draft.expectedAmountUsd,
      },
      env,
    )
  } catch {
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT)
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
      ),
      { replyMarkup: MAIN_MENU_KEYBOARD },
    )
    return result('withdrawal_requested')
  }

  if (requestResult.result === 'balance_changed') {
    const updated = await restartWithdrawalDraftAllocations(
      userId,
      requestResult.availableUsd,
      env,
    )
    await transport.sendMessage(chatId, 'Your available balance changed. Please allocate the new full balance again.')
    await sendMethodChoice(chatId, updated, env, transport)
    return result('withdrawal_balance_changed_reallocate')
  }

  if (requestResult.result === 'invalid_allocations') {
    const updated = await restartWithdrawalDraftAllocations(userId, balance.availableUsd, env)
    await transport.sendMessage(chatId, 'The payment-method configuration changed. Please allocate your withdrawal again.')
    await sendMethodChoice(chatId, updated, env, transport)
    return result('withdrawal_balance_changed_reallocate')
  }

  if (requestResult.result === 'active_request') {
    await deleteWithdrawalDraft(userId, env)
    await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ACTIVE_TEXT)
    return result('withdrawal_active_request')
  }

  await deleteWithdrawalDraft(userId, env)
  const latestBalance = await balanceService(userId, env)
  await transport.sendMessage(chatId, createBelowMinimumText(latestBalance), { replyMarkup: WITHDRAWAL_BELOW_MINIMUM_KEYBOARD })
  return result('withdrawal_below_minimum')
}

async function handleWithdrawalConversationInput(
  draft: WithdrawalDraft,
  text: string,
  chatId: string,
  userId: number,
  env: TelegramHandlerEnv,
  transport: TelegramMessageTransport,
  balanceService: CashbackBalanceService,
): Promise<TelegramUpdateResult> {
  if (draft.stage === 'choose_method') {
    await sendMethodChoice(chatId, draft, env, transport)
    return result('withdrawal_choose_method')
  }

  if (draft.stage === 'confirm') {
    await sendConfirmation(chatId, draft, transport)
    return result('withdrawal_confirm')
  }

  try {
    if (draft.stage === 'enter_allocation_amount') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method) throw new Error('Payment method is no longer enabled.')
      await saveWithdrawalDraftAllocationAmount(userId, text, method, env)
      if (method.destinationType === 'usdt_wallet') {
        await transport.sendMessage(chatId, 'Send the USDT network you want to use. Examples: TRC20, BEP20, or ERC20.', { replyMarkup: WITHDRAWAL_CANCEL_KEYBOARD })
        return result('withdrawal_enter_usdt_network')
      }
      await transport.sendMessage(chatId, 'Send the phone number you want to top up.', { replyMarkup: WITHDRAWAL_CANCEL_KEYBOARD })
      return result('withdrawal_enter_phone_number')
    }

    if (draft.stage === 'enter_usdt_network') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method || method.destinationType !== 'usdt_wallet') throw new Error('Payment method is unavailable.')
      await saveAllocationUsdtNetwork(userId, text, method, env)
      await transport.sendMessage(
        chatId,
        'Now send your USDT wallet address.',
        { replyMarkup: WITHDRAWAL_CANCEL_KEYBOARD },
      )
      return result('withdrawal_enter_usdt_address')
    }

    if (draft.stage === 'enter_phone_number') {
      if (!draft.currentPaymentMethodId) throw new Error('Missing payment method.')
      const method = await getEnabledPaymentMethod(draft.currentPaymentMethodId, env)
      if (!method || method.destinationType !== 'mobile_topup') throw new Error('Payment method is unavailable.')
      await saveAllocationMobileNumber(userId, text, method, env)
      await transport.sendMessage(chatId, 'Now send your mobile operator.', { replyMarkup: WITHDRAWAL_CANCEL_KEYBOARD })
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
        await sendConfirmation(chatId, updated, transport)
        return result('withdrawal_confirm')
      }
      await sendMethodChoice(chatId, updated, env, transport)
      return result('withdrawal_add_method')
    }
  } catch {
    const prompt =
      draft.stage === 'enter_allocation_amount'
        ? 'Enter a valid positive USD amount within this method\'s limits and the remaining balance.'
        : draft.stage === 'enter_usdt_network'
        ? 'Send a valid non-empty USDT network name.'
        : draft.stage === 'enter_usdt_address'
          ? 'Send a valid USDT wallet address without spaces.'
          : draft.stage === 'enter_phone_number'
            ? 'Send a valid phone number.'
            : 'Send a valid mobile operator name.'
    await transport.sendMessage(chatId, prompt)
    return result('withdrawal_invalid_input')
  }

  await transport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT)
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

async function notifyCustomerSafely(
  action: AdminWithdrawalActionResult,
  transport: TelegramMessageTransport,
  text: string,
): Promise<boolean> {
  if (!action.customerTelegramUserId) {
    return false
  }

  try {
    await transport.sendMessage(action.customerTelegramUserId, text)
    return true
  } catch {
    console.warn('Telegram withdrawal notification failed.')
    return false
  }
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
        const amount = formatUsdForDisplay(action.requestedAmountUsd)
        if (command === '/admin_process') {
          await notifyCustomerSafely(
            action,
            transport,
            `\u23F3 Your $${amount} withdrawal is being processed.`,
          )
        } else {
          const kind: CustomerNotification['kind'] =
            command === '/admin_reject' ? 'withdrawal_rejected' : 'withdrawal_failed'
          if (action.customerTelegramUserId) {
            await enqueueNotificationForTelegramUser(
              action.customerTelegramUserId,
              {
                eventType: kind,
                dedupeKey: `withdrawal_${command === '/admin_reject' ? 'rejected' : 'failed'}:${action.requestId}`,
                payload: { kind, amount: action.requestedAmountUsd },
              },
              env,
            )
            await deliverCustomerNotifications(env, 1)
          }
        }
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
        if (action.customerTelegramUserId) {
          await enqueueNotificationForTelegramUser(
            action.customerTelegramUserId,
            {
              eventType: 'withdrawal_paid',
              dedupeKey: `withdrawal_paid:${action.requestId}`,
              payload: {
                kind: 'withdrawal_paid',
                amount: action.requestedAmountUsd,
                method: command === '/admin_paid_usdt' ? 'USDT' : 'Mobile Top-up',
              },
            },
            env,
          )
          await deliverCustomerNotifications(env, 1)
        }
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

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  env: TelegramHandlerEnv,
  transport?: TelegramMessageTransport,
  affiliateLinkGenerator: AffiliateLinkGenerator = generateSmartAffiliateOffers,
  orderClaimService: OrderClaimService = claimOrderForUser,
  balanceService: CashbackBalanceService = getUserUsdCashbackBalance,
  withdrawalRequestService: WithdrawalRequestService =
    createWithdrawalRequest,
): Promise<TelegramUpdateResult> {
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

    const telegramUser = await findOrCreateTelegramUser(
      callback.from,
      env,
    )
    const messageTransport = transport ?? createTelegramClient(env)

    if (Object.values(NAV).includes(callback.data as (typeof NAV)[keyof typeof NAV])) {
      await safelyAnswerCallbackQuery(messageTransport, callback.id)
      if (callback.data === NAV.home) {
        await messageTransport.sendMessage(chatId, 'Main Menu\n\nWhat would you like to do?', { replyMarkup: MAIN_MENU_KEYBOARD })
        return result('help')
      }
      if (callback.data === NAV.help) {
        await messageTransport.sendMessage(chatId, TELEGRAM_HELP_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
        return result('help')
      }
      if (callback.data === NAV.cashback) {
        await messageTransport.sendMessage(chatId, "Send me an AliExpress product link.\n\nI'll check whether cashback is available and generate your available cashback offers.", { replyMarkup: HOME_ONLY_KEYBOARD })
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
        )
      }
      if (callback.data === NAV.balance) {
        try {
          const balance = await balanceService(telegramUser.id, env)
          await messageTransport.sendMessage(chatId, createTelegramBalanceText(balance), { replyMarkup: MAIN_MENU_KEYBOARD })
          return result('balance')
        } catch {
          await messageTransport.sendMessage(chatId, TELEGRAM_BALANCE_ERROR_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
          return result('balance_error')
        }
      }
      if (callback.data === NAV.orders) {
        try {
          const chunks = renderCustomerOrderHistoryChunks(await listCustomerOrders(telegramUser.id, env))
          for (let index = 0; index < chunks.length; index += 1) {
            await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: ORDERS_NAV_KEYBOARD } : undefined)
          }
          return result('orders')
        } catch {
          await messageTransport.sendMessage(chatId, TELEGRAM_BALANCE_ERROR_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
          return result('orders_error')
        }
      }
      if (callback.data === NAV.withdrawals) {
        try {
          const chunks = renderCustomerWithdrawalHistoryChunks(await listCustomerWithdrawals(telegramUser.id, env))
          for (let index = 0; index < chunks.length; index += 1) {
            await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: WITHDRAWALS_NAV_KEYBOARD } : undefined)
          }
          return result('withdrawals')
        } catch {
          await messageTransport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
          return result('withdrawals_error')
        }
      }
    }

    const telegramReference = normalizeTelegramUserId(callback.from.id)
    const replacementStart = /^replace:start:(\d+)$/.exec(callback.data)
    if (replacementStart && telegramReference) {
      return startReplacementFlow(Number(replacementStart[1]), telegramReference, chatId, env, messageTransport)
    }
    const replacementMethod = /^replace:method:(\d+):(\d+)$/.exec(callback.data)
    if (replacementMethod && telegramReference) {
      const requestId = Number(replacementMethod[1])
      const methodId = Number(replacementMethod[2])
      const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
      const methods = await listEnabledReplacementMethods(env)
      const method = methods.find((item) => item.id === methodId)
      if (!request || request.status !== 'pending_customer' || !method) {
        await messageTransport.sendMessage(chatId, 'This replacement request is no longer available or that method is disabled.')
        return result('replacement_error')
      }
      const saved = await saveReplacementDraft(requestId, telegramReference, methodId, {}, env)
      if (saved !== 'saved') throw new Error('Replacement draft could not be saved.')
      await messageTransport.sendMessage(chatId, replacementDestinationPrompt(method, request.amountUsd), { replyMarkup: { inline_keyboard: [[{ text: 'Cancel replacement', callback_data: `replace:cancel:${requestId}` }]] } })
      return result('replacement_destination')
    }
    const replacementConfirm = /^replace:confirm:(\d+)$/.exec(callback.data)
    if (replacementConfirm && telegramReference) {
      const requestId = Number(replacementConfirm[1])
      const draft = await getActiveReplacementDraft(telegramReference, env)
      const request = await getReplacementRequestForCustomer(requestId, telegramReference, env)
      if (!draft || draft.requestId !== requestId || !request || request.status !== 'pending_customer') {
        await messageTransport.sendMessage(chatId, 'This replacement request has expired or is no longer available.')
        return result('replacement_expired')
      }
      const confirmation = await confirmReplacement(requestId, telegramReference, draft.paymentMethodId, draft.destinationData, crypto.randomUUID(), env)
      if (confirmation.code === 'created' || confirmation.code === 'duplicate') {
        await messageTransport.sendMessage(chatId, `Your new payout method has been saved for the $${formatUsdForDisplay(request.amountUsd)} payout.\n\nIt is now waiting for processing.`, { replyMarkup: MAIN_MENU_KEYBOARD })
        return result('replacement_completed')
      }
      await messageTransport.sendMessage(chatId, 'The replacement could not be completed. Please choose the method and destination again or wait for support.')
      return result('replacement_error')
    }
    const replacementCancel = /^replace:cancel(?::(\d+))?$/.exec(callback.data)
    if (replacementCancel && telegramReference) {
      const requestId = replacementCancel[1] ? Number(replacementCancel[1]) : (await getActiveReplacementDraft(telegramReference, env))?.requestId
      if (requestId) await clearReplacementDraft(requestId, telegramReference, env)
      await messageTransport.sendMessage(chatId, 'Replacement setup cancelled. The failed payout remains unchanged.', { replyMarkup: MAIN_MENU_KEYBOARD })
      return result('replacement_cancelled')
    }

    try {
      return await handleWithdrawalCallback(
        callback,
        chatId,
        telegramUser.id,
        env,
        messageTransport,
        balanceService,
        withdrawalRequestService,
      )
    } catch {
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_WITHDRAWAL_ERROR_TEXT,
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
  const command = text.split(/\s+/, 1)[0].split('@', 1)[0].toLowerCase()
  const requestingTelegramUserId = normalizeTelegramUserId(
    message.from.id,
  )

  if (command === '/myid') {
    if (!requestingTelegramUserId) {
      await messageTransport.sendMessage(chatId, TELEGRAM_HELP_TEXT)
      return result('help')
    }

    await messageTransport.sendMessage(
      chatId,
      `Your Telegram user ID: ${requestingTelegramUserId}`,
    )
    return result('myid')
  }

  if (command === '/preview_history') {
    if (requestingTelegramUserId !== '630343057') {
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
    if (requestingTelegramUserId !== '630343057') {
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

  if (command === '/start') {
    await messageTransport.sendMessage(chatId, TELEGRAM_WELCOME_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
    return result('welcome')
  }

  if (command === '/menu') {
    await messageTransport.sendMessage(chatId, 'Main Menu\n\nWhat would you like to do?', { replyMarkup: MAIN_MENU_KEYBOARD })
    return result('help')
  }

  if (command === '/help') {
    await messageTransport.sendMessage(chatId, TELEGRAM_HELP_TEXT, { replyMarkup: MAIN_MENU_KEYBOARD })
    return result('help')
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
  const telegramReference = normalizeTelegramUserId(message.from.id)

  if (command === '/replace' && telegramReference) {
    const rawRequestId = text.split(/\s+/, 2)[1]
    const requestId = rawRequestId && /^\d+$/.test(rawRequestId) ? Number(rawRequestId) : 0
    if (!requestId) {
      await messageTransport.sendMessage(chatId, 'Please use the replacement button from your support message.')
      return result('replacement_error')
    }
    return startReplacementFlow(requestId, telegramReference, chatId, env, messageTransport)
  }

  if (telegramReference) {
    const replacementDraft = await getActiveReplacementDraft(telegramReference, env)
    if (replacementDraft) {
      const request = await getReplacementRequestForCustomer(replacementDraft.requestId, telegramReference, env)
      const methods = await listEnabledReplacementMethods(env)
      const method = methods.find((item) => item.id === replacementDraft.paymentMethodId)
      if (!request || request.status !== 'pending_customer' || !method) {
        await messageTransport.sendMessage(chatId, 'This replacement request has expired or the selected method is no longer enabled.')
        return result('replacement_expired')
      }
      try {
        let destination = replacementDraft.destinationData
        if (method.destinationType === 'usdt_wallet') {
          if (!destination.walletNetwork) {
            destination = { walletNetwork: normalizeUsdtNetwork(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, 'Now send the USDT wallet address.', { replyMarkup: REPLACEMENT_CANCEL_KEYBOARD })
            return result('replacement_destination')
          }
          if (!destination.walletAddress) {
            destination = { walletNetwork: normalizeUsdtNetwork(destination.walletNetwork), walletAddress: normalizeUsdtWalletAddress(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, `Replacement amount: $${formatUsdForDisplay(request.amountUsd)}\n\nMethod: ${method.displayName}\nNetwork: ${destination.walletNetwork}\nWallet: ${maskReplacementDestination({ walletAddress: destination.walletAddress })}`, { replyMarkup: { inline_keyboard: [[{ text: 'Confirm replacement', callback_data: `replace:confirm:${replacementDraft.requestId}` }], [{ text: 'Change method', callback_data: `replace:start:${replacementDraft.requestId}` }, { text: 'Cancel', callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_summary')
          }
        } else {
          if (!destination.phoneNumber) {
            destination = { phoneNumber: normalizeMobilePhoneNumber(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, 'Now send the mobile operator name.', { replyMarkup: REPLACEMENT_CANCEL_KEYBOARD })
            return result('replacement_destination')
          }
          if (!destination.mobileOperator) {
            destination = { phoneNumber: normalizeMobilePhoneNumber(destination.phoneNumber), mobileOperator: normalizeMobileOperator(text) }
            await saveReplacementDraft(replacementDraft.requestId, telegramReference, method.id, destination, env)
            await messageTransport.sendMessage(chatId, `Replacement amount: $${formatUsdForDisplay(request.amountUsd)}\n\nMethod: ${method.displayName}\n${maskReplacementDestination(destination)}`, { replyMarkup: { inline_keyboard: [[{ text: 'Confirm replacement', callback_data: `replace:confirm:${replacementDraft.requestId}` }], [{ text: 'Change method', callback_data: `replace:start:${replacementDraft.requestId}` }, { text: 'Cancel', callback_data: `replace:cancel:${replacementDraft.requestId}` }]] } })
            return result('replacement_summary')
          }
        }
      } catch {
        await messageTransport.sendMessage(chatId, 'That destination is not valid. Please send it again or cancel the replacement.', { replyMarkup: REPLACEMENT_CANCEL_KEYBOARD })
        return result('replacement_error')
      }
    }
  }

  const draftLookup = await getWithdrawalDraftForUser(
    telegramUser.id,
    env,
  )

  if (command === '/orders') {
    try {
      const orders = await listCustomerOrders(telegramUser.id, env)
      const chunks = renderCustomerOrderHistoryChunks(orders)
      for (let index = 0; index < chunks.length; index += 1) {
        await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: ORDERS_NAV_KEYBOARD } : undefined)
      }
      return result('orders')
    } catch {
      await messageTransport.sendMessage(chatId, TELEGRAM_BALANCE_ERROR_TEXT)
      return result('orders_error')
    }
  }

  if (command === '/withdrawals') {
    try {
      const withdrawals = await listCustomerWithdrawals(telegramUser.id, env)
      const chunks = renderCustomerWithdrawalHistoryChunks(withdrawals)
      for (let index = 0; index < chunks.length; index += 1) {
        await messageTransport.sendMessage(chatId, chunks[index], index === chunks.length - 1 ? { replyMarkup: WITHDRAWALS_NAV_KEYBOARD } : undefined)
      }
      return result('withdrawals')
    } catch {
      await messageTransport.sendMessage(chatId, TELEGRAM_WITHDRAWAL_ERROR_TEXT)
      return result('withdrawals_error')
    }
  }

  if (command === '/order') {
    const submittedOrderId = text.split(/\s+/, 2)[1]
    const parsedOrderId = submittedOrderId ? parseAliExpressOrderId(submittedOrderId) : null
    if (!parsedOrderId) {
      await messageTransport.sendMessage(chatId, TELEGRAM_ORDER_NOT_FOUND_TEXT)
      return result('order_not_found')
    }
    try {
      const order = await getCustomerOrder(telegramUser.id, parsedOrderId, env)
      await messageTransport.sendMessage(chatId, order ? renderCustomerOrderDetail(order) : TELEGRAM_ORDER_NOT_FOUND_TEXT, order ? { replyMarkup: ORDER_DETAIL_NAV_KEYBOARD } : { replyMarkup: MAIN_MENU_KEYBOARD })
      return result(order ? 'order_detail' : 'order_not_found')
    } catch {
      await messageTransport.sendMessage(chatId, TELEGRAM_ORDER_NOT_FOUND_TEXT)
      return result('order_not_found')
    }
  }

  if (command === '/balance') {
    try {
      const balance = await balanceService(telegramUser.id, env)
      const balanceText = createTelegramBalanceText(balance)
      await messageTransport.sendMessage(chatId, balanceText, { replyMarkup: MAIN_MENU_KEYBOARD })
      return result('balance')
    } catch {
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_BALANCE_ERROR_TEXT,
        { replyMarkup: MAIN_MENU_KEYBOARD },
      )
      return result('balance_error')
    }
  }

  if (command === '/withdraw') {
    try {
      if (await hasActiveWithdrawalRequest(telegramUser.id, env)) {
        await deleteWithdrawalDraft(telegramUser.id, env)
        await messageTransport.sendMessage(
          chatId,
          TELEGRAM_WITHDRAWAL_ACTIVE_TEXT,
        )
        return result('withdrawal_active_request')
      }

      const balance = await balanceService(telegramUser.id, env)
      if (!balance.canRequestWithdrawal) {
        await deleteWithdrawalDraft(telegramUser.id, env)
        await messageTransport.sendMessage(
          chatId,
          createBelowMinimumText(balance),
          { replyMarkup: WITHDRAWAL_BELOW_MINIMUM_KEYBOARD },
        )
        return result('withdrawal_below_minimum')
      }

      const draft = await resetWithdrawalAllocationDraft(
        telegramUser.id,
        balance.availableUsd,
        env,
      )
      await messageTransport.sendMessage(chatId, createChooseMethodText(balance))
      await sendMethodChoice(chatId, draft, env, messageTransport)
      return result('withdrawal_choose_method')
    } catch {
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_WITHDRAWAL_ERROR_TEXT,
      )
      return result('withdrawal_error')
    }
  }

  if (command === '/cancel') {
    if (draftLookup.expired) {
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_WITHDRAWAL_EXPIRED_TEXT,
      )
      return result('withdrawal_expired')
    }

    if (draftLookup.draft) {
      await deleteWithdrawalDraft(telegramUser.id, env)
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_WITHDRAWAL_CANCELLED_TEXT,
      )
      return result('withdrawal_cancelled')
    }

    await messageTransport.sendMessage(
      chatId,
      TELEGRAM_WITHDRAWAL_NO_DRAFT_TEXT,
    )
    return result('withdrawal_no_draft')
  }

  if (isLinkCandidate(text)) {
    try {
      const generated = await affiliateLinkGenerator(text, env)
      const offers: GeneratedAffiliateOffer[] = Array.isArray(generated)
        ? (generated as GeneratedAffiliateOffer[])
        : [{ ...generated, key: 'standard', label: '⭐ Standard Offer' }]
      await messageTransport.sendMessage(chatId, '💰 Cashback offers found\n\nChoose an available offer below:', {
        replyMarkup: createOfferKeyboard(offers),
      })
      return result('affiliate_link')
    } catch (error) {
      if (isSmartAffiliateFailure(error, 'non_affiliate')) {
        await messageTransport.sendMessage(
          chatId,
          "❌ Cashback isn't available for this product in Algeria right now.\n\nTry sending another AliExpress product.",
        )
        return result('affiliate_link_error')
      }
      if (isSmartAffiliateFailure(error, 'invalid_link')) {
        await messageTransport.sendMessage(
          chatId,
          "⚠️ I couldn't recognize this AliExpress product link.\n\nPlease share the product directly from AliExpress and try again.",
        )
        return result('affiliate_link_error')
      }
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_AFFILIATE_LINK_ERROR_TEXT,
      )
      return result('affiliate_link_error')
    }
  }

  const orderId = parseAliExpressOrderId(text)
  if (orderId) {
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
        TELEGRAM_ORDER_ERROR_TEXT,
      )
      return result('claim_error')
    }

    if (claimResult.result === 'already_claimed') {
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_ORDER_ALREADY_CLAIMED_TEXT,
      )
      return result('claim_already_claimed')
    }
    if (claimResult.claimStatus === 'pending') {
      const existing = claimResult.result === 'existing_claim'
      await messageTransport.sendMessage(
        chatId,
        existing
          ? TELEGRAM_ORDER_EXISTING_PENDING_TEXT
          : TELEGRAM_ORDER_PENDING_TEXT,
      )
      return result(existing ? 'claim_existing_pending' : 'claim_pending')
    }
    if (claimResult.claimStatus === 'awaiting_order') {
      const existing = claimResult.result === 'existing_claim'
      await messageTransport.sendMessage(
        chatId,
        TELEGRAM_ORDER_AWAITING_TEXT,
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
        TELEGRAM_ORDER_CANCELLED_TEXT,
      )
      return result('claim_cancelled')
    }

    await messageTransport.sendMessage(chatId, TELEGRAM_ORDER_EXPIRED_TEXT)
    return result('claim_expired_unverified')
  }

  if (draftLookup.expired) {
    await messageTransport.sendMessage(
      chatId,
      TELEGRAM_WITHDRAWAL_EXPIRED_TEXT,
    )
    return result('withdrawal_expired')
  }

  if (draftLookup.draft) {
    return handleWithdrawalConversationInput(
      draftLookup.draft,
      text,
      chatId,
      telegramUser.id,
      env,
      messageTransport,
      balanceService,
    )
  }

  await messageTransport.sendMessage(chatId, TELEGRAM_HELP_TEXT)
  return result('help')
}
