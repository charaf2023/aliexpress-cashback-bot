import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0066_signed_in_home_promotions.sql', 'utf8')
describe('signed-in Home migration 0066', () => {
  it('is the only 0066 migration and preserves prior migration identities', () => {
    expect(readdirSync('drizzle').filter(name => name.startsWith('0066_'))).toEqual(['0066_signed_in_home_promotions.sql'])
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: Array<{ idx: number; tag: string }> }
    expect(journal.entries).toHaveLength(66)
    expect(journal.entries[64]).toMatchObject({ idx: 64, tag: '0065_channel_funnel_analytics' })
    expect(journal.entries[65]).toMatchObject({ idx: 65, tag: '0066_signed_in_home_promotions' })
  })
  it('keeps content private by default, with narrow read and mutation functions', () => {
    expect(migration).toContain('CREATE TABLE public.home_promotion_campaigns')
    expect(migration).toContain('SECURITY DEFINER SET search_path = pg_catalog, public')
    expect(migration).toContain('TO cashly_runtime')
    expect(migration).toContain('TO admin_readonly')
    expect(migration).toContain('TO admin_actions')
    expect(migration).toMatch(/REVOKE ALL ON public\.home_promotion_campaigns FROM PUBLIC/)
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY')
    expect(migration).not.toMatch(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\.(?:users|cashback_items|withdrawal_requests|affiliate_orders|customer_acquisition_touches)/i)
    expect(migration).not.toMatch(/CREATE\s+(?:TRIGGER|EXTENSION)/i)
    expect(migration).toContain("'products','[]'::jsonb")
    expect(migration).toContain("VALUES ('11.11', 100, true, false")
  })
})
