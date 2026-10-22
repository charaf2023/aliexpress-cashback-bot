import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { neon } from '@neondatabase/serverless'

export const EXPECTED_PRODUCTION_MIGRATION_BEFORE = 69
export const EXPECTED_REPOSITORY_MIGRATION_COUNT = 70
export const EXPECTED_PENDING_MIGRATION_TAG = '0070_localized_withdrawal_method_forms'
export const EXPECTED_PENDING_MIGRATION = '0070_localized_withdrawal_method_forms.sql'

function blocked(category) {
  return new Error(`production_migration_blocked=${category}`)
}

function normalizeDatabaseRows(rows) {
  return rows.map((row) => ({
    hash: typeof row?.hash === 'string' ? row.hash : '',
    createdAt: String(row?.created_at ?? ''),
  }))
}

export function loadRepositoryMigrationPlan(migrationsDirectory = join(process.cwd(), 'drizzle')) {
  try {
    const journal = JSON.parse(readFileSync(join(migrationsDirectory, 'meta', '_journal.json'), 'utf8'))
    if (!Array.isArray(journal?.entries)) throw new Error('invalid journal')

    const migrations = journal.entries.map((entry, index) => {
      if (entry?.idx !== index || typeof entry?.tag !== 'string' || !Number.isSafeInteger(entry?.when)) {
        throw new Error('invalid journal entry')
      }
      const filename = `${entry.tag}.sql`
      const path = join(migrationsDirectory, filename)
      if (!existsSync(path)) throw new Error('missing migration')
      const sql = readFileSync(path)
      return {
        index: entry.idx,
        tag: entry.tag,
        filename,
        hash: createHash('sha256').update(sql).digest('hex'),
        createdAt: String(entry.when),
      }
    })

    const sqlFiles = readdirSync(migrationsDirectory)
      .filter((name) => /^\d{4}_.+\.sql$/u.test(name))
      .sort()
    const journalFiles = migrations.map((migration) => migration.filename).sort()
    if (JSON.stringify(sqlFiles) !== JSON.stringify(journalFiles)) throw new Error('journal mismatch')
    return migrations
  } catch {
    throw blocked('repository_migration_state_invalid')
  }
}

function pendingByDrizzleSemantics(repositoryMigrations, databaseRows) {
  const latestApplied = databaseRows.at(-1)
  if (!latestApplied?.createdAt || !/^\d+$/u.test(latestApplied.createdAt)) {
    throw blocked('unexpected_pending_set')
  }
  const latestCreatedAt = BigInt(latestApplied.createdAt)
  return repositoryMigrations.filter((migration) => BigInt(migration.createdAt) > latestCreatedAt)
}

export function verifyPreMigrationState(repositoryMigrations, rawDatabaseRows) {
  const databaseRows = normalizeDatabaseRows(rawDatabaseRows)
  if (repositoryMigrations.length !== EXPECTED_REPOSITORY_MIGRATION_COUNT) {
    throw blocked('unexpected_repository_count')
  }
  if (databaseRows.length !== EXPECTED_PRODUCTION_MIGRATION_BEFORE) {
    throw blocked('unexpected_current_count')
  }
  const pending = pendingByDrizzleSemantics(repositoryMigrations, databaseRows)
  if (EXPECTED_PENDING_MIGRATION_TAG === null) {
    if (pending.length !== 0) throw blocked('unexpected_pending_set')
    return { beforeCount: databaseRows.length, pendingMigration: null }
  }
  if (pending.length !== 1
      || pending[0].index !== EXPECTED_REPOSITORY_MIGRATION_COUNT - 1
      || pending[0].tag !== EXPECTED_PENDING_MIGRATION_TAG
      || pending[0].filename !== EXPECTED_PENDING_MIGRATION) {
    throw blocked('unexpected_pending_set')
  }
  return { beforeCount: databaseRows.length, pendingMigration: pending[0].filename }
}

export function verifyPostMigrationState(repositoryMigrations, rawDatabaseRows) {
  const databaseRows = normalizeDatabaseRows(rawDatabaseRows)
  if (databaseRows.length !== EXPECTED_REPOSITORY_MIGRATION_COUNT) {
    throw blocked('post_migration_count_mismatch')
  }
  let pending
  try {
    pending = pendingByDrizzleSemantics(repositoryMigrations, databaseRows)
  } catch {
    throw blocked('post_migration_pending_mismatch')
  }
  if (pending.length !== 0) {
    throw blocked('post_migration_pending_mismatch')
  }
  return { afterCount: databaseRows.length, pendingCount: 0 }
}

export async function readProductionMigrationRows(databaseUrl) {
  try {
    const sql = neon(databaseUrl)
    return await sql`
      select hash, created_at::text as created_at
      from drizzle.__drizzle_migrations
      order by created_at, id
    `
  } catch {
    throw blocked('migration_state_unavailable')
  }
}

export function guardedDrizzleInvocation(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    return {
      executable: env.ComSpec || env.COMSPEC || 'cmd.exe',
      args: ['/d', '/s', '/c', 'npx.cmd drizzle-kit migrate --config drizzle.config.ts'],
    }
  }
  return {
    executable: 'npx',
    args: ['drizzle-kit', 'migrate', '--config', 'drizzle.config.ts'],
  }
}

export function runGuardedDrizzleProcess(env, spawnProcess = spawn, platform = process.platform) {
  const invocation = guardedDrizzleInvocation(platform, env)
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnProcess(invocation.executable, invocation.args, {
        stdio: ['ignore', 'ignore', 'ignore'],
        env,
        shell: false,
      })
    } catch {
      reject(blocked('migration_command_failed'))
      return
    }
    child.once('error', () => reject(blocked('migration_command_failed')))
    child.once('exit', (code, signal) => {
      if (signal || code !== 0) reject(blocked('migration_failed'))
      else resolve()
    })
  })
}

export async function executeCountGuardedMigration({
  repositoryMigrations,
  readRows,
  runMigration,
  emit = console.log,
}) {
  const before = verifyPreMigrationState(repositoryMigrations, await readRows())
  emit(`production_migration_before=${before.beforeCount}`)
  if (before.pendingMigration === null) {
    emit('pending_migrations=0')
    emit('production_migration_guard=noop')
    return
  }
  emit(`pending_migration=${before.pendingMigration}`)
  emit('production_migration_guard=verified')

  await runMigration()

  const after = verifyPostMigrationState(repositoryMigrations, await readRows())
  emit(`migration_${String((repositoryMigrations.at(-1)?.index ?? -1) + 1).padStart(4, '0')}_applied=true`)
  emit(`production_migration_after=${after.afterCount}`)
  emit(`pending_migrations_after=${after.pendingCount}`)
}

export function safeProductionMigrationFailure(error) {
  const message = error instanceof Error ? error.message : ''
  if (/^production_migration_blocked=[a-z_]+$/u.test(message)) return message
  return 'production_migration_blocked=guard_verification_failed'
}
