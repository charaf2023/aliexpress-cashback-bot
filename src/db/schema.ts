import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigserial,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  pgSchema,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const adminActionsApi = pgSchema('admin_actions_api')

export const adminActionAudit = adminActionsApi.table('admin_action_audit', {
  id: serial('id').primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  actorSubject: text('actor_subject').notNull(),
  actorEmail: text('actor_email'),
  actorRole: text('actor_role').notNull(),
  actionType: text('action_type').notNull(),
  targetType: text('target_type').notNull(),
  targetReference: text('target_reference'),
  requestId: text('request_id').notNull(),
  idempotencyKey: text('idempotency_key'),
  reason: text('reason'),
  outcome: text('outcome').notNull(),
  beforeState: text('before_state'),
  afterState: text('after_state'),
  errorCategory: text('error_category'),
})

export const adminActionIdempotency = adminActionsApi.table('admin_action_idempotency', {
  id: serial('id').primaryKey(),
  actorSubject: text('actor_subject').notNull(),
  actionType: text('action_type').notNull(),
  targetType: text('target_type').notNull(),
  targetReference: text('target_reference'),
  idempotencyKey: text('idempotency_key').notNull(),
  status: text('status').default('in_progress').notNull(),
  requestId: text('request_id').notNull(),
  responseCode: integer('response_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
})

export const businessSettingVersions = adminActionsApi.table('business_setting_versions', {
  id: serial('id').primaryKey(),
  settingCode: text('setting_code').notNull(),
  numericValue: numeric('numeric_value', { mode: 'string', precision: 24, scale: 6 }),
  integerValue: integer('integer_value'),
  effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull(),
  effectiveTo: timestamp('effective_to', { withTimezone: true }),
  actorSubject: text('actor_subject').notNull(),
  actorEmail: text('actor_email'),
  actorRole: text('actor_role').notNull(),
  reason: text('reason').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const featureControlVersions = adminActionsApi.table('feature_control_versions', {
  id: serial('id').primaryKey(),
  featureId: text('feature_id').notNull(),
  enabled: boolean('enabled').notNull(),
  effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
  effectiveTo: timestamp('effective_to', { withTimezone: true }),
  disabledUntil: timestamp('disabled_until', { withTimezone: true }),
  actorSubject: text('actor_subject').notNull(),
  actorEmail: text('actor_email'),
  actorRole: text('actor_role').notNull(),
  reason: text('reason').notNull(),
  incidentReference: text('incident_reference'),
  idempotencyKey: text('idempotency_key').notNull(),
  transitionSource: text('transition_source').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  telegramUserId: text('telegram_user_id').unique(),
  telegramUsername: text('telegram_username'),
  accountClosedAt: timestamp('account_closed_at', { withTimezone: true }),
  accountState: text('account_state').default('active').notNull(),
  locale: text('locale').default('ar').notNull(),
  destinationCountryCode: text('destination_country_code').default('DZ').notNull(),
  destinationCountryConfirmedAt: timestamp('destination_country_confirmed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}, (table) => [
  index('users_created_at_id_idx').on(table.createdAt, table.id),
  check('users_locale_valid', sql`${table.locale} in ('ar', 'en', 'fr')`),
  check('users_destination_country_code_valid', sql`${table.destinationCountryCode} ~ '^[A-Z]{2}$'`),
])

export const customerIdentities = pgTable(
  'customer_identities',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    provider: text('provider').notNull(),
    providerSubject: text('provider_subject'),
    providerUserId: text('provider_user_id'),
    historicalProviderSubject: text('historical_provider_subject'),
    historicalProviderUserId: text('historical_provider_user_id'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    verifiedEmail: text('verified_email'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('customer_identities_user_provider_unique').on(table.userId, table.provider),
    uniqueIndex('customer_identities_provider_subject_unique')
      .on(table.provider, table.providerSubject)
      .where(sql`${table.providerSubject} is not null`),
    uniqueIndex('customer_identities_provider_user_id_unique')
      .on(table.provider, table.providerUserId)
      .where(sql`${table.providerUserId} is not null`),
    index('customer_identities_user_id_idx').on(table.userId, table.id),
  ],
)

export const customerOidcFlows = pgTable('customer_oidc_flows', {
  stateHash: text('state_hash').primaryKey(),
  verifierHash: text('verifier_hash').notNull(),
  nonceHash: text('nonce_hash').notNull(),
  provider: text('provider').default('telegram').notNull(),
  purpose: text('purpose').default('login').notNull(),
  targetUserId: integer('target_user_id').references(() => users.id),
  pendingIdentityId: bigint('pending_identity_id', { mode: 'number' }),
  returnPath: text('return_path').default('/').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, (table) => [
  index('customer_oidc_flows_expiry_idx').on(table.expiresAt),
])

export const customerPendingIdentities = pgTable('customer_pending_identities', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  csrfHash: text('csrf_hash').notNull(),
  provider: text('provider').notNull(),
  providerSubject: text('provider_subject'),
  providerUserId: text('provider_user_id'),
  providerUsername: text('provider_username'),
  verifiedEmail: text('verified_email'),
  locale: text('locale').default('ar').notNull(),
  returnPath: text('return_path').default('/app').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, (table) => [
  index('customer_pending_identities_expiry_idx').on(table.expiresAt)
    .where(sql`${table.consumedAt} is null`),
])

export const customerWebSessions = pgTable('customer_web_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  csrfHash: text('csrf_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  index('customer_web_sessions_user_idx').on(table.userId, table.expiresAt, table.id),
  index('customer_web_sessions_expiry_idx')
    .on(table.expiresAt)
    .where(sql`${table.revokedAt} is null`),
])

export const customerWebHandoffs = pgTable('customer_web_handoffs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  returnPath: text('return_path').default('/app').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, (table) => [
  index('customer_web_handoffs_expiry_idx')
    .on(table.expiresAt)
    .where(sql`${table.consumedAt} is null`),
])

export const customerAcquisitionVisitors = pgTable('customer_acquisition_visitors', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id').references(() => users.id),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  boundAt: timestamp('bound_at', { withTimezone: true }),
}, (table) => [
  index('customer_acquisition_visitors_user_idx').on(table.userId, table.lastSeenAt.desc(), table.id),
  index('customer_acquisition_visitors_unlinked_expiry_idx').on(table.expiresAt, table.id)
    .where(sql`${table.userId} is null`),
])

export const customerAcquisitionTouches = pgTable('customer_acquisition_touches', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: integer('user_id').references(() => users.id),
  visitorId: bigint('visitor_id', { mode: 'number' }).references(() => customerAcquisitionVisitors.id, { onDelete: 'cascade' }),
  entryChannel: text('entry_channel').notNull(),
  source: text('source').notNull(),
  medium: text('medium').notNull(),
  campaign: text('campaign'),
  content: text('content'),
  term: text('term'),
  landingPath: text('landing_path'),
  referrerHostname: text('referrer_hostname'),
  fingerprint: text('fingerprint').notNull(),
  firstObservedAt: timestamp('first_observed_at', { withTimezone: true }).defaultNow().notNull(),
  lastObservedAt: timestamp('last_observed_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('customer_acquisition_touches_user_fingerprint_unique').on(table.userId, table.fingerprint)
    .where(sql`${table.userId} is not null`),
  uniqueIndex('customer_acquisition_touches_visitor_fingerprint_unique').on(table.visitorId, table.fingerprint)
    .where(sql`${table.visitorId} is not null`),
  index('customer_acquisition_touches_user_first_idx').on(table.userId, table.firstObservedAt, table.id)
    .where(sql`${table.userId} is not null`),
  index('customer_acquisition_touches_user_latest_idx').on(table.userId, table.lastObservedAt.desc(), table.id.desc())
    .where(sql`${table.userId} is not null`),
])

export const customerAcquisitionPendingTelegram = pgTable('customer_acquisition_pending_telegram', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  telegramUserId: text('telegram_user_id').notNull(),
  pendingIdentityId: bigint('pending_identity_id', { mode: 'number' })
    .references(() => customerPendingIdentities.id, { onDelete: 'set null' }),
  source: text('source').notNull(),
  medium: text('medium').notNull(),
  campaign: text('campaign').notNull(),
  fingerprint: text('fingerprint').notNull(),
  firstObservedAt: timestamp('first_observed_at', { withTimezone: true }).defaultNow().notNull(),
  lastObservedAt: timestamp('last_observed_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  uniqueIndex('customer_acquisition_pending_telegram_dedupe').on(table.telegramUserId, table.fingerprint),
  index('customer_acquisition_pending_telegram_expiry_idx').on(table.expiresAt, table.id),
  index('customer_acquisition_pending_identity_idx').on(table.pendingIdentityId, table.id)
    .where(sql`${table.pendingIdentityId} is not null`),
])

export const customerShoppingActivity = pgTable('customer_shopping_activity', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  eventType: text('event_type').default('shopping_offer_generated').notNull(),
  entryChannel: text('entry_channel').notNull(),
  offerCount: integer('offer_count').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('customer_shopping_activity_user_occurred_idx').on(table.userId, table.occurredAt, table.id),
  index('customer_shopping_activity_occurred_idx').on(table.occurredAt, table.id),
])

export const cashbackClaims = pgTable(
  'cashback_claims',
  {
    id: serial('id').primaryKey(),
    orderId: text('order_id').notNull().unique(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    webReference: uuid('web_reference').defaultRandom().notNull(),
    status: text('status').default('awaiting_order').notNull(),
    verificationExpiresAt: timestamp('verification_expires_at', {
      withTimezone: true,
    })
      .default(sql`now() + interval '72 hours'`)
      .notNull(),
    lastCheckedAt: timestamp('last_checked_at', {
      withTimezone: true,
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    claimedAt: timestamp('claimed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('cashback_claims_status_valid', sql`${table.status} in ('awaiting_order', 'pending', 'cancelled', 'expired_unverified')`),
    index('cashback_claims_status_expiry_idx').on(
      table.status,
      table.verificationExpiresAt,
    ),
    index('cashback_claims_user_claimed_at_idx').on(
      table.userId,
      table.claimedAt.desc(),
    ),
    index('cashback_claims_claimed_user_id_idx').on(table.claimedAt, table.userId, table.id),
    index('cashback_claims_verified_user_id_idx').on(table.verifiedAt, table.userId, table.id).where(sql`${table.verifiedAt} is not null`),
  ],
)

export const affiliateOrders = pgTable(
  'affiliate_orders',
  {
    subOrderId: text('sub_order_id').primaryKey().notNull(),
    orderId: text('order_id').notNull(),
    trackingId: text('tracking_id'),
    orderPlatform: text('order_platform'),
    shipToCountry: text('ship_to_country'),
    orderStatus: text('order_status').notNull(),
    productId: text('product_id'),
    productTitle: text('product_title'),
    productCount: integer('product_count'),
    settledCurrency: text('settled_currency'),
    paidAmount: numeric('paid_amount', { mode: 'string' }),
    commissionRate: text('commission_rate'),
    estimatedPaidCommission: numeric('estimated_paid_commission', {
      mode: 'string',
    }),
    estimatedFinishedCommission: numeric(
      'estimated_finished_commission',
      { mode: 'string' },
    ),
    finishedAmount: numeric('finished_amount', { mode: 'string' }),
    paidTime: text('paid_time'),
    finishedTime: text('finished_time'),
    completedSettlementTime: text('completed_settlement_time'),
    createdTime: text('created_time'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('affiliate_orders_order_id_idx').on(table.orderId),
    index('affiliate_orders_tracking_id_idx').on(table.trackingId),
    index('affiliate_orders_order_status_idx').on(table.orderStatus),
    index('affiliate_orders_first_seen_order_idx').on(table.firstSeenAt, table.orderId, table.subOrderId),
  ],
)

export const cashbackItems = pgTable(
  'cashback_items',
  {
    id: serial('id').primaryKey(),
    claimId: integer('claim_id')
      .notNull()
      .references(() => cashbackClaims.id),
    subOrderId: text('sub_order_id')
      .notNull()
      .unique()
      .references(() => affiliateOrders.subOrderId),
    state: text('state').default('pending').notNull(),
    customerShareBps: integer('customer_share_bps').notNull(),
    sourceCurrency: text('source_currency'),
    sourceCommission: numeric('source_commission', {
      mode: 'string',
    }),
    commissionBasisField: text('commission_basis_field'),
    cashbackAmount: numeric('cashback_amount', { mode: 'string' }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    fundedAt: timestamp('funded_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('cashback_items_state_valid', sql`${table.state} in ('pending', 'settled_waiting_withdrawal', 'available', 'reserved_for_withdrawal', 'paid', 'cancelled', 'reversed')`),
    index('cashback_items_claim_id_idx').on(table.claimId),
    index('cashback_items_created_claim_id_idx').on(table.createdAt, table.claimId, table.id),
    index('cashback_items_settled_claim_id_idx').on(table.settledAt, table.claimId, table.id).where(sql`${table.settledAt} is not null`),
    index('cashback_items_funded_claim_id_idx').on(table.fundedAt, table.claimId, table.id).where(sql`${table.fundedAt} is not null`),
    index('cashback_items_state_idx').on(table.state),
    index('cashback_items_funding_candidate_idx')
      .on(table.sourceCurrency, table.settledAt, table.id)
      .where(sql`${table.state} = 'settled_waiting_withdrawal'`),
  ],
)

export const fundingBatches = pgTable(
  'funding_batches',
  {
    id: serial('id').primaryKey(),
    status: text('status').default('draft').notNull(),
    source: text('source').default('aliexpress').notNull(),
    currency: text('currency').notNull(),
    grossWithdrawalAmount: numeric('gross_withdrawal_amount', {
      mode: 'string',
    }),
    withdrawalFee: numeric('withdrawal_fee', { mode: 'string' }),
    netReceivedAmount: numeric('net_received_amount', {
      mode: 'string',
    }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    eligibilityCutoffAt: timestamp('eligibility_cutoff_at', {
      withTimezone: true,
    }).notNull(),
    fundedCashbackTotal: numeric('funded_cashback_total', {
      mode: 'string',
    }),
    itemCount: integer('item_count').default(0).notNull(),
    note: text('note'),
    cancellationReason: text('cancellation_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    externalReference: text('external_reference'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('funding_batches_status_valid', sql`${table.status} in ('draft', 'confirmed', 'cancelled')`),
    index('funding_batches_status_idx').on(table.status),
    index('funding_batches_eligibility_cutoff_idx').on(
      table.eligibilityCutoffAt,
    ),
  ],
)

export const fundingBatchItems = pgTable(
  'funding_batch_items',
  {
    id: serial('id').primaryKey(),
    fundingBatchId: integer('funding_batch_id')
      .notNull()
      .references(() => fundingBatches.id),
    cashbackItemId: integer('cashback_item_id')
      .notNull()
      .references(() => cashbackItems.id),
    cashbackAmount: numeric('cashback_amount', {
      mode: 'string',
    }).notNull(),
    currency: text('currency').notNull(),
    sourceCommissionSnapshot: numeric('source_commission_snapshot', { mode: 'string' }),
    commissionBasisSnapshot: text('commission_basis_snapshot'),
    settledAtSnapshot: timestamp('settled_at_snapshot', { withTimezone: true }),
    reservationState: text('reservation_state').default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('funding_batch_items_reservation_state_valid', sql`${table.reservationState} in ('active','funded','released')`),
    uniqueIndex('funding_batch_items_cashback_active_unique').on(table.cashbackItemId)
      .where(sql`${table.reservationState} in ('active','funded')`),
    index('funding_batch_items_batch_id_idx').on(
      table.fundingBatchId,
    ),
  ],
)

export const withdrawalPaymentMethods = pgTable(
  'withdrawal_payment_methods',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    displayName: text('display_name').notNull(),
    enabled: boolean('enabled').default(false).notNull(),
    payoutCurrency: text('payout_currency').notNull(),
    displayOrder: integer('display_order').default(0).notNull(),
    minimumAllocationUsd: numeric('minimum_allocation_usd', {
      mode: 'string',
    }).notNull(),
    maximumAllocationUsd: numeric('maximum_allocation_usd', {
      mode: 'string',
    }),
    destinationType: text('destination_type').notNull(),
    customerInstructions: text('customer_instructions').notNull(),
    customerPresentation: jsonb('customer_presentation'),
    customerPresentationRevision: integer('customer_presentation_revision').default(1).notNull(),
    adminInstructions: text('admin_instructions'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('withdrawal_payment_methods_enabled_order_idx').on(
      table.enabled,
      table.displayOrder,
      table.id,
    ),
  ],
)

export const withdrawalRequests = pgTable(
  'withdrawal_requests',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    status: text('status').default('requested').notNull(),
    allocationModel: text('allocation_model')
      .default('legacy_single')
      .notNull(),
    requestedAmountUsd: numeric('requested_amount_usd', {
      mode: 'string',
    }).notNull(),
    payoutMethod: text('payout_method').notNull(),
  minimumWithdrawalSettingVersionId: integer('minimum_withdrawal_setting_version_id')
    .references(() => businessSettingVersions.id),
    walletAddress: text('wallet_address'),
    walletNetwork: text('wallet_network'),
    phoneNumber: text('phone_number'),
    mobileOperator: text('mobile_operator'),
    requestedAt: timestamp('requested_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    processingAt: timestamp('processing_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    adminNote: text('admin_note'),
    customerIdempotencyKey: text('customer_idempotency_key'),
  },
  (table) => [
    uniqueIndex('withdrawal_requests_active_user_unique')
      .on(table.userId)
      .where(
        sql`${table.status} in ('requested', 'processing')`,
      ),
    index('withdrawal_requests_user_id_idx').on(table.userId),
    index('withdrawal_requests_status_idx').on(table.status),
    index('withdrawal_requests_requested_at_idx').on(
      table.requestedAt,
    ),
    index('withdrawal_requests_user_requested_id_idx').on(table.userId, table.requestedAt, table.id),
    index('withdrawal_requests_paid_user_id_idx').on(table.paidAt, table.userId, table.id).where(sql`${table.status} = 'paid' and ${table.paidAt} is not null`),
    uniqueIndex('withdrawal_requests_customer_idempotency_unique')
      .on(table.userId, table.customerIdempotencyKey)
      .where(sql`${table.customerIdempotencyKey} is not null`),
  ],
)

export const withdrawalDrafts = pgTable(
  'withdrawal_drafts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id),
    stage: text('stage').notNull(),
    payoutMethod: text('payout_method'),
    walletNetwork: text('wallet_network'),
    walletAddress: text('wallet_address'),
    phoneNumber: text('phone_number'),
    mobileOperator: text('mobile_operator'),
    expectedAmountUsd: numeric('expected_amount_usd', {
      mode: 'string',
    }),
    currentPaymentMethodId: integer('current_payment_method_id')
      .references(() => withdrawalPaymentMethods.id),
    pendingAllocationAmountUsd: numeric(
      'pending_allocation_amount_usd',
      { mode: 'string' },
    ),
    pendingDestinationData: jsonb('pending_destination_data')
      .$type<Record<string, string>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    pendingFieldIndex: integer('pending_field_index').default(0).notNull(),
    pendingPresentationRevision: integer('pending_presentation_revision'),
    allocationPlan: jsonb('allocation_plan')
      .$type<unknown[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('withdrawal_drafts_expires_at_idx').on(table.expiresAt),
  ],
)

export const withdrawalRequestItems = pgTable(
  'withdrawal_request_items',
  {
    id: serial('id').primaryKey(),
    withdrawalRequestId: integer('withdrawal_request_id')
      .notNull()
      .references(() => withdrawalRequests.id),
    cashbackItemId: integer('cashback_item_id')
      .notNull()
      .references(() => cashbackItems.id),
    cashbackAmountUsd: numeric('cashback_amount_usd', {
      mode: 'string',
    }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('withdrawal_request_items_request_item_unique').on(
      table.withdrawalRequestId,
      table.cashbackItemId,
    ),
    index('withdrawal_request_items_request_id_idx').on(
      table.withdrawalRequestId,
    ),
    index('withdrawal_request_items_cashback_item_id_idx').on(
      table.cashbackItemId,
    ),
  ],
)

export const withdrawalPayoutAllocations = pgTable(
  'withdrawal_payout_allocations',
  {
    id: serial('id').primaryKey(),
    withdrawalRequestId: integer('withdrawal_request_id')
      .notNull()
      .references(() => withdrawalRequests.id),
    paymentMethodId: integer('payment_method_id')
      .notNull()
      .references(() => withdrawalPaymentMethods.id),
    methodCodeSnapshot: text('method_code_snapshot').notNull(),
    methodDisplayNameSnapshot: text(
      'method_display_name_snapshot',
    ).notNull(),
    payoutCurrencySnapshot: text('payout_currency_snapshot').notNull(),
    destinationTypeSnapshot: text(
      'destination_type_snapshot',
    ).notNull(),
    destinationData: jsonb('destination_data')
      .$type<Record<string, string>>()
      .notNull(),
    destinationSchemaSnapshot: jsonb('destination_schema_snapshot'),
    destinationSchemaRevisionSnapshot: integer('destination_schema_revision_snapshot'),
    amountUsd: numeric('amount_usd', { mode: 'string' }).notNull(),
    state: text('state').default('pending').notNull(),
    processingAt: timestamp('processing_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('withdrawal_payout_allocations_request_method_unique')
      .on(table.withdrawalRequestId, table.paymentMethodId),
    index('withdrawal_payout_allocations_request_id_idx').on(
      table.withdrawalRequestId,
    ),
    index('withdrawal_payout_allocations_state_idx').on(table.state),
  ],
)

export const withdrawalAllocationPayouts = adminActionsApi.table(
  'withdrawal_allocation_payouts',
  {
    id: serial('id').primaryKey(),
    allocationId: integer('allocation_id')
      .notNull()
      .unique()
      .references(() => withdrawalPayoutAllocations.id),
    allocatedUsdSnapshot: numeric('allocated_usd_snapshot', {
      mode: 'string',
      precision: 42,
      scale: 12,
    }).notNull(),
    actualPayoutAmount: numeric('actual_payout_amount', {
      mode: 'string',
      precision: 42,
      scale: 12,
    }).notNull(),
    actualPayoutCurrency: text('actual_payout_currency').notNull(),
    exchangeRate: numeric('exchange_rate', {
      mode: 'string',
      precision: 30,
      scale: 12,
    }),
    exchangeRateSource: text('exchange_rate_source'),
    exchangeRateQuotedAt: timestamp('exchange_rate_quoted_at', {
      withTimezone: true,
    }),
    evidenceType: text('evidence_type').notNull(),
    externalReference: text('external_reference'),
    actorType: text('actor_type').notNull(),
    actorReference: text('actor_reference').notNull(),
    actorEmailSafe: text('actor_email_safe'),
    requestId: text('request_id').notNull(),
    idempotencyReference: text('idempotency_reference').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('withdrawal_allocation_payouts_paid_at_idx').on(table.paidAt),
    index('withdrawal_allocation_payouts_external_reference_idx').on(
      table.actualPayoutCurrency,
      table.externalReference,
    ),
  ],
)

export const withdrawalAllocationFailureEvents = adminActionsApi.table(
  'withdrawal_allocation_failure_events',
  {
    id: serial('id').primaryKey(),
    allocationId: integer('allocation_id')
      .notNull()
      .references(() => withdrawalPayoutAllocations.id),
    failureCategory: text('failure_category').notNull(),
    reason: text('reason').notNull(),
    actorType: text('actor_type').notNull(),
    actorReference: text('actor_reference').notNull(),
    actorEmailSafe: text('actor_email_safe'),
    requestId: text('request_id').notNull(),
    idempotencyReference: text('idempotency_reference').notNull(),
    failedAt: timestamp('failed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('withdrawal_allocation_failure_events_idempotency_unique')
      .on(table.allocationId, table.idempotencyReference),
    index('withdrawal_allocation_failure_events_allocation_failed_idx')
      .on(table.allocationId, table.failedAt),
  ],
)

export const expenseCategories = adminActionsApi.table(
  'expense_categories',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    displayName: text('display_name').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    createdBySubject: text('created_by_subject').notNull(),
    createdByEmail: text('created_by_email'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    updatedBySubject: text('updated_by_subject').notNull(),
    updatedByEmail: text('updated_by_email'),
  },
  (table) => [
    check('expense_categories_code_valid', sql`${table.code} ~ '^[a-z][a-z0-9_]{1,49}$'`),
    check('expense_categories_display_name_valid', sql`length(btrim(${table.displayName})) between 2 and 80`),
    index('expense_categories_enabled_name_idx').on(table.enabled, table.displayName, table.id),
  ],
)

export const businessExpenses = adminActionsApi.table(
  'business_expenses',
  {
    id: serial('id').primaryKey(),
    expenseName: text('expense_name').notNull(),
    categoryId: integer('category_id').notNull().references(() => expenseCategories.id),
    amount: numeric('amount', { mode: 'string', precision: 24, scale: 6 }).notNull(),
    currency: text('currency').notNull(),
    reportingAmountUsd: numeric('reporting_amount_usd', { mode: 'string', precision: 24, scale: 6 }).notNull(),
    exchangeRateToUsd: numeric('exchange_rate_to_usd', { mode: 'string', precision: 30, scale: 12 }),
    conversionDate: date('conversion_date'),
    conversionSourceNote: text('conversion_source_note'),
    incurredAt: timestamp('incurred_at', { withTimezone: true }).notNull(),
    servicePeriodStart: date('service_period_start'),
    servicePeriodEnd: date('service_period_end'),
    expenseType: text('expense_type').notNull(),
    recurrenceType: text('recurrence_type').default('none').notNull(),
    vendor: text('vendor'),
    campaignName: text('campaign_name'),
    marketingChannel: text('marketing_channel'),
    relatedWithdrawalId: integer('related_withdrawal_id').references(() => withdrawalRequests.id),
    relatedAllocationId: integer('related_allocation_id').references(() => withdrawalPayoutAllocations.id),
    notes: text('notes'),
    status: text('status').default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    createdBySubject: text('created_by_subject').notNull(),
    createdByEmail: text('created_by_email'),
    creationReason: text('creation_reason').notNull(),
    requestId: text('request_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBySubject: text('voided_by_subject'),
    voidedByEmail: text('voided_by_email'),
    voidReason: text('void_reason'),
    supersedesExpenseId: integer('supersedes_expense_id').references((): AnyPgColumn => businessExpenses.id),
  },
  (table) => [
    check('business_expenses_amount_valid', sql`${table.amount} > 0`),
    check('business_expenses_reporting_amount_valid', sql`${table.reportingAmountUsd} > 0`),
    check('business_expenses_currency_valid', sql`${table.currency} ~ '^[A-Z]{3,12}$'`),
    check('business_expenses_type_valid', sql`${table.expenseType} in ('fixed','variable','one_time')`),
    check('business_expenses_recurrence_valid', sql`${table.recurrenceType} in ('none','monthly','yearly','variable')`),
    check('business_expenses_status_valid', sql`${table.status} in ('active','voided','superseded')`),
    check('business_expenses_service_period_valid', sql`${table.servicePeriodEnd} is null or ${table.servicePeriodStart} is not null and ${table.servicePeriodEnd} >= ${table.servicePeriodStart}`),
    check('business_expenses_exchange_rate_valid', sql`(${table.currency} = 'USD' and ${table.exchangeRateToUsd} is null) or (${table.currency} <> 'USD' and ${table.exchangeRateToUsd} > 0 and ${table.conversionDate} is not null and length(btrim(${table.conversionSourceNote})) between 3 and 500)`),
    uniqueIndex('business_expenses_actor_idempotency_unique').on(table.createdBySubject, table.idempotencyKey),
    uniqueIndex('business_expenses_supersedes_unique').on(table.supersedesExpenseId).where(sql`${table.supersedesExpenseId} is not null`),
    index('business_expenses_incurred_active_idx').on(table.incurredAt, table.id).where(sql`${table.status} = 'active'`),
    index('business_expenses_category_incurred_idx').on(table.categoryId, table.incurredAt, table.id),
    index('business_expenses_withdrawal_idx').on(table.relatedWithdrawalId).where(sql`${table.relatedWithdrawalId} is not null`),
    index('business_expenses_allocation_idx').on(table.relatedAllocationId).where(sql`${table.relatedAllocationId} is not null`),
  ],
)

export const withdrawalPayouts = pgTable(
  'withdrawal_payouts',
  {
    id: serial('id').primaryKey(),
    withdrawalRequestId: integer('withdrawal_request_id')
      .notNull()
      .unique()
      .references(() => withdrawalRequests.id),
    payoutMethod: text('payout_method').notNull(),
    accountingAmountUsd: numeric('accounting_amount_usd', {
      mode: 'string',
    }).notNull(),
    actualPayoutCurrency: text('actual_payout_currency').notNull(),
    actualPayoutAmount: numeric('actual_payout_amount', {
      mode: 'string',
    }).notNull(),
    exchangeRateUsdToPayoutCurrency: numeric(
      'exchange_rate_usd_to_payout_currency',
      { mode: 'string' },
    ),
    externalReference: text('external_reference'),
    adminNote: text('admin_note'),
    processedByAdminTelegramUserId: text(
      'processed_by_admin_telegram_user_id',
    ).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('withdrawal_payouts_paid_at_idx').on(table.paidAt),
    index('withdrawal_payouts_processed_by_admin_idx').on(
      table.processedByAdminTelegramUserId,
    ),
  ],
)

export const customerNotificationOutbox = pgTable(
  'customer_notification_outbox',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    eventType: text('event_type').notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    payload: text('payload').notNull(),
    status: text('status').default('pending').notNull(),
    attemptCount: integer('attempt_count').default(0).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (table) => [
    check('customer_notification_outbox_status_valid', sql`${table.status} in ('pending','sending','sent','failed','manual_review','not_applicable')`),
    index('customer_notification_outbox_status_available_idx').on(table.status, table.availableAt),
    index('customer_notification_outbox_user_id_idx').on(table.userId),
    index('customer_notification_outbox_unread_user_idx').on(table.userId, table.id.desc()).where(sql`${table.readAt} is null`),
  ],
)

export const publicActivityOutbox = pgTable(
  'public_activity_outbox',
  {
    id: serial('id').primaryKey(),
    eventType: text('event_type').notNull(),
    sourceReference: text('source_reference').notNull().unique(),
    amountUsd: numeric('amount_usd', { mode: 'string', precision: 24, scale: 6 }).notNull(),
    countryCode: text('country_code'),
    status: text('status').default('pending').notNull(),
    attemptCount: integer('attempt_count').default(0).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastErrorCategory: text('last_error_category'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('public_activity_outbox_event_valid', sql`${table.eventType} in ('cashback','withdrawal')`),
    check('public_activity_outbox_amount_valid', sql`${table.amountUsd} > 0`),
    check('public_activity_outbox_country_valid', sql`${table.countryCode} is null or ${table.countryCode} ~ '^[A-Z]{2}$'`),
    check('public_activity_outbox_status_valid', sql`${table.status} in ('pending','sending','sent','failed','manual_review')`),
    index('public_activity_outbox_delivery_idx').on(table.status, table.availableAt, table.id),
  ],
)

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    webReference: uuid('web_reference').defaultRandom().notNull(),
    category: text('category').notNull(),
    status: text('status').default('waiting_staff').notNull(),
    locale: text('locale').default('ar').notNull(),
    topicThreadId: integer('topic_thread_id').unique(),
    topicState: text('topic_state').default('pending').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    check('support_tickets_category_valid', sql`${table.category} in ('order','cashback','withdrawal','other')`),
    check('support_tickets_status_valid', sql`${table.status} in ('open','waiting_customer','waiting_staff','closed')`),
    check('support_tickets_locale_valid', sql`${table.locale} in ('ar','en','fr')`),
    check('support_tickets_topic_state_valid', sql`${table.topicState} in ('pending','provisioning','ready','failed','manual_review')`),
    uniqueIndex('support_tickets_one_active_per_user').on(table.userId).where(sql`${table.status} <> 'closed'`),
    uniqueIndex('support_tickets_web_reference_unique').on(table.webReference),
    index('support_tickets_topic_lookup_idx').on(table.topicThreadId).where(sql`${table.topicThreadId} is not null`),
  ],
)

export const supportDrafts = pgTable(
  'support_drafts',
  {
    userId: integer('user_id').primaryKey().references(() => users.id),
    category: text('category').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('support_drafts_category_valid', sql`${table.category} in ('order','cashback','withdrawal','other')`),
    index('support_drafts_expiry_idx').on(table.expiresAt),
  ],
)

export const supportTicketMessages = pgTable(
  'support_ticket_messages',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => supportTickets.id),
    direction: text('direction').notNull(),
    sourceMessageId: integer('source_message_id'),
    sourceReference: text('source_reference'),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('support_ticket_messages_direction_valid', sql`${table.direction} in ('customer_to_staff','staff_to_customer')`),
    check('support_ticket_messages_body_valid', sql`length(${table.body}) between 1 and 3000`),
    uniqueIndex('support_ticket_messages_source_unique').on(table.ticketId, table.direction, table.sourceMessageId),
    uniqueIndex('support_ticket_messages_web_source_unique')
      .on(table.ticketId, table.direction, table.sourceReference)
      .where(sql`${table.sourceReference} is not null`),
    index('support_ticket_messages_ticket_idx').on(table.ticketId, table.id),
  ],
)

export const supportDeliveryOutbox = pgTable(
  'support_delivery_outbox',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => supportTickets.id),
    messageId: integer('message_id').references(() => supportTicketMessages.id),
    deliveryType: text('delivery_type').notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    status: text('status').default('pending').notNull(),
    attemptCount: integer('attempt_count').default(0).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    destinationMessageId: integer('destination_message_id'),
    lastErrorCategory: text('last_error_category'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('support_delivery_outbox_type_valid', sql`${table.deliveryType} in ('create_topic','customer_to_staff','staff_to_customer','closed_to_customer')`),
    check('support_delivery_outbox_status_valid', sql`${table.status} in ('pending','sending','sent','failed','manual_review')`),
    index('support_delivery_outbox_delivery_idx').on(table.status, table.availableAt, table.id),
    index('support_delivery_outbox_ticket_idx').on(table.ticketId, table.id),
  ],
)

export const notificationAcknowledgements = adminActionsApi.table(
  'notification_acknowledgements',
  {
    notificationId: integer('notification_id')
      .primaryKey()
      .references(() => customerNotificationOutbox.id),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    actorSubject: text('actor_subject').notNull(),
    actorEmail: text('actor_email'),
    actorRole: text('actor_role').notNull(),
    reason: text('reason').notNull(),
    requestId: text('request_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
  },
)

export type AffiliateOrder = typeof affiliateOrders.$inferSelect
export type NewAffiliateOrder = typeof affiliateOrders.$inferInsert
export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type CustomerIdentity = typeof customerIdentities.$inferSelect
export type CustomerWebSession = typeof customerWebSessions.$inferSelect
export type CustomerAcquisitionVisitor = typeof customerAcquisitionVisitors.$inferSelect
export type CustomerAcquisitionTouch = typeof customerAcquisitionTouches.$inferSelect
export type CustomerShoppingActivity = typeof customerShoppingActivity.$inferSelect
export type CashbackClaim = typeof cashbackClaims.$inferSelect
export type NewCashbackClaim = typeof cashbackClaims.$inferInsert
export type CashbackItem = typeof cashbackItems.$inferSelect
export type NewCashbackItem = typeof cashbackItems.$inferInsert
export type FundingBatch = typeof fundingBatches.$inferSelect
export type NewFundingBatch = typeof fundingBatches.$inferInsert
export type FundingBatchItem = typeof fundingBatchItems.$inferSelect
export type NewFundingBatchItem = typeof fundingBatchItems.$inferInsert
export type WithdrawalRequest = typeof withdrawalRequests.$inferSelect
export type NewWithdrawalRequest = typeof withdrawalRequests.$inferInsert
export type WithdrawalPaymentMethod =
  typeof withdrawalPaymentMethods.$inferSelect
export type NewWithdrawalPaymentMethod =
  typeof withdrawalPaymentMethods.$inferInsert
export type WithdrawalPayoutAllocation =
  typeof withdrawalPayoutAllocations.$inferSelect
export type NewWithdrawalPayoutAllocation =
  typeof withdrawalPayoutAllocations.$inferInsert
export type WithdrawalAllocationPayout =
  typeof withdrawalAllocationPayouts.$inferSelect
export type NewWithdrawalAllocationPayout =
  typeof withdrawalAllocationPayouts.$inferInsert
export type WithdrawalRequestItem =
  typeof withdrawalRequestItems.$inferSelect
export type NewWithdrawalRequestItem =
  typeof withdrawalRequestItems.$inferInsert
export type WithdrawalDraft = typeof withdrawalDrafts.$inferSelect
export type NewWithdrawalDraft = typeof withdrawalDrafts.$inferInsert
export type WithdrawalPayout = typeof withdrawalPayouts.$inferSelect
export type NewWithdrawalPayout = typeof withdrawalPayouts.$inferInsert
export type CustomerNotificationOutbox = typeof customerNotificationOutbox.$inferSelect
export type NewCustomerNotificationOutbox = typeof customerNotificationOutbox.$inferInsert
export type PublicActivityOutbox = typeof publicActivityOutbox.$inferSelect
export type SupportTicket = typeof supportTickets.$inferSelect
export type SupportTicketMessage = typeof supportTicketMessages.$inferSelect
export type SupportDeliveryOutbox = typeof supportDeliveryOutbox.$inferSelect
export type NotificationAcknowledgement = typeof notificationAcknowledgements.$inferSelect
export type ExpenseCategory = typeof expenseCategories.$inferSelect
export type NewExpenseCategory = typeof expenseCategories.$inferInsert
export type BusinessExpense = typeof businessExpenses.$inferSelect
export type NewBusinessExpense = typeof businessExpenses.$inferInsert
export type NewNotificationAcknowledgement = typeof notificationAcknowledgements.$inferInsert
