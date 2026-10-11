import { assertProductionMigrationIdentity, drizzleHandoff, resolveProductionMigrationEnvironment } from './database-environment.mjs'
import { readDatabaseIdentity, runLocalBinary } from './database-command.mjs'

async function main() {
  console.log('PRODUCTION migration requested. Verifying the operator-supplied target; no changes have run yet.')
  const target = resolveProductionMigrationEnvironment(process.env, process.argv.slice(2))
  assertProductionMigrationIdentity(await readDatabaseIdentity(target.databaseUrl), target.expectedDatabaseName)
  console.log('PRODUCTION target, expected database identity, and migration-owner role verified. Applying committed migrations.')
  const code = await runLocalBinary('npx', ['drizzle-kit', 'migrate', '--config', 'drizzle.config.ts'], {
    ...process.env,
    ...drizzleHandoff(target.databaseUrl, 'production'),
  })
  process.exitCode = code
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Production migration refused.')
  process.exitCode = 1
})
