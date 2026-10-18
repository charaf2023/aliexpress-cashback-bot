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
  return Array.from({ length: 69 }, (_, index) => ({
    index,
    tag: index === 68 ? '0069_safe_draft_promotion_delete' : `${String(index + 1).padStart(4, '0')}_migration`,
    filename: index === 68 ? '0069_safe_draft_promotion_delete.sql' : `${String(index + 1).padStart(4, '0')}_migration.sql`,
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

  it('recognizes the checked-in 69-migration repository plan', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(plan).toHaveLength(69)
    expect(plan.at(-1)?.index).toBe(68)
    expect(plan.at(-1)?.tag).toBe('0069_safe_draft_promotion_delete')
    expect(plan.at(-1)?.filename).toBe('0069_safe_draft_promotion_delete.sql')
  })

  it('recognizes production at 68 with exactly the safe draft delete pending', () => {
    const plan = loadRepositoryMigrationPlan()
    expect(verifyPreMigrationState(plan, appliedRows(plan, 68))).toEqual({
      beforeCount: 68,
      pendingMigration: '0069_safe_draft_promotion_delete.sql',
    })
  })

  it('accepts the guarded 0069 migration state', async () => {
    const plan = repositoryPlan()
    const runMigration = vi.fn()
    const output = []
    const readRows = vi.fn().mockResolvedValueOnce(appliedRows(plan, 68)).mockResolvedValueOnce(appliedRows(plan, 69))
    await executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows,
      runMigration,
      emit: line => output.push(line),
    })
    expect(runMigration).toHaveBeenCalledOnce()
    expect(output).toContain('pending_migration=0069_safe_draft_promotion_delete.sql')
    expect(output).toContain('production_migration_guard=verified')
    expect(output).toContain('production_migration_after=69')
    expect(output).toContain('pending_migrations_after=0')
  })

  it.each([67, 69])('blocks an unexpected current production count of %s', (count) => {
    const plan = repositoryPlan()
    const rows = count > 68
      ? [...appliedRows(plan, 69), { hash: 'unexpected-extra-row', created_at: '1700000000069' }]
      : appliedRows(plan, count)
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_current_count')
  })

  it('requires exactly migration 0069 to be pending', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 68)
    rows[67] = { ...rows[67], created_at: plan[66].createdAt }
    expect(() => verifyPreMigrationState(plan, rows))
      .toThrow('production_migration_blocked=unexpected_pending_set')
  })

  it('blocks repository journal divergence from the production count', () => {
    const plan = [...repositoryPlan(), { index: 69, tag: '0070_unapproved', filename: '0070_unapproved.sql', hash: 'hash-69', createdAt: '1700000000069' }]
    expect(() => verifyPreMigrationState(plan, appliedRows(repositoryPlan(), 68)))
      .toThrow('production_migration_blocked=unexpected_repository_count')
  })

  it('rejects a successful command if the expected migration was not recorded', async () => {
    const plan = repositoryPlan()
    const output = []
    const runMigration = vi.fn()
    await expect(executeCountGuardedMigration({
      repositoryMigrations: plan,
      readRows: vi.fn().mockResolvedValue(appliedRows(plan, 68)),
      runMigration,
      emit: (line) => output.push(line),
    })).rejects.toThrow('production_migration_blocked=post_migration_count_mismatch')
    expect(runMigration).toHaveBeenCalledOnce()
    expect(output).not.toContain('migration_0069_applied=true')
  })

  it('blocks a post-migration count other than 69', () => {
    const plan = repositoryPlan()
    expect(() => verifyPostMigrationState(plan, appliedRows(plan, 68)))
      .toThrow('production_migration_blocked=post_migration_count_mismatch')
  })

  it('uses Drizzle timestamp semantics instead of unstable historical file hashes', () => {
    const plan = repositoryPlan()
    const rows = appliedRows(plan, 68).map((row, index) => ({ ...row, hash: `historical-${index}` }))
    expect(verifyPreMigrationState(plan, rows).pendingMigration).toBe('0069_safe_draft_promotion_delete.sql')
  })

  it('redacts arbitrary errors and secret-bearing diagnostics', () => {
    const secret = 'postgresql://owner:never-print-this@host/database'
    const safe = safeProductionMigrationFailure(new Error(`connection failed: ${secret}`))
    expect(safe).toBe('production_migration_blocked=guard_verification_failed')
    expect(safe).not.toContain(secret)
  })
})
