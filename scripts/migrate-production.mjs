import { assertProductionMigrationIdentity, drizzleHandoff, resolveProductionMigrationEnvironment } from './database-environment.mjs'
import { readDatabaseIdentity } from './database-command.mjs'
import {
  executeCountGuardedMigration,
  loadRepositoryMigrationPlan,
  readProductionMigrationRows,
  runGuardedDrizzleProcess,
  safeProductionMigrationFailure,
} from './production-migration-guard.mjs'

async function main() {
  console.log('PRODUCTION migration requested. Verifying the operator-supplied target; no changes have run yet.')
  const target = resolveProductionMigrationEnvironment(process.env, process.argv.slice(2))
  assertProductionMigrationIdentity(await readDatabaseIdentity(target.databaseUrl), target.expectedDatabaseName)
  const repositoryMigrations = loadRepositoryMigrationPlan()
  await executeCountGuardedMigration({
    repositoryMigrations,
    readRows: () => readProductionMigrationRows(target.databaseUrl),
    runMigration: () => runGuardedDrizzleProcess({
      ...process.env,
      ...drizzleHandoff(target.databaseUrl, 'production'),
    }),
  })
}

await main().catch((error) => {
  console.error(safeProductionMigrationFailure(error))
  process.exitCode = 1
})
