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
}

export type CustomerOrderStatus = 'processing' | 'available' | 'withdrawal_in_progress' | 'withdrawn' | 'not_eligible' | 'mixed'

export interface CustomerOrderResponseItem {
  merchant: 'AliExpress'
  reference: string
  date: string
  status: CustomerOrderStatus
  items: Array<{ status: Exclude<CustomerOrderStatus, 'mixed'>; amountUsd?: string }>
  summary: {
    processingUsd?: string
    availableUsd?: string
    withdrawalInProgressUsd?: string
    withdrawnUsd?: string
  }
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
}

export interface CustomerAccountResponse {
  locale: PublicLocale
  counts: CustomerWebCounts
  cashback: CustomerWebBalance
}

export interface CustomerMeResponse {
  authenticated: true
  locale: PublicLocale
}
