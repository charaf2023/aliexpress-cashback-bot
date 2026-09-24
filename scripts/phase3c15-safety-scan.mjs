import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? walk(`${directory}/${entry.name}`)
    : [`${directory}/${entry.name}`])
const read = (file) => fs.readFileSync(file, 'utf8')
const bundle = walk('admin/dist').filter((file) => /\.(?:js|css|html)$/.test(file)).map(read).join('\n')
const worker = read('admin/worker.ts')
const action = read('admin/server/allocation-failed.ts')
const frontend = read('admin/app/MarkAllocationFailed.tsx')
const migration = read('drizzle/0023_mark_allocation_failed.sql')
const changedNames = spawnSync('git', ['status', '--short'], { encoding: 'utf8' }).stdout
  .split(/\r?\n/).filter(Boolean).map((line) => line.slice(3))
const changedText = changedNames.filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
  .map(read).join('\n')
const literalPosts = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), (match) => match[1])
const paidRoutes = literalPosts.filter((route) => route.includes('/allocations/:allocationId/mark-paid-'))
const failedRoutes = literalPosts.filter((route) => route.endsWith('/allocations/:allocationId/mark-failed'))

const findings = {
  bundleDatabaseBindingNames: /DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL/.test(bundle),
  bundleConnectionStrings: /postgres(?:ql)?:\/\//i.test(bundle),
  bundleProviderSecrets: /telegram.{0,24}token|aliexpress.{0,24}secret/i.test(bundle),
  persistentSensitiveStorage: /localStorage|sessionStorage|indexedDB|URLSearchParams/.test(frontend),
  destinationExposure: /walletAddress|phoneNumber|destination_data/i.test(action + frontend),
  providerCall: /sendMessage|telegram|externalPayment|provider.*send|\bfetch\(/i.test(action + migration),
  javascriptFloatingMoney: /parseFloat|Math\.(?:round|floor|ceil)|Number\([^)]*(?:amount|rate)/i.test(action + frontend),
  unsafeSecurityDefiner: !/SECURITY DEFINER\s+SET search_path = pg_catalog, admin_actions_api/.test(migration),
  publicExecuteNotRevoked: !/REVOKE ALL ON FUNCTION admin_actions_api\.mark_allocation_failed[\s\S]+?FROM PUBLIC;/.test(migration),
  appDirectDml: /GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO (?:admin_actions|admin_readonly)\s*;/i.test(migration),
  dynamicSql: /EXECUTE\s+FORMAT|EXECUTE\s+'/i.test(migration),
  parentMutation: /UPDATE\s+public\.withdrawal_requests/i.test(migration),
  cashbackMutation: /UPDATE\s+public\.cashback_items/i.test(migration),
  payoutInsertion: /INSERT\s+INTO\s+(?:public\.)?withdrawal_payouts/i.test(migration),
  retryOrReplacementRoute: /allocations\/:allocationId\/(?:retry|replace)/i.test(worker),
  parentFinalizationRoute: /withdrawals\/:withdrawalId\/(?:finalize|mark-paid|mark-failed)/i.test(worker),
  replacementCharacter: changedText.includes('\uFFFD'),
  mojibakeMarker: /[\u00e2\u00c2\u00f0]/.test(changedText),
}
const counts = {
  literalPostDefinitions: literalPosts.length,
  generatedMethodConfigurationRoutes: 4,
  operationalPostRoutes: literalPosts.length + 4,
  allocationPaidRoutes: paidRoutes,
  allocationFailedRoutes: failedRoutes,
  allocationRetryRoutes: literalPosts.filter((route) => /allocations\/:allocationId\/retry/.test(route)),
  parentFinalizationRoutes: literalPosts.filter((route) => /withdrawals\/:withdrawalId\/(?:finalize|mark-paid|mark-failed)/.test(route)),
}

console.log(JSON.stringify({ findings, counts, changedNames }, null, 2))
if (Object.values(findings).some(Boolean)
  || counts.operationalPostRoutes !== 12
  || paidRoutes.length !== 2
  || failedRoutes.length !== 1
  || counts.allocationRetryRoutes.length !== 0
  || counts.parentFinalizationRoutes.length !== 0) process.exitCode = 1
