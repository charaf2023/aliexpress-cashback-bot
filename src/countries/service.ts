import { eq } from 'drizzle-orm'
import { generateSmartAffiliateOffers, type AffiliateLinkEnv } from '../aliexpress/affiliate-links'
import { createDatabase, type DatabaseEnv } from '../db/client'
import { users } from '../db/schema'
import {
  getDestinationCountry,
  isProviderSupportedDestinationCountry,
  normalizeDestinationCountryCode,
} from './catalog'

export type CustomerDestination = {
  code: string
  confirmed: boolean
  confirmedAt: Date | null
  providerSupported: boolean
}

export class CustomerDestinationError extends Error {
  constructor(readonly reason: 'invalid' | 'unsupported' | 'onboarding_required' | 'not_found') {
    super(reason)
    this.name = 'CustomerDestinationError'
  }
}

export async function getCustomerDestination(userId: number, env: DatabaseEnv): Promise<CustomerDestination> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new CustomerDestinationError('not_found')
  const db = createDatabase(env)
  const [row] = await db.select({
    code: users.destinationCountryCode,
    confirmedAt: users.destinationCountryConfirmedAt,
  }).from(users).where(eq(users.id, userId)).limit(1)
  if (!row) throw new CustomerDestinationError('not_found')
  const code = normalizeDestinationCountryCode(row.code)
  if (!code) throw new CustomerDestinationError('invalid')
  return {
    code,
    confirmed: row.confirmedAt !== null,
    confirmedAt: row.confirmedAt,
    providerSupported: isProviderSupportedDestinationCountry(code),
  }
}

export async function setCustomerDestination(
  userId: number,
  codeValue: unknown,
  env: DatabaseEnv,
): Promise<CustomerDestination> {
  const code = normalizeDestinationCountryCode(codeValue)
  const catalogEntry = getDestinationCountry(code)
  if (!code || !catalogEntry?.enabled) throw new CustomerDestinationError('invalid')
  if (!catalogEntry.providerVerified) throw new CustomerDestinationError('unsupported')
  const db = createDatabase(env)
  const now = new Date()
  const [row] = await db.update(users).set({
    destinationCountryCode: code,
    destinationCountryConfirmedAt: now,
  }).where(eq(users.id, userId)).returning({
    code: users.destinationCountryCode,
    confirmedAt: users.destinationCountryConfirmedAt,
  })
  if (!row) throw new CustomerDestinationError('not_found')
  return { code: row.code, confirmed: true, confirmedAt: row.confirmedAt, providerSupported: true }
}

export async function createCustomerShoppingOffersForDestination(
  userId: number,
  productUrl: string,
  env: DatabaseEnv & AffiliateLinkEnv,
) {
  const destination = await getCustomerDestination(userId, env)
  if (!destination.confirmed) throw new CustomerDestinationError('onboarding_required')
  if (!destination.providerSupported) throw new CustomerDestinationError('unsupported')
  return generateSmartAffiliateOffers(productUrl, env, destination.code)
}
