# Production operations checks

The Admin Operations page is advisory and read-only. A red/yellow status does not authorize changing money or account state. Follow the linked domain page and its existing guarded procedures.

## Scheduled work

The bot Worker currently runs Payment discovery every 10 minutes, lifecycle sync hourly, and Invalid reconciliation daily at 03:23 UTC. The Operations page records last success, latest run, duration, safe result counts, and a bounded failure category. Detailed request/runtime errors belong in Cloudflare Workers Logs. Never copy credentials or raw provider responses into incident notes.

Operational warning defaults are: discovery success older than 15 minutes; lifecycle older than 2 hours; Invalid reconciliation older than 26 hours; three failed scheduled runs in one hour; three same-type scheduled run overlaps in 24 hours; scheduled run duration above 8 minutes / 45 minutes / 18 hours respectively; notification backlog above 25 or oldest unresolved notification above one hour; funding draft older than the existing 7-day advisory; funding waiting older than 30 days; processing withdrawal older than 24 hours (critical after 7 days); and open financial conflict older than the existing 72-hour review threshold. These are investigation thresholds only and never trigger automated actions.

## Provider and Worker diagnostics

In Cloudflare Dashboard, open Workers & Pages, select `aliexpress-cashback-bot` or `aliexpress-cashback-admin`, then Observability / Workers Logs. Review scheduled invocation failures, exceptions, HTTP request volume, CPU-limit errors, and deployment version. Keep `/health` as a cheap process check; it does not prove database availability. Admin's protected Operations endpoint checks database availability through its bounded read query.

Provider failures are represented in run history only by allowlisted categories such as `order_sync_failed`, `claim_resolution_failed`, `claim_reconciliation_failed`, `cashback_reconciliation_failed`, or `runtime_failure`; use Cloudflare logs for correlation by run/event without retaining raw provider payloads.

## Neon usage review

In the Neon Console, inspect the production project's Monitoring/Usage view for daily CU-hours, compute active/suspended periods, autoscaling min/max CU, and scale-to-zero behavior. Compare a full week before changing polling or compute settings. Do not add billing credentials or copy connection strings into this application.

## Incident response

1. Record the Operations snapshot time and safe job/request ID where available.
2. Check the relevant domain queue and Cloudflare runtime logs.
3. Check Neon availability/compute state if database reads fail.
4. Escalate financial discrepancies to Finance; do not use monitoring to retry payouts, confirm funding, finalize withdrawals, or resolve conflicts.
5. Preserve financial audit history separately from operational run history.
