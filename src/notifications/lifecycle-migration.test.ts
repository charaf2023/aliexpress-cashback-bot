import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration=readFileSync('drizzle/0062_lifecycle_notifications.sql','utf8')
const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')) as {entries:Array<{idx:number;tag:string}>}

describe('Phase 19 lifecycle notification migration safety',()=>{
  it('remains migration 0062 after the read-state migration and adds no scheduler',()=>{
    expect(journal.entries).toHaveLength(64)
    expect(journal.entries[61]).toEqual(expect.objectContaining({idx:61,tag:'0062_lifecycle_notifications'}))
    expect(migration).not.toMatch(/cron|scheduled\s*\(/i)
  })

  it('supports safe delivery states and routes missing Telegram identities without failure',()=>{
    expect(migration).toContain("'manual_review','not_applicable'")
    expect(migration).toContain('GRANT CREATE ON SCHEMA public TO admin_action_executor')
    expect(migration).toContain('REVOKE CREATE ON SCHEMA public FROM admin_action_executor')
    expect(migration).toContain("'cashback_cancelled:claim:'||c.id::text")
    expect(migration).toMatch(/telegram_user_id IS NULL[\s\S]+status IN \('pending','sending'\)/)
    expect(migration).toContain("NEW.event_type='support_reply_received'")
  })

  it('attaches required enqueueing to authoritative transactional state boundaries',()=>{
    for(const trigger of ['cashback_claim_expiry_notification','cashback_item_lifecycle_notifications','withdrawal_lifecycle_notification','allocation_replacement_required_notification','support_reply_lifecycle_notification','support_resolved_lifecycle_notification']){
      expect(migration).toContain(`CREATE TRIGGER ${trigger}`)
    }
    for(const event of ['order_verification_expired','cashback_settled','cashback_cancelled','cashback_reversed','withdrawal_processing','withdrawal_paid','withdrawal_failed','payout_destination_replacement_required','support_reply_received','support_ticket_resolved']){
      expect(migration).toContain(`'${event}'`)
    }
    expect(migration).toContain("WHEN 'paid' THEN 'withdrawal_paid'")
    expect(migration).not.toMatch(/withdrawal_payout_allocations[\s\S]{0,100}withdrawal_paid/)
  })

  it('uses stable dedupe keys, exact SQL numerics, and per-currency settlement grouping',()=>{
    expect(migration).toContain("'cashback_settled:claim:'||c.id::text||':currency:'||n.source_currency")
    expect(migration).toContain("'cashback_reversed:claim:'||c.id::text||':currency:'||n.source_currency")
    expect(migration).toMatch(/GROUP BY c\.id,c\.user_id,c\.order_id,n\.source_currency/g)
    expect(migration).not.toMatch(/parseFloat|toFixed|double precision|::real/i)
  })

  it('keeps all definer functions fixed-path and non-public',()=>{
    const definitions=migration.match(/CREATE OR REPLACE FUNCTION[\s\S]+?\$\$;/g) ?? []
    expect(definitions.length).toBeGreaterThanOrEqual(8)
    for(const definition of definitions) expect(definition).toMatch(/SECURITY DEFINER[\s\S]+SET search_path=/)
    expect(migration).toMatch(/REVOKE EXECUTE ON FUNCTION[\s\S]+FROM PUBLIC,cashly_runtime,admin_actions,admin_readonly,bot_replacement_actions/)
  })

  it('removes post-commit claim-expiry and replacement enqueue calls',()=>{
    const claims=readFileSync('src/claims/service.ts','utf8')
    const worker=readFileSync('admin/worker.ts','utf8')
    expect(claims).not.toContain('enqueueOrderExpiredNotification')
    expect(worker).not.toContain('enqueueReplacementNotification')
  })
})
