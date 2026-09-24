import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(path), 'utf8')

describe('Phase 3C.14 allocation reconciliation safety boundary', () => {
  const worker = source('admin/worker.ts')
  const readModel = source('admin/server/withdrawal-allocation-read-model.ts')
  const panel = source('admin/app/WithdrawalAllocationsPanel.tsx')
  const migrations = readdirSync(resolve('drizzle'))
    .filter((name) => name.endsWith('.sql'))
    .map((name) => source(`drizzle/${name}`))
    .join('\n')

  it('keeps exactly two allocation paid routes and zero failed/finalization routes', () => {
    const literalRoutes = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), match => match[1])
    expect(literalRoutes.filter(route => route.includes('/allocations/:allocationId/mark-paid-')))
      .toHaveLength(2)
    expect(literalRoutes).toHaveLength(7)
    expect(worker).not.toMatch(/allocations\/:allocationId\/(?:failed|fail|mark-failed)/i)
    expect(worker).not.toMatch(/withdrawals\/:withdrawalId\/(?:finalize|mark-paid)/i)
  })

  it('adds no executable failed procedure or cashback-release implementation', () => {
    expect(migrations).not.toMatch(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+admin_actions_api\.mark_(?:withdrawal_)?allocation_failed/i)
    expect(readModel).not.toMatch(/\b(?:insert|update|delete|truncate)\b[\s\S]{0,40}\b(?:cashback_items|withdrawal_payout_allocations)\b/i)
    expect(readModel).not.toMatch(/from ['"]drizzle-orm['"]|createDatabase|\bsql`/)
    expect(panel).not.toMatch(/<button[^>]*>\s*(?:Mark failed|Retry failed allocation|Release cashback|Finalize withdrawal)/i)
  })

  it('treats uncertainty as processing and excludes unknown from confirmed-unpaid categories', () => {
    expect(readModel).toContain('An uncertain outcome must remain processing.')
    expect(readModel).toContain("'technical_failure_confirmed_unpaid'")
    const categories = readModel.slice(
      readModel.indexOf('CONFIRMED_UNPAID_FAILURE_CATEGORIES'),
      readModel.indexOf('] as const', readModel.indexOf('CONFIRMED_UNPAID_FAILURE_CATEGORIES')),
    )
    expect(categories).not.toMatch(/unknown|uncertain|timeout/)
  })

  it('keeps payout evidence and reserved cashback as failure/finalization guards', () => {
    expect(readModel).toContain("failureEligibilityReason: 'payout_evidence_present'")
    expect(readModel).toContain('input.reservedItemCount !== input.mappedItemCount')
    expect(readModel).toContain('input.reservedCashbackUsd')
    expect(readModel).toContain('everyPaidWithEvidence')
  })
})
