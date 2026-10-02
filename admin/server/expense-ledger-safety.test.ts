import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration=readFileSync('drizzle/0045_reflective_havok.sql','utf8')
const worker=readFileSync('admin/worker.ts','utf8')
const actions=readFileSync('admin/server/expense-actions.ts','utf8')

describe('expense ledger static security boundary',()=>{
  it('uses narrow SECURITY DEFINER functions with fixed search paths and non-login owner',()=>{
    expect(migration.match(/SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api/g)?.length).toBeGreaterThanOrEqual(6)
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).not.toMatch(/\bEXECUTE\s+FORMAT\b|\bEXECUTE\s+'/i)
  })
  it('revokes PUBLIC and grants only narrow function execution to the action role',()=>{
    for(const name of ['create_business_expense','correct_business_expense','void_business_expense','create_expense_category','update_expense_category']){
      expect(migration).toMatch(new RegExp(`REVOKE ALL ON FUNCTION admin_actions_api\\.${name}\\([\\s\\S]+?FROM PUBLIC`))
      expect(migration).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION admin_actions_api\\.${name}\\([\\s\\S]+?TO admin_actions`))
    }
    expect(migration).not.toMatch(/GRANT[^;]*\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b[^;]*TO (?:admin_actions|admin_readonly)/i)
  })
  it('never deletes expense history or mutates financial source-of-truth tables',()=>{
    expect(migration).not.toMatch(/DELETE\s+FROM\s+admin_actions_api\.(?:business_expenses|expense_categories)/i)
    expect(migration).not.toMatch(/(?:UPDATE|INSERT INTO|DELETE FROM)\s+public\.(?:cashback_items|affiliate_orders|funding_batches|withdrawal_requests|withdrawal_payout_allocations)/i)
    expect(migration).toContain("status='superseded'")
    expect(migration).toContain("status='voided'")
  })
  it('requires Finance, recent authentication, Origin/CSRF/JSON, reason, confirmation, and idempotency',()=>{
    expect(worker).toContain("hasCapability(actor,'expense_manage')")
    expect(worker).toContain('recentAuthVerifier')
    expect(worker).toContain('validateActionHttpRequest')
    expect(actions).toContain('validateIdempotencyKey')
    expect(actions).toContain('value.confirm !== true')
    expect(actions).not.toMatch(/actorSubject\s*:\s*value\.|actorEmail\s*:\s*value\./)
  })
  it('contains no destructive expense endpoint or generic mutation endpoint',()=>{
    expect(worker).not.toMatch(/app\.delete\([^\n]*expenses/i)
    expect(worker).not.toMatch(/api\/admin\/actions\/(?:execute|query|mutate)/i)
  })
})
