import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('drizzle/0057_feature_control_center.sql', 'utf8')

describe('feature-control authority migration', () => {
  it('seeds every D1 control enabled in a dedicated append-only authority', () => {
    expect(migration.match(/'CUSTOMER_MUTATIONS',true/g)).toHaveLength(1)
    for (const id of ['SHOP_LINK_GENERATION','ORDER_CLAIM_SUBMISSION','SUPPORT_TICKET_CREATION','SUPPORT_REPLIES','WITHDRAWAL_SUBMISSION','PAYOUT_DESTINATION_REPLACEMENT']) {
      expect(migration).toContain(`('${id}',true`)
    }
    expect(migration).toContain('feature_control_one_current_version_idx')
  })

  it('uses fixed-search-path narrow security-definer functions and no runtime table DML', () => {
    expect(migration.match(/SECURITY DEFINER/g)?.length).toBeGreaterThanOrEqual(3)
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION cashly_runtime_api.read_feature_controls() TO cashly_runtime')
    expect(migration).toContain('TO admin_actions;')
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO\s+cashly_runtime/i)
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO\s+admin_actions/i)
  })

  it('serializes per control and rejects stale versions while auditing transitions', () => {
    expect(migration).toContain("pg_advisory_xact_lock(pg_catalog.hashtextextended('feature-control:'||p_feature_id,0))")
    expect(migration).toContain("'stale_version'")
    expect(migration).toContain('admin_actions_api.admin_action_audit')
    expect(migration).toContain('idempotency_key')
  })
})
