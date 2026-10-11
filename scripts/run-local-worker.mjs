import { resolveLocalDevelopmentEnvironment } from './database-environment.mjs'
import { runLocalBinary } from './database-command.mjs'

async function main() {
  resolveLocalDevelopmentEnvironment('.dev.vars')
  console.log('Disposable loopback .dev.vars target verified. Starting local Wrangler.')
  process.exitCode = await runLocalBinary('npx', ['wrangler', 'dev'], process.env)
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Local Wrangler start refused.')
  process.exitCode = 1
})
