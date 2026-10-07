import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const BASELINE = '1b2dd272cf30916daa41368ed57058e68d526c87'
const EXPECTED_CRONS = ['*/10 * * * *', '7 * * * *', '23 3 * * *']
const bridgeRoot = resolve(process.argv[2] ?? '')
const bundlePath = process.argv[3] ? resolve(bridgeRoot, process.argv[3]) : null

function check(condition, name) {
  if (!condition) {
    console.error(`${name}=failed`)
    process.exitCode = 1
  } else console.log(`${name}=passed`)
}

function git(args) {
  const result = spawnSync('git', args, { cwd: bridgeRoot, encoding: 'utf8', shell: false })
  check(result.status === 0, `git_${args[0]}`)
  return result.stdout.trim()
}

function gitNoMatchAllowed(args) {
  const result = spawnSync('git', args, { cwd: bridgeRoot, encoding: 'utf8', shell: false })
  check(result.status === 0 || result.status === 1, `git_${args[0]}`)
  return result.stdout.trim()
}

check(existsSync(resolve(bridgeRoot, 'BRIDGE-MANIFEST.json')), 'bridge_manifest_present')
check(git(['rev-parse', 'HEAD']) === BASELINE, 'bridge_baseline_pinned')
check(git(['status', '--porcelain', '--', 'src']) === '', 'baseline_source_unchanged')

const config = JSON.parse(readFileSync(resolve(bridgeRoot, 'wrangler.bridge.jsonc'), 'utf8'))
const entrypoint = readFileSync(resolve(bridgeRoot, 'bridge-entrypoint.ts'), 'utf8')
const baselineConfig = JSON.parse(git(['show', `${BASELINE}:wrangler.jsonc`]))
const baselinePackage = JSON.parse(git(['show', `${BASELINE}:package.json`]))
const bridgePackage = JSON.parse(readFileSync(resolve(bridgeRoot, 'package.json'), 'utf8'))
const sourceText = gitNoMatchAllowed(['grep', '-n', '-I', '-e', 'ALIEXPRESS_PROVIDER_CONTROLLER', BASELINE, '--', 'src'])
const migrationNames = git(['ls-tree', '-r', '--name-only', BASELINE, 'drizzle'])

check(config.name === baselineConfig.name, 'worker_name_unchanged')
check(config.compatibility_date === baselineConfig.compatibility_date, 'compatibility_date_unchanged')
check(JSON.stringify(config.compatibility_flags) === JSON.stringify(baselineConfig.compatibility_flags), 'compatibility_flags_unchanged')
check(JSON.stringify(config.observability) === JSON.stringify(baselineConfig.observability), 'observability_unchanged')
check(JSON.stringify(config.secrets) === JSON.stringify(baselineConfig.secrets), 'database_and_secret_requirements_unchanged')
check(JSON.stringify(config.vars) === JSON.stringify(baselineConfig.vars), 'runtime_variables_unchanged')
check(JSON.stringify(config.triggers?.crons) === JSON.stringify(EXPECTED_CRONS), 'crons_exactly_preserved')
check(JSON.stringify(bridgePackage.dependencies) === JSON.stringify(baselinePackage.dependencies)
  && JSON.stringify(bridgePackage.devDependencies) === JSON.stringify(baselinePackage.devDependencies), 'baseline_dependency_set_preserved')
check(bridgePackage.overrides?.sharp === '0.35.5'
  && bridgePackage.overrides?.['source-map-js'] === '1.2.2'
  && bridgePackage.overrides?.['@esbuild-kit/core-utils']?.esbuild === '0.25.12', 'reviewed_dependency_overrides_present')
check(config.main === 'bridge-entrypoint.ts', 'bridge_entrypoint_selected')
check(config.durable_objects?.bindings?.length === 1
  && config.durable_objects.bindings[0].name === 'ALIEXPRESS_PROVIDER_CONTROLLER'
  && config.durable_objects.bindings[0].class_name === 'AliExpressProviderController', 'durable_object_binding_declared')
check(config.exports?.AliExpressProviderController?.type === 'durable-object'
  && config.exports.AliExpressProviderController.storage === 'sqlite', 'durable_object_lifecycle_declared')
check(entrypoint.includes("import productionWorker from './src/index'")
  && entrypoint.includes('export default productionWorker'), 'baseline_default_export_preserved')
check(entrypoint.includes('status: 503') && !entrypoint.includes('.get('), 'durable_object_inert_fail_closed')
check(sourceText === '', 'baseline_has_no_controller_routing')
check(!/0049|0050|0051|0052|0053|0054|0055/.test(migrationNames), 'no_pending_migration_dependency')
check(!/OIDC|CASHLY_WEB_ORIGIN|GOOGLE_|cashly_runtime|cashly_preview/.test(entrypoint + JSON.stringify(config)), 'no_web_oidc_runtime_role_or_preview_dependency')

if (bundlePath) {
  check(existsSync(bundlePath), 'bridge_bundle_present')
  if (existsSync(bundlePath)) {
    const bundle = readFileSync(bundlePath)
    const text = bundle.toString('utf8')
    const availableSecretValues = Object.entries(process.env)
      .filter(([name, value]) => /DATABASE_URL|TOKEN|SECRET|PASSWORD/.test(name) && value && value.length >= 16)
      .map(([, value]) => value)
    check(!/cashly_preview|GOOGLE_OIDC_CLIENT_SECRET|TELEGRAM_OIDC_CLIENT_SECRET|cashly_runtime/.test(text), 'bridge_bundle_sensitive_marker_scan')
    check(!/-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{30,}|\b\d{8,}:[A-Za-z0-9_-]{30,}\b/.test(text)
      && !availableSecretValues.some((value) => text.includes(value)), 'bridge_bundle_credential_value_scan')
    check(!/ALIEXPRESS_PROVIDER_CONTROLLER.{0,200}\.(?:get|idFromName)\(/s.test(text), 'bridge_bundle_no_controller_routing')
    console.log(`bridge_bundle_bytes=${bundle.length}`)
    console.log(`bridge_bundle_sha256=${createHash('sha256').update(bundle).digest('hex')}`)
  }
}
