import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadEnvFile } from 'node:process'

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)])
}
function assert(condition, category) { if (!condition) throw new Error(category) }
try {
  const worker = readFileSync('admin/worker.ts', 'utf8')
  const routes = [...worker.matchAll(/app\.post\('([^']+)'/g)].map(match => match[1])
  assert(routes.length === 4 && routes.filter(route => route.includes('/withdrawals/')).join('|') === '/api/admin/actions/withdrawals/:withdrawalId/start-processing|/api/admin/actions/withdrawals/:withdrawalId/reject', 'mutation_route_boundary')
  const sourceFiles = files('admin').filter(path => /\.(ts|tsx)$/.test(path) && !path.includes('dist') && !path.includes('.test.'))
  for (const path of sourceFiles) {
    const source = readFileSync(path, 'utf8')
    assert(!/[\uFFFD\u00e2\u00c2\u00f0]/.test(source), 'source_unicode_scan')
    if (path.includes('read-service')) assert(!/\b(insert|update|delete|truncate|upsert|alter|drop)\b/i.test(source), 'read_service_mutation_scan')
  }
  for (const path of ['.dev.vars', 'admin/.dev.vars']) if (existsSync(path)) loadEnvFile(path)
  const secretValues = Object.entries(process.env).filter(([name, value]) => /DATABASE_URL|TOKEN|SECRET|PASSWORD|CF_ACCESS_AUD/.test(name) && value && value.length >= 16).map(([, value]) => value)
  for (const path of files('admin/dist')) {
    const bundle = readFileSync(path, 'utf8')
    assert(!/postgres(?:ql)?:\/\/|ADMIN_ACTIONS_DATABASE_URL|DATABASE_URL|TELEGRAM_BOT_TOKEN|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(bundle), 'frontend_secret_pattern_scan')
    assert(!secretValues.some(secret => bundle.includes(secret)), 'frontend_secret_value_scan')
    assert(!/[\uFFFD\u00e2\u00c2\u00f0]/.test(bundle), 'bundle_unicode_scan')
  }
  const migration = readFileSync('drizzle/0015_start_withdrawal_processing.sql', 'utf8')
  assert(migration.includes('SECURITY DEFINER') && migration.includes('SET search_path = pg_catalog, admin_actions_api') && migration.includes('OWNER TO admin_action_executor'), 'function_hardening_scan')
  assert(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC/.test(migration), 'public_execute_scan')
  assert(!/EXECUTE\s+FORMAT|EXECUTE\s+'/.test(migration), 'dynamic_sql_scan')
  assert(!/(?:UPDATE|INSERT INTO|DELETE FROM)\s+public\.(?:cashback_items|withdrawal_payouts|funding\w*|cashback_claims|affiliate_orders|customer_notification_outbox)/i.test(migration), 'financial_mutation_scan')
  const rejectionMigration = readFileSync('drizzle/0016_reject_requested_withdrawal.sql', 'utf8')
  assert(rejectionMigration.includes('SECURITY DEFINER') && rejectionMigration.includes('SET search_path = pg_catalog, admin_actions_api') && rejectionMigration.includes('OWNER TO admin_action_executor'), 'rejection_function_hardening_scan')
  assert(/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC/.test(rejectionMigration), 'rejection_public_execute_scan')
  assert(!/EXECUTE\s+FORMAT|EXECUTE\s+'/.test(rejectionMigration), 'rejection_dynamic_sql_scan')
  assert(!/GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO (?:admin_actions|admin_readonly)\s*;/i.test(rejectionMigration), 'direct_role_dml_scan')
  const config = JSON.parse(readFileSync('admin/wrangler.jsonc', 'utf8'))
  assert(config.name === 'aliexpress-cashback-admin', 'deployment_target_scan')
  console.log('operational_post_routes=4')
  for (const category of ['read_service_mutation_scan','frontend_secret_scan','notification_exposure_boundary','security_definer_scan','public_execute_scan','unicode_scan','admin_deployment_target']) console.log(category + '=passed')
} catch (error) {
  console.error('admin_security_validation_failed=' + (error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'unexpected_failure'))
  process.exitCode = 1
}
