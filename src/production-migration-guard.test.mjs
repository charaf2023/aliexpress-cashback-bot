import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  executeCountGuardedMigration, guardedDrizzleInvocation, loadHistoricalDriftManifest,
  loadRepositoryMigrationPlan, runGuardedDrizzleProcess, safeProductionMigrationFailure,
  verifyPostMigrationState, verifyPreMigrationState,
} from '../scripts/production-migration-guard.mjs'

const plan = loadRepositoryMigrationPlan()
const pinnedManifest = loadHistoricalDriftManifest()
const production26 = 'a'.repeat(64)
const production30 = 'b'.repeat(64)
const otherHash = 'c'.repeat(64)

function rows(count, drifts = {}) {
  return plan.slice(0, count).map((migration, index) => ({
    hash: drifts[index] ?? migration.hash, created_at: migration.createdAt,
  }))
}

function approvedManifest() {
  const manifest = structuredClone(pinnedManifest)
  manifest.entries[0].productionHash = production26
  manifest.entries[0].approval = 'OWNER_APPROVED'
  manifest.entries[1].productionHash = production30
  manifest.entries[1].approval = 'OWNER_APPROVED'
  return manifest
}

describe('strict production migration guard', () => {
  it('keeps the production command free of credential arguments', () => {
    const secret = 'postgresql://owner:must-not-be-an-argument@host/database'
    const invocation = guardedDrizzleInvocation('win32', { ComSpec: 'C:\\Windows\\System32\\cmd.exe', CASHLY_DRIZZLE_DATABASE_URL: secret })
    expect(invocation.args).toEqual(['/d', '/s', '/c', 'npx.cmd drizzle-kit migrate --config drizzle.config.ts'])
    expect(JSON.stringify(invocation)).not.toContain(secret)
  })
  it('recognizes immutable history and 0072/0073/0074 order', () => {
    expect(plan).toHaveLength(75)
    expect(plan[26].tag).toBe('0026_bot_replacement_security_boundary')
    expect(plan[30].tag).toBe('0030_finalize_withdrawal_paid')
    expect(plan[71].tag).toBe('0072_withdrawal_finalization_guard_repair')
    expect(plan[72].tag).toBe('0073_admin_customer_closure')
    expect(plan[73].tag).toBe('0074_owner_unprocessed_order_delete')
    expect(plan[74].tag).toBe('0075_customer_account_access_states')
  })
  it('accepts a fully matching ledger without drift acknowledgement', () => {
    expect(verifyPreMigrationState(plan, rows(71), pinnedManifest).pendingMigration)
      .toBe('0072_withdrawal_finalization_guard_repair.sql')
  })
  it('accepts only exact approved historical hash pairs', () => {
    const manifest = approvedManifest()
    expect(verifyPreMigrationState(plan, rows(71, { 26: production26 }), manifest).beforeCount).toBe(71)
    expect(verifyPreMigrationState(plan, rows(71, { 30: production30 }), manifest).beforeCount).toBe(71)
    expect(verifyPreMigrationState(plan, rows(71, { 26: production26, 30: production30 }), manifest).beforeCount).toBe(71)
  })
  it('pins exactly two reviewed production hashes and rejects different values', () => {
    expect(pinnedManifest.entries).toHaveLength(2)
    expect(pinnedManifest.entries.every(entry => entry.approval === 'OWNER_APPROVED' && /^[a-f0-9]{64}$/.test(entry.productionHash))).toBe(true)
    expect(() => verifyPreMigrationState(plan, rows(71, { 26: production26 }), pinnedManifest))
      .toThrow('production_migration_blocked=historical_drift_not_approved')
  })
  it.each([
    ['unknown', { 12: otherHash }, 'unknown_migration_hash_mismatch'],
    ['different 0026 hash', { 26: otherHash }, 'historical_drift_not_approved'],
    ['different 0030 hash', { 30: otherHash }, 'historical_drift_not_approved'],
  ])('stops %s', (_name, drift, category) => {
    expect(() => verifyPreMigrationState(plan, rows(71, drift), approvedManifest()))
      .toThrow('production_migration_blocked=' + category)
  })
  it.each([0, 1])('stops repository SQL changed after approval: %s', (entryIndex) => {
    const changed = plan.map(item => ({ ...item }))
    changed[pinnedManifest.entries[entryIndex].index].hash = otherHash
    expect(() => verifyPreMigrationState(changed, rows(71), approvedManifest()))
      .toThrow('production_migration_blocked=approved_repository_hash_changed')
  })
  it('stops timestamp drift', () => {
    const ledger = rows(71)
    ledger[30].created_at = plan[29].createdAt
    expect(() => verifyPreMigrationState(plan, ledger, pinnedManifest))
      .toThrow('production_migration_blocked=migration_history_mismatch')
  })
  it('releases 0072 alone and leaves 0073 pending', async () => {
    const manifest = approvedManifest()
    const runMigration = vi.fn()
    const emit = vi.fn()
    await executeCountGuardedMigration({
      repositoryMigrations: plan, manifest, stage: 'repair',
      readRows: vi.fn().mockResolvedValueOnce(rows(71, { 26: production26, 30: production30 }))
        .mockResolvedValueOnce(rows(72, { 26: production26, 30: production30 })),
      runMigration, verifyRepair: vi.fn().mockResolvedValue(true), emit,
    })
    expect(runMigration).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledWith('pending_migration=0072_withdrawal_finalization_guard_repair.sql')
    expect(emit).toHaveBeenCalledWith('pending_migrations_after=3')
  })
  it('blocks 0073 before 0072 is applied', () => {
    expect(() => verifyPreMigrationState(plan, rows(71), pinnedManifest, 'customerClosure'))
      .toThrow('production_migration_blocked=unexpected_current_count')
    expect(verifyPostMigrationState(plan, rows(72), pinnedManifest, 'repair').pendingCount).toBe(3)
    expect(verifyPreMigrationState(plan, rows(72), pinnedManifest, 'customerClosure').pendingMigration)
      .toBe('0073_admin_customer_closure.sql')
  })
  it('blocks 0073 if the live finalization function has not been verified', async () => {
    const runMigration = vi.fn()
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan, manifest: approvedManifest(), stage: 'customerClosure',
      readRows: vi.fn().mockResolvedValue(rows(72, { 26: production26, 30: production30 })),
      verifyRepair: vi.fn().mockResolvedValue(false), runMigration,
    })).rejects.toThrow('production_migration_blocked=withdrawal_repair_not_verified')
    expect(runMigration).not.toHaveBeenCalled()
  })
  it('selects only 0074 after the already-released first 73 migrations', () => {
    expect(verifyPreMigrationState(plan, rows(73), pinnedManifest, 'orderDelete').pendingMigration)
      .toBe('0074_owner_unprocessed_order_delete.sql')
    expect(verifyPostMigrationState(plan, rows(74), pinnedManifest, 'orderDelete').pendingCount).toBe(1)
    expect(verifyPreMigrationState(plan, rows(74), pinnedManifest, 'accountAccess').pendingMigration)
      .toBe('0075_customer_account_access_states.sql')
    expect(verifyPostMigrationState(plan, rows(75), pinnedManifest, 'accountAccess').pendingCount).toBe(0)
  })
  it('stages only the approved migration in the Drizzle journal', async () => {
    let observed = false
    const spawnProcess = (_binary, _args, options) => {
      const staged = JSON.parse(readFileSync(options.env.CASHLY_DRIZZLE_MIGRATIONS_OUT + '/meta/_journal.json', 'utf8'))
      expect(staged.entries).toHaveLength(72)
      expect(staged.entries.at(-1).tag).toBe('0072_withdrawal_finalization_guard_repair')
      observed = true
      const child = new EventEmitter()
      queueMicrotask(() => child.emit('exit', 0, null))
      return child
    }
    await runGuardedDrizzleProcess({}, plan, 'repair', spawnProcess, 'linux')
    expect(observed).toBe(true)
  })
  it('redacts arbitrary errors', () => {
    expect(safeProductionMigrationFailure(new Error('postgresql://owner:secret@host/db')))
      .toBe('production_migration_blocked=guard_verification_failed')
  })
})
