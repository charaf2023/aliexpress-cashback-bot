import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe,expect,it } from 'vitest'

const read=(path:string)=>readFileSync(fileURLToPath(new URL(path,import.meta.url)),'utf8')
const migration=read('../../drizzle/0044_operations_job_run_history.sql')
const replacementCountMigration=read('../../drizzle/0046_safe_operations_replacement_count.sql')

describe('operations monitoring boundaries',()=>{
  it('stores only typed safe job metadata with bounded 90-day retention',()=>{
    expect(migration).toContain("job_type IN ('payment_discovery','lifecycle','invalid')")
    expect(migration).toContain("status IN ('succeeded','failed')")
    expect(migration).toContain("interval '90 days'")
    expect(migration).not.toMatch(/payload|destination|connection_string|credential|token/i)
  })
  it('uses a fixed-path definer function and narrowly grants runtime recording',()=>{
    expect(migration).toMatch(/SECURITY DEFINER[\s\S]+?SET search_path = pg_catalog, operations_api/)
    expect(migration).toContain('OWNER TO admin_action_executor')
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION operations_api\.record_scheduled_job_run[\s\S]+?FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions/)
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION operations_api\.record_scheduled_job_run[\s\S]+?TO neondb_owner/)
    expect(migration).toContain('GRANT SELECT ON admin_actions_api.order_resync_action_safe TO neondb_owner')
  })
  it('keeps admin operational reads read-only and monitoring free of financial mutation routes',()=>{
    const service=read('./operations-read-service.ts')
    const worker=read('../worker.ts')
    const app=read('../app/AdminApp.tsx')
    const page=read('../app/OperationsPage.tsx')
    expect(service).not.toMatch(/\b(?:insert|update|delete)\s+into\b/i)
    expect(worker).toContain("app.get('/api/admin/operations'")
    expect(worker).not.toContain("app.post('/api/admin/operations'")
    expect(app).toContain("path: '/operations'")
    expect(page).toContain("'/api/admin/operations'")
    expect(page).not.toMatch(/adminPost|<button/i)
  })
  it('exposes only the active replacement aggregate to the Admin read role',()=>{
    const service=read('./operations-read-service.ts')
    expect(replacementCountMigration).toMatch(/SECURITY DEFINER[\s\S]+?SET search_path = pg_catalog, operations_api/)
    expect(replacementCountMigration).toContain('OWNER TO admin_action_executor')
    expect(replacementCountMigration).toMatch(/REVOKE ALL ON FUNCTION operations_api\.active_replacement_request_count\(\)[\s\S]+?FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions/)
    expect(replacementCountMigration).toMatch(/GRANT EXECUTE ON FUNCTION operations_api\.active_replacement_request_count\(\)[\s\S]+?TO admin_readonly/)
    expect(replacementCountMigration).not.toMatch(/GRANT\s+SELECT/i)
    expect(replacementCountMigration).not.toMatch(/EXECUTE\s+ON\s+FUNCTION[\s\S]+?TO\s+(?:PUBLIC|admin_actions|bot_replacement_actions)/i)
    expect(service).toContain('operations_api.active_replacement_request_count()')
    expect(service).not.toContain('from admin_actions_api.withdrawal_allocation_replacement_requests')
  })
})
