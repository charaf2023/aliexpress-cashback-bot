import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('Cashly support and activity migration', () => {
  const migration = readFileSync('drizzle/0048_cashly_support_activity.sql', 'utf8')

  it('adds durable constrained support mappings without financial authority', () => {
    expect(migration).toContain('CREATE TABLE public.support_tickets')
    expect(migration).toContain('CREATE TABLE public.support_ticket_messages')
    expect(migration).toContain('CREATE TABLE public.support_delivery_outbox')
    expect(migration).toMatch(/UNIQUE\(ticket_id, direction, source_message_id\)/)
    expect(migration).not.toMatch(/UPDATE public\.(?:cashback_items|funding_batches|withdrawal_requests) SET/i)
    expect(migration).not.toMatch(/\b(?:DROP|TRUNCATE)\b/i)
  })

  it('enqueues only authoritative transition events with durable deduplication', () => {
    expect(migration).toContain("NEW.state = 'settled_waiting_withdrawal'")
    expect(migration).toContain("ao.order_status = 'Completed Settlement'")
    expect(migration).toContain("NEW.status = 'paid'")
    expect(migration).toContain('source_reference text NOT NULL UNIQUE')
    expect(migration).toContain('ON CONFLICT (source_reference) DO NOTHING')
    expect(migration).toContain("'manual_review'")
    expect(migration).toContain('GRANT SELECT (source_reference) ON public.public_activity_outbox TO admin_action_executor')
  })

  it('adds no Activity cron or polling mechanism', () => {
    expect(migration).not.toMatch(/CREATE\s+EXTENSION\s+pg_cron|cron\.schedule|CREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE.*poll/i)
  })

  it('shows country only when every linked withdrawal order has one matching authoritative country', () => {
    expect(migration).toContain("count(*) FILTER (WHERE ao.ship_to_country ~ '^[A-Za-z]{2}$') = count(*)")
    expect(migration).toContain('count(DISTINCT upper(ao.ship_to_country)) = 1')
  })
})
