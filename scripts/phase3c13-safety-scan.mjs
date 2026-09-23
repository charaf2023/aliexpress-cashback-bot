import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? walk(`${directory}/${entry.name}`)
    : [`${directory}/${entry.name}`])
const read = (file) => fs.readFileSync(file, 'utf8')
const bundle = walk('admin/dist').filter((file) => /\.(?:js|css|html)$/.test(file)).map(read).join('\n')
const worker = read('admin/worker.ts')
const action = read('admin/server/allocation-paid-mobile.ts')
const frontend = read('admin/app/MarkMobileAllocationPaid.tsx')
const migration = read('drizzle/0022_mark_mobile_allocation_paid.sql')
const changedNames = spawnSync('git', ['status', '--short'], { encoding: 'utf8' }).stdout
  .split(/\r?\n/).filter(Boolean).map((line) => line.slice(3))
const changedText = changedNames.filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
  .map(read).join('\n')
const literalPosts = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), (match) => match[1])
const paidRoutes = literalPosts.filter((route) => route.includes('/allocations/:allocationId/mark-paid-'))

const findings = {
  bundleDatabaseBindingNames: /DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL/.test(bundle),
  bundleConnectionStrings: /postgres(?:ql)?:\/\//i.test(bundle),
  bundleProviderSecrets: /telegram.{0,24}token|aliexpress.{0,24}secret/i.test(bundle),
  persistentEvidenceStorage: /localStorage|sessionStorage|indexedDB/i.test(frontend),
  destinationExposure: /walletAddress|phoneNumber|destination_data/i.test(action + frontend),
  providerCall: /sendMessage|telegram|externalPayment|\bfetch\(/i.test(action + migration),
  javascriptFloatingMoney: /parseFloat|Math\.(?:round|floor|ceil)|Number\([^)]*(?:amount|rate)/i.test(action + frontend),
  allocationFailedRoute: /allocations\/:allocationId\/(?:failed|fail|mark-failed)/i.test(worker),
  unsafeSecurityDefiner: !/SECURITY DEFINER\s+SET search_path = pg_catalog, admin_actions_api/.test(migration),
  publicExecuteNotRevoked: !/REVOKE ALL ON FUNCTION admin_actions_api\.mark_mobile_allocation_paid[\s\S]+?FROM PUBLIC;/.test(migration),
  appDirectDml: /GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO (?:admin_actions|admin_readonly)\s*;/i.test(migration),
  dynamicSql: /EXECUTE\s+FORMAT|EXECUTE\s+'/i.test(migration),
  parentMutation: /UPDATE\s+public\.withdrawal_requests/i.test(migration),
  cashbackMutation: /UPDATE\s+public\.cashback_items/i.test(migration),
  replacementCharacter: changedText.includes('\uFFFD'),
  mojibakeMarker: /[\u00e2\u00c2\u00f0]/.test(changedText),
}
const counts = {
  literalPostDefinitions: literalPosts.length,
  generatedMethodConfigurationRoutes: 4,
  operationalPostRoutes: literalPosts.length + 4,
  allocationPaidRoutes: paidRoutes,
  allocationFailedRoutes: literalPosts.filter((route) => /(?:mark-failed|\/failed)$/.test(route)).length,
}

console.log(JSON.stringify({ findings, counts }, null, 2))
if (Object.values(findings).some(Boolean)
  || counts.operationalPostRoutes !== 11
  || paidRoutes.length !== 2
  || !paidRoutes.some((route) => route.endsWith('/mark-paid-usdt'))
  || !paidRoutes.some((route) => route.endsWith('/mark-paid-mobile'))
  || counts.allocationFailedRoutes !== 0) process.exitCode = 1
