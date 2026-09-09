import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../../src/db/client'
import { normalizeExactDecimalResult } from '../../src/cashback/balance'

export interface AdminReadEnv extends DatabaseEnv {
  ALIEXPRESS_SHIP_TO_COUNTRY?: string
  CUSTOMER_COMMISSION_SHARE_PERCENT?: string
  CUSTOMER_MIN_WITHDRAWAL_USD?: string
}

export interface PageInput {
  page: number
  limit: number
  search?: string
}

export interface PageResult<T> {
  items: T[]
  page: number
  limit: number
  total: number
}

function decimal(value: unknown): string {
  return normalizeExactDecimalResult(value, '0')
}

function count(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  throw new Error('Database count result is invalid.')
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error('Database timestamp is invalid.')
  return date.toISOString()
}

export function maskIdentifier(value: string | null | undefined): string {
  const normalized = value?.trim() ?? ''
  if (!normalized) return 'Unavailable'
  return `${'•'.repeat(4)}${normalized.slice(-4).padStart(4, '•')}`
}

function offset(input: PageInput): number {
  return (input.page - 1) * input.limit
}

export async function getDashboardMetrics(env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from users) as customers,
      (select count(*)::int from cashback_claims) as parent_orders,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'pending' and source_currency = 'USD') as pending_usd,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'settled_waiting_withdrawal' and source_currency = 'USD') as waiting_usd,
      (select coalesce(sum(cashback_amount), 0)::text from cashback_items where state = 'available' and source_currency = 'USD') as available_usd,
      (select count(*)::int from withdrawal_requests where status in ('requested', 'processing')) as active_withdrawals,
      (select count(*)::int from customer_notification_outbox where status in ('pending', 'sending')) as notification_queue
  `)
  const row = result.rows[0] ?? {}
  return {
    customers: count(row.customers ?? 0),
    parentOrders: count(row.parent_orders ?? 0),
    pendingUsd: decimal(row.pending_usd),
    waitingFundingUsd: decimal(row.waiting_usd),
    availableUsd: decimal(row.available_usd),
    activeWithdrawals: count(row.active_withdrawals ?? 0),
    notificationQueue: count(row.notification_queue ?? 0),
  }
}

export async function listOrders(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const search = input.search?.trim() ?? ''
  const pattern = `%${search}%`
  const totalResult = await db.execute<Record<string, unknown>>(sql`
    select count(*)::int as total from cashback_claims
    where ${search === ''} or order_id ilike ${pattern}
  `)
  const result = await db.execute<Record<string, unknown>>(sql`
    select c.order_id, c.status, c.claimed_at, u.telegram_user_id,
      ao.affiliate_order_count, item.item_count, item.pending_usd,
      item.waiting_usd, item.available_usd, item.paid_usd
    from cashback_claims c
    inner join users u on u.id = c.user_id
    cross join lateral (
      select count(*)::int as affiliate_order_count from affiliate_orders where order_id = c.order_id
    ) ao
    cross join lateral (
      select count(*)::int as item_count,
        coalesce(sum(cashback_amount) filter (where state = 'pending' and source_currency = 'USD'), 0)::text as pending_usd,
        coalesce(sum(cashback_amount) filter (where state = 'settled_waiting_withdrawal' and source_currency = 'USD'), 0)::text as waiting_usd,
        coalesce(sum(cashback_amount) filter (where state = 'available' and source_currency = 'USD'), 0)::text as available_usd,
        coalesce(sum(cashback_amount) filter (where state = 'paid' and source_currency = 'USD'), 0)::text as paid_usd
      from cashback_items where claim_id = c.id
    ) item
    where ${search === ''} or c.order_id ilike ${pattern}
    order by c.claimed_at desc, c.id desc
    limit ${input.limit} offset ${offset(input)}
  `)
  return {
    items: result.rows.map((row) => ({
      orderId: String(row.order_id), customer: maskIdentifier(String(row.telegram_user_id)),
      submittedAt: iso(row.claimed_at), status: String(row.status),
      affiliateOrderCount: count(row.affiliate_order_count), itemCount: count(row.item_count),
      pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd),
      availableUsd: decimal(row.available_usd), paidUsd: decimal(row.paid_usd),
    })),
    page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0),
  }
}

export async function getOrderDetail(orderId: string, env: AdminReadEnv) {
  const db = createDatabase(env)
  const claimResult = await db.execute<Record<string, unknown>>(sql`
    select c.order_id, c.status, c.claimed_at, c.updated_at, u.telegram_user_id
    from cashback_claims c inner join users u on u.id = c.user_id
    where c.order_id = ${orderId} limit 1
  `)
  const claim = claimResult.rows[0]
  if (!claim) return null
  const itemsResult = await db.execute<Record<string, unknown>>(sql`
    select ci.state, ci.cashback_amount::text, ci.source_currency, ao.order_status
    from cashback_items ci
    inner join cashback_claims c on c.id = ci.claim_id
    left join affiliate_orders ao on ao.sub_order_id = ci.sub_order_id
    where c.order_id = ${orderId}
    order by ci.id
  `)
  return {
    orderId: String(claim.order_id), customer: maskIdentifier(String(claim.telegram_user_id)),
    status: String(claim.status), submittedAt: iso(claim.claimed_at), updatedAt: iso(claim.updated_at),
    items: itemsResult.rows.map((row, index) => ({
      number: index + 1, state: String(row.state), amountUsd: row.source_currency === 'USD' && row.cashback_amount !== null ? decimal(row.cashback_amount) : null,
      sourceCurrency: row.source_currency === null ? null : String(row.source_currency),
      aliExpressStatus: row.order_status === null ? null : String(row.order_status),
    })),
  }
}

export async function listWithdrawals(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from withdrawal_requests`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select w.id, w.requested_amount_usd::text, w.payout_method, w.status, w.requested_at, w.updated_at,
      w.wallet_address, w.wallet_network, w.phone_number, w.mobile_operator, u.telegram_user_id,
      item.item_count
    from withdrawal_requests w
    inner join users u on u.id = w.user_id
    cross join lateral (
      select count(*)::int as item_count from withdrawal_request_items where withdrawal_request_id = w.id
    ) item
    order by w.requested_at desc, w.id desc
    limit ${input.limit} offset ${offset(input)}
  `)
  return {
    items: result.rows.map((row) => ({
      id: count(row.id), amountUsd: decimal(row.requested_amount_usd), method: String(row.payout_method), status: String(row.status),
      requestedAt: iso(row.requested_at), updatedAt: iso(row.updated_at), customer: maskIdentifier(String(row.telegram_user_id)),
      destination: maskIdentifier(row.payout_method === 'usdt_wallet' ? String(row.wallet_address ?? '') : String(row.phone_number ?? '')),
      network: row.wallet_network === null ? null : String(row.wallet_network), operator: row.mobile_operator === null ? null : String(row.mobile_operator),
      itemCount: count(row.item_count),
    })),
    page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0),
  }
}

export async function getWithdrawalDetail(id: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select w.id, w.requested_amount_usd::text, w.payout_method, w.status, w.requested_at, w.updated_at,
      w.wallet_address, w.wallet_network, w.phone_number, w.mobile_operator, u.telegram_user_id,
      (select count(*)::int from withdrawal_request_items where withdrawal_request_id = w.id) as item_count
    from withdrawal_requests w inner join users u on u.id = w.user_id where w.id = ${id} limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  return {
    id: count(row.id), amountUsd: decimal(row.requested_amount_usd), method: String(row.payout_method), status: String(row.status),
    requestedAt: iso(row.requested_at), updatedAt: iso(row.updated_at), customer: maskIdentifier(String(row.telegram_user_id)),
    destination: maskIdentifier(row.payout_method === 'usdt_wallet' ? String(row.wallet_address ?? '') : String(row.phone_number ?? '')),
    network: row.wallet_network === null ? null : String(row.wallet_network), operator: row.mobile_operator === null ? null : String(row.mobile_operator),
    itemCount: count(row.item_count),
  }
}

export async function listFunding(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from funding_batches`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select id, status, currency, funded_cashback_total::text, item_count, created_at, confirmed_at, received_at
    from funding_batches order by created_at desc, id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), status: String(row.status), currency: String(row.currency),
    fundedCashbackTotal: row.funded_cashback_total === null ? null : decimal(row.funded_cashback_total),
    itemCount: count(row.item_count), createdAt: iso(row.created_at), confirmedAt: iso(row.confirmed_at), receivedAt: iso(row.received_at),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function listUsers(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const search = input.search?.trim() ?? ''
  const pattern = `%${search}%`
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from users where ${search === ''} or telegram_user_id ilike ${pattern}`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id, u.telegram_user_id, u.created_at,
      orders.order_count, withdrawals.withdrawal_count,
      balances.pending_usd, balances.waiting_usd, balances.available_usd
    from users u
    cross join lateral (select count(*)::int as order_count from cashback_claims where user_id = u.id) orders
    cross join lateral (select count(*)::int as withdrawal_count from withdrawal_requests where user_id = u.id) withdrawals
    cross join lateral (
      select
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'pending' and ci.source_currency = 'USD'), 0)::text as pending_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'settled_waiting_withdrawal' and ci.source_currency = 'USD'), 0)::text as waiting_usd,
        coalesce(sum(ci.cashback_amount) filter (where ci.state = 'available' and ci.source_currency = 'USD'), 0)::text as available_usd
      from cashback_claims c left join cashback_items ci on ci.claim_id = c.id where c.user_id = u.id
    ) balances
    where ${search === ''} or u.telegram_user_id ilike ${pattern}
    order by u.created_at desc, u.id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), customer: maskIdentifier(String(row.telegram_user_id)), joinedAt: iso(row.created_at),
    orderCount: count(row.order_count), withdrawalCount: count(row.withdrawal_count),
    pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd), availableUsd: decimal(row.available_usd),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function getUserDetail(id: number, env: AdminReadEnv) {
  const db = createDatabase(env)
  const result = await db.execute<Record<string, unknown>>(sql`
    select u.id, u.telegram_user_id, u.created_at,
      (select count(*)::int from cashback_claims where user_id = u.id) as order_count,
      (select count(*)::int from withdrawal_requests where user_id = u.id) as withdrawal_count,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'pending' and ci.source_currency = 'USD'), 0)::text as pending_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'settled_waiting_withdrawal' and ci.source_currency = 'USD'), 0)::text as waiting_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'available' and ci.source_currency = 'USD'), 0)::text as available_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'reserved_for_withdrawal' and ci.source_currency = 'USD'), 0)::text as reserved_usd,
      coalesce(sum(ci.cashback_amount) filter (where ci.state = 'paid' and ci.source_currency = 'USD'), 0)::text as paid_usd
    from users u
    left join cashback_claims c on c.user_id = u.id
    left join cashback_items ci on ci.claim_id = c.id
    where u.id = ${id} group by u.id limit 1
  `)
  const row = result.rows[0]
  if (!row) return null
  return {
    id: count(row.id), customer: maskIdentifier(String(row.telegram_user_id)), joinedAt: iso(row.created_at),
    orderCount: count(row.order_count), withdrawalCount: count(row.withdrawal_count),
    pendingUsd: decimal(row.pending_usd), waitingFundingUsd: decimal(row.waiting_usd), availableUsd: decimal(row.available_usd),
    reservedUsd: decimal(row.reserved_usd), paidUsd: decimal(row.paid_usd),
  }
}

export async function listNotifications(input: PageInput, env: AdminReadEnv): Promise<PageResult<Record<string, unknown>>> {
  const db = createDatabase(env)
  const totalResult = await db.execute<Record<string, unknown>>(sql`select count(*)::int as total from customer_notification_outbox`)
  const result = await db.execute<Record<string, unknown>>(sql`
    select id, event_type, status, attempt_count, available_at, sent_at, created_at
    from customer_notification_outbox order by created_at desc, id desc limit ${input.limit} offset ${offset(input)}
  `)
  return { items: result.rows.map((row) => ({
    id: count(row.id), eventType: String(row.event_type), status: String(row.status), attempts: count(row.attempt_count),
    availableAt: iso(row.available_at), sentAt: iso(row.sent_at), createdAt: iso(row.created_at),
  })), page: input.page, limit: input.limit, total: count(totalResult.rows[0]?.total ?? 0) }
}

export async function getAnalytics(env: AdminReadEnv) {
  const dashboard = await getDashboardMetrics(env)
  const db = createDatabase(env)
  const cashback = await db.execute<Record<string, unknown>>(sql`
    select state, count(*)::int as count, coalesce(sum(cashback_amount) filter (where source_currency = 'USD'), 0)::text as amount_usd
    from cashback_items group by state order by state
  `)
  const withdrawals = await db.execute<Record<string, unknown>>(sql`
    select status, count(*)::int as count, coalesce(sum(requested_amount_usd), 0)::text as amount_usd
    from withdrawal_requests group by status order by status
  `)
  return {
    customers: dashboard.customers, parentOrders: dashboard.parentOrders,
    cashbackByState: cashback.rows.map((row) => ({ state: String(row.state), count: count(row.count), amountUsd: decimal(row.amount_usd) })),
    withdrawalsByState: withdrawals.rows.map((row) => ({ status: String(row.status), count: count(row.count), amountUsd: decimal(row.amount_usd) })),
  }
}

export function getReadOnlySettings(env: AdminReadEnv) {
  return {
    targetMarket: env.ALIEXPRESS_SHIP_TO_COUNTRY ?? 'DZ',
    customerCashbackSharePercent: env.CUSTOMER_COMMISSION_SHARE_PERCENT ?? '30',
    minimumWithdrawalUsd: env.CUSTOMER_MIN_WITHDRAWAL_USD ?? '5',
    mode: 'read_only' as const,
  }
}
