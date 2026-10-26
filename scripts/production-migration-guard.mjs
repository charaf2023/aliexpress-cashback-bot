import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { neon } from '@neondatabase/serverless'

export const EXPECTED_REPOSITORY_MIGRATION_COUNT = 75
export const RELEASE_STAGES = Object.freeze({
  repair: { before: 71, after: 72, tag: '0072_withdrawal_finalization_guard_repair' },
  customerClosure: { before: 72, after: 73, tag: '0073_admin_customer_closure' },
  orderDelete: { before: 73, after: 74, tag: '0074_owner_unprocessed_order_delete' },
  accountAccess: { before: 74, after: 75, tag: '0075_customer_account_access_states' },
})
const APPROVED_DRIFT_TAGS = new Map([
  ['0026_bot_replacement_security_boundary', { index: 26, classification: 'AUDITED_HISTORICAL_DRIFT_WITH_SCHEMA_EFFECTS_VERIFIED' }],
  ['0030_finalize_withdrawal_paid', { index: 30, classification: 'PRODUCTION_SCHEMA_DRIFT_REQUIRING_FORWARD_REPAIR' }],
])
const SHA256 = /^[a-f0-9]{64}$/u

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

export function loadHistoricalDriftManifest(path = join(process.cwd(), 'scripts', 'historical-migration-drift.json')) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw blocked('historical_drift_manifest_invalid')
  }
}

export function verifyAppliedMigrationHashes(repositoryMigrations, databaseRows, manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.entries)
      || manifest.entries.length !== APPROVED_DRIFT_TAGS.size) throw blocked('historical_drift_manifest_invalid')
  const approvals = new Map()
  for (const entry of manifest.entries) {
    const allowed = APPROVED_DRIFT_TAGS.get(entry?.tag)
    if (!allowed || approvals.has(entry.tag) || entry.index !== allowed.index
        || entry.classification !== allowed.classification
        || !SHA256.test(entry.repositoryHash)
        || typeof entry.evidence !== 'string' || entry.evidence.trim().length < 20
        || typeof entry.reason !== 'string' || entry.reason.trim().length < 20
        || !['PENDING_PRODUCTION_HASH_REVIEW', 'OWNER_APPROVED'].includes(entry.approval)) {
      throw blocked('historical_drift_manifest_invalid')
    }
    const repository = repositoryMigrations[entry.index]
    if (!repository || repository.tag !== entry.tag || repository.hash !== entry.repositoryHash) {
      throw blocked('approved_repository_hash_changed')
    }
    approvals.set(entry.tag, entry)
  }
  for (let index = 0; index < databaseRows.length; index++) {
    const row = databaseRows[index]
    const repository = repositoryMigrations[index]
    if (!repository || row.createdAt !== repository.createdAt || !SHA256.test(row.hash)) {
      throw blocked('migration_history_mismatch')
    }
    if (row.hash === repository.hash) continue
    const approval = approvals.get(repository.tag)
    if (!approval) throw blocked('unknown_migration_hash_mismatch')
    if (approval.approval !== 'OWNER_APPROVED' || !SHA256.test(approval.productionHash)
        || row.hash !== approval.productionHash) throw blocked('historical_drift_not_approved')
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

export function verifyPreMigrationState(repositoryMigrations, rawDatabaseRows, manifest = loadHistoricalDriftManifest(), stage = 'repair') {
  const databaseRows = normalizeDatabaseRows(rawDatabaseRows)
  const release = RELEASE_STAGES[stage]
  if (!release) throw blocked('invalid_release_stage')
  if (repositoryMigrations.length !== EXPECTED_REPOSITORY_MIGRATION_COUNT) {
    throw blocked('unexpected_repository_count')
  }
  if (databaseRows.length !== release.before) {
    throw blocked('unexpected_current_count')
  }
  verifyAppliedMigrationHashes(repositoryMigrations, databaseRows, manifest)
  const pending = pendingByDrizzleSemantics(repositoryMigrations, databaseRows)
  const expectedPending = repositoryMigrations.slice(release.before)
  if (pending.length !== expectedPending.length
      || pending.some((migration, index) => migration.index !== expectedPending[index].index)
      || repositoryMigrations[release.before]?.tag !== release.tag
      || (stage === 'repair' && repositoryMigrations[72]?.tag !== RELEASE_STAGES.customerClosure.tag)) {
    throw blocked('unexpected_pending_set')
  }
  return { beforeCount: databaseRows.length, pendingMigration: `${release.tag}.sql` }
}

export function verifyPostMigrationState(repositoryMigrations, rawDatabaseRows, manifest = loadHistoricalDriftManifest(), stage = 'repair') {
  const databaseRows = normalizeDatabaseRows(rawDatabaseRows)
  const release = RELEASE_STAGES[stage]
  if (!release) throw blocked('invalid_release_stage')
  if (databaseRows.length !== release.after) {
    throw blocked('post_migration_count_mismatch')
  }
  verifyAppliedMigrationHashes(repositoryMigrations, databaseRows, manifest)
  let pending
  try {
    pending = pendingByDrizzleSemantics(repositoryMigrations, databaseRows)
  } catch {
    throw blocked('post_migration_pending_mismatch')
  }
  if (pending.length !== EXPECTED_REPOSITORY_MIGRATION_COUNT - release.after) {
    throw blocked('post_migration_pending_mismatch')
  }
  return { afterCount: databaseRows.length, pendingCount: pending.length }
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

export async function readWithdrawalFinalizationRepairState(databaseUrl) {
  try {
    const sql = neon(databaseUrl)
    const rows = await sql`
      select p.prosrc as wrapper_body,
        has_function_privilege('admin_actions',
          'admin_actions_api.finalize_withdrawal_paid_legacy(integer,text,text,text,text,text,text,boolean)',
          'EXECUTE') as legacy_app_executable
      from pg_catalog.pg_proc p
      where p.oid = to_regprocedure(
        'admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean)')
    `
    const body = rows[0]?.wrapper_body
    return typeof body === 'string'
      && body.includes('withdrawal_allocation_supersessions')
      && body.includes('replacement.withdrawal_request_id<>p_withdrawal_id')
      && body.includes('replacement.amount_usd IS DISTINCT FROM original.amount_usd')
      && body.includes("original.state<>'failed'")
      && body.includes('payout.allocation_id=original.id')
      && body.includes('finalize_withdrawal_paid_legacy')
      && rows[0].legacy_app_executable === false
  } catch {
    throw blocked('repair_verification_unavailable')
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

export function runGuardedDrizzleProcess(env, repositoryMigrations, stage = 'repair', spawnProcess = spawn, platform = process.platform) {
  const release = RELEASE_STAGES[stage]
  if (!release || repositoryMigrations.length !== EXPECTED_REPOSITORY_MIGRATION_COUNT) {
    throw blocked('invalid_release_stage')
  }
  // Drizzle migrates every pending journal entry. Stage a bounded journal so
  // repair cannot accidentally apply the still-unapproved customer closure.
  const directory = mkdtempSync(join(tmpdir(), 'cashly-production-migration-'))
  try {
    mkdirSync(join(directory, 'meta'))
    const source = join(process.cwd(), 'drizzle')
    const journal = JSON.parse(readFileSync(join(source, 'meta', '_journal.json'), 'utf8'))
    if (journal.entries.length !== repositoryMigrations.length) throw blocked('repository_migration_state_invalid')
    for (const migration of repositoryMigrations.slice(0, release.after)) {
      cpSync(join(source, migration.filename), join(directory, migration.filename))
    }
    writeFileSync(join(directory, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, release.after) }))
  } catch {
    rmSync(directory, { recursive: true, force: true })
    throw blocked('migration_stage_failed')
  }
  const invocation = guardedDrizzleInvocation(platform, env)
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnProcess(invocation.executable, invocation.args, {
        stdio: ['ignore', 'ignore', 'ignore'],
        env: { ...env, CASHLY_DRIZZLE_MIGRATIONS_OUT: directory },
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
  }).finally(() => rmSync(directory, { recursive: true, force: true }))
}

export async function executeCountGuardedMigration({
  repositoryMigrations,
  readRows,
  runMigration,
  verifyRepair,
  manifest = loadHistoricalDriftManifest(),
  stage = 'repair',
  emit = console.log,
}) {
  const before = verifyPreMigrationState(repositoryMigrations, await readRows(), manifest, stage)
  if (stage === 'customerClosure' && (!verifyRepair || !await verifyRepair())) {
    throw blocked('withdrawal_repair_not_verified')
  }
  emit(`production_migration_before=${before.beforeCount}`)
  emit(`pending_migration=${before.pendingMigration}`)
  emit('production_migration_guard=verified')

  await runMigration()

  const after = verifyPostMigrationState(repositoryMigrations, await readRows(), manifest, stage)
  if (stage === 'repair' && (!verifyRepair || !await verifyRepair())) {
    throw blocked('withdrawal_repair_not_verified')
  }
  emit(`migration_${String(RELEASE_STAGES[stage].after).padStart(4, '0')}_applied=true`)
  emit(`production_migration_after=${after.afterCount}`)
  emit(`pending_migrations_after=${after.pendingCount}`)
}

export function safeProductionMigrationFailure(error) {
  const message = error instanceof Error ? error.message : ''
  if (/^production_migration_blocked=[a-z_]+$/u.test(message)) return message
  return 'production_migration_blocked=guard_verification_failed'
}
