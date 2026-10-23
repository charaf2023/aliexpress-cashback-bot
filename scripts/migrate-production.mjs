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
  const target = resolveProductionMigrationEnvironment(process.env, process.argv.slice(2))
  assertProductionMigrationIdentity(await readDatabaseIdentity(target.databaseUrl), target.expectedDatabaseName)
  const repositoryMigrations = loadRepositoryMigrationPlan()
  const stage = process.argv.includes('--customer-closure') ? 'customerClosure' : 'repair'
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
