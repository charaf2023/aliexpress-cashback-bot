import { describe, expect, it } from 'vitest'
import {
  assertReadOnlyQuery,
  CRITICAL_RELATIONS,
  resolveRecoveryMode,
} from './recovery-check.mjs'

describe('read-only disaster-recovery checker', () => {
  it('covers the migration journal and financially important relations', () => {
    const names = CRITICAL_RELATIONS.map(([, name]) => name)
    expect(names).toEqual(expect.arrayContaining([
      'drizzle.__drizzle_migrations',
      'public.affiliate_orders',
      'public.cashback_items',
      'public.funding_batches',
      'public.withdrawal_requests',
      'admin_actions_api.withdrawal_allocation_payouts',
      'order_reconciliation_api.order_financial_reconciliation_conflicts',
      'admin_actions_api.business_setting_versions',
      'admin_actions_api.business_expenses',
      'operations_api.scheduled_job_runs',
    ]))
  })

  it('accepts only read-only statements', () => {
    expect(assertReadOnlyQuery('select 1')).toBe('select 1')
    expect(assertReadOnlyQuery('with safe as (select 1) select * from safe')).toContain('with safe')
    expect(() => assertReadOnlyQuery('update users set id=id')).toThrow('read-only')
    expect(() => assertReadOnlyQuery('select 1; delete from users')).toThrow('read-only')
    expect(() => assertReadOnlyQuery('copy users to stdout')).toThrow('read-only')
  })

  it('requires an explicit production flag or isolated restore URL', () => {
    expect(resolveRecoveryMode([], { RECOVERY_DATABASE_URL: 'postgres://restore' })).toEqual({
      mode: 'isolated_restore',
      databaseUrl: 'postgres://restore',
    })
    expect(() => resolveRecoveryMode([], {})).toThrow('RECOVERY_DATABASE_URL')
    expect(resolveRecoveryMode(['--production'], {
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_AUDIT_CONFIRM: 'READ_CASHLY_PRODUCTION',
      CASHLY_PRODUCTION_AUDIT_DATABASE_URL: 'postgres://admin_readonly@production.example.test/cashly',
    })).toEqual({
      mode: 'production',
      databaseUrl: 'postgres://admin_readonly@production.example.test/cashly',
    })
    expect(() => resolveRecoveryMode(['--production'], { DATABASE_URL: 'postgres://legacy' })).toThrow('explicit production read confirmation')
  })
})
