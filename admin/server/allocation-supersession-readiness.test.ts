import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('allocation replacement readiness boundary', () => {
  it('provides immutable one-successor foundation without a mutation route', () => {
    const migration = source('drizzle/0025_allocation_supersession_foundation.sql')
    const worker = source('admin/worker.ts')
    expect(migration).toContain('withdrawal_allocation_supersessions')
    expect(migration).toContain('allocation_supersession_original_unique')
    expect(migration).toContain('allocation_supersession_replacement_unique')
    expect(migration).toContain('allocation_supersession_not_self')
    expect(migration).toContain('GRANT SELECT ON admin_actions_api.withdrawal_allocation_supersession_safe TO admin_readonly')
    expect(worker).not.toMatch(/actions\/withdrawals\/[^']*\/replace/)
  })
  it('keeps replacement identity out of payout action paths', () => {
    const panel = source('admin/app/WithdrawalAllocationsPanel.tsx')
    expect(panel).toContain('supersededByAllocationId')
    expect(panel).toContain('supersedesAllocationId')
    expect(panel).not.toContain('Replace payout')
  })
})
