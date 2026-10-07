# Cashly Durable Object lifecycle bridge

This bridge is pinned to the exact source that reproduced the active production
Worker byte-for-byte. It exists only to establish the
`AliExpressProviderController` SQLite Durable Object lifecycle before the final
D1.2 Worker is deployed.

## Proven production baseline

- Git commit: `1b2dd272cf30916daa41368ed57058e68d526c87`
- Cloudflare active version: `7b90fcd7-05e2-4fe4-b1bb-7f7e205aab22`
- Cloudflare deployment: `914e90fc-3f48-4718-ae11-b09877ea713a`
- Active script etag: `fb5a7c7a35ea368e1ebd7051615bbf830a4cf6cdfee831f7b7a9645a108cbf3c`
- Reproduced module bytes: `857064`
- Reproduced module SHA-256:
  `ddf71b2568bc63b41100c06623e156621436d27438bfee64ff3154c1921456b0`
- Locked Wrangler: `4.147.0`

The active Worker was retrieved through the Cloudflare Workers Scripts read API.
The response etag matched the active script etag, and an isolated build of the
commit above produced a byte-identical `index.js`.

## Safe preparation

Never run a bridge config against current HEAD. Prepare it from the pinned
baseline in an isolated directory:

```powershell
node scripts/prepare-durable-object-bridge.mjs C:\path\outside\the\repository\cashly-do-bridge
cd C:\path\outside\the\repository\cashly-do-bridge
npm.cmd ci
npm.cmd run type-check
npm.cmd run bot:test
npx.cmd wrangler deploy --config wrangler.bridge.jsonc --dry-run --outdir .bridge-dry-run
node D:\PROJECT\aliexpress-cashback-bot\scripts\verify-durable-object-bridge.mjs . .bridge-dry-run\bridge-entrypoint.js
```

The preparation script refuses an existing/non-empty target, refuses a target
inside the current repository, checks the detached baseline commit, and copies
only the reviewed bridge entrypoint/configuration. Because the baseline and
current source have identical dependency declarations, it also applies the
reviewed narrow dependency overrides and lockfile resolutions that removed the
eight development-tool audit findings. It refuses this overlay if either
dependency set ever differs.

## Activation boundary

During a separately approved production window, the bridge must be deployed
with `wrangler deploy --config wrangler.bridge.jsonc` because Durable Object
lifecycle changes cannot be introduced by a versions upload. Record the new
deployment/version ID and smoke-test existing bot, AliExpress, and cron behavior.

The bridge deliberately does not use the binding. Its default export is the
proven production Worker unchanged. The inert class returns HTTP 503 if invoked
unexpectedly. It requires no Web assets, OIDC configuration, `cashly_runtime`,
or migrations 0049–0055.

The bridge is the rollback floor for the final D1.2 Worker. Never roll the final
Worker back to a version older than the recorded bridge deployment.
