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
  return Array.from({ length: 62 }, (_, index) => ({
    index,
    tag: index === 61 ? '0062_lifecycle_notifications' : `${String(index + 1).padStart(4, '0')}_migration`,
    filename: index === 61 ? '0062_lifecycle_notifications.sql' : `${String(index + 1).padStart(4, '0')}_migration.sql`,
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

  it('recognizes the checked-in 62-migration repository plan', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(plan).toHaveLength(62)
    expect(plan.at(-1)?.index).toBe(61)
    expect(plan.at(-1)?.tag).toBe('0062_lifecycle_notifications')
    expect(plan.at(-1)?.filename).toBe('0062_lifecycle_notifications.sql')
  })

  it('allows 61 applied migrations with the real repository migration 0062 pending', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(verifyPreMigrationState(plan, appliedRows(plan, 61))).toEqual({
      beforeCount: 61,
      pendingMigration: '0062_lifecycle_notifications.sql',
    })
  })

  it('allows only the exact 61 to 62 transition with migration 0062 pending', () => {
    const plan = repositoryPlan()
    expect(verifyPreMigrationState(plan, appliedRows(plan, 61))).toEqual({
      beforeCount: 61,
      pendingMigration: '0062_lifecycle_notifications.sql',
    })
    expect(verifyPostMigrationState(plan, appliedRows(plan, 62))).toEqual({ afterCount: 62, pendingCount: 0 })
  })

  it.each([60, 62])('blocks an unexpected current production count of %s', (count) => {
    const plan = repositoryPlan()
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, count)))
      .toThrow('production_migration_blocked=unexpected_current_count')
  })

  it('blocks multiple pending migrations', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 61)
    rows[60] = { ...rows[60], created_at: plan[59].createdAt }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('blocks the wrong canonical 0062 identity', () => {
    const plan = repositoryPlan({ 61: { tag: '0062_wrong', filename: '0062_wrong.sql' } })
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, 61)))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('does not emit false success when the migration process fails', async () => {
    const plan = repositoryPlan()
    const output = []
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows: vi.fn().mockResolvedValue(appliedRows(plan, 61)),
      runMigration: vi.fn().mockRejectedValue(new Error('production_migration_blocked=migration_failed')),
      emit: (line) => output.push(line),
    })).rejects.toThrow('production_migration_blocked=migration_failed')
    expect(output).not.toContain('migration_0062=applied')
  })

  it('blocks a post-migration count other than 62', async () => {
    const plan = repositoryPlan()
    const readRows = vi.fn()
      .mockResolvedValueOnce(appliedRows(plan, 61))
      .mockResolvedValueOnce(appliedRows(plan, 61))
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows,
      runMigration: vi.fn().mockResolvedValue(undefined),
      emit: vi.fn(),
    })).rejects.toThrow('production_migration_blocked=post_migration_count_mismatch')
  })

  it('blocks repository journal divergence at the latest applied boundary', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 61)
    rows[60] = { ...rows[60], created_at: '1700000009999' }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('uses Drizzle timestamp semantics instead of unstable historical file hashes', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 61).map((row, index) => ({ ...row, hash: `historical-${index}` }))
    expect(verifyPreMigrationState(plan, rows).pendingMigration)
      .toBe('0062_lifecycle_notifications.sql')
  })

  it('redacts arbitrary errors and secret-bearing diagnostics', () => {
    const secret = 'postgresql://owner:never-print-this@host/database'
    const safe = safeProductionMigrationFailure(new Error(`connection failed: ${secret}`))
    expect(safe).toBe('production_migration_blocked=guard_verification_failed')
    expect(safe).not.toContain(secret)
  })
})
