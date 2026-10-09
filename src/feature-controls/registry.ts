export const FEATURE_CONTROL_IDS = [
  'CUSTOMER_MUTATIONS',
  'SHOP_LINK_GENERATION',
  'ORDER_CLAIM_SUBMISSION',
  'SUPPORT_TICKET_CREATION',
  'SUPPORT_REPLIES',
  'WITHDRAWAL_SUBMISSION',
  'PAYOUT_DESTINATION_REPLACEMENT',
] as const

export type FeatureControlId = typeof FEATURE_CONTROL_IDS[number]
export type FeatureControlFailPolicy = 'open' | 'closed'

export interface FeatureControlDefinition {
  id: FeatureControlId
  adminLabel: string
  group: 'Global' | 'Shopping' | 'Support' | 'Withdrawals'
  description: string
  customerOutageCategory: 'customer_mutations' | 'shopping' | 'support' | 'withdrawals'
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
}

export function isFeatureControlId(value: unknown): value is FeatureControlId {
  return typeof value === 'string' && (FEATURE_CONTROL_IDS as readonly string[]).includes(value)
}
