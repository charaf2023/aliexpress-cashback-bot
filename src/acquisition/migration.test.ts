import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0064_customer_acquisition.sql', 'utf8')
const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: Array<{ idx:number;tag:string }> }

describe('Phase 22 acquisition migration', () => {
  it('is migration 64 and adds only the acquisition foundation', () => {
    expect(journal.entries).toHaveLength(64)
    expect(journal.entries.at(-1)).toEqual(expect.objectContaining({ idx:63, tag:'0064_customer_acquisition' }))
    for (const table of ['customer_acquisition_visitors','customer_acquisition_touches',
      'customer_acquisition_pending_telegram','customer_shopping_activity']) {
      expect(migration).toContain(`CREATE TABLE public.${table}`)
    }
    expect(migration).toContain("event_type='shopping_offer_generated'")
    expect(migration).not.toMatch(/affiliate_orders\.tracking_id|cashback_amount\s*=|withdrawal_requests\s+SET/iu)
  })

  it('stores token hashes, bounds metadata, and provides first/latest touch rules', () => {
    expect(migration).toContain('token_hash text NOT NULL UNIQUE')
    expect(migration).not.toMatch(/raw_token|ip_address|user_agent|referrer_url/iu)
    expect(migration).toContain('CREATE VIEW public.customer_acquisition_attribution')
    expect(migration).toContain('CREATE FUNCTION public.customer_acquisition_attribution_at')
    expect(migration).toContain("t.source NOT IN ('direct','other')")
    expect(migration).toContain('ORDER BY t.first_observed_at,t.id LIMIT 1')
    expect(migration).toContain('ON DELETE SET NULL')
    expect(migration).toContain('pg_advisory_xact_lock(hashtextextended(p_token_hash,0))')
  })

  it('uses fixed-path narrow definer functions and no public table DML', () => {
    expect(migration.match(/SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api/g)).toHaveLength(7)
    expect(migration).toContain('FROM PUBLIC,admin_actions,admin_readonly')
    expect(migration).toContain('TO cashly_runtime')
    expect(migration).toContain('REVOKE ALL ON public.customer_acquisition_visitors')
    expect(migration).toContain('REVOKE CREATE ON SCHEMA public FROM admin_action_executor')
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL).*TO\s+cashly_runtime/iu)
  })

  it('has bounded opportunistic cleanup and no scheduler or cron', () => {
    expect(migration).toContain("LIMIT 100")
    expect(migration).toContain("interval '90 days'")
    expect(migration).toContain("interval '24 hours'")
    expect(migration).not.toMatch(/cron|scheduled/iu)
  })
})
