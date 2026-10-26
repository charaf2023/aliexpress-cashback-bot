import { assertProductionMigrationIdentity, drizzleHandoff, resolveProductionMigrationEnvironment } from './database-environment.mjs'
import { readDatabaseIdentity } from './database-command.mjs'
import {
  executeCountGuardedMigration,
  loadRepositoryMigrationPlan,
  readWithdrawalFinalizationRepairState,
  readProductionMigrationRows,
  runGuardedDrizzleProcess,
  safeProductionMigrationFailure,
} from './production-migration-guard.mjs'

async function main() {
  console.log('PRODUCTION migration requested. Verifying the operator-supplied target; no changes have run yet.')
  const customerClosure = process.argv.includes('--customer-closure')
  const orderDelete = process.argv.includes('--order-delete')
  const accountAccess = process.argv.includes('--account-access')
  if (Number(customerClosure) + Number(orderDelete) + Number(accountAccess) > 1) throw new Error('Production migration refused: select one release stage.')
  const stage = accountAccess ? 'accountAccess' : orderDelete ? 'orderDelete' : customerClosure ? 'customerClosure' : 'repair'
  const target = resolveProductionMigrationEnvironment(process.env, process.argv.slice(2))
  assertProductionMigrationIdentity(await readDatabaseIdentity(target.databaseUrl), target.expectedDatabaseName)
  const repositoryMigrations = loadRepositoryMigrationPlan()
  await executeCountGuardedMigration({
    repositoryMigrations,
    stage,
    readRows: () => readProductionMigrationRows(target.databaseUrl),
    verifyRepair: () => readWithdrawalFinalizationRepairState(target.databaseUrl),
    runMigration: () => runGuardedDrizzleProcess({
      ...process.env,
      ...drizzleHandoff(target.databaseUrl, 'production'),
    }, repositoryMigrations, stage),
  })
}

await main().catch((error) => {
  console.error(safeProductionMigrationFailure(error))
  process.exitCode = 1
})
