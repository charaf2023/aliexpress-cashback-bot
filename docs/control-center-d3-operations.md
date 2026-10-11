# Cashly Control Center D3 operations

This runbook describes observation and recovery. System Health is advisory: it never changes customer, provider, support, or financial state.

## Evidence and status rules

| Component | Evidence | Operational | Degraded | Incident | Disabled | Unknown |
| --- | --- | --- | --- | --- | --- | --- |
| Website / Main Worker | Cloudflare invocation metrics, Workers Logs and Issues | Define in Cloudflare from normal 5xx baseline | elevated 5xx for 5 minutes | sustained/high 5xx or failed invocations | n/a | Admin cannot query the Cloudflare aggregate without an API credential, so the in-app card stays Unknown when the Main service is merely reachable |
| Database | bounded System Health database read | current read succeeds | intermittent `database_unavailable` events | read unavailable or repeated timeouts | n/a | no current read evidence |
| System Controls | Main service binding and FeatureControlCoordinator source | authoritative snapshot | last-known-good snapshot | fail policy/no usable snapshot or malformed emergency config | intentional controls appear on their affected features | Main diagnostic unavailable |
| AliExpress | real scheduled history and provider events; never a probe | expected jobs have recent successes | one failure, retry exhaustion/cooldown burst, or aging success | 3 failures/hour or success older than the job window | hard provider override | no real recent operation |
| Payment discovery | `*/10` history | success <=15m | success age 11.25–15m, isolated failure, or lease contention with recent success | stale >15m or repeated failures | `skipped_disabled` or hard provider override | never recorded |
| Lifecycle sync | `7 * * * *` history | success <=2h | success age 1.5–2h, isolated failure, or lease contention with recent success | stale >2h or repeated failures | `skipped_disabled` or hard provider override | never recorded |
| Invalid reconciliation | `23 3 * * *` history | success <=26h | success age 19.5–26h, isolated failure, or lease contention with recent success | stale >26h or repeated failures | `skipped_disabled` or hard provider override | never recorded |
| Telegram | outbound/webhook structured events and delivery queues | evidence must be reviewed in logs | support delivery ambiguity/failures | sustained Bot API/webhook processing failures | n/a | no active provider probe or recent evidence |
| Support delivery | support outbox aggregate | no failed/manual-review/stale work | failed or oldest unresolved >1h | any `manual_review` ambiguity | n/a | outbox unreadable |
| Authentication | `auth_provider_failure` plus Cloudflare logs | no recent provider failures in the chosen window | repeated provider failures | sustained callback/start configuration failure | runtime auth controls are displayed separately | no durable aggregate; in-app status is Unknown |
| Withdrawals | existing request/allocation states | no aging or unresolved failed work | requested/processing >24h or a failed effective allocation | processing >168h | hard withdrawal override | n/a |

`SKIPPED_DISABLED` is deliberate and healthy control behavior, not a job failure. `LEASE_BUSY` means another synchronization owns the shared lease; it degrades only when success evidence is also stale.

## Structured event taxonomy

Filter Workers Logs by the `event` field. Supported alert-ready events include:

- `worker_error`
- `database_unavailable`
- `provider_rate_limited`
- `provider_retry_exhausted`
- `provider_queue_overload`
- `scheduled_job_failed`
- `scheduled_job_skipped_by_breaker`
- `auth_provider_failure`
- `support_delivery_failed`
- `feature_control_store_error`
- `feature_control_changed`
- `feature_control_auto_reenabled`
- `rate_limit_denied`
- `emergency_override_configuration_error`

Operational log fields are limited to coarse component, operation, provider, outcome, feature, route, and failure category values. Customer/Admin identifiers, email, IP, order IDs, URLs, payout destinations, ticket/message bodies, reasons, cookies, and tokens do not belong in these events. Durable Admin audit remains the authority for operator attribution and reasons.

## Initial alert recommendations

These are initial rules and require tuning against production baseline. Prefer a five-minute window and require more than one isolated event.

| Signal | Initial rule | Severity |
| --- | --- | --- |
| Worker failures | HTTP 5xx >=10 and >=2% of requests for 5m, or failed invocations >=3 | incident |
| Database | `database_unavailable` >=3 in 5m, immediate incident for permission/config category | incident |
| Provider retry exhaustion | >=3 in 15m | degraded; incident at >=10 |
| Provider rate limit/cooldown | >=5 in 10m | degraded; tune to normal traffic |
| Provider queue overload | any 2 in 5m | incident |
| Scheduled sync | any failed run; incident after 3 failures/hour or stale success window | degraded/incident |
| Auth provider | >=5 `auth_provider_failure` events in 10m per provider | degraded |
| Support delivery | any manual review, >=3 terminal failures, or oldest unresolved >1h | incident/degraded |
| Control plane | >=3 `feature_control_store_error` in 5m; any sustained fail-policy source | incident |
| Rate limiting | `rate_limit_denied` >=25 events/5m or >=3x seven-day same-window baseline | investigate/tune |

The rate-limit event is coalesced by route/category per isolate for cost and cardinality safety; it is a spike indicator, not exact request accounting. Use Cloudflare response-status metrics for total 429 volume and structured events for route/category distribution. Do not change any of the 24 limiter thresholds based on a single observation.

## Hard emergency overrides

These non-secret Worker variables default to exact `false`:

- `EMERGENCY_DISABLE_CUSTOMER_MUTATIONS`
- `EMERGENCY_DISABLE_SHOP`
- `EMERGENCY_DISABLE_ORDER_CLAIMS`
- `EMERGENCY_DISABLE_WITHDRAWALS`
- `EMERGENCY_DISABLE_PROVIDER_SYNC`

Only the exact lowercase strings `true` and `false` are valid. Missing means off. Any other configured value (including whitespace, `0`, or mixed case) is invalid and fail-safe disables that scope while emitting `emergency_override_configuration_error`.

Emergency evaluation occurs before FeatureControlCoordinator/Neon access. Effective disable is emergency OR runtime disable; no environment variable can force-enable a runtime-disabled feature. The Admin UI is read-only for these variables and directs operators to Worker configuration/deployment. Changing an override requires the normal reviewed deployment/configuration procedure.

## Incident recovery

### AliExpress outage

1. Inspect scheduled history and provider rate-limit/retry/queue events; do not probe AliExpress.
2. Use normal System Controls to disable Shop, Add Order, re-check, manual sync, or individual scheduled jobs as appropriate.
3. If PostgreSQL/control coordination is unavailable, set the hard provider override through the reviewed Worker configuration procedure.
4. Existing order/history reads remain available. Do not rewrite provider rows.
5. Clear overrides and restore controls only after real operations demonstrate recovery.

### Neon outage

1. Inspect Neon monitoring and `database_unavailable` categories without exposing connection details.
2. Emergency-disable risky customer mutations through Worker configuration if needed.
3. Do not perform blind database updates or attempt normal control changes while authority is unavailable.
4. Restore database connectivity and verify migrations/grants/read models before clearing emergency overrides.

### Telegram outage

1. Keep Website and canonical support storage available.
2. Inspect outbound failures, retry exhaustion, manual-review records, and webhook processing failures.
3. Let retryable outbox work retry; never blindly resend ambiguous deliveries.
4. Invalid webhook-secret requests are expected security rejections, not outages.

### Suspicious withdrawal incident

1. Disable new withdrawals with the runtime control, or use the hard withdrawal override if the control plane is unavailable.
2. Existing history, reservations, and payout processing remain unchanged.
3. Investigate audit, allocation, and replacement state before restoring submissions.

### Feature-control store incident

1. Confirm coordinator source (`last_known_good` versus fail policy) and Neon reachability.
2. Use hard emergency overrides only for scopes that must be stopped.
3. Repair database/coordinator access, verify all 19 runtime controls, then clear emergency flags through deployment.

### Owner account compromise

1. Revoke the identity in Cloudflare Access first.
2. From another active Owner, disable the Cashly Admin principal.
3. Rotate relevant credentials/tokens according to ownership, review durable Admin audit, and preserve the last-active-Owner invariant.
4. Never place Access subjects, JWTs, cookies, or secrets into incident notes or Worker logs.

## Platform dashboards

Workers Logs and Query Builder are the primary event exploration tools. Workers metrics provide requests, errors, statuses, CPU, and invocation status; HTTP 5xx and Worker invocation failures are different signals. Workers Issues can group uncaught exceptions, failed invocations, 5xx responses, and error logs when enabled for the account/Worker. Neon monitoring supplies database compute/connection/storage signals; correlate it with Cashly's safe database events. Cashly does not embed Cloudflare or Neon API credentials and does not copy high-volume logs into PostgreSQL.
