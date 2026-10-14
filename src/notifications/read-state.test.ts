import{readFileSync}from'node:fs'
import{describe,expect,it}from'vitest'

const migration=readFileSync('drizzle/0063_notification_read_state.sql','utf8')
const customerService=readFileSync('src/customer-web/service.ts','utf8')
const customerHttp=readFileSync('src/customer-web/actions-http.ts','utf8')
const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json','utf8')) as {entries:Array<{idx:number;tag:string}>}

describe('notification read state',()=>{
 it('keeps migration 0063 journaled before acquisition migration 0064',()=>{
  expect(journal.entries).toHaveLength(64)
  expect(journal.entries.at(-1)).toEqual(expect.objectContaining({idx:63,tag:'0064_customer_acquisition'}))
 })
 it('adds a nullable customer read timestamp and partial unread index',()=>{
  expect(migration).toContain('ADD COLUMN read_at timestamptz')
  expect(migration).toContain('WHERE read_at IS NULL')
  expect(migration).not.toMatch(/UPDATE public\.customer_notification_outbox[\s\S]*WHERE read_at IS NULL/)
 })
 it('keeps customer acknowledgement ownership scoped and idempotent',()=>{
  expect(migration).toContain('WHERE id=p_notification_id AND user_id=p_user_id')
  expect(migration).toContain('SET read_at=coalesce(customer_notification_outbox.read_at,clock_timestamp())')
  expect(customerHttp).toContain('context.session.userId,notificationId')
  expect(customerHttp).not.toContain('body.userId')
 })
 it('keeps delivery state independent of customer read state',()=>{
  const fn=migration.slice(migration.indexOf('mark_customer_notification_read'),migration.indexOf('CREATE FUNCTION admin_actions_api.mark_admin_notification_read'))
  expect(fn).not.toMatch(/status\s*=/)
  expect(fn).not.toMatch(/attempt_count|locked_at|sent_at|last_error/)
  expect(customerService).toContain('readAt:customerNotificationOutbox.readAt')
 })
 it('stores admin notification state per principal',()=>{
  expect(migration).toContain('PRIMARY KEY(admin_principal_id,notification_id)')
  expect(migration).toContain('ON CONFLICT(admin_principal_id,notification_id) DO NOTHING')
 })
 it('stores support boundaries per principal and advances monotonically',()=>{
  expect(migration).toContain('PRIMARY KEY(admin_principal_id,ticket_id)')
  expect(migration).toContain("direction='customer_to_staff'")
  expect(migration).toContain('greatest(admin_support_ticket_views.last_seen_customer_message_id,excluded.last_seen_customer_message_id)')
 })
 it('does not grant table mutation to application roles',()=>{
  expect(migration).toContain('REVOKE ALL ON admin_actions_api.admin_notification_reads')
  expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*ON\s+admin_actions_api\.admin_(?:notification_reads|support_ticket_views)[^;]*TO\s+(?:admin_readonly|admin_actions|cashly_runtime)/i)
  expect(migration).toContain('SECURITY DEFINER SET search_path=pg_catalog')
 })
})
