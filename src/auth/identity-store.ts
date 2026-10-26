import { sql } from 'drizzle-orm'
import { createDatabase, type DatabaseEnv } from '../db/client'
import type { CustomerLocale } from '../i18n/customer'

export type IdentityProvider = 'telegram' | 'google'
export type PendingIdentityId = string
export type VerifiedProviderIdentity = {
  provider: IdentityProvider
  subject: string | null
  providerUserId?: string | null
  username?: string | null
}
export type PendingIdentityRecord = {
  id: PendingIdentityId
  provider: IdentityProvider
  locale: CustomerLocale
  returnPath: string
  csrfHash?: string
}

type UserResult = { user_id: number; locale: CustomerLocale; return_path: string }

export interface CustomerIdentityStore {
  resolveIdentity(identity: VerifiedProviderIdentity): Promise<number | null>
  accountState?(userId: number): Promise<'active' | 'blocked' | 'deleted'>
  connectedProviders(userId: number): Promise<IdentityProvider[]>
  attachIdentity(userId: number, identity: VerifiedProviderIdentity): Promise<'existing' | 'linked'>
  createPending(input: {
    tokenHash: string; csrfHash: string; identity: VerifiedProviderIdentity
    locale: CustomerLocale; returnPath: string; createdAt: Date; expiresAt: Date
  }): Promise<PendingIdentityId>
  getPending(tokenHash: string): Promise<PendingIdentityRecord | null>
  startPendingLink(tokenHash: string, expectedProvider: IdentityProvider): Promise<PendingIdentityRecord | null>
  createPendingCustomer(tokenHash: string, expectedProvider: IdentityProvider): Promise<UserResult>
  linkPendingToVerified(pendingId: PendingIdentityId, identity: VerifiedProviderIdentity): Promise<UserResult>
  recordVerifiedGoogleEmail?(subject: string, email: string): Promise<void>
}

export function pendingIdentityId(value: unknown): PendingIdentityId {
  const canonical = typeof value === 'bigint' ? value.toString() : value
  if (typeof canonical !== 'string' || !/^[1-9][0-9]*$/.test(canonical)) {
    throw new Error('Pending identity could not be created.')
  }
  return canonical
}

export function createCustomerIdentityStore(env: DatabaseEnv): CustomerIdentityStore {
  const db = createDatabase(env)
  const args = (identity: VerifiedProviderIdentity) => [
    identity.provider, identity.subject, identity.providerUserId ?? null, identity.username ?? null,
  ] as const
  return {
    async recordVerifiedGoogleEmail(subject, email) {
      await db.execute(sql`select cashly_identity_api.record_verified_google_email(${subject},${email})`)
    },
    async resolveIdentity(identity) {
      const [provider, subject, providerUserId] = args(identity)
      const result = await db.execute<{ user_id: number | null }>(sql`
        select cashly_identity_api.resolve_identity(${provider},${subject},${providerUserId}) as user_id
      `)
      return result.rows[0]?.user_id ?? null
    },
    async accountState(userId) {
      const result = await db.execute<{ account_state: 'active' | 'blocked' | 'deleted' }>(sql`
        select account_state from public.users where id=${userId}
      `)
      return result.rows[0]?.account_state ?? 'deleted'
    },
    async connectedProviders(userId) {
      const result = await db.execute<{ provider: string }>(sql`
        select provider from public.customer_identities
        where user_id=${userId} and provider in ('telegram','google') order by provider
      `)
      return result.rows.map((row) => row.provider).filter((provider): provider is IdentityProvider =>
        provider === 'telegram' || provider === 'google')
    },
    async attachIdentity(userId, identity) {
      const [provider, subject, providerUserId, username] = args(identity)
      const result = await db.execute<{ result: string }>(sql`
        select cashly_identity_api.attach_identity(
          ${userId},${provider},${subject},${providerUserId},${username}
        ) as result
      `)
      const value = result.rows[0]?.result
      if (value !== 'existing' && value !== 'linked') throw new Error('Identity could not be attached.')
      return value
    },
    async createPending(input) {
      const [provider, subject, providerUserId, username] = args(input.identity)
      const result = await db.execute<{ id: string | bigint }>(sql`
        select cashly_identity_api.create_pending_identity(
          ${input.tokenHash},${input.csrfHash},${provider},${subject},${providerUserId},${username},
          ${input.locale},${input.returnPath},${input.createdAt},${input.expiresAt}
        ) as id
      `)
      return pendingIdentityId(result.rows[0]?.id)
    },
    async getPending(tokenHash) {
      const result = await db.execute<{ id: string | bigint; provider: string; locale: CustomerLocale; return_path: string; csrf_hash: string }>(sql`
        select * from cashly_identity_api.get_pending_identity(${tokenHash})
      `)
      const row = result.rows[0]
      return row && (row.provider === 'telegram' || row.provider === 'google')
        ? { id: pendingIdentityId(row.id), provider: row.provider, locale: row.locale, returnPath: row.return_path, csrfHash: row.csrf_hash }
        : null
    },
    async startPendingLink(tokenHash, expectedProvider) {
      const result = await db.execute<{ id: string | bigint; provider: string; locale: CustomerLocale; return_path: string }>(sql`
        select * from cashly_identity_api.start_pending_link(${tokenHash},${expectedProvider})
      `)
      const row = result.rows[0]
      return row && (row.provider === 'telegram' || row.provider === 'google')
        ? { id: pendingIdentityId(row.id), provider: row.provider, locale: row.locale, returnPath: row.return_path }
        : null
    },
    async createPendingCustomer(tokenHash, expectedProvider) {
      const result = await db.execute<UserResult>(sql`
        select * from cashly_identity_api.create_pending_customer(${tokenHash},${expectedProvider})
      `)
      const row = result.rows[0]
      if (!row) throw new Error('Customer could not be created from the pending identity.')
      return row
    },
    async linkPendingToVerified(pendingId, identity) {
      const [provider, subject, providerUserId, username] = args(identity)
      const result = await db.execute<UserResult>(sql`
        select * from cashly_identity_api.link_pending_to_verified(
          ${pendingId},${provider},${subject},${providerUserId},${username}
        )
      `)
      const row = result.rows[0]
      if (!row) throw new Error('Verified identities could not be linked.')
      return row
    },
  }
}
