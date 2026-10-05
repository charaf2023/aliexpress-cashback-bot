import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  acceptsBackupManifest,
  MINIMUM_SUPPORTED_BACKUP_MIGRATIONS,
  WEB_ACTIVATION_PRE_MIGRATION_BASELINE,
} from './manifest-policy'

const manifest = (migration_count: number) => ({ migration_count, counts: { users: 0 } })

describe('encrypted backup migration policy', () => {
  it('rejects 48, accepts 49, and permits future daily/monthly schemas', () => {
    expect(acceptsBackupManifest(manifest(48), 'daily')).toBe(false)
    expect(acceptsBackupManifest(manifest(49), 'daily')).toBe(true)
    expect(acceptsBackupManifest(manifest(50), 'daily')).toBe(true)
    expect(acceptsBackupManifest(manifest(50), 'monthly')).toBe(true)
  })

  it('requires exactly the verified activation baseline for pre-migration backup', () => {
    expect(acceptsBackupManifest(manifest(48), 'pre_migration')).toBe(false)
    expect(acceptsBackupManifest(manifest(49), 'pre_migration')).toBe(true)
    expect(acceptsBackupManifest(manifest(50), 'pre_migration')).toBe(false)
  })

  it('keeps workflow and tested policy constants aligned', () => {
    const workflow = readFileSync('.github/workflows/database-backup.yml', 'utf8')
    expect(MINIMUM_SUPPORTED_BACKUP_MIGRATIONS).toBe(49)
    expect(WEB_ACTIVATION_PRE_MIGRATION_BASELINE).toBe(49)
    expect(workflow).toContain('EXPECTED_MIN_MIGRATIONS: "49"')
    expect(workflow).toContain('EXPECTED_PRE_MIGRATION_BASELINE: "49"')
    expect(workflow).toContain('$backup_kind != "pre_migration" or .migration_count == $pre_migration_baseline')
  })
})
