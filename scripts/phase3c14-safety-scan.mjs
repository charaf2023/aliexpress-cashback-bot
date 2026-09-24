import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? walk(`${directory}/${entry.name}`)
    : [`${directory}/${entry.name}`])
const read = (file) => fs.readFileSync(file, 'utf8')
const bundle = walk('admin/dist').filter((file) => /\.(?:js|css|html)$/.test(file)).map(read).join('\n')
const worker = read('admin/worker.ts')
const readModel = read('admin/server/withdrawal-allocation-read-model.ts')
const panel = read('admin/app/WithdrawalAllocationsPanel.tsx')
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
  newReadSurfaceDestinationExposure: /walletAddress|phoneNumber|destination_data/i.test(readModel + panel),
  bundledSensitiveFixtures: /FORBIDDEN-(?:WALLET|PHONE)|SYNTHETIC-PRIVATE/i.test(bundle),
  allocationFailedRoute: /allocations\/:allocationId\/(?:failed|fail|mark-failed)/i.test(worker),
  parentFinalizationRoute: /withdrawals\/:withdrawalId\/(?:finalize|mark-paid)/i.test(worker),
  readModelDatabaseAccess: /from ['"]drizzle-orm['"]|createDatabase|\bsql`/.test(readModel),
  failedControl: /<button[^>]*>\s*(?:Mark failed|Retry failed allocation|Release cashback|Finalize withdrawal)/i.test(panel),
  changedMigration: changedNames.some((file) => /^drizzle[\\/].+\.sql$/.test(file)),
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

console.log(JSON.stringify({ findings, counts, changedNames }, null, 2))
if (Object.values(findings).some(Boolean)
  || counts.operationalPostRoutes !== 11
  || paidRoutes.length !== 2
  || counts.allocationFailedRoutes !== 0) process.exitCode = 1
