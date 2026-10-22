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
  return Array.from({ length: 70 }, (_, index) => ({
    index,
    tag: index === 69 ? '0070_localized_withdrawal_method_forms' : `${String(index + 1).padStart(4, '0')}_migration`,
    filename: index === 69 ? '0070_localized_withdrawal_method_forms.sql' : `${String(index + 1).padStart(4, '0')}_migration.sql`,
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

  it('recognizes the checked-in 70-migration repository plan', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(plan).toHaveLength(70)
    expect(plan.at(-1)?.index).toBe(69)
    expect(plan.at(-1)?.tag).toBe('0070_localized_withdrawal_method_forms')
    expect(plan.at(-1)?.filename).toBe('0070_localized_withdrawal_method_forms.sql')
  })

  it('rejects the prior 0069 migration state', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(() => verifyPreMigrationState(plan, appliedRows(plan, 68)))
      .toThrow('production_migration_blocked=unexpected_current_count')
  })

  it('accepts the guarded 0070 migration state', async () => {
    const plan = repositoryPlan()
    const runMigration = vi.fn()
    const output = []
    const readRows = vi.fn().mockResolvedValueOnce(appliedRows(plan, 69)).mockResolvedValueOnce(appliedRows(plan, 70))
    await executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows,
      runMigration,
      emit: line => output.push(line),
    })
    expect(runMigration).toHaveBeenCalledOnce()
    expect(output).toContain('pending_migration=0070_localized_withdrawal_method_forms.sql')
    expect(output).toContain('production_migration_guard=verified')
    expect(output).toContain('production_migration_after=70')
    expect(output).toContain('pending_migrations_after=0')
  })

  it.each([68, 70])('blocks an unexpected current production count of %s', (count) => {
    const plan = repositoryPlan()
    const rows = count > 69
      ? appliedRows(plan, 70)
      : appliedRows(plan, count)
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_current_count')
  })

  it('requires exactly migration 0070 to be pending', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 69)
    rows[68] = { ...rows[68], created_at: plan[67].createdAt }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('blocks repository journal divergence from the production count', () => {
    const plan = [...repositoryPlan(), { index: 70, tag: '0071_unapproved', filename: '0071_unapproved.sql', hash: 'hash-70', createdAt: '1700000000070' }]
    expect(() => verifyPreMigrationState(plan, appliedRows(repositoryPlan(), 69)))
      .toThrow('production_migration_blocked=unexpected_repository_count')
  })

  it('rejects a successful command if the expected migration was not recorded', async () => {
    const plan = repositoryPlan()
    const output = []
    const runMigration = vi.fn()
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows: vi.fn().mockResolvedValue(appliedRows(plan, 69)),
      runMigration,
      emit: (line) => output.push(line),
    })).rejects.toThrow('production_migration_blocked=post_migration_count_mismatch')
    expect(runMigration).toHaveBeenCalledOnce()
    expect(output).not.toContain('migration_0070_applied=true')
  })

  it('blocks a post-migration count other than 70', () => {
    const plan = repositoryPlan()
    expect(() => verifyPostMigrationState(plan, appliedRows(plan, 69)))
      .toThrow('production_migration_blocked=post_migration_count_mismatch')
  })

  it('uses Drizzle timestamp semantics instead of unstable historical file hashes', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 69).map((row, index) => ({ ...row, hash: `historical-${index}` }))
    expect(verifyPreMigrationState(plan, rows).pendingMigration).toBe('0070_localized_withdrawal_method_forms.sql')
  })

  it('redacts arbitrary errors and secret-bearing diagnostics', () => {
    const secret = 'postgresql://owner:never-print-this@host/database'
    const safe = safeProductionMigrationFailure(new Error(`connection failed: ${secret}`))
    expect(safe).toBe('production_migration_blocked=guard_verification_failed')
    expect(safe).not.toContain(secret)
  })
})
