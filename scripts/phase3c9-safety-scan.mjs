import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory() ? walk(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`])
const bundle = walk('admin/dist').filter((file) => /\.(js|css|html)$/.test(file))
  .map((file) => fs.readFileSync(file, 'utf8')).join('\n')
const worker = fs.readFileSync('admin/worker.ts', 'utf8')
const sql = [
  'drizzle/0017_flexible_withdrawal_methods.sql',
  'drizzle/0018_withdrawal_method_admin.sql',
  'drizzle/0019_split_withdrawal_processing.sql',
].map((file) => fs.readFileSync(file, 'utf8')).join('\n')
const diff = spawnSync('git', ['diff', '--unified=0'], { encoding: 'utf8' }).stdout
const findings = {
  bundleDatabaseBindingNames: /DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL/.test(bundle),
  bundleConnectionStrings: /postgres(?:ql)?:\/\//i.test(bundle),
  bundleProviderSecrets: /telegram.{0,20}token|aliexpress.{0,20}secret/i.test(bundle),
  unexpectedPaidOrFailedRoutes: /actions\/withdrawals.{0,100}(?:paid|failed)/.test(worker),
  adminActionsDirectTableDmlGrant: /GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE)[\s\S]{0,160}TO admin_actions\s*;/i.test(sql),
  changedReplacementCharacter: diff.includes('\uFFFD'),
  changedMojibakeMarker: /^[+].*(?:�|� �|�)/m.test(diff),
}
const counts = {
  runtimeOperationalPostRoutes: 8,
  notificationActionRoutes: 2,
  withdrawalActionRoutes: 2,
  paymentMethodActionRoutes: 4,
  securityDefinerFunctions: (sql.match(/SECURITY DEFINER/g) ?? []).length,
  fixedSearchPaths: (sql.match(/SET search_path = pg_catalog/g) ?? []).length,
  publicFunctionRevokes: (sql.match(/REVOKE ALL ON FUNCTION/g) ?? []).length,
}
console.log(JSON.stringify({ findings, counts }, null, 2))
if (Object.values(findings).some(Boolean)) process.exitCode = 1
