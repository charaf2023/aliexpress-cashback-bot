import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FEATURE_CONTROL_IDS, FEATURE_CONTROL_REGISTRY } from './registry'

const migration = readFileSync('drizzle/0060_control_center_d2.sql', 'utf8')

describe('Control Center D2 migration and registry', () => {
  it('seeds every D2 control enabled and preserves one typed authority', () => {
    expect(FEATURE_CONTROL_IDS).toHaveLength(19)
    for (const featureId of FEATURE_CONTROL_IDS.slice(7)) {
      expect(migration).toContain(`('${featureId}',true`)
      expect(FEATURE_CONTROL_REGISTRY[featureId]).toBeDefined()
    }
    expect(migration).not.toMatch(/CREATE TABLE|CREATE SCHEMA|CREATE TYPE/)
  })

  it('restricts timed disables to 15 minutes, one hour, six hours, or manual', () => {
    expect(migration).toContain('p_disable_duration_seconds NOT IN (900,3600,21600)')
    expect(migration).toContain('v_now + make_interval(secs => p_disable_duration_seconds)')
    expect(migration).toContain("p_actor_role NOT IN ('owner','operations','finance')")
  })

  it('uses a narrow fixed-path runtime expiry function with durable automatic audit', () => {
    expect(migration).toContain('CREATE FUNCTION cashly_runtime_api.expire_feature_controls()')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain("'system:auto-expiry','system','feature_control.auto_reenabled'")
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION cashly_runtime_api.expire_feature_controls() TO cashly_runtime')
    expect(migration).toContain("status IN ('succeeded','failed','skipped_disabled','lease_busy')")
  })
})
