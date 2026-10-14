import{readFileSync}from'node:fs'
import{describe,expect,it}from'vitest'

const migration=readFileSync('drizzle/0063_notification_read_state.sql','utf8')
const worker=readFileSync('admin/worker.ts','utf8')
const support=readFileSync('admin/app/SupportPage.tsx','utf8')
describe('Admin per-principal read state',()=>{
 it('derives principal identity on the server',()=>{
  expect(worker).toContain("c.get('actionActor')")
  expect(worker).toContain('actor.subject')
  expect(worker).not.toContain('body.actorSubject')
 })
 it('does not alter operational notification status',()=>{
  const fn=migration.slice(migration.indexOf('mark_admin_notification_read'),migration.indexOf('mark_admin_support_ticket_viewed'))
  expect(fn).not.toMatch(/UPDATE\s+public\.customer_notification_outbox/i)
  expect(fn).not.toMatch(/status\s*=/)
 })
 it('marks only the customer-message boundary actually viewed',()=>{
  expect(support).toContain('{throughCustomerMessageId:boundary}')
  expect(support).toMatch(/initial\s*&&\s*value\.latestCustomerMessageId/)
  expect(migration).toContain('id=p_through_customer_message_id')
 })
 it('keeps two administrators independent',()=>{
  expect(migration).toContain('PRIMARY KEY(admin_principal_id,ticket_id)')
  expect(migration).toContain('PRIMARY KEY(admin_principal_id,notification_id)')
 })
})
