# Cashly Web production activation preparation

This is an operator runbook. It does not authorize deployment, migration,
credential changes, production backup execution, or production data mutation.

## Approved origin and topology

- Canonical origin: `https://cash-ly.com`
- Google callback: `https://cash-ly.com/auth/google/callback`
- Telegram callback: `https://cash-ly.com/auth/telegram/callback`
- Privacy: `https://cash-ly.com/privacy`
- Terms: `https://cash-ly.com/terms`

Public pages, `/app`, `/api/*`, and `/auth/*` must be served from the apex.
Configure `www.cash-ly.com` only as a permanent redirect to
`https://cash-ly.com`; never register `www` as an OAuth callback or a second
authenticated origin. Runtime origin validation remains controlled by
`CASHLY_WEB_ORIGIN=https://cash-ly.com`.

The Cashly session cookie remains `Secure`, `HttpOnly`, `Path=/`, host-only,
and has no `Domain` attribute, as required by the `__Host-` prefix. Do not place
the site and auth/API routes on different hosts.

## Provider preparation

Google operator inputs:

- `GOOGLE_OIDC_CLIENT_ID` (configuration/secret as implemented);
- `GOOGLE_OIDC_CLIENT_SECRET` (secret);
- `GOOGLE_OIDC_CALLBACK_URL=https://cash-ly.com/auth/google/callback`;
- authorized JavaScript origin `https://cash-ly.com`;
- Cashly branding/logo, operator support contact, Privacy URL, and Terms URL;
- Website build flag `VITE_GOOGLE_LOGIN_ENABLED=true` only after verification.

Telegram operator inputs:

- `TELEGRAM_OIDC_CLIENT_ID`;
- `TELEGRAM_OIDC_CLIENT_SECRET`;
- `TELEGRAM_OIDC_CALLBACK_URL=https://cash-ly.com/auth/telegram/callback`;
- BotFather/provider registration for the exact apex origin and callback;
- Website build flag `VITE_TELEGRAM_LOGIN_ENABLED=true` only after verification.

The Bot API token, webhook, and existing bot behavior are separate from Web
OIDC and must not be replaced or reconfigured merely to enable Web login.

## Durable Object bridge gate

Cloudflare does not permit rollback across a Durable Object class lifecycle
change. The first deployment that declares `AliExpressProviderController` must
therefore preserve the exact currently deployed Worker behavior while adding
only the Durable Object export/binding/lifecycle declaration. Its version ID is
the rollback floor for the final Worker.

### Proven production baseline

Read-only Cloudflare metadata identifies active deployment
`914e90fc-3f48-4718-ae11-b09877ea713a`, active version
`7b90fcd7-05e2-4fe4-b1bb-7f7e205aab22` (version 40), created on
2026-10-03T18:24:02.604754Z, with script etag
`fb5a7c7a35ea368e1ebd7051615bbf830a4cf6cdfee831f7b7a9645a108cbf3c`.
The active Worker was then downloaded through the read-only Workers Scripts API.
Its response etag exactly matched the active etag. An isolated build of Git
commit `1b2dd272cf30916daa41368ed57058e68d526c87`, using its locked Wrangler
`4.147.0`, produced a byte-identical module: 857064 bytes and SHA-256
`ddf71b2568bc63b41100c06623e156621436d27438bfee64ff3154c1921456b0`.
The deployed source baseline is therefore resolved to that immutable commit.

### Bridge implementation

- use the proven deployed baseline, not current HEAD or an inferred ancestor;
- preserve its entrypoint, database assumptions, Telegram/bot behavior,
  AliExpress direct-call behavior, and the three existing cron expressions;
- add only the `AliExpressProviderController` class export plus binding and
  SQLite-backed lifecycle declaration;
- do not route requests to the object and do not activate D1.2;
- do not include Website/auth behavior that needs migrations 0049–0054;
- compile and pass a Wrangler dry run with no secret or preview code;
- record the bridge deployment/version ID and smoke-test existing production
  behavior before any later migration/auth step.

The reviewed templates and guarded generator live in
`deployment/durable-object-bridge` and
`scripts/prepare-durable-object-bridge.mjs`. They refuse to build from current
HEAD and prepare an isolated detached worktree at the proven baseline. See the
bridge README for exact dry-run and verification commands.

The bridge and final Worker are deliberately different: the bridge establishes
the lifecycle and changes no provider behavior; the final Worker at the reviewed
source checkpoint uses the AppKey-wide controller and may be activated only
after the database/configuration gates are complete.

## Controlled activation order

1. Prove the deployed source baseline and prepare/review the bridge artifact.
2. Dry-run the bridge and confirm it requires neither 0049–0054 nor Web OIDC.
3. Configure DNS/custom-domain/provider settings in a non-live prepared state.
4. During the approved window, deploy the bridge with `wrangler deploy` so the
   Durable Object lifecycle reconciles; do not use versions upload for a
   lifecycle change.
5. Verify reconciliation, smoke-test current bot/cron/AliExpress behavior, and
   record the bridge deployment/version ID as the rollback target.
6. Confirm production has exactly 49 migrations.
7. Execute and independently verify the encrypted `pre_migration` backup.
8. Provision `cashly_runtime` operationally with its reviewed safe attributes.
9. Apply 0049 through 0054 in order using migration authority; require count 55.
10. Verify financial/state/security invariants and grants/denials while
    connected as `cashly_runtime`.
11. Store the runtime connection as the Main Worker `DATABASE_URL` without
    displaying it; configure remaining production secrets/bindings.
12. Deploy the final Main Worker/DO configuration, then the static Website.
13. Update Admin only if the reviewed artifact is required; keep Access and
    Admin roles separate.
14. Activate apex routes and exact provider callbacks; verify `www` redirects.
15. Run the controlled private-beta smoke plan. Never roll the final Worker back
    to a pre-DO version; use the recorded bridge version if code rollback is
    necessary.

Stop immediately on an unproven bridge baseline, backup failure, migration-count
mismatch, unsafe runtime grants, lifecycle reconciliation failure, callback or
origin mismatch, cookie failure, financial invariant failure, or attribution
failure. Prefer configuration/code rollback and leaving additive schema in
place; do not destructively roll back financial data.

Remaining legal inputs are tracked in `docs/launch-legal-inputs.md`.
