export const MINIMUM_SUPPORTED_BACKUP_MIGRATIONS = 49
export const WEB_ACTIVATION_PRE_MIGRATION_BASELINE = 49

export type BackupRetentionClass = 'daily' | 'monthly' | 'pre_migration'

export function acceptsBackupManifest(
  manifest: unknown,
  backupKind: BackupRetentionClass,
): boolean {
  if (!manifest || typeof manifest !== 'object') return false
  const value = manifest as { migration_count?: unknown; counts?: unknown }
  if (!Number.isSafeInteger(value.migration_count)
      || (value.migration_count as number) < MINIMUM_SUPPORTED_BACKUP_MIGRATIONS
      || !value.counts || typeof value.counts !== 'object' || Array.isArray(value.counts)) {
    return false
  }
  return backupKind !== 'pre_migration'
    || value.migration_count === WEB_ACTIVATION_PRE_MIGRATION_BASELINE
}
