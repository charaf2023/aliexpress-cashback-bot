export const FEATURE_CONTROL_IDS = [
  'CUSTOMER_MUTATIONS',
  'SHOP_LINK_GENERATION',
  'ORDER_CLAIM_SUBMISSION',
  'SUPPORT_TICKET_CREATION',
  'SUPPORT_REPLIES',
  'WITHDRAWAL_SUBMISSION',
  'PAYOUT_DESTINATION_REPLACEMENT',
  'NEW_ACCOUNT_CREATION',
  'GOOGLE_SIGN_IN',
  'TELEGRAM_SIGN_IN',
  'IDENTITY_LINKING',
  'COUNTRY_CHANGES',
  'LOCALE_CHANGES',
  'TELEGRAM_CUSTOMER_MUTATIONS',
  'SINGLE_ORDER_RECHECK',
  'MANUAL_FULL_SYNC',
  'SCHEDULED_PAYMENT_DISCOVERY',
  'SCHEDULED_LIFECYCLE_SYNC',
  'SCHEDULED_INVALID_RECONCILIATION',
] as const

export type FeatureControlId = typeof FEATURE_CONTROL_IDS[number]
export type FeatureControlFailPolicy = 'open' | 'closed'

export interface FeatureControlDefinition {
  id: FeatureControlId
  adminLabel: string
  group: 'Global' | 'Shopping' | 'Account & Auth' | 'Support' | 'Withdrawals' | 'Telegram' | 'AliExpress' | 'Scheduled AliExpress'
  description: string
  customerOutageCategory: 'customer_mutations' | 'shopping' | 'account' | 'support' | 'withdrawals' | 'telegram' | 'provider' | 'scheduled_provider'
  failPolicy: FeatureControlFailPolicy
  overriddenByCustomerMutations: boolean
}

export const FEATURE_CONTROL_REGISTRY: Readonly<Record<FeatureControlId, FeatureControlDefinition>> = {
  CUSTOMER_MUTATIONS: {
    id: 'CUSTOMER_MUTATIONS', adminLabel: 'Customer mutations / Read-only mode', group: 'Global',
    description: 'Stops new customer mutations while keeping customer reads, Admin, provider synchronization, and existing processing available.',
    customerOutageCategory: 'customer_mutations', failPolicy: 'open', overriddenByCustomerMutations: false,
  },
  SHOP_LINK_GENERATION: {
    id: 'SHOP_LINK_GENERATION', adminLabel: 'Cashback link generation', group: 'Shopping',
    description: 'Stops new AliExpress cashback-link generation on Website and Telegram.',
    customerOutageCategory: 'shopping', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  ORDER_CLAIM_SUBMISSION: {
    id: 'ORDER_CLAIM_SUBMISSION', adminLabel: 'Add Order submissions', group: 'Shopping',
    description: 'Stops new parent Order ID claims without changing existing claims.',
    customerOutageCategory: 'shopping', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  SUPPORT_TICKET_CREATION: {
    id: 'SUPPORT_TICKET_CREATION', adminLabel: 'New support tickets', group: 'Support',
    description: 'Stops creation of new customer support tickets.',
    customerOutageCategory: 'support', failPolicy: 'open', overriddenByCustomerMutations: true,
  },
  SUPPORT_REPLIES: {
    id: 'SUPPORT_REPLIES', adminLabel: 'Support replies', group: 'Support',
    description: 'Stops new customer replies to existing support tickets.',
    customerOutageCategory: 'support', failPolicy: 'open', overriddenByCustomerMutations: true,
  },
  WITHDRAWAL_SUBMISSION: {
    id: 'WITHDRAWAL_SUBMISSION', adminLabel: 'New withdrawal submissions', group: 'Withdrawals',
    description: 'Stops new withdrawal requests; existing withdrawal processing continues.',
    customerOutageCategory: 'withdrawals', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  PAYOUT_DESTINATION_REPLACEMENT: {
    id: 'PAYOUT_DESTINATION_REPLACEMENT', adminLabel: 'Payout destination replacements', group: 'Withdrawals',
    description: 'Stops new replacement-destination submissions without changing existing withdrawals.',
    customerOutageCategory: 'withdrawals', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  NEW_ACCOUNT_CREATION: {
    id: 'NEW_ACCOUNT_CREATION', adminLabel: 'New account creation', group: 'Account & Auth',
    description: 'Stops creation of new canonical customer accounts while existing identities can still sign in.',
    customerOutageCategory: 'account', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  GOOGLE_SIGN_IN: {
    id: 'GOOGLE_SIGN_IN', adminLabel: 'Google sign-in', group: 'Account & Auth',
    description: 'Stops new Google OAuth starts without invalidating existing customer sessions.',
    customerOutageCategory: 'account', failPolicy: 'open', overriddenByCustomerMutations: false,
  },
  TELEGRAM_SIGN_IN: {
    id: 'TELEGRAM_SIGN_IN', adminLabel: 'Telegram sign-in', group: 'Account & Auth',
    description: 'Stops new Telegram Website sign-in starts without disabling the Telegram bot or notifications.',
    customerOutageCategory: 'account', failPolicy: 'open', overriddenByCustomerMutations: false,
  },
  IDENTITY_LINKING: {
    id: 'IDENTITY_LINKING', adminLabel: 'Identity linking', group: 'Account & Auth',
    description: 'Stops linking Google or Telegram identities to existing canonical customers.',
    customerOutageCategory: 'account', failPolicy: 'closed', overriddenByCustomerMutations: true,
  },
  COUNTRY_CHANGES: {
    id: 'COUNTRY_CHANGES', adminLabel: 'Country changes', group: 'Account & Auth',
    description: 'Stops persisted shopping-country changes while account and order reads remain available.',
    customerOutageCategory: 'account', failPolicy: 'open', overriddenByCustomerMutations: true,
  },
  LOCALE_CHANGES: {
    id: 'LOCALE_CHANGES', adminLabel: 'Language changes', group: 'Account & Auth',
    description: 'Stops persisted customer language changes without affecting current-language rendering.',
    customerOutageCategory: 'account', failPolicy: 'open', overriddenByCustomerMutations: true,
  },
  TELEGRAM_CUSTOMER_MUTATIONS: {
    id: 'TELEGRAM_CUSTOMER_MUTATIONS', adminLabel: 'Telegram customer mutations', group: 'Telegram',
    description: 'Stops customer mutations through Telegram while keeping read-only bot commands and delivery available.',
    customerOutageCategory: 'telegram', failPolicy: 'open', overriddenByCustomerMutations: true,
  },
  SINGLE_ORDER_RECHECK: {
    id: 'SINGLE_ORDER_RECHECK', adminLabel: 'Single-order re-check', group: 'AliExpress',
    description: 'Stops new Admin provider re-check requests without affecting order reads or stored provider data.',
    customerOutageCategory: 'provider', failPolicy: 'closed', overriddenByCustomerMutations: false,
  },
  MANUAL_FULL_SYNC: {
    id: 'MANUAL_FULL_SYNC', adminLabel: 'Manual full sync', group: 'AliExpress',
    description: 'Stops manual AliExpress synchronization without affecting scheduled synchronization.',
    customerOutageCategory: 'provider', failPolicy: 'closed', overriddenByCustomerMutations: false,
  },
  SCHEDULED_PAYMENT_DISCOVERY: {
    id: 'SCHEDULED_PAYMENT_DISCOVERY', adminLabel: 'Payment discovery', group: 'Scheduled AliExpress',
    description: 'Skips the scheduled payment-discovery provider job while leaving unrelated delivery work running.',
    customerOutageCategory: 'scheduled_provider', failPolicy: 'closed', overriddenByCustomerMutations: false,
  },
  SCHEDULED_LIFECYCLE_SYNC: {
    id: 'SCHEDULED_LIFECYCLE_SYNC', adminLabel: 'Lifecycle synchronization', group: 'Scheduled AliExpress',
    description: 'Skips the scheduled lifecycle synchronization before provider lease and API work.',
    customerOutageCategory: 'scheduled_provider', failPolicy: 'closed', overriddenByCustomerMutations: false,
  },
  SCHEDULED_INVALID_RECONCILIATION: {
    id: 'SCHEDULED_INVALID_RECONCILIATION', adminLabel: 'Invalid-order reconciliation', group: 'Scheduled AliExpress',
    description: 'Skips the scheduled invalid-order reconciliation before provider and reconciliation work.',
    customerOutageCategory: 'scheduled_provider', failPolicy: 'closed', overriddenByCustomerMutations: false,
  },
}

export function isFeatureControlId(value: unknown): value is FeatureControlId {
  return typeof value === 'string' && (FEATURE_CONTROL_IDS as readonly string[]).includes(value)
}
