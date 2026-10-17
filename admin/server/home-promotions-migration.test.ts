import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0066_signed_in_home_promotions.sql', 'utf8')
const singleLiveMigration = readFileSync('drizzle/0067_single_live_home_promotion.sql', 'utf8')
const publicationVisibilityMigration = readFileSync('drizzle/0068_promotion_publication_visibility.sql', 'utf8')
describe('signed-in Home migration 0066', () => {
  it('is the only 0066 migration and preserves prior migration identities', () => {
    expect(readdirSync('drizzle').filter(name => name.startsWith('0066_'))).toEqual(['0066_signed_in_home_promotions.sql'])
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: Array<{ idx: number; tag: string }> }
    expect(journal.entries).toHaveLength(68)
    expect(journal.entries[64]).toMatchObject({ idx: 64, tag: '0065_channel_funnel_analytics' })
    expect(journal.entries[65]).toMatchObject({ idx: 65, tag: '0066_signed_in_home_promotions' })
    expect(journal.entries[66]).toMatchObject({ idx: 66, tag: '0067_single_live_home_promotion' })
    expect(journal.entries[67]).toMatchObject({ idx: 67, tag: '0068_promotion_publication_visibility' })
    expect(readdirSync('drizzle').filter(name => name.startsWith('0067_'))).toEqual(['0067_single_live_home_promotion.sql'])
    expect(readdirSync('drizzle').filter(name => name.startsWith('0068_'))).toEqual(['0068_promotion_publication_visibility.sql'])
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
  it('enforces one live campaign and changes publication atomically under a transaction lock', () => {
    expect(singleLiveMigration).toContain('CREATE UNIQUE INDEX home_promotion_single_live_idx')
    expect(singleLiveMigration).toContain('pg_advisory_xact_lock(24024, 1)')
    expect(singleLiveMigration).toContain('WHERE c.published AND c.id <> p_id')
    expect(singleLiveMigration).toContain('SECURITY DEFINER SET search_path = pg_catalog, public')
    expect(singleLiveMigration).toContain('TO admin_actions')
    expect(singleLiveMigration).toMatch(/REVOKE ALL ON FUNCTION .* FROM PUBLIC, admin_readonly, cashly_runtime, bot_replacement_actions, neondb_owner/s)
    expect(singleLiveMigration).not.toMatch(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\.(?:users|cashback_items|withdrawal_requests|affiliate_orders|customer_acquisition_touches)/i)
  })
  it('uses publication alone for the public live campaign reader without changing 0067', () => {
    expect(publicationVisibilityMigration).toContain('SET ROLE admin_action_executor')
    expect(publicationVisibilityMigration).toContain('CREATE OR REPLACE FUNCTION cashly_runtime_api.read_active_home_promotion')
    expect(publicationVisibilityMigration).toContain('p_at IS NOT NULL AND c.published')
    expect(publicationVisibilityMigration).not.toMatch(/c\.enabled|starts_at|ends_at|DROP\s/i)
    expect(publicationVisibilityMigration).toContain('RESET ROLE')
  })
})
