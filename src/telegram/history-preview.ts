import type {
  CustomerOrderHistoryItem,
  CustomerWithdrawalHistoryItem,
} from './history'

export const PREVIEW_ORDER_HISTORY: readonly CustomerOrderHistoryItem[] = [
  { orderId: '9900000000008782', date: '17 Aug 2026', status: 'pending', items: [{ status: 'pending', amount: '2.41' }] },
  { orderId: '9900000000004537', date: '14 Aug 2026', status: 'waiting_for_funding', items: [{ status: 'waiting_for_funding', amount: '4.18' }] },
  { orderId: '9900000000009012', date: '08 Aug 2026', status: 'available', items: [{ status: 'available', amount: '6.25' }] },
  { orderId: '9900000000007741', date: '02 Aug 2026', status: 'paid', items: [{ status: 'paid', amount: '3.70' }] },
  { orderId: '9900000000001234', date: '01 Aug 2026', status: 'mixed', items: [{ status: 'pending', amount: '0.60' }, { status: 'pending', amount: '0.60' }, { status: 'available', amount: '2.80' }], summary: { pending: '1.20', available: '2.80' } },
  { orderId: '9900000000005518', date: '18 Aug 2026', status: 'awaiting_order' },
  { orderId: '9900000000006629', date: '10 Aug 2026', status: 'expired_unverified' },
  { orderId: '9900000000007730', date: '07 Aug 2026', status: 'non_eligible' },
]

export const PREVIEW_WITHDRAWAL_HISTORY: readonly CustomerWithdrawalHistoryItem[] = [
  { amountUsd: '12.40', status: 'paid', method: 'usdt_wallet', network: 'TRC20', destination: 'TPreviewWalletAddressA81F', requestedDate: '12 Aug 2026' },
  { amountUsd: '7.80', status: 'processing', method: 'mobile_topup', destination: '+2130000002841', requestedDate: '16 Aug 2026' },
  { amountUsd: '5.30', status: 'failed', method: 'usdt_wallet', network: 'TRC20', destination: 'TPreviewWalletAddress71C2', requestedDate: '03 Aug 2026' },
  { amountUsd: '6.10', status: 'rejected', method: 'mobile_topup', destination: '+2130000006531', requestedDate: '28 Jul 2026' },
]
