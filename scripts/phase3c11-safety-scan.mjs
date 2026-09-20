import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? walk(`${directory}/${entry.name}`)
    : [`${directory}/${entry.name}`])

const read = (file) => fs.readFileSync(file, 'utf8')
const bundle = walk('admin/dist')
  .filter((file) => /\.(?:js|css|html)$/.test(file))
  .map(read)
  .join('\n')
const worker = read('admin/worker.ts')
const reveal = read('admin/server/destination-reveal.ts')
const observability = read('admin/server/observability.ts')
const frontend = read('admin/app/RevealAllocationDestination.tsx')
const frontendApi = read('admin/app/api.ts')
const migration = read('drizzle/0020_allocation_payout_evidence_reveal.sql')
const changedNames = spawnSync('git', ['status', '--short'], { encoding: 'utf8' }).stdout
  .split(/\r?\n/).filter(Boolean).map((line) => line.slice(3))
const changedText = changedNames.filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
  .map(read).join('\n')
const literalPosts = Array.from(worker.matchAll(/app\.post\('([^']+)'/g), (match) => match[1])

const findings = {
  bundleDatabaseBindingNames: /DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL/.test(bundle),
  bundleConnectionStrings: /postgres(?:ql)?:\/\//i.test(bundle),
  bundleProviderSecrets: /telegram.{0,24}token|aliexpress.{0,24}secret/i.test(bundle),
  persistentSensitiveStorage: /localStorage|sessionStorage|indexedDB/i.test(frontend),
  sensitiveRouteWithoutNoStore: !frontendApi.includes("cache: 'no-store'")
    || !worker.includes("c.header('Cache-Control', 'no-store, private')"),
  paidOrFailedAllocationRoute: /allocations\/:allocationId\/(?:paid|pay|failed|fail)/i.test(worker),
  directBusinessDmlInRevealService: /\b(?:insert|update|delete|truncate)\b/i.test(reveal),
  sensitiveLogField: /^\s*(?:destination|payload|csrf|jwt|authorization|database_url)\??:/im.test(observability),
  unsafeSecurityDefiner: !/SECURITY DEFINER SET search_path = pg_catalog, admin_actions_api/.test(migration),
  publicRevealExecute: !/REVOKE ALL ON FUNCTION admin_actions_api\.reveal_withdrawal_allocation_destination[\s\S]+?FROM PUBLIC;/.test(migration),
  appDirectEvidenceDml: /GRANT[^;]*(?:INSERT|UPDATE|DELETE|TRUNCATE)[^;]*TO (?:admin_actions|admin_readonly)\s*;/i.test(migration),
  missingEvidenceImmutability: !migration.includes('withdrawal_allocation_payouts_immutable'),
  replacementCharacter: changedText.includes('\uFFFD'),
  mojibakeMarker: /[\u00e2\u00c2\u00f0]/.test(changedText),
}

const counts = {
  literalPostDefinitions: literalPosts.length,
  generatedMethodConfigurationRoutes: 4,
  operationalPostRoutes: literalPosts.length + 4,
  destinationRevealRoutes: literalPosts.filter((route) => route.endsWith('/reveal-destination')).length,
  allocationPaidRoutes: 0,
  allocationFailedRoutes: 0,
}

console.log(JSON.stringify({ findings, counts }, null, 2))
if (Object.values(findings).some(Boolean)
  || counts.operationalPostRoutes !== 9
  || counts.destinationRevealRoutes !== 1) process.exitCode = 1
