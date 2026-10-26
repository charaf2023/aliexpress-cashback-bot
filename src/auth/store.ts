import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { normalizeCustomerLocale, type CustomerLocale } from '../i18n/customer'
import { pendingIdentityId, type PendingIdentityId } from './identity-store'

export type OidcFlowRecord = {
  nonceHash: string
  returnPath: string
  createdAt: Date
  provider: 'telegram' | 'google'
  purpose: 'login' | 'link_session' | 'link_pending'
  targetUserId: number | null
  pendingIdentityId: PendingIdentityId | null
}

export type OidcFlowClaimFailureReason =
  | 'flow_not_found'
  | 'flow_expired'
  | 'flow_already_consumed'
  | 'state_verifier_mismatch'
  | 'flow_cookie_overwritten'
  | 'flow_claim_failed'

export type CustomerSessionRecord = {
  userId: number
  locale: CustomerLocale
  csrfHash: string
  expiresAt: Date
  destinationCountryCode: string
  destinationCountryConfirmed: boolean
}

export interface CustomerAuthStore {
  cleanupExpired(now: Date): Promise<void>
  createFlow(input: {
    stateHash: string
    verifierHash: string
    nonceHash: string
    returnPath: string
    createdAt: Date
    expiresAt: Date
    provider?: 'telegram' | 'google'
    purpose?: 'login' | 'link_session' | 'link_pending'
    targetUserId?: number | null
    pendingIdentityId?: PendingIdentityId | null
  }): Promise<void>
  claimFlow(stateHash: string, verifierHash: string, now: Date): Promise<OidcFlowRecord | null>
  classifyFlowClaimFailure?(
    stateHash: string,
    verifierHash: string,
    now: Date,
  ): Promise<OidcFlowClaimFailureReason>
  resolveTelegramIdentity(input: {
    subject: string
    telegramUserId: string
    username: string | null
  }): Promise<{ userId: number; resolution: 'created' | 'linked' | 'existing' }>
  createSession(input: {
    userId: number
    tokenHash: string
    csrfHash: string
    createdAt: Date
    expiresAt: Date
  }): Promise<void>
  getSession(tokenHash: string, now: Date): Promise<CustomerSessionRecord | null>
  revokeSession(tokenHash: string, now: Date): Promise<void>
  createHandoff(input: { userId: number; tokenHash: string; returnPath: string; createdAt: Date; expiresAt: Date }): Promise<void>
  claimHandoff(tokenHash: string, now: Date): Promise<{ userId: number; returnPath: string } | null>
}

type FlowRow = {
  nonce_hash: string
  return_path: string
  created_at: Date | string
  provider: string
  purpose: string
  target_user_id: number | null
  pending_identity_id: string | bigint | null
}

type SessionRow = {
  user_id: number
  locale: string
  csrf_hash: string
  expires_at: Date | string
  destination_country_code: string
  destination_country_confirmed_at: Date | string | null
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function createCustomerAuthStore(env: DatabaseEnv): CustomerAuthStore {
  const db = createDatabase(env)
  return {
    async cleanupExpired(now) {
      await db.execute(sql`
        with expired as (
          select state_hash from public.customer_oidc_flows
          where expires_at < ${now} order by expires_at limit 25
        )
        delete from public.customer_oidc_flows f using expired e
        where f.state_hash = e.state_hash
      `)
      await db.execute(sql`
        with expired as (
          select id from public.customer_web_sessions
          where expires_at < ${now} or revoked_at is not null
          order by expires_at limit 25
        )
        delete from public.customer_web_sessions s using expired e
        where s.id = e.id
      `)
    },
    async createFlow(input) {
      await db.execute(sql`
        insert into public.customer_oidc_flows(
          state_hash, verifier_hash, nonce_hash, return_path,
          created_at, expires_at, provider, purpose, target_user_id, pending_identity_id
        ) values (
          ${input.stateHash}, ${input.verifierHash}, ${input.nonceHash},
          ${input.returnPath}, ${input.createdAt}, ${input.expiresAt},
          ${input.provider ?? 'telegram'}, ${input.purpose ?? 'login'},
          ${input.targetUserId ?? null}, ${input.pendingIdentityId ?? null}
        )
      `)
    },
    async claimFlow(stateHash, verifierHash, now) {
      const result = await db.execute<FlowRow>(sql`
        update public.customer_oidc_flows
        set consumed_at = ${now}
        where state_hash = ${stateHash}
          and verifier_hash = ${verifierHash}
          and consumed_at is null
          and expires_at > ${now}
        returning nonce_hash, return_path, created_at, provider, purpose,
          target_user_id, pending_identity_id
      `)
      const row = result.rows[0]
      if (!row || (row.provider !== 'telegram' && row.provider !== 'google')
        || !['login', 'link_session', 'link_pending'].includes(row.purpose)) return null
      return {
        nonceHash: row.nonce_hash,
        returnPath: row.return_path,
        createdAt: asDate(row.created_at),
        provider: row.provider,
        purpose: row.purpose as OidcFlowRecord['purpose'],
        targetUserId: row.target_user_id,
        pendingIdentityId: row.pending_identity_id === null ? null : pendingIdentityId(row.pending_identity_id),
      }
    },
    async classifyFlowClaimFailure(stateHash, verifierHash, now) {
      const result = await db.execute<{ reason: string }>(sql`
        with state_flow as (
          select verifier_hash = ${verifierHash} as verifier_matches,
            consumed_at is not null as consumed,
            expires_at <= ${now} as expired,
            created_at
          from public.customer_oidc_flows
          where state_hash = ${stateHash}
          limit 1
        ), verifier_flow as (
          select created_at
          from public.customer_oidc_flows
          where verifier_hash = ${verifierHash}
          order by created_at desc
          limit 1
        )
        select case
          when exists(select 1 from state_flow where verifier_matches and consumed)
            then 'flow_already_consumed'
          when exists(select 1 from state_flow where verifier_matches and expired)
            then 'flow_expired'
          when exists(select 1 from state_flow where not verifier_matches)
            and exists(
              select 1 from state_flow s, verifier_flow v
              where v.created_at > s.created_at
            ) then 'flow_cookie_overwritten'
          when exists(select 1 from state_flow)
            or exists(select 1 from verifier_flow)
            then 'state_verifier_mismatch'
          else 'flow_not_found'
        end as reason
      `)
      const reason = result.rows[0]?.reason
      return reason === 'flow_not_found' || reason === 'flow_expired'
        || reason === 'flow_already_consumed' || reason === 'state_verifier_mismatch'
        || reason === 'flow_cookie_overwritten' ? reason : 'flow_claim_failed'
    },
    async resolveTelegramIdentity(input) {
      const blocked = await db.execute<{ blocked: boolean }>(sql`
        select exists(
          select 1 from public.users u
          where u.account_state='blocked' and (
            u.telegram_user_id=${input.telegramUserId}
            or exists(select 1 from public.customer_identities i where i.user_id=u.id
              and i.provider='telegram' and
              (i.provider_user_id=${input.telegramUserId} or i.provider_subject=${input.subject}))
          )
        ) as blocked
      `)
      if (blocked.rows[0]?.blocked) throw new Error('customer_account_blocked')
      const result = await db.execute<{ user_id: number; resolution: string }>(sql`
        select user_id, resolution
        from public.resolve_verified_telegram_identity(
          ${input.subject}, ${input.telegramUserId}, ${input.username}
        )
      `)
      const row = result.rows[0]
      if (!row || !Number.isSafeInteger(row.user_id) || row.user_id <= 0
        || !['created', 'linked', 'existing'].includes(row.resolution)) {
        throw new Error('Verified Telegram identity could not be resolved.')
      }
      const open = await db.execute<{ open: boolean }>(sql`
        select account_closed_at is null as open from public.users where id=${row.user_id}
      `)
      if (open.rows[0]?.open !== true) throw new Error('Customer account is closed.')
      return {
        userId: row.user_id,
        resolution: row.resolution as 'created' | 'linked' | 'existing',
      }
    },
    async createSession(input) {
      const created = await db.execute<{ id: number }>(sql`
        insert into public.customer_web_sessions(
          user_id, token_hash, csrf_hash, created_at, expires_at
        ) select id,${input.tokenHash},${input.csrfHash},${input.createdAt},${input.expiresAt}
          from public.users where id=${input.userId} and account_closed_at is null
        returning id
      `)
      if (!created.rows[0]) throw new Error('Customer account is closed or unavailable.')
    },
    async getSession(tokenHash, now) {
      const result = await db.execute<SessionRow>(sql`
        select s.user_id, u.locale, s.csrf_hash, s.expires_at,
          u.destination_country_code, u.destination_country_confirmed_at
        from public.customer_web_sessions s
        join public.users u on u.id = s.user_id
        where s.token_hash = ${tokenHash}
          and s.revoked_at is null
          and s.expires_at > ${now}
          and u.account_closed_at is null
        limit 1
      `)
      const row = result.rows[0]
      return row ? {
        userId: row.user_id,
        locale: normalizeCustomerLocale(row.locale),
        csrfHash: row.csrf_hash,
        expiresAt: asDate(row.expires_at),
        destinationCountryCode: row.destination_country_code,
        destinationCountryConfirmed: row.destination_country_confirmed_at !== null,
      } : null
    },
    async revokeSession(tokenHash, now) {
      await db.execute(sql`
        update public.customer_web_sessions
        set revoked_at = ${now}
        where token_hash = ${tokenHash} and revoked_at is null
      `)
    },
    async createHandoff(input) {
      const created = await db.execute<{ id: number }>(sql`
        insert into public.customer_web_handoffs(
          user_id, token_hash, return_path, created_at, expires_at
        ) select id,${input.tokenHash},${input.returnPath},${input.createdAt},${input.expiresAt}
          from public.users where id=${input.userId} and account_closed_at is null
        returning id
      `)
      if (!created.rows[0]) throw new Error('Customer account is closed or unavailable.')
    },
    async claimHandoff(tokenHash, now) {
      const result = await db.execute<{ user_id: number; return_path: string }>(sql`
        update public.customer_web_handoffs
        set consumed_at = ${now}
        where token_hash = ${tokenHash}
          and consumed_at is null
          and expires_at > ${now}
          and exists(select 1 from public.users u where u.id=customer_web_handoffs.user_id and u.account_closed_at is null)
        returning user_id, return_path
      `)
      const row = result.rows[0]
      return row ? { userId: row.user_id, returnPath: row.return_path } : null
    },
  }
}
