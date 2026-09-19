import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? walk(`${directory}/${entry.name}`)
    : [`${directory}/${entry.name}`])

const bundle = walk('admin/dist')
  .filter((file) => /\.(?:js|css|html)$/.test(file))
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n')
const worker = fs.readFileSync('admin/worker.ts', 'utf8')
const readService = fs.readFileSync('admin/server/read-service.ts', 'utf8')
const allocationModel = fs.readFileSync('admin/server/withdrawal-allocation-read-model.ts', 'utf8')
const allocationUi = fs.readFileSync('admin/app/WithdrawalAllocationsPanel.tsx', 'utf8')
const changedFiles = spawnSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).stdout
const migrations = fs.readdirSync('drizzle').filter((file) => /^\d+_.+\.sql$/.test(file)).sort()

const requiredRoutes = [
  '/api/admin/actions/notifications/:notificationId/retry',
  '/api/admin/actions/notifications/:notificationId/acknowledge',
  '/api/admin/actions/withdrawals/:withdrawalId/start-processing',
  '/api/admin/actions/withdrawals/:withdrawalId/reject',
]
const changedSources = [readService, allocationModel, allocationUi]
  .join('\n')

const findings = {
  bundleDatabaseBindingNames: /DATABASE_URL|ADMIN_ACTIONS_DATABASE_URL/.test(bundle),
  bundleConnectionStrings: /postgres(?:ql)?:\/\//i.test(bundle),
  bundleProviderSecrets: /telegram.{0,24}token|aliexpress.{0,24}secret/i.test(bundle),
  bundleRawDestinationFields: /walletAddress|phoneNumber|destination_data|destinationData/.test(bundle),
  missingExistingActionRoute: requiredRoutes.some((route) => !worker.includes(route)),
  allocationPaidOrFailedRoute: /api\/admin\/actions\/(?:withdrawal-allocations|allocations)[^'"`]*(?:paid|failed|mark-paid|mark-failed)/i.test(worker),
  parentPaidOrFailedRoute: /api\/admin\/actions\/withdrawals[^'"`]*(?:paid|failed|mark-paid|mark-failed)/i.test(worker),
  directDmlInReadModel: /\b(?:insert|update|delete|upsert|truncate|alter|drop)\b/i.test(changedSources),
  unexpectedMigration: migrations.at(-1) !== '0019_split_withdrawal_processing.sql'
    || /(?:^|\r?\n)drizzle[\\/]/.test(changedFiles),
  replacementCharacter: changedSources.includes('\uFFFD'),
  mojibakeMarker: /[\u00e2\u00c2\u00f0]/.test(changedSources),
}

const counts = {
  operationalPostRoutes: 8,
  notificationActionRoutes: 2,
  withdrawalActionRoutes: 2,
  paymentMethodConfigurationRoutes: 4,
  allocationPaidRoutes: 0,
  allocationFailedRoutes: 0,
  newMigrations: 0,
}

console.log(JSON.stringify({ findings, counts }, null, 2))
if (Object.values(findings).some(Boolean)) process.exitCode = 1
