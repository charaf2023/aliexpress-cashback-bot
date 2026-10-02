# Security launch checklist

Last audited: 2026-10-02T22:24:52Z. Checkboxes requiring provider-console evidence must be completed by the operator before launch.

## Current verified posture

- [x] Production database is reachable read-only and has 47 migration entries.
- [x] Recovery checker found zero tested financial-integrity violations.
- [x] `admin_action_executor` is `NOLOGIN`, not superuser, and cannot create roles/databases.
- [x] `admin_readonly`, `admin_actions`, and `bot_replacement_actions` are not superusers and cannot create roles/databases.
- [x] Tested Admin roles have no direct cashback, withdrawal, expense, or replacement-table DML.
- [x] `admin_readonly` cannot select the sensitive replacement-request base table.
- [x] All 49 audited `SECURITY DEFINER` routines have the trusted executor owner, a fixed search path, no PUBLIC execute, and no detected dynamic SQL.
- [x] Admin mutations retain Access, capability, recent-authentication where required, Origin, CSRF, JSON, reason/confirmation, and idempotency controls.
- [x] Destination reveal remains a separate guarded workflow; routine Admin reads do not expose complete wallet/phone destinations or raw provider payloads.
- [x] Logs use bounded categories/request or run identifiers and do not intentionally include credentials, cookies, JWTs, payout destinations, or provider payloads.
- [x] A real logical backup/restore drill completed in an isolated networkless PostgreSQL 18 container.
- [x] Production dependency audit has zero known vulnerabilities after upgrading Hono to 4.13.7.
- [x] Wrangler was upgraded to 4.147.0 to remove the audited high-severity Miniflare/Undici/Sharp path.
- [x] Authenticated production-project metadata verified `history_retention_seconds=21600` (6 hours) for `aliexpress-cashback-bot` (`autumn-mud-49378088`) at `2026-10-02T22:24:52Z`.
- [ ] Provision and test the private encrypted offsite-backup destination and recurring job.
- [ ] Export or separately record the Cloudflare Access application hostname, audience, policy/rule IDs, and approved identity source without subject values in Git.
- [ ] Verify the three live Cloudflare cron triggers in the provider dashboard.
- [ ] Complete the operator credential rotations immediately before launch.

## Privilege matrix

| Role | Login | Intended access | Explicitly forbidden |
| --- | --- | --- | --- |
| `admin_readonly` | Yes | Safe views and narrow aggregate/read functions | Direct financial DML; sensitive replacement base-table SELECT |
| `admin_actions` | Yes | Execute approved Admin action functions | Direct financial-table DML; internal helper execution unless granted |
| `admin_action_executor` | No | Own tables/views/functions and execute trusted routine bodies | Login, superuser, createdb, createrole |
| `bot_replacement_actions` | Yes | Narrow bot replacement functions | Direct replacement/financial-table DML and unrelated Admin functions |
| Main bot runtime database role | Yes | Application reads/writes required by bot services and scheduled jobs | Admin-only action tables/functions outside documented grants |

Run the live matrix/invariant check with:

```powershell
npm.cmd run recovery:check -- --production
```

## `SECURITY DEFINER` acceptance criteria

Every routine in `admin_actions_api`, `bot_actions_api`, `operations_api`, and `order_reconciliation_api` must have:

- owner `admin_action_executor`;
- explicit fixed `search_path` using trusted schemas;
- fully qualified application object references;
- typed parameters and no untrusted dynamic SQL;
- PUBLIC execute revoked;
- only the required application role granted execute;
- tests for direct-table denial and allowed narrow execution.

Any recovery that changes ownership to the restore user fails security verification until ownership/grants are reapplied and audited.

## Admin endpoint/action controls

Before launch and after every recovery:

- [ ] Unauthenticated Admin request redirects through Cloudflare Access.
- [ ] Valid Access JWT audience/issuer is required.
- [ ] Identity comes from verified Access context/JWT/full-identity endpoint, never frontend fields.
- [ ] Conflicting subject/group role evidence fails closed.
- [ ] Unknown authenticated identity receives no privileged capability.
- [ ] Finance mutations require positive Finance evidence and recent authentication ≤5 minutes where designed.
- [ ] Mutations require allowed Origin, CSRF, `application/json`, confirmation, reason where required, and idempotency.
- [ ] There is no generic arbitrary-mutation endpoint.
- [ ] Error responses do not expose SQL, stack traces, credentials, identity details, or provider payloads.

## Read-data and PII controls

- Aggregate Analytics rather than returning raw customer rows.
- Keep Telegram IDs, wallet addresses, phone numbers, destination JSON, provider payloads, Access subjects, and token claims out of general list endpoints.
- Use existing masked display and explicit destination-reveal authorization.
- Do not copy production rows into incident tickets or chat. Record counts and stable internal references only when necessary.
- Treat logical dumps as sensitive production data even when individual fields are not secrets.

## Logging rules

Allowed: request/run ID, endpoint/read-model/job name, safe error category, validated SQLSTATE, duration, bounded aggregate counts.

Forbidden: database URL, passwords, API keys, Authorization/CF_Authorization headers, cookies, JWTs, identity nonces/subjects, full email/Telegram identifiers, payout destinations, raw provider payloads, or SQL containing data.

During an incident, preserve Cloudflare and provider logs without increasing application logging to raw request/body capture.

## Credential and configuration hygiene

- [ ] MFA and recovery methods verified for GitHub, Cloudflare, Neon, Telegram/BotFather, AliExpress, and backup storage.
- [ ] Unique production credentials; no development credential reused.
- [ ] Database roles use distinct URLs for read, Admin actions, and bot replacement boundaries.
- [ ] Worker secret names match the checked-in manifests; values exist only in provider/secret-manager storage.
- [ ] Backup encryption private key is separate from the backup-storage account.
- [ ] Recovery operator can rotate each credential without a source-code change.
- [ ] Old/revoked credentials removed after rotation and smoke verification.
- [ ] No bulk-secret JSON, `.dev.vars`, dumps, keys, or provider exports are committed.
- [ ] Cloudflare Access Finance subject mapping remains encrypted configuration, not source.

List Cloudflare secret names safely:

```powershell
npx.cmd wrangler secret list --config wrangler.jsonc
npx.cmd wrangler secret list --config admin/wrangler.jsonc
```

Set or rotate interactively:

```powershell
npx.cmd wrangler secret put <SECRET_NAME> --config wrangler.jsonc
npx.cmd wrangler secret put <SECRET_NAME> --config admin/wrangler.jsonc
```

Never place the value after the command name or pipe it from shell history.

## Dependency and build-chain audit

- `package-lock.json` is committed and is the deterministic install source.
- Hono is pinned to patched 4.13.7.
- Wrangler is pinned to patched 4.147.0.
- `npm audit --omit=dev` must report zero production vulnerabilities.
- The remaining audit finding is the Drizzle-kit development-only chain through an old esbuild local dev server. The registry currently proposes an incompatible Drizzle-kit downgrade, so it is not auto-fixed. Never expose Drizzle-kit/esbuild development servers to untrusted networks; revisit when a compatible patched release exists.
- Review install scripts and lockfile changes before every dependency update. Do not run `npm audit fix --force` on production branches.

## Backup security checklist

- [ ] PostgreSQL client major matches or exceeds the server major.
- [ ] TLS required for source dump.
- [ ] No credentials in command arguments, filenames, logs, or manifests.
- [ ] Plaintext dump created only in a unique temporary directory.
- [ ] Dump non-empty and `pg_restore --list` succeeds.
- [ ] Required schemas/tables and migration journal present.
- [ ] SHA-256 recorded in the private manifest.
- [ ] Artifact encrypted before upload.
- [ ] Bucket is private, versioned, and has separate writer/recovery identities.
- [ ] Plaintext dump and temporary credential material deleted after verification.
- [ ] Retention/deletion policy enforced and tested.
- [ ] A retained artifact is restore-tested at least monthly and before launch.

## Launch gates

Phase 3I cannot be declared fully production-complete until all four items have evidence:

1. Actual Neon history window recorded (**complete:** 21600 seconds / 6 hours, verified 2026-10-02T22:24:52Z).
2. Encrypted private offsite destination and daily automation configured.
3. One retained offsite artifact downloaded and restored successfully.
4. Cloudflare Access and live cron control-plane inventories recorded outside Git.

The application/source side is ready for those operator/provider steps; none requires changing financial semantics or creating business data.
