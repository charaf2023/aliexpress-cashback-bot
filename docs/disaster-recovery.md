# Disaster recovery and incident runbook

Last verified: 2026-10-03T10:23:09.987Z. This runbook is intentionally conservative: preserve financial correctness and evidence even when that means a longer outage.

## Critical-system inventory

| Component | Source of truth | Recovery mechanism | Git coverage | Provider-only / secret material |
| --- | --- | --- | --- | --- |
| Git repository | `origin/main` | Clone/fetch and verify signed organizational access | Application, migrations, non-secret configuration, runbooks | Git hosting access and branch protections |
| Bot Worker | `src/`, root `wrangler.jsonc` | Deploy known-good commit or Cloudflare version rollback | Code, variables, three cron expressions | Secret values, active deployment, workers.dev/custom-domain state |
| Admin Worker | `admin/`, `admin/wrangler.jsonc` | Deploy known-good commit or independent version rollback | Code, Static Assets config, variables | Secret values, active deployment, Access application/policy |
| Cloudflare Access | Cloudflare Zero Trust control plane | Recreate application and allow policy, then verify 302/identity/capability | Expected behavior and secret names only | Application, audience, team domain, policy membership |
| Neon PostgreSQL | Production Neon project | PITR/branch within verified window or independent logical restore | 49 applied migrations today; encrypted backups accept the supported floor of 49+ | Data, configured history window, compute/project settings, credentials |
| AliExpress integration | Worker code plus provider account | Rotate/re-enter key and secret, validate read behavior | Endpoint behavior and non-secret settings | Key/secret values and provider account state |
| Telegram integration | Worker code plus Telegram/BotFather | Rotate token/webhook secret, restore webhook, test health | Handler, retry/outbox behavior | Token, webhook secret, webhook registration |
| Admin capability mapping | Verified Access groups and subject-mapping secret names | Restore Access then re-enter exact secret mapping interactively | Resolver and conflict/fail-closed behavior | Mapping values |
| Payment methods | PostgreSQL | Database restore and count/state verification | Schema and guarded procedures | Current configured rows |
| Business settings | PostgreSQL version history | Database restore and version-coherence check | Schema and guarded procedures | Current/historical values |
| Monitoring/job health | `operations_api.scheduled_job_runs`, Cloudflare logs | Database restore for durable history; fresh runs/logging after recovery | Read model and thresholds | Cloudflare log retention |
| Analytics/expenses | PostgreSQL plus Admin code | Database restore; expense history/invariants | Query definitions and schema | Business records |

Secret values are never a Git recovery source. Maintain them in an operator secret manager with access recovery and MFA.

## Recovery objectives

| Area | Launch target | Current assured position |
| --- | --- | --- |
| Database | Recover to an available point within Neon's configured history window, ≤24 hours through independent backup; RTO ≤2 hours | Production `history_retention_seconds=21600` (6 hours), automated encrypted backup, and retained-artifact restore are verified |
| Application deployment | RPO 0 for committed code; RTO ≤15 minutes per Worker | Git and independent Cloudflare versions verified |
| Admin Access/config | RPO ≤24 hours for configuration inventory; RTO ≤60 minutes | Complete age-encrypted control-plane inventory retained locally and in a private external recovery location |
| External credentials | No data RPO; RTO ≤2 hours to rotate/reconfigure | Names documented; values depend on secret-manager/provider access |

RTO measurements from the small local drill do not guarantee production recovery time. DNS, provider support, credential recovery, and data growth can dominate.

## Incident severity

- **SEV-1:** suspected financial corruption, credential compromise, exposed Admin, unauthorized privilege, lost database, or incorrect balances/payout state. Freeze dangerous activity immediately.
- **SEV-2:** major production path unavailable without evidence of corruption, such as Neon outage, bot outage, Access lockout, or all scheduled jobs failing.
- **SEV-3:** degraded noncritical behavior such as Analytics unavailable, delayed notifications with intact outbox state, or one advisory dashboard failure.

## Standard incident flow

1. **Detect:** record UTC time, symptoms, affected endpoint/job, deployment IDs, migration count, and safe request/run IDs.
2. **Contain:** disable scheduled triggers or affected routing; do not modify financial rows to make an error disappear.
3. **Preserve evidence:** retain provider event history, safe logs, current deployment IDs, migration journal state, and a pre-change backup when safe.
4. **Decide:** forward-fix when state is intact and the defect is well understood; restore when integrity is uncertain or destructive data change occurred within a usable recovery window.
5. **Recover:** use the backup-and-restore startup order; restore Admin and bot independently.
6. **Verify:** run migration/count/integrity/privilege checks and validate Access before enabling mutations or jobs.
7. **Reopen:** enable outbound integrations and schedules gradually, observing the first runs.
8. **Document:** record cause, evidence, recovery point, data-loss interval, actions, and follow-ups without secrets or PII.

## Emergency freeze

Preferred order:

1. In Cloudflare Dashboard, record the three cron expressions and remove the bot Worker cron triggers. Commenting out `triggers` does **not** disable existing schedules. A Wrangler-managed emergency configuration must use `"crons": []` and be explicitly deployed.
2. If webhook/customer traffic is unsafe, disable or detach only the bot Worker route/subdomain after recording its state. Do not delete the Worker or its versions.
3. Keep Cloudflare Access protecting Admin. If Admin mutations themselves are unsafe, disable Admin routing or tighten the Access policy; never make Admin public and never bypass capability checks.
4. Rotate/revoke a compromised provider credential at its provider, then update the corresponding Worker secret interactively.
5. Preserve database and Worker logs. Do not reset, delete, or hand-edit financial state machines.

There is no application kill-switch. This is deliberate: undocumented flags around financial state machines are more dangerous than an explicit Cloudflare routing/trigger freeze.

## Scheduled jobs and recovery

The bot Worker has a deployed `scheduled` handler and the checked-in schedules are:

| UTC schedule | Job | Purpose |
| --- | --- | --- |
| `*/10 * * * *` | `payment_discovery` | Discover orders and resolve awaiting claims/cashback |
| `7 * * * *` | `lifecycle` | Reconcile tracked order lifecycle and cashback state |
| `23 3 * * *` | `invalid` | Daily invalid-order reconciliation |

Deploying with Wrangler replaces existing cron triggers with the configured list. Verify the live list in **Workers & Pages → aliexpress-cashback-bot → Triggers** and compare it byte-for-byte before launch and after recovery. Operations history confirms all three job types execute, but the Cloudflare control-plane list remains authoritative.

Re-enable schedules only after read-only database checks and provider credentials pass. Enable the expected list, monitor the first payment-discovery run, then lifecycle, then daily reconciliation. Notification delivery is attempted after scheduled jobs, so also inspect the outbox and notification failure state.

## Worker rollback

Admin and bot are independent. From the repository root:

```powershell
npx.cmd wrangler deployments status --config admin/wrangler.jsonc
npx.cmd wrangler versions list --config admin/wrangler.jsonc
npx.cmd wrangler rollback <KNOWN_GOOD_ADMIN_VERSION> --message "incident rollback"

npx.cmd wrangler deployments status --config wrangler.jsonc
npx.cmd wrangler versions list --config wrangler.jsonc
npx.cmd wrangler rollback <KNOWN_GOOD_BOT_VERSION> --message "incident rollback"
```

A rollback creates a new deployment pointing at an existing version; it does not roll back the database or local Git. After rollback, verify routes/subdomains, Admin 302 Access behavior, authenticated `/api/admin/me`, `/api/admin/operations`, bot `/health`, and database compatibility.

Known-good baseline at this audit:

- Admin: `eff8ef3d-df85-4c35-a656-3c2bd90f1418`.
- Bot: `1af012ad-3d8c-47cb-a01f-1da22504ffba`.
- Source: `df8b9b37c75492d725b75b3a2d0a2a9bdbf727d1` before Phase 3I changes.

## Migration failure

1. Stop application deployments and scheduled jobs if compatibility or financial integrity is uncertain.
2. Record the exact migration command output and query `drizzle.__drizzle_migrations`; inspect actual objects/constraints before deciding what applied.
3. Determine whether the migration file used a transaction and whether PostgreSQL committed any statements. Statement-breakpoint migrations may not be one atomic transaction.
4. Never mark a journal entry applied merely to silence the migrator, and never delete/edit journal rows blindly.
5. Prefer a forward fix when applied changes are understood, additive, and data remains valid.
6. Prefer restoring the pre-migration recovery point when a partial/destructive change cannot be proven safe.
7. Validate in an isolated restore before production cutover.

Do not invent down-migrations during an incident. Database restore and application rollback are a coordinated decision: an old Worker must not run against a database it cannot understand, and a new Worker must not run against an old schema.

## Deployment compatibility policy

1. Take and verify a pre-migration recovery point.
2. Apply additive, backward-compatible migrations.
3. Verify migration count, objects, grants, and read paths.
4. Deploy Admin or bot independently as required.
5. Smoke-test read paths before enabling new mutations/jobs.
6. Remove old compatibility paths only in a later phase after rollback windows expire.

## Cloudflare configuration inventory

Bot Worker `aliexpress-cashback-bot`:

- Main: `src/index.ts`; handlers: HTTP fetch and scheduled.
- Compatibility: `2026-08-11`, `nodejs_compat`.
- Observability: enabled, sampling rate 1.
- Non-secret variables: AliExpress tracking/country and order/claim lookback values in root `wrangler.jsonc`.
- Secret names: `DATABASE_URL`, `BOT_REPLACEMENT_DATABASE_URL`, `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ADMIN_USER_IDS`.

Admin Worker `aliexpress-cashback-admin`:

- Main: `admin/worker.ts`; Vite build plus Workers Static Assets from `admin/dist`; SPA fallback enabled.
- Compatibility: `2026-08-11`, `nodejs_compat`.
- Observability: enabled, sampling rate 1.
- Non-secret variables: tracking/country and reconciliation threshold in `admin/wrangler.jsonc`.
- Required secret names: `DATABASE_URL`, `ADMIN_ACTIONS_DATABASE_URL`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `ADMIN_FINANCE_SUBJECTS`, `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`.
- Optional future role-mapping secret names: `ADMIN_OPERATIONS_SUBJECTS`, `ADMIN_SUPPORT_SUBJECTS`, `ADMIN_READONLY_SUBJECTS`.
- Access application/domain/policy, Worker route/subdomain state, live deployment versions, bindings, secret names, IdP dependency, and cron state are captured in the age-encrypted operator inventory outside Git. Verify its recorded SHA-256 before decrypting during recovery.

List names without values:

```powershell
npx.cmd wrangler secret list --config wrangler.jsonc
npx.cmd wrangler secret list --config admin/wrangler.jsonc
```

Re-enter values only with interactive `wrangler secret put`; never pass them as arguments or commit a bulk-secret file.

## Cloudflare Access recovery

1. Confirm an unauthenticated Admin request receives an Access redirect (normally 302), not application content.
2. Confirm the Access application hostname and audience match the `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` secrets.
3. Restore the allow policy in Zero Trust; do not create a bypass/service-auth rule for interactive Admin users.
4. Restore exact subject-to-capability mappings as encrypted Worker secrets. Generic account membership is not Finance.
5. Verify a known authorized identity resolves correctly and an unknown authenticated identity remains restricted/forbidden.
6. Verify Finance actions still require capability, recent authentication, Origin, CSRF, JSON, reason/confirmation, and idempotency.

## Provider failure playbooks

### Neon unavailable

- Impact: bot and DB-backed Admin operations fail; `/health` can still return process health only.
- Data risk: do not return fake mutation success. Scheduled job history recording may also fail.
- Retry: provider/read code uses bounded failures; cron invocations recur naturally. Avoid manual retry storms.
- Response: freeze risky activity, check Neon status/project/compute, preserve SQLSTATE categories, restore only if integrity/loss is established.

### Cloudflare deployment/runtime failure

- Impact: affected Worker unavailable; database data remains authoritative.
- Data risk: retries may replay requests, so existing idempotency keys remain mandatory.
- Response: inspect deployment version/logs, roll back only the affected Worker, verify DB compatibility and routing.

### Cloudflare Access failure

- Impact: authorized operators may be locked out, or a misconfiguration could expose Admin.
- Response: if exposure is possible, disable Admin routing first. Repair Access application/audience/policy; never deploy an application-level authentication bypass.

### AliExpress unavailable

- Impact: order discovery/lifecycle updates pause.
- Data risk: timeouts/errors must not invent settlement, invalidation, commission, or cashback state.
- Retry: scheduled polling is naturally replayable and uses order/sub-order identity plus reconciliation logic.
- Response: monitor failed runs, wait for provider recovery, then rerun normal schedules; inspect reconciliation conflicts.

### Telegram unavailable

- Impact: webhook replies and outbound notifications fail or delay.
- Data risk: financial database state remains authoritative; outbox status and retry/ack workflow preserve delivery evidence.
- Response: preserve failed notification records, restore token/API availability, use existing bounded retry/ack controls; do not mark messages sent manually.

## Replay and idempotency after recovery

- Scheduled order polling and lifecycle reconciliation upsert/reconcile by provider order identity and current state.
- Notification delivery uses a unique dedupe key and persisted attempt/status state.
- Admin actions use actor/action/target/idempotency records and guarded `SECURITY DEFINER` routines.
- Expense creation/void/correction, withdrawal actions, payout evidence, funding, settings, and reconciliation retain their existing idempotency and concurrency guards.
- Replay with the original key after an uncertain response; never create a new key merely because the client lost the response.

## Post-recovery monitoring

For at least one complete daily reconciliation cycle, monitor:

- database read/integrity checker;
- all three scheduled job types and duration/failure category;
- Operations database/job cards;
- reconciliation conflicts;
- notification backlog and terminal failures;
- funding waiting/draft backlog;
- withdrawal processing/failure/replacement state;
- Settings and payment-method versions;
- Analytics totals and cashback liability sanity;
- Cloudflare error rate and Neon compute/connection behavior.

## Business continuity order

1. Preserve database and financial integrity.
2. Prevent incorrect balances, funding, withdrawals, and payout evidence.
3. Preserve withdrawal and audit history.
4. Restore read-only Admin visibility.
5. Restore order ingestion/lifecycle jobs.
6. Restore Telegram notification delivery.
7. Restore Admin mutations after all controls pass.
8. Restore Analytics last.

Provider references:

- Cloudflare Cron Triggers: <https://developers.cloudflare.com/workers/configuration/cron-triggers/>
- Wrangler Worker versions and rollback: <https://developers.cloudflare.com/workers/wrangler/commands/workers/>
- Cloudflare Workers API: <https://developers.cloudflare.com/api/resources/workers/>
- Neon project recovery metadata: <https://api-docs.neon.tech/reference/getproject>
