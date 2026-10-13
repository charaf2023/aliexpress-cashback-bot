import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_NOTIFICATION_EVENT_TYPES, type CustomerNotificationEventType } from '../notifications/catalog'
import { renderCustomerWebNotification } from './service'

const payloads: Record<CustomerNotificationEventType, object> = {
  order_detected: { kind: 'order_detected', orderSuffix: '1234', amount: '0.075000', currency: 'USD' },
  order_verification_expired: { kind: 'order_verification_expired', orderSuffix: '1234' },
  cashback_settled: { kind: 'cashback_settled', orderSuffix: '1234', amount: '0.075000', currency: 'USD' },
  cashback_available: { kind: 'cashback_available', orderSuffix: '1234', amount: '0.075000', currency: 'USD' },
  cashback_cancelled: { kind: 'cashback_cancelled', orderSuffix: '1234' },
  cashback_reversed: { kind: 'cashback_reversed', orderSuffix: '1234', currency: 'USD' },
  withdrawal_processing: { kind: 'withdrawal_processing', amount: '9007199254740993.123400', currency: 'USD' },
  withdrawal_paid: { kind: 'withdrawal_paid', amount: '5.1250003', currency: 'USD' },
  withdrawal_failed: { kind: 'withdrawal_failed', amount: '5.1250003', currency: 'USD' },
  withdrawal_rejected: { kind: 'withdrawal_rejected', amount: '5.1250003', currency: 'USD' },
  payout_destination_replacement_required: { kind: 'payout_destination_replacement_required', amount: '2.0000002', currency: 'USD', replacementRequestId: 7 },
  support_reply_received: { kind: 'support_reply_received', ticketReference: '10000000-0000-4000-8000-000000000001' },
  support_ticket_resolved: { kind: 'support_ticket_resolved', ticketReference: '10000000-0000-4000-8000-000000000001' },
}

describe('customer Website lifecycle notification inbox', () => {
  it('renders all 13 canonical events in Arabic, English, and French', () => {
    for (const locale of ['ar','en','fr'] as const) for (const eventType of CUSTOMER_NOTIFICATION_EVENT_TYPES) {
      const rendered=renderCustomerWebNotification(eventType,payloads[eventType],new Date('2026-10-13T12:00:00Z'),locale)
      expect(rendered).toMatchObject({eventType,createdAt:'2026-10-13T12:00:00.000Z'})
      expect(rendered?.title).toBeTruthy()
      expect(rendered?.body).toBeTruthy()
    }
  })

  it('renders historical aliases without fabricating or rewriting events', () => {
    expect(renderCustomerWebNotification('order_settled',{kind:'settled',orderSuffix:'1234',amount:'2.5'},new Date(0),'en')?.eventType).toBe('cashback_settled')
    expect(renderCustomerWebNotification('order_expired',{kind:'expired',orderSuffix:'1234'},new Date(0),'en')?.eventType).toBe('order_verification_expired')
    expect(renderCustomerWebNotification('order_invalid',{kind:'invalid',orderSuffix:'1234'},new Date(0),'en')?.eventType).toBe('cashback_cancelled')
    expect(renderCustomerWebNotification('withdrawal_replacement_requested',{kind:'withdrawal_replacement_requested',amount:'5',replacementRequestId:9},new Date(0),'en')?.eventType).toBe('payout_destination_replacement_required')
  })

  it('keeps estimated, confirmed, and available customer semantics distinct', () => {
    const detected=renderCustomerWebNotification('order_detected',payloads.order_detected,new Date(0),'en')!
    const settled=renderCustomerWebNotification('cashback_settled',payloads.cashback_settled,new Date(0),'en')!
    const available=renderCustomerWebNotification('cashback_available',payloads.cashback_available,new Date(0),'en')!
    expect(detected.body).toContain('estimated cashback')
    expect(settled.body).toContain('not yet available')
    expect(available.body).toContain('available to withdraw')
  })

  it('preserves exact decimal strings and routes support to canonical threads', () => {
    expect(renderCustomerWebNotification('withdrawal_processing',payloads.withdrawal_processing,new Date(0),'fr')).toMatchObject({amount:'9007199254740993.123400',currency:'USD'})
    expect(renderCustomerWebNotification('support_reply_received',payloads.support_reply_received,new Date(0),'ar')?.ctaPath).toBe('/app/support/10000000-0000-4000-8000-000000000001')
  })

  it('binds both list and count reads to the canonical user and exposes no delivery diagnostics', () => {
    const source=readFileSync('src/customer-web/service.ts','utf8')
    expect(source.match(/where\(eq\(customerNotificationOutbox\.userId, userId\)\)/g)).toHaveLength(2)
    expect(source).not.toMatch(/attemptCount|lockedAt|lastError|telegramUserId|payoutDestination|adminNote/)
    expect(source).not.toMatch(/parseFloat|toFixed|Number\([^)]*(?:amount|currency|cashback)/)
    expect(source).toContain('orderBy(desc(customerNotificationOutbox.createdAt), desc(customerNotificationOutbox.id))')
    expect(source).toContain('.limit(safeLimit).offset((safePage - 1) * safeLimit)')
  })

  it('does not filter Website history by Telegram delivery status', () => {
    const source=readFileSync('src/customer-web/service.ts','utf8')
    expect(source).not.toMatch(/customerNotificationOutbox\.status/)
  })
})
