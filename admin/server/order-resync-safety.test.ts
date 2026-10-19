import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path:string) => readFileSync(resolve(path),'utf8')
const migration = source('drizzle/0037_safe_single_order_resync.sql')
const worker = source('admin/worker.ts')
const service = source('admin/server/order-resync.ts')

describe('manual order resync safety contract',()=>{
  it('adds exactly one finance action route and leaves cron cadence unchanged',()=>{
    expect(worker.match(/app\.post\(['"]\/api\/admin\/actions\/orders\/:orderId\/resync/g)).toHaveLength(1)
    expect(source('admin/server/action-security.ts')).toContain("order_resync: ['finance']")
    expect(source('wrangler.jsonc')).toContain('"crons": ["*/30 * * * *", "7 */3 * * *", "23 3 * * *"]')
  })

  it('fetches AliExpress outside the completion transaction and reuses shared reconciliation',()=>{
    expect(service.indexOf('dependencies.fetchOrder')).toBeLessThan(service.indexOf('dependencies.complete'))
    expect(migration).toContain('order_reconciliation_api.reconcile_parent_order(')
    expect(migration).toContain("'manual_future'")
    expect(migration).toContain("'order-reconciliation:' || v_attempt.parent_order_id")
    expect(migration).not.toMatch(/\bEXECUTE\s+(?:format|'|")/i)
  })

  it('uses hardened definer functions and narrow execution grants',()=>{
    expect(migration.match(/SECURITY DEFINER/g)?.length).toBe(3)
    expect(migration.match(/SET search_path = pg_catalog, admin_actions_api/g)?.length).toBe(3)
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION admin_actions_api\.complete_order_resync[\s\S]+FROM PUBLIC, admin_readonly, bot_replacement_actions/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION admin_actions_api\.complete_order_resync[\s\S]+TO admin_actions/)
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]+TO admin_actions/i)
  })

  it('stores only normalized hashes and safe summaries, not provider payloads',()=>{
    expect(migration).toContain('normalized_response_hash')
    expect(migration).toContain('changed_fields')
    expect(migration).not.toMatch(/raw_(?:payload|response)|provider_secret|app_secret/i)
    expect(service).not.toMatch(/console\.(?:log|error)\(/i)
  })

  it('protects replay and provider abuse before the external fetch',()=>{
    expect(migration).toContain("interval '60 seconds'")
    expect(migration).toContain("interval '2 minutes'")
    expect(service.indexOf('dependencies.prepare')).toBeLessThan(service.indexOf('dependencies.fetchOrder'))
    expect(migration).toContain("'COOLDOWN'")
    expect(migration).toContain("'duplicate'")
  })
})
