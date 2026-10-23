import { readFileSync,readdirSync } from 'node:fs'
import { describe,expect,it } from 'vitest'

const service=readFileSync(new URL('./exceptions-read-service.ts',import.meta.url),'utf8')
const support=readFileSync(new URL('../../src/support/exception-read.ts',import.meta.url),'utf8')
const worker=readFileSync(new URL('../worker.ts',import.meta.url),'utf8')

describe('Phase 18 read-only safety',()=>{
  it('covers every approved finding code without financial repair SQL',()=>{
    for(const code of ['order_verification_overdue','provider_observation_stale','provider_needs_review_repeated','settled_waiting_funding_stale','funding_draft_stale','withdrawal_requested_overdue','withdrawal_processing_overdue','failed_effective_allocation_awaiting_action','all_effective_legs_paid_parent_not_finalized','reconciliation_critical_overdue','reconciliation_acknowledged_overdue','reconciliation_recurring','notification_pending_overdue','notification_stale_lock','notification_retry_exhausted','notification_failed_unacknowledged','scheduled_job_overdue','scheduled_job_repeated_failure','scheduled_job_persistent_lease_busy','scheduled_job_disabled'])expect(service).toContain(code)
    for(const code of ['support_waiting_staff_overdue','support_delivery_stuck','support_delivery_failed','support_delivery_manual_review'])expect(support).toContain(code)
    expect(service).not.toMatch(/\b(update|insert|delete|grant|revoke|alter)\s+(public\.)?(cashback_items|funding_batches|withdrawal_requests|withdrawal_payout_allocations)\b/i)
  })
  it('exposes GET only and does not add a Phase 18 mutation or queue migration',()=>{
    expect(worker).toContain("app.get('/api/admin/exceptions'")
    expect(worker).not.toMatch(/app\.(post|patch|delete)\('\/api\/admin\/exceptions/)
    const migrations=readdirSync(new URL('../../drizzle/',import.meta.url)).filter(name=>/^\d{4}_.+\.sql$/.test(name))
    expect(migrations).toHaveLength(73)
    expect(migrations.filter(name=>name.startsWith('0063_'))).toEqual(['0063_notification_read_state.sql'])
    expect(migrations.filter(name=>name.startsWith('0064_'))).toEqual(['0064_customer_acquisition.sql'])
    expect(migrations.filter(name=>name.startsWith('0065_'))).toEqual(['0065_channel_funnel_analytics.sql'])
  })
  it('keeps exactly the three existing cron expressions',()=>{
    const config=readFileSync(new URL('../../wrangler.jsonc',import.meta.url),'utf8')
    expect(config).toContain('*/30 * * * *')
    expect(config).toContain('7 */3 * * *')
    expect(config).toContain('23 3 * * *')
    expect((config.match(/"crons"/g)??[])).toHaveLength(1)
  })
  it('does not select support content or identity in the service-binding response',()=>{
    expect(support).not.toMatch(/select[^;]*(body|user_id|telegram|email|phone|destination_message_id)/is)
  })
})
