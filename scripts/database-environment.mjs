import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export const LOCAL_CONFIRMATION = 'DISPOSABLE_LOCAL_DATABASE_ONLY'
export const PRODUCTION_MIGRATION_CONFIRMATION = 'APPLY_CASHLY_PRODUCTION_MIGRATIONS'
export const PRODUCTION_AUDIT_CONFIRMATION = 'READ_CASHLY_PRODUCTION'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function required(env, name, message) {
  const value = env[name]
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error(message)
  return value.trim()
}

function parsePostgresUrl(value, errorMessage) {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('unsupported protocol')
    if (!parsed.hostname || !parsed.pathname || parsed.pathname === '/') throw new Error('incomplete target')
    return parsed
  } catch {
    throw new Error(errorMessage)
  }
}

export function assertLocalDatabaseUrl(databaseUrl, expectedDatabaseName) {
  const parsed = parsePostgresUrl(databaseUrl, 'The local database credential is not a valid PostgreSQL URL.')
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Local development database credentials must target a loopback host.')
  }
  const databaseName = decodeURIComponent(parsed.pathname.slice(1))
  if (databaseName !== expectedDatabaseName) {
    throw new Error('The local database target does not match CASHLY_LOCAL_DATABASE_NAME.')
  }
  return { databaseName }
}

export function resolveLocalDevelopmentEnvironment(filePath = '.dev.vars') {
  let parsed
  try {
    parsed = parseEnv(readFileSync(filePath, 'utf8'))
  } catch {
    throw new Error('Local tooling refused .dev.vars: the file is missing or malformed.')
  }
  if (parsed.CASHLY_ENV !== 'local' || parsed.CASHLY_LOCAL_DATABASE_CONFIRM !== LOCAL_CONFIRMATION) {
    throw new Error('Local tooling refused .dev.vars: mark it explicitly as disposable local development configuration.')
  }
  const expectedDatabaseName = required(parsed, 'CASHLY_LOCAL_DATABASE_NAME', 'CASHLY_LOCAL_DATABASE_NAME is required for local development.')
  const databaseUrl = required(parsed, 'DATABASE_URL', 'A disposable local DATABASE_URL is required in .dev.vars.')
  assertLocalDatabaseUrl(databaseUrl, expectedDatabaseName)

  const replacementUrl = parsed.BOT_REPLACEMENT_DATABASE_URL?.trim()
  if (replacementUrl) assertLocalDatabaseUrl(replacementUrl, expectedDatabaseName)
  return { parsed, databaseUrl, replacementUrl, expectedDatabaseName }
}

export function resolveLocalMigrationEnvironment(env = process.env) {
  if (env.CASHLY_ENV !== 'local' || env.CASHLY_LOCAL_DATABASE_CONFIRM !== LOCAL_CONFIRMATION) {
    throw new Error('Local migration refused: explicit disposable-local confirmation is required.')
  }
  const expectedDatabaseName = required(env, 'CASHLY_LOCAL_DATABASE_NAME', 'CASHLY_LOCAL_DATABASE_NAME is required for a local migration.')
  const databaseUrl = required(env, 'CASHLY_LOCAL_DATABASE_URL', 'CASHLY_LOCAL_DATABASE_URL is required for a local migration.')
  assertLocalDatabaseUrl(databaseUrl, expectedDatabaseName)
  return { databaseUrl, expectedDatabaseName }
}

export function assertLocalDatabaseIdentity(identity, expectedDatabaseName) {
  if (!identity || typeof identity.databaseRole !== 'string' || identity.databaseRole.length === 0
      || identity.databaseRole === 'neondb_owner') {
    throw new Error('Local tooling refused a production migration-owner database role.')
  }
  if (identity.databaseName !== expectedDatabaseName) {
    throw new Error('The connected local database identity does not match the expected disposable database.')
  }
}

export function resolveProductionMigrationEnvironment(env = process.env, argv = process.argv.slice(2)) {
  if (env.CASHLY_ENV !== 'production') throw new Error('Production migration refused: CASHLY_ENV=production is required.')
  if (env.CASHLY_PRODUCTION_MIGRATION_CONFIRM !== PRODUCTION_MIGRATION_CONFIRMATION
      || !argv.includes('--confirm-production')) {
    throw new Error('Production migration refused: the environment and command-line confirmation guards are required.')
  }

  const databaseUrl = required(env, 'CASHLY_PRODUCTION_MIGRATION_DATABASE_URL', 'Production migration refused: an operator-supplied migration credential is required.')
  const expectedHost = required(env, 'CASHLY_PRODUCTION_DATABASE_HOST', 'Production migration refused: the expected production host is required.')
  const expectedDatabaseName = required(env, 'CASHLY_PRODUCTION_DATABASE_NAME', 'Production migration refused: the expected production database name is required.')
  const parsed = parsePostgresUrl(databaseUrl, 'Production migration refused: the supplied credential is not a valid PostgreSQL URL.')
  if (parsed.hostname.toLowerCase() !== expectedHost.toLowerCase()
      || decodeURIComponent(parsed.pathname.slice(1)) !== expectedDatabaseName) {
    throw new Error('Production migration refused: the supplied credential does not match the expected production target.')
  }
  return { databaseUrl, expectedDatabaseName }
}

export function assertProductionMigrationIdentity(identity, expectedDatabaseName) {
  if (!identity || identity.databaseRole !== 'neondb_owner' || identity.databaseName !== expectedDatabaseName) {
    throw new Error('Production migration refused: database identity verification failed.')
  }
}

export function resolveProductionAuditDatabaseUrl(env = process.env) {
  if (env.CASHLY_ENV !== 'production' || env.CASHLY_PRODUCTION_AUDIT_CONFIRM !== PRODUCTION_AUDIT_CONFIRMATION) {
    throw new Error('Production audit refused: explicit production read confirmation is required.')
  }
  const databaseUrl = required(env, 'CASHLY_PRODUCTION_AUDIT_DATABASE_URL', 'Production audit refused: an operator-supplied read-only credential is required.')
  const parsed = parsePostgresUrl(databaseUrl, 'Production audit refused: the supplied credential is not a valid PostgreSQL URL.')
  if (decodeURIComponent(parsed.username) === 'neondb_owner') {
    throw new Error('Production audit refused: the migration-owner credential is not permitted for routine read checks.')
  }
  return databaseUrl
}

export function drizzleHandoff(databaseUrl, mode) {
  return {
    CASHLY_DRIZZLE_DATABASE_URL: databaseUrl,
    CASHLY_DRIZZLE_MODE: mode,
    CASHLY_DRIZZLE_GUARD: mode === 'production'
      ? PRODUCTION_MIGRATION_CONFIRMATION
      : LOCAL_CONFIRMATION,
  }
}
