# Production database migration safety

Production migration authority is deliberately separate from local development,
Worker runtime, Admin runtime, recovery checks, and backups. Never store the
production `neondb_owner` credential in `.dev.vars`, `admin/.dev.vars`, shell
profiles, repository files, or command history.

## Credential boundaries

| Context | Credential name | Required database role | Storage/injection |
| --- | --- | --- | --- |
| Local Main runtime | `DATABASE_URL` in `.dev.vars` | disposable local runtime role | ignored local file |
| Local Admin read | `DATABASE_URL` in `admin/.dev.vars` | disposable local read role | ignored local file |
| Local Admin actions | `ADMIN_ACTIONS_DATABASE_URL` | disposable local action role | ignored local file |
| Local migrations | `CASHLY_LOCAL_DATABASE_URL` | disposable local owner | process environment only |
| Production Main runtime | `DATABASE_URL` | `cashly_runtime` | Cloudflare Worker secret |
| Production Admin read | `DATABASE_URL` | `admin_readonly` | Cloudflare Worker secret |
| Production Admin mutations | `ADMIN_ACTIONS_DATABASE_URL` | `admin_actions` | Cloudflare Worker secret |
| Production replacement path | `BOT_REPLACEMENT_DATABASE_URL` | `bot_replacement_actions` | Cloudflare Worker secret |
| Production read-only audit | `CASHLY_PRODUCTION_AUDIT_DATABASE_URL` | least-privilege audit/read role | operator process injection |
| Production migration/recovery | `CASHLY_PRODUCTION_MIGRATION_DATABASE_URL` | `neondb_owner` | secure operator process injection |
| Backup workflow | `PRODUCTION_DATABASE_URL` | backup-capable credential | GitHub Actions secret |

`neondb_owner` must never be configured as a Worker binding.

## Environment inventory (names only)

- **Local runtime:** `CASHLY_ENV`, `CASHLY_LOCAL_DATABASE_CONFIRM`,
  `CASHLY_LOCAL_DATABASE_NAME`, `DATABASE_URL`,
  `BOT_REPLACEMENT_DATABASE_URL`, local provider/OAuth/Telegram placeholders.
- **Local tests:** disposable PostgreSQL harness variables created by the test
  process; tests must not fall back to `DATABASE_URL` from `.dev.vars`.
- **Production Main runtime:** Cloudflare secrets `DATABASE_URL`,
  `BOT_REPLACEMENT_DATABASE_URL`, OAuth/provider/Telegram secret bindings; the
  non-secret Worker vars declared in `wrangler.jsonc` remain separate.
- **Production Admin:** Cloudflare secrets `DATABASE_URL`,
  `ADMIN_ACTIONS_DATABASE_URL`, Access verification configuration, and provider
  action credentials declared by `admin/wrangler.jsonc`.
- **Production migration:** `CASHLY_ENV`,
  `CASHLY_PRODUCTION_MIGRATION_CONFIRM`,
  `CASHLY_PRODUCTION_DATABASE_HOST`, `CASHLY_PRODUCTION_DATABASE_NAME`, and
  `CASHLY_PRODUCTION_MIGRATION_DATABASE_URL`, injected only for one process.
- **Production audit/recovery:** `CASHLY_ENV`,
  `CASHLY_PRODUCTION_AUDIT_CONFIRM`,
  `CASHLY_PRODUCTION_AUDIT_DATABASE_URL`, or the isolated-restore-only
  `RECOVERY_DATABASE_URL`.
- **Backup:** GitHub Actions secret `PRODUCTION_DATABASE_URL` and the documented
  public age recipient configuration. It is not loaded by local tooling.

## Local migration

Use a disposable PostgreSQL database listening on loopback. The command checks
the target name and refuses the `neondb_owner` role.

```powershell
$env:CASHLY_ENV = 'local'
$env:CASHLY_LOCAL_DATABASE_CONFIRM = 'DISPOSABLE_LOCAL_DATABASE_ONLY'
$env:CASHLY_LOCAL_DATABASE_NAME = 'cashly_local'
$env:CASHLY_LOCAL_DATABASE_URL = '<disposable-loopback-postgresql-url>'
npm.cmd run db:migrate
Remove-Item Env:CASHLY_LOCAL_DATABASE_URL
```

## Production migration

Retrieve the production owner credential from the approved secure storage only
for the command process. Do not paste it into a command argument or save it to a
repository file. Supply the expected hostname and database name independently
so a credential for the wrong target is rejected.

```powershell
$env:CASHLY_ENV = 'production'
$env:CASHLY_PRODUCTION_MIGRATION_CONFIRM = 'APPLY_CASHLY_PRODUCTION_MIGRATIONS'
$env:CASHLY_PRODUCTION_DATABASE_HOST = '<expected-production-host>'
$env:CASHLY_PRODUCTION_DATABASE_NAME = '<expected-production-database>'
$env:CASHLY_PRODUCTION_MIGRATION_DATABASE_URL = '<securely-retrieved-owner-url>'
npm.cmd run migrate:production -- --confirm-production
Remove-Item Env:CASHLY_PRODUCTION_MIGRATION_DATABASE_URL
Remove-Item Env:CASHLY_PRODUCTION_MIGRATION_CONFIRM
Remove-Item Env:CASHLY_PRODUCTION_DATABASE_HOST
Remove-Item Env:CASHLY_PRODUCTION_DATABASE_NAME
Remove-Item Env:CASHLY_ENV
```

Before Drizzle starts, the wrapper requires both confirmation guards, validates
the URL target against the independently supplied host/database identity, and
queries PostgreSQL to require `neondb_owner`. It prints no URL, password, token,
or connection-string component. Direct `drizzle-kit migrate` execution is
refused because only a guarded wrapper can create the internal Drizzle handoff.

## Manual owner credential rotation

1. Establish an approved encrypted password manager or secret-manager retrieval
   method available to the recovery operators.
2. Create/reset the production migration-owner credential in Neon without
   putting it in repository files or shell history.
3. Run the guarded identity preflight and an appropriate no-op/read check, then
   use the explicit migration command only when a migration is pending.
4. Remove every old local copy, especially `.dev.vars`, terminal profiles,
   editor launch settings, and temporary files.
5. Inspect Main/Admin Worker secret names and database `current_user` evidence;
   verify no Worker uses `neondb_owner`.
6. Revoke the old credential only after the replacement path is proven.
7. Re-run the guarded migration access check and the read-only recovery check.
8. Record retrieval and break-glass recovery instructions without recording the
   credential itself.

Rollback means restoring access with a separately retained break-glass owner
credential or resetting it through the Neon owner account—not restoring the
revoked secret to local files.
