# Backup and restore runbook

Current schema policy: automated daily/monthly backup validation requires at
least 49 applied migrations. The Web-activation `pre_migration` retention class
has a distinct exact-baseline gate of 49 before migration 0049. Counts above 49
remain valid for later daily/monthly backups; they do not satisfy that one-time
activation baseline.

Last verified: 2026-10-03T10:23:09.987Z. Financial correctness takes priority over availability. Never restore over production as a test.

## Recovery guarantees and current evidence

The production database is Neon PostgreSQL 18.6. Authenticated production-project metadata was verified at `2026-10-02T22:24:52Z` for project `aliexpress-cashback-bot` (`autumn-mud-49378088`). Its configured `history_retention_seconds` is `21600`, giving an actual history/point-in-time recovery window of **6 hours**. This is a verified project setting, not an inference from plan marketing documentation.

Current Neon documentation describes project-history restore as project-scoped. It does not protect against deletion or loss of the entire Neon project. A separately stored logical backup is therefore mandatory.

The provider recovery window, recurring encrypted offsite job, retained-artifact restore, and encrypted Cloudflare recovery inventory are verified. The launch targets and current evidence are:

| Layer | Target RPO | Target RTO | Current evidence |
| --- | ---: | ---: | --- |
| Neon point-in-time recovery | Restore to an available point within the configured history window | 30 minutes | Production project metadata verified: `history_retention_seconds=21600` (6 hours) |
| Independent logical backup | 24 hours | 2 hours | Daily encrypted GitHub Actions backup operational; retained offsite artifact restored successfully on 2026-10-03 |
| Pre-migration recovery point | Immediately before migration | 60 minutes | Manual procedure below |

## What the logical backup includes

`pg_dump` without table filters captures all non-system schemas, data, sequences, views, functions, triggers, constraints, grants, and the Drizzle migration journal in the database. This includes users, claims, affiliate orders, cashback, funding, withdrawals, allocations, payout evidence, reconciliation, notifications, settings, payment methods, expense records, action audit/history, idempotency state, replacement state, and Operations history.

PostgreSQL roles are cluster-global and are not created by `pg_dump`. Recovery must recreate the role skeleton before restore. Passwords and connection strings are intentionally excluded. The required application roles are:

- `admin_action_executor`: `NOLOGIN`, no superuser/createdb/createrole.
- `order_reconciliation_data_owner`: `NOLOGIN`.
- `admin_readonly`, `admin_actions`, `bot_replacement_actions`: application login roles; set fresh passwords only in the provider secret workflow.
- Neon compatibility roles may appear as owners/grantees in a dump restored outside Neon. Create local `NOLOGIN` placeholders only in an isolated drill. Never grant them application access.

Migrations are the authoritative definition of role grants, owners, and `SECURITY DEFINER` functions. A restore is not ready until the privilege audit passes.

## Independent backup policy

- Cadence: daily at `02:47 UTC`, plus manual `pre_migration` dispatch immediately before every production migration.
- Retention: 35 daily backups, 12 monthly backups, and pre-migration backups for 90 days.
- Destination: private GitHub Actions artifacts in the private source repository, outside the Neon project. Daily artifacts use 35-day retention, first-of-month/monthly artifacts use 400-day retention, and pre-migration artifacts use 90-day retention.
- Encryption: the workflow encrypts locally with the dedicated age public recipient before upload. The private identity remains outside Git and GitHub in the operator's secure recovery location.
- Access: one backup-writer identity with create-only permissions where supported, and a separate recovery identity with read permission. No public access.
- Naming: `aliexpress-cashback-YYYYMMDDTHHMMSSZ.dump.age`; never include credentials, user identifiers, or database URLs.
- Failure detection: the job fails if PostgreSQL 18 dump creation, catalog/object verification, migration-journal verification, encryption, checksum verification, or artifact upload fails. GitHub records the failed run and the workflow creates a sanitized issue containing only timestamp, stage, run ID, and attempt.
- Expected size: the database reported 11,780,096 bytes at this audit. Use the current `database_size_bytes` from `npm run recovery:check -- --production` as the planning input; record actual encrypted artifact size after each run and alert on zero bytes or an unexplained large change.

The scheduled/manual implementation is `.github/workflows/database-backup.yml`. It requires only the `PRODUCTION_DATABASE_URL` repository secret; the age recipient is public configuration. The workflow never receives the private recovery identity. Scheduled runs are daily. Manual dispatch supports `daily`, `monthly`, and `pre_migration` retention classes.

## Create and verify a backup

Use PostgreSQL client major 18 while production is PostgreSQL 18. Set `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, and `PGSSLMODE=require` through the operator's secret manager or a short-lived process environment. Do not put a connection URL or password in command arguments, shell history, filenames, or scripts.

```powershell
$backupRoot = Join-Path $env:TEMP "cashback-backup-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $backupRoot | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$dumpPath = Join-Path $backupRoot "aliexpress-cashback-$stamp.dump"

pg_dump --format=custom --compress=9 --file $dumpPath
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }

$catalogPath = Join-Path $backupRoot 'catalog.txt'
pg_restore --list $dumpPath | Set-Content -LiteralPath $catalogPath
if ($LASTEXITCODE -ne 0) { throw 'pg_restore catalog verification failed' }

$required = @(
  '__drizzle_migrations', 'affiliate_orders', 'cashback_items',
  'funding_batches', 'withdrawal_requests',
  'withdrawal_allocation_payouts', 'business_setting_versions',
  'business_expenses'
)
foreach ($name in $required) {
  if (-not (Select-String -LiteralPath $catalogPath -SimpleMatch $name -Quiet)) {
    throw "Required backup object missing: $name"
  }
}

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $dumpPath).Hash
if ((Get-Item -LiteralPath $dumpPath).Length -le 0) { throw 'Backup is empty' }
```

Encrypt with the approved tool and public recipient, upload only the encrypted artifact and a detached checksum/manifest, then remove plaintext:

```powershell
age -r $env:BACKUP_AGE_RECIPIENT -o "$dumpPath.age" $dumpPath
if ($LASTEXITCODE -ne 0) { throw 'Backup encryption failed' }

# Upload "$dumpPath.age" and the checksum through the approved private-storage client.
# Verify the uploaded object's size/checksum before deleting local plaintext.

Remove-Item -LiteralPath $dumpPath,$catalogPath -Force
```

The repository ignores common dump, encrypted-dump, backup, PEM, and private-key artifacts. This is defense in depth, not permission to create dumps inside the repository.

## Restore drill in an isolated environment

Preferred provider drill:

1. Create a temporary Neon branch or separate temporary project from the desired point in time.
2. Create a dedicated recovery connection string and expose it only as `RECOVERY_DATABASE_URL` for the command process.
3. Do not configure any Worker, webhook, cron, Telegram token, AliExpress credential, Access hostname, or public endpoint against it.
4. Run `npm run recovery:check`.
5. Compare its safe counts with the manifest recorded at backup time.
6. Delete the temporary branch/project after recording results.

Local container drill:

1. Start a matching PostgreSQL major version with `--network none`.
2. Create only the role skeleton required by the dump, with executor/data-owner/provider compatibility roles as `NOLOGIN`.
3. Restore the custom-format dump with `pg_restore --exit-on-error`.
4. Run the invariant SQL/recovery checker from a trusted host process.
5. Compare migration count and all critical aggregate counts.
6. Destroy the container and plaintext dump.

Never attach production Workers to a restored database. A database-only container cannot contact Telegram or AliExpress, and `--network none` provides an additional boundary.

## Drill evidence: 2026-10-02

- Source: TLS-authenticated production PostgreSQL 18 logical dump.
- Timestamp: `2026-10-02T21:11:52.132Z`.
- Target: local PostgreSQL 18 container, `--network none`.
- Workers attached: no.
- Outbound credentials configured: no.
- Restore duration: 17.2 seconds at the current tiny data volume.
- Migration count: 47.
- Restored counts: users 2, claims 1, affiliate orders 1, cashback items 1, payment methods 2; funding, withdrawals, allocations, payout evidence, reconciliation conflicts, notifications, and expenses all 0.
- Integrity checks: no orphan cashback, allocations, or payout evidence; no invalid expense state; executor remained `NOLOGIN`.
- Artifact verification: non-empty, catalog contained required objects, SHA-256 computed.
- Cleanup: restore container and temporary dump destroyed and independently checked absent.

The checksum proves the drill artifact was stable during the drill; it is not retained here because the artifact was intentionally destroyed.

## Retained offsite artifact drill evidence: 2026-10-03

- Source: retained private GitHub Actions artifact `database-backup-daily-20261003T084928Z` (artifact ID `11270116694`) from successful workflow run `37110975541`; no replacement dump was generated.
- Backup timestamp: `2026-10-03T08:49:28Z`.
- Pre-decryption verification: artifact identity and workflow filename contract matched; both encrypted files had age v1 headers; both SHA-256 entries passed; no plaintext dump or manifest was stored in the artifact.
- Private identity handling: the operator-controlled age identity remained outside Git and was used only as a local read-only decryption input. Its contents were not printed, copied, uploaded, or stored in GitHub.
- Target: PostgreSQL 18.6 disposable Docker container on an internal Docker network, with no published ports, Worker attachment, provider credentials, webhook, or production cron.
- Restore: clean retry started `2026-10-03T09:05:33.3305228Z`, finished `2026-10-03T09:05:35.4403255Z`, and took 2.106 seconds with no warnings. The isolated target required the Neon compatibility roles from archive metadata, including `neon_superuser`; executor and data-owner placeholders were `NOLOGIN`.
- Migration count: 47.
- Manifest comparison: exact. Restored counts were users 2, claims 1, affiliate orders 1, cashback items 1, payment methods 2, setting versions 2, expense categories 8; funding batches, withdrawals, allocations, payout evidence, reconciliation conflicts, notifications, and expenses were all 0.
- Settings: minimum withdrawal `5.000000` USD and customer share `3000` bps; current-version history was coherent.
- Integrity checker: passed in `isolated_restore` mode with all 22 critical relations present, zero financial-integrity violations, 49 `SECURITY DEFINER` routines, and zero routine/privilege deviations.
- Cleanup: the temporary database container, internal network, decrypted dump, decrypted manifest, downloaded artifact copy, tools, and working directory were destroyed and checked absent. The retained GitHub artifact and operator identity were preserved.
- Production after-check: unauthenticated Admin returned 302, bot `/health` returned 200/`ok`, production remained at 47 migrations with unchanged business counts/settings, and the three deployed cron expressions were unchanged.

## Cloudflare recovery inventory evidence: 2026-10-03

- Scope: current Admin and bot Worker deployments, workers.dev routing, compatibility configuration, bindings, non-secret variables, secret names only, Static Assets, observability, live cron triggers and purposes, Access application/destination/audience, ordered policies and rule structure, IdP dependency, Finance mapping mechanism, and rebuild order.
- Collection: Worker and cron configuration came from the authenticated Cloudflare control plane; Access configuration was verified from the owning Zero Trust Dashboard because the available Worker-account OAuth context could not enumerate that separate Access control plane.
- Local encrypted copy: `D:\PROJECT\aliexpress-recovery\cloudflare-recovery-inventory.json.age`, 31,169 bytes.
- Ciphertext SHA-256: `d13720600e4d6a0e42e251f2e9c49a2b256ed55d0b8a356accfe8dd9e82b82c8`.
- Encryption: age v1 using the same approved public recipient as database backups. The private recovery identity remained separate and was not read for inventory creation.
- External copy: retained in a private operator recovery location; downloaded/remote size and SHA-256 were independently matched.
- Plaintext: the temporary inventory and Access evidence were deleted after encryption verification. No secret values, tokens, cookies, JWTs, private keys, or Finance subject identifiers are stored in Git.
- Production after-check: Admin remained Access-protected with HTTP 302 unauthenticated, bot `/health` returned 200/`ok`, both Worker versions remained unchanged, all three scheduled job types were healthy, migrations remained 47, and business counts/settings/expenses were unchanged.

## Recovery integrity checker

Production, explicitly:

```powershell
npm.cmd run recovery:check -- --production
```

Isolated Neon recovery branch:

```powershell
$env:RECOVERY_DATABASE_URL = '<set securely for this process>'
npm.cmd run recovery:check
Remove-Item Env:RECOVERY_DATABASE_URL
```

The checker is read-only and reports only metadata, aggregate counts, invariant counts, role attributes, direct privilege booleans, and safe routine names. It rejects mutation SQL and never prints connection strings or row contents.

## Restore-to-service order

1. Declare the incident and freeze scheduled/outbound activity.
2. Preserve timestamps, deployment IDs, migration journal state, and safe logs.
3. Restore into an isolated target; never overwrite production first.
4. Verify PostgreSQL major version and migration count.
5. Run the recovery integrity checker and compare the backup manifest.
6. Recreate and verify database roles, owners, grants, and `SECURITY DEFINER` posture.
7. Configure fresh Worker secrets without copying values into files or commands.
8. Verify Cloudflare Access before making Admin reachable.
9. Keep cron triggers disabled.
10. Verify read-only Admin pages and bot `/health`.
11. Enable provider credentials and webhook routing only after database checks pass.
12. Re-enable cron triggers one schedule at a time and monitor the first run of each job.
13. Monitor reconciliation, notifications, funding backlog, withdrawals, Operations, and Analytics.

## Deletion and compromise

- If the Neon project exists and the requested timestamp is inside its verified history window, prefer an isolated point-in-time branch and validate before cutover.
- If the project is deleted or its history window is insufficient, create a new project and restore the latest independently stored logical backup.
- If backup credentials or the encryption private key may be compromised, revoke storage credentials, rotate the encryption key for future backups, preserve audit logs, and assess whether retained artifacts require re-encryption or deletion.
- Never delete the last known-good backup until a replacement has passed a restore drill.

Provider references:

- Neon project metadata/history retention: <https://api-docs.neon.tech/reference/getproject>
- Neon point-in-time restore overview: <https://neon.com/docs/introduction/branch-restore>
- PostgreSQL `pg_dump`: <https://www.postgresql.org/docs/current/app-pgdump.html>
- PostgreSQL `pg_restore`: <https://www.postgresql.org/docs/current/app-pgrestore.html>
