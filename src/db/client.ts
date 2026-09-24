import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import * as schema from './schema'

export interface DatabaseEnv {
  DATABASE_URL?: string
  /** Dedicated replacement capability; intentionally unused until Phase 3C.18B. */
  BOT_REPLACEMENT_DATABASE_URL?: string
}

function requireDatabaseUrl(value: string | undefined): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('DATABASE_URL is missing from the Worker environment.')
  }

  return value
}

export function createDatabase(env: DatabaseEnv) {
  const client = neon(requireDatabaseUrl(env.DATABASE_URL))

  return drizzle({ client, schema })
}
