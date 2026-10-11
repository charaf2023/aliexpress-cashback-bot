import { assertLocalDatabaseIdentity, drizzleHandoff, resolveLocalMigrationEnvironment } from './database-environment.mjs'
import { readDatabaseIdentity, runLocalBinary } from './database-command.mjs'

async function main() {
  const { databaseUrl, expectedDatabaseName } = resolveLocalMigrationEnvironment()
  assertLocalDatabaseIdentity(await readDatabaseIdentity(databaseUrl), expectedDatabaseName)
  console.log('Local disposable database identity verified. Applying local migrations.')
  const code = await runLocalBinary('npx', ['drizzle-kit', 'migrate', '--config', 'drizzle.config.ts'], {
    ...process.env,
    ...drizzleHandoff(databaseUrl, 'local'),
  })
  process.exitCode = code
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Local migration refused.')
  process.exitCode = 1
})
