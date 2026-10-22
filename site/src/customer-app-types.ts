import type { PublicLocale } from './i18n'

export interface CustomerWebBalance {
  availableUsd: string
  processingUsd: string
  totalUsd: string
  paidUsd: string
  minimumWithdrawalUsd: string
  canRequestWithdrawal: boolean
  remainingToMinimumUsd: string
  excludedNonUsdItemCount: number
}

export interface CustomerWebCounts {
  trackedOrderCount: number
  withdrawalCount: number
}

export interface CustomerDashboardResponse {
  locale: PublicLocale
  balance: CustomerWebBalance
  counts: CustomerWebCounts
  destination: CustomerDestinationResponse
  estimatedEarningsUsd: string
}

export interface CustomerDestinationResponse {
  code: string
  confirmed: boolean
  providerSupported: boolean
  confirmedAt?: string | null
}

export type CustomerOrderStatus = 'awaiting_order' | 'tracking' | 'waiting_for_funding' | 'available' | 'withdrawal_in_progress' | 'paid' | 'not_eligible' | 'mixed'

export type CustomerOrderMilestone =
  | { type: 'step'; step: 1 | 2 | 3 | 4 | 5 | 6 | 7 }
  | { type: 'exception'; reason: 'verification_expired' | 'not_eligible' | 'reversed' }
  | { type: 'mixed' }

export interface CustomerOrderResponseItem {
  merchant: 'AliExpress'
  reference: string
  detailReference?: string
  date: string
  status: CustomerOrderStatus
  milestone: CustomerOrderMilestone
  items: Array<{ status: Exclude<CustomerOrderStatus, 'mixed'>; milestone: CustomerOrderMilestone; amountUsd?: string; estimatedAmountUsd?: string }>
  summary: {
    estimatedUsd?: string
    confirmedPendingUsd?: string
    availableUsd?: string
    withdrawalInProgressUsd?: string
    withdrawnUsd?: string
  }
}

export interface CustomerWithdrawalOptions {
  availableUsd: string
  minimumUsd: string
  canRequest: boolean
  remainingUsd: string
  methods: Array<{
    id: number; code: string; displayName: string; payoutCurrency: string
    minimumAllocationUsd: string; maximumAllocationUsd: string | null
    destinationType: 'usdt_wallet' | 'mobile_topup' | 'manual_payout'; customerInstructions: string
    presentationRevision?: number
    fields: CustomerWithdrawalField[]
  }>
}

export interface CustomerReplacementOptions {
  requests: Array<{
    reference: string
    amountUsd: string
    status: 'pending_customer'
    expiresAt: string
    previousMethodName?: string
    maskedDestination?: string
  }>
  methods: Array<{
    id: number
    code: string
    displayName: string
    payoutCurrency: string
    destinationType: 'usdt_wallet' | 'mobile_topup'
    customerInstructions: string
    fields: CustomerWithdrawalField[]
  }>
}

export interface CustomerWithdrawalField {
  key: string
  label: string
  help: string
  order: number
  required: boolean
  inputType: 'text' | 'tel' | 'number' | 'select'
  maxLength: number
  options?: Array<{ value: string; label: string }>
}

export interface CustomerOrdersResponse {
  items: CustomerOrderResponseItem[]
  page: number
  totalPages: number
  total: number
}

export interface CustomerCashbackResponse {
  locale: PublicLocale
  balance: CustomerWebBalance
}

export type CustomerWithdrawalStatus = 'requested' | 'processing' | 'paid' | 'unsuccessful' | 'cancelled'

export interface CustomerWithdrawalsResponse {
  locale: PublicLocale
  items: Array<{
    amountUsd: string
    status: CustomerWithdrawalStatus
    method: 'usdt' | 'mobile_top_up' | 'split'
    methodContext?: string
    requestedDate: string
  }>
  options?: CustomerWithdrawalOptions
  replacements?: CustomerReplacementOptions
}

export interface CustomerAccountResponse {
  locale: PublicLocale
  counts: CustomerWebCounts
  cashback: CustomerWebBalance
  destination: CustomerDestinationResponse
  signInMethods?: { telegram: boolean; google: boolean }
}

export interface CustomerMeResponse {
  cacheScope?: string
  authenticated: true
  locale: PublicLocale
  destinationCountryCode: string
  destinationCountryConfirmed: boolean
  unreadNotificationCount: number
}

export type CustomerSupportStatus = 'open' | 'waiting_customer' | 'waiting_staff' | 'closed'
export type CustomerSupportCategory = 'order' | 'cashback' | 'withdrawal' | 'other'
export interface CustomerSupportTicket {
  reference: string; category: CustomerSupportCategory; status: CustomerSupportStatus
  createdAt: string; updatedAt: string
}
export interface CustomerSupportListResponse { items: CustomerSupportTicket[] }
export interface CustomerSupportDetailResponse {
  ticket: CustomerSupportTicket
  messages: Array<{ sequence: number; direction: 'customer' | 'staff'; body: string; createdAt: string }>
}

export interface CustomerNotificationInboxResponse {
  items: Array<{
    id:number;eventType: string; title: string; body: string; createdAt: string; ctaPath: string
    amount: string | null; currency: string | null
    readAt:string|null;unread:boolean
  }>
  page: number; totalPages: number; total: number
}
