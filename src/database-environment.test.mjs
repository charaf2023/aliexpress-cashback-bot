import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertLocalDatabaseIdentity,
  assertLocalDatabaseUrl,
  assertProductionMigrationIdentity,
  resolveLocalDevelopmentEnvironment,
  resolveLocalMigrationEnvironment,
  resolveProductionAuditDatabaseUrl,
  resolveProductionMigrationEnvironment,
} from '../scripts/database-environment.mjs'

const fakePassword = 'must-not-appear-in-errors'
const localUrl = `postgresql://local_user:${fakePassword}@127.0.0.1:5432/cashly_local`
const productionUrl = `postgresql://neondb_owner:${fakePassword}@production.example.test:5432/cashly`

describe('database environment separation', () => {
  it('accepts an explicitly marked disposable loopback .dev.vars file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cashly-local-env-'))
    const path = join(directory, '.dev.vars')
    try {
      writeFileSync(path, [
        'CASHLY_ENV=local',
        'CASHLY_LOCAL_DATABASE_CONFIRM=DISPOSABLE_LOCAL_DATABASE_ONLY',
        'CASHLY_LOCAL_DATABASE_NAME=cashly_local',
        `DATABASE_URL=${localUrl}`,
      ].join('\n'))
      expect(resolveLocalDevelopmentEnvironment(path).expectedDatabaseName).toBe('cashly_local')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('refuses unmarked or non-loopback local credentials', () => {
    expect(() => resolveLocalMigrationEnvironment({
      CASHLY_LOCAL_DATABASE_URL: localUrl,
    })).toThrow('explicit disposable-local confirmation')
    expect(() => assertLocalDatabaseUrl(productionUrl, 'cashly')).toThrow('loopback')
    expect(() => assertLocalDatabaseIdentity({ databaseRole: 'neondb_owner', databaseName: 'cashly_local' }, 'cashly_local'))
      .toThrow('production migration-owner')
  })

  it('preserves disposable local migration behavior', () => {
    expect(resolveLocalMigrationEnvironment({
      CASHLY_ENV: 'local',
      CASHLY_LOCAL_DATABASE_CONFIRM: 'DISPOSABLE_LOCAL_DATABASE_ONLY',
      CASHLY_LOCAL_DATABASE_NAME: 'cashly_local',
      CASHLY_LOCAL_DATABASE_URL: localUrl,
    })).toEqual({ databaseUrl: localUrl, expectedDatabaseName: 'cashly_local' })
    expect(() => assertLocalDatabaseIdentity({ databaseRole: 'cashly_local_owner', databaseName: 'cashly_local' }, 'cashly_local')).not.toThrow()
  })

  it('requires independent production mode, credential, target, and command guards', () => {
    expect(() => resolveProductionMigrationEnvironment({}, [])).toThrow('CASHLY_ENV=production')
    expect(() => resolveProductionMigrationEnvironment({
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_MIGRATION_CONFIRM: 'APPLY_CASHLY_PRODUCTION_MIGRATIONS',
    }, ['--confirm-production'])).toThrow('operator-supplied migration credential')
    expect(() => resolveProductionMigrationEnvironment({
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_MIGRATION_CONFIRM: 'APPLY_CASHLY_PRODUCTION_MIGRATIONS',
      CASHLY_PRODUCTION_MIGRATION_DATABASE_URL: productionUrl,
      CASHLY_PRODUCTION_DATABASE_HOST: 'production.example.test',
      CASHLY_PRODUCTION_DATABASE_NAME: 'cashly',
    }, [])).toThrow('command-line confirmation')
  })

  it('verifies the production target and owner identity without secret-bearing errors', () => {
    const env = {
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_MIGRATION_CONFIRM: 'APPLY_CASHLY_PRODUCTION_MIGRATIONS',
      CASHLY_PRODUCTION_MIGRATION_DATABASE_URL: productionUrl,
      CASHLY_PRODUCTION_DATABASE_HOST: 'production.example.test',
      CASHLY_PRODUCTION_DATABASE_NAME: 'cashly',
    }
    expect(resolveProductionMigrationEnvironment(env, ['--confirm-production']).expectedDatabaseName).toBe('cashly')
    expect(() => assertProductionMigrationIdentity({ databaseRole: 'cashly_runtime', databaseName: 'cashly' }, 'cashly'))
      .toThrow('identity verification failed')
    for (const action of [
      () => resolveProductionMigrationEnvironment({ ...env, CASHLY_PRODUCTION_DATABASE_HOST: 'wrong.example.test' }, ['--confirm-production']),
      () => assertProductionMigrationIdentity({ databaseRole: 'wrong', databaseName: 'wrong' }, 'cashly'),
    ]) {
      try { action() } catch (error) { expect(String(error)).not.toContain(fakePassword) }
    }
  })

  it('requires a separately injected read-only credential for production audits', () => {
    expect(() => resolveProductionAuditDatabaseUrl({ DATABASE_URL: productionUrl })).toThrow('explicit production read confirmation')
    expect(() => resolveProductionAuditDatabaseUrl({
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_AUDIT_CONFIRM: 'READ_CASHLY_PRODUCTION',
      CASHLY_PRODUCTION_AUDIT_DATABASE_URL: productionUrl,
    })).toThrow('migration-owner credential is not permitted')
    expect(resolveProductionAuditDatabaseUrl({
      CASHLY_ENV: 'production',
      CASHLY_PRODUCTION_AUDIT_CONFIRM: 'READ_CASHLY_PRODUCTION',
      CASHLY_PRODUCTION_AUDIT_DATABASE_URL: 'postgresql://admin_readonly@read-only.test/db',
    })).toBe('postgresql://admin_readonly@read-only.test/db')
  })

  it('contains no implicit .dev.vars production fallback in Drizzle or production checks', () => {
    const drizzle = readFileSync('drizzle.config.ts', 'utf8')
    const productionChecks = readdirSync('scripts')
      .filter((name) => name.includes('production') && name.endsWith('.mjs'))
      .map((name) => readFileSync(join('scripts', name), 'utf8'))
      .join('\n') + readFileSync('admin/scripts/recovery-check.mjs', 'utf8')
    expect(drizzle).not.toContain("loadEnvFile('.dev.vars')")
    expect(drizzle).not.toContain('process.env.DATABASE_URL')
    expect(productionChecks).not.toContain("loadEnvFile('.dev.vars')")
    expect(productionChecks).not.toContain("readFileSync('.dev.vars'")
    expect(productionChecks).not.toContain('process.env.DATABASE_URL')
  })
})
