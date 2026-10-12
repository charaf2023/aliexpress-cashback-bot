import { describe, expect, it, vi } from 'vitest'
import {
  executeCountGuardedMigration,
  guardedDrizzleInvocation,
  loadRepositoryMigrationPlan,
  runGuardedDrizzleProcess,
  safeProductionMigrationFailure,
  verifyPostMigrationState,
  verifyPreMigrationState,
} from '../scripts/production-migration-guard.mjs'

function repositoryPlan(overrides = {}) {
  return Array.from({ length: 61 }, (_, index) => ({
    index,
    tag: index === 60 ? '0061_financial_reconciliation_center' : `${String(index + 1).padStart(4, '0')}_migration`,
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
  it('uses cmd.exe for the fixed Windows npx.cmd command without secret-bearing arguments', () => {
    const secret = 'postgresql://owner:must-not-be-an-argument@host/database'
    const invocation = guardedDrizzleInvocation('win32', {
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      CASHLY_DRIZZLE_DATABASE_URL: secret,
    })
    expect(invocation).toEqual({
      executable: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', 'npx.cmd drizzle-kit migrate --config drizzle.config.ts'],
    })
    expect(JSON.stringify(invocation)).not.toContain(secret)
  })

  it('keeps the direct npx invocation on non-Windows platforms', () => {
    expect(guardedDrizzleInvocation('linux')).toEqual({
      executable: 'npx',
      args: ['drizzle-kit', 'migrate', '--config', 'drizzle.config.ts'],
    })
  })

  it('classifies a synchronous child-process construction failure safely', async () => {
    const secret = 'postgresql://owner:must-not-leak@host/database'
    const throwingSpawn = () => { throw new Error(`spawn failed ${secret}`) }
    await expect(runGuardedDrizzleProcess({ ComSpec: 'cmd.exe' }, throwingSpawn, 'win32'))
      .rejects.toThrow('production_migration_blocked=migration_command_failed')
  })

  it('recognizes the checked-in 61-migration repository plan', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(plan).toHaveLength(61)
    expect(plan.at(-1)?.index).toBe(60)
    expect(plan.at(-1)?.tag).toBe('0061_financial_reconciliation_center')
    expect(plan.at(-1)?.filename).toBe('0061_financial_reconciliation_center.sql')
  })

  it('allows 60 applied migrations with the real repository migration 0061 pending', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(verifyPreMigrationState(plan, appliedRows(plan, 60))).toEqual({
      beforeCount: 60,
      pendingMigration: '0061_financial_reconciliation_center.sql',
    })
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
    const rows = appliedRows(plan, 60)
    rows[59] = { ...rows[59], created_at: plan[58].createdAt }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('blocks the wrong canonical 0061 identity', () => {
    const plan = repositoryPlan({ 60: { tag: '0061_wrong', filename: '0061_wrong.sql' } })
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

  it('blocks repository journal divergence at the latest applied boundary', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 60)
    rows[59] = { ...rows[59], created_at: '1700000009999' }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('uses Drizzle timestamp semantics instead of unstable historical file hashes', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 60).map((row, index) => ({ ...row, hash: `historical-${index}` }))
    expect(verifyPreMigrationState(plan, rows).pendingMigration)
      .toBe('0061_financial_reconciliation_center.sql')
  })

  it('redacts arbitrary errors and secret-bearing diagnostics', () => {
    const secret = 'postgresql://owner:never-print-this@host/database'
    const safe = safeProductionMigrationFailure(new Error(`connection failed: ${secret}`))
    expect(safe).toBe('production_migration_blocked=guard_verification_failed')
    expect(safe).not.toContain(secret)
  })
})
