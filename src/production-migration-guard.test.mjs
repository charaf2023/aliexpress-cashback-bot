import { describe, expect, it, vi } from 'vitest'
import {
  executeCountGuardedMigration,
  loadRepositoryMigrationPlan,
  safeProductionMigrationFailure,
  verifyPostMigrationState,
  verifyPreMigrationState,
} from '../scripts/production-migration-guard.mjs'

function repositoryPlan(overrides = {}) {
  return Array.from({ length: 61 }, (_, index) => ({
    filename: index === 60 ? '0061_financial_reconciliation_center.sql' : `${String(index + 1).padStart(4, '0')}_migration.sql`,
    hash: `hash-${index}`,
    createdAt: String(1_700_000_000_000 + index),
    ...overrides[index],
  }))
}

function appliedRows(plan, count) {
  return plan.slice(0, count).map(({ hash, createdAt }) => ({ hash, created_at: createdAt }))
}

describe('production migration count guard', () => {
  it('recognizes the checked-in 61-migration repository plan', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(plan).toHaveLength(61)
    expect(plan.at(-1)?.filename).toBe('0061_financial_reconciliation_center.sql')
  })

  it('allows only the exact 60 to 61 transition with migration 0061 pending', () => {
    const plan = repositoryPlan()
    expect(verifyPreMigrationState(plan, appliedRows(plan, 60))).toEqual({
      beforeCount: 60,
      pendingMigration: '0061_financial_reconciliation_center.sql',
    })
    expect(verifyPostMigrationState(plan, appliedRows(plan, 61))).toEqual({ afterCount: 61, pendingCount: 0 })
  })

  it.each([59, 61])('blocks an unexpected current production count of %s', (count) => {
    const plan = repositoryPlan()
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, count)))
      .toThrow('production_migration_blocked=unexpected_current_count')
  })

  it('blocks multiple pending migrations', () => {
    const plan = repositoryPlan()
    plan.push({ filename: '0062_unexpected.sql', hash: 'hash-61', createdAt: '1700000000061' })
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, 60)))
      .toThrow('production_migration_blocked=unexpected_repository_count')
  })

  it('blocks the wrong pending filename', () => {
    const plan = repositoryPlan({ 60: { filename: '0061_wrong.sql' } })
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, 60)))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('does not emit false success when the migration process fails', async () => {
    const plan = repositoryPlan()
    const output = []
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows: vi.fn().mockResolvedValue(appliedRows(plan, 60)),
      runMigration: vi.fn().mockRejectedValue(new Error('production_migration_blocked=migration_failed')),
      emit: (line) => output.push(line),
    })).rejects.toThrow('production_migration_blocked=migration_failed')
    expect(output).not.toContain('migration_0061=applied')
  })

  it('blocks a post-migration count other than 61', async () => {
    const plan = repositoryPlan()
    const readRows = vi.fn()
      .mockResolvedValueOnce(appliedRows(plan, 60))
      .mockResolvedValueOnce(appliedRows(plan, 60))
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows,
      runMigration: vi.fn().mockResolvedValue(undefined),
      emit: vi.fn(),
    })).rejects.toThrow('production_migration_blocked=post_migration_count_mismatch')
  })

  it('blocks a journal that is not the exact applied repository prefix', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 60)
    rows[22] = { ...rows[22], hash: 'unexpected-hash' }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('redacts arbitrary errors and secret-bearing diagnostics', () => {
    const secret = 'postgresql://owner:never-print-this@host/database'
    const safe = safeProductionMigrationFailure(new Error(`connection failed: ${secret}`))
    expect(safe).toBe('production_migration_blocked=guard_verification_failed')
    expect(safe).not.toContain(secret)
  })
})
