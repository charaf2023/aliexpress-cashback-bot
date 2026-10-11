import { drizzleHandoff } from './database-environment.mjs'
import { runLocalBinary } from './database-command.mjs'

const schemaOnlyPlaceholder = 'postgresql://schema_only:schema_only@127.0.0.1:5432/cashly_schema_only'
process.exitCode = await runLocalBinary('npx', ['drizzle-kit', 'generate', '--config', 'drizzle.config.ts'], {
  ...process.env,
  ...drizzleHandoff(schemaOnlyPlaceholder, 'local'),
})
