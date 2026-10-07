import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const BASELINE = '1b2dd272cf30916daa41368ed57058e68d526c87'
const ACTIVE_VERSION = '7b90fcd7-05e2-4fe4-b1bb-7f7e205aab22'
const ACTIVE_ETAG = 'fb5a7c7a35ea368e1ebd7051615bbf830a4cf6cdfee831f7b7a9645a108cbf3c'
const ACTIVE_MODULE_SHA256 = 'ddf71b2568bc63b41100c06623e156621436d27438bfee64ff3154c1921456b0'
const ACTIVE_MODULE_BYTES = 857064

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const repository = resolve(scriptDirectory, '..')
const targetArgument = process.argv[2]

function fail(message) {
  console.error(`bridge_preparation_failed=${message}`)
  process.exit(1)
}

function run(command, args, cwd = repository) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell: false })
  if (result.status !== 0) fail(`${command.replace(/\.cmd$/i, '')}_failed`)
  return result.stdout.trim()
}

if (!targetArgument || !isAbsolute(targetArgument)) fail('absolute_target_required')
const target = resolve(targetArgument)
const targetRelativeToRepository = relative(repository, target)
if (targetRelativeToRepository === ''
  || (!isAbsolute(targetRelativeToRepository)
    && !targetRelativeToRepository.startsWith(`..${sep}`)
    && targetRelativeToRepository !== '..')) {
  fail('target_must_be_outside_repository')
}
if (existsSync(target) && readdirSync(target).length > 0) fail('target_must_not_exist_or_must_be_empty')
mkdirSync(target, { recursive: true })

run('git', ['worktree', 'add', '--detach', target, BASELINE])
if (run('git', ['rev-parse', 'HEAD'], target) !== BASELINE) fail('baseline_mismatch')
if (run('git', ['status', '--porcelain'], target) !== '') fail('baseline_worktree_not_clean')

const baselinePackagePath = resolve(target, 'package.json')
const baselinePackage = JSON.parse(readFileSync(baselinePackagePath, 'utf8'))
const reviewedPackage = JSON.parse(readFileSync(resolve(repository, 'package.json'), 'utf8'))
if (JSON.stringify(baselinePackage.dependencies) !== JSON.stringify(reviewedPackage.dependencies)
  || JSON.stringify(baselinePackage.devDependencies) !== JSON.stringify(reviewedPackage.devDependencies)) {
  fail('reviewed_dependency_set_differs_from_baseline')
}
baselinePackage.overrides = reviewedPackage.overrides
writeFileSync(baselinePackagePath, `${JSON.stringify(baselinePackage, null, 2)}\n`)
cpSync(resolve(repository, 'package-lock.json'), resolve(target, 'package-lock.json'))

const templateDirectory = resolve(repository, 'deployment', 'durable-object-bridge')
cpSync(resolve(templateDirectory, 'bridge-entrypoint.ts.template'), resolve(target, 'bridge-entrypoint.ts'))
cpSync(resolve(templateDirectory, 'wrangler.bridge.jsonc.template'), resolve(target, 'wrangler.bridge.jsonc'))
writeFileSync(resolve(target, 'BRIDGE-MANIFEST.json'), `${JSON.stringify({
  baselineCommit: BASELINE,
  activeVersion: ACTIVE_VERSION,
  activeScriptEtag: ACTIVE_ETAG,
  activeModuleSha256: ACTIVE_MODULE_SHA256,
  activeModuleBytes: ACTIVE_MODULE_BYTES,
  purpose: 'durable-object-lifecycle-only',
  dependencyResolution: 'reviewed-zero-audit-overrides',
}, null, 2)}\n`)

console.log(`bridge_prepared=true`)
console.log(`baseline_commit=${BASELINE}`)
console.log(`target=${target}`)
console.log('next=npm ci; type-check; bot:test; wrangler dry-run; bridge verification')
