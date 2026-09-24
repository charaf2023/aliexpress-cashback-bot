import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.14 allocation reconciliation safety boundary', () => {
  const worker = source('admin/worker.ts')
  const readModel = source('admin/server/withdrawal-allocation-read-model.ts')
  const panel = source('admin/app/WithdrawalAllocationsPanel.tsx')
  const categories = source('admin/shared/allocation-failure.ts')
  const migrations = readdirSync(resolve('drizzle'))
    .filter((name) => name.endsWith('.sql'))
    .map((name) => source(`drizzle/${name}`))
    .join('\n')

  it('keeps exactly two allocation paid routes, one failed route, and zero finalization routes', () => {
    const literalRoutes = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), match => match[1])
    expect(literalRoutes.filter(route => route.includes('/allocations/:allocationId/mark-paid-')))
      .toHaveLength(2)
    expect(literalRoutes).toHaveLength(10)
    expect(literalRoutes.filter(route => route.endsWith('/allocations/:allocationId/mark-failed'))).toHaveLength(1)
    expect(literalRoutes.filter(route => route.endsWith('/allocations/:allocationId/retry'))).toHaveLength(1)
    expect(worker).not.toMatch(/withdrawals\/:withdrawalId\/(?:finalize|mark-paid)/i)
  })

  it('adds one hardened failed procedure without cashback-release implementation', () => {
    expect(migrations.match(/CREATE\s+FUNCTION\s+admin_actions_api\.mark_allocation_failed/g)).toHaveLength(1)
    expect(readModel).not.toMatch(/\b(?:insert|update|delete|truncate)\b[\s\S]{0,40}\b(?:cashback_items|withdrawal_payout_allocations)\b/i)
    expect(readModel).not.toMatch(/from ['"]drizzle-orm['"]|createDatabase|\bsql`/)
    expect(panel).not.toMatch(/<button[^>]*>\s*(?:Retry failed allocation|Release cashback|Finalize withdrawal)/i)
  })

  it('treats uncertainty as processing and excludes unknown from confirmed-unpaid categories', () => {
    expect(readModel).toContain('An uncertain outcome must remain processing.')
    expect(categories).toContain("'technical_failure_confirmed_unpaid'")
    expect(categories).not.toMatch(/unknown|uncertain|timeout/)
  })

  it('keeps payout evidence and reserved cashback as failure/finalization guards', () => {
    expect(readModel).toContain("failureEligibilityReason: 'payout_evidence_present'")
    expect(readModel).toContain('input.reservedItemCount !== input.mappedItemCount')
    expect(readModel).toContain('input.reservedCashbackUsd')
    expect(readModel).toContain('everyPaidWithEvidence')
  })
})
