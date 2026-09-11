import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import { adminActionAudit, adminActionIdempotency } from '../../src/db/schema'

export interface AdminActionDatabaseEnv {
  ADMIN_ACTIONS_DATABASE_URL?: string
}

function requireActionDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('ADMIN_ACTIONS_DATABASE_URL is not configured.')
  return value
}

/**
 * Isolated action connection. It intentionally exposes only the admin action
 * schema tables; ordinary read services must continue using DATABASE_URL.
 */
export function createActionDatabase(env: AdminActionDatabaseEnv) {
  const client = neon(requireActionDatabaseUrl(env.ADMIN_ACTIONS_DATABASE_URL))
  return drizzle({ client, schema: { adminActionAudit, adminActionIdempotency } })
}

