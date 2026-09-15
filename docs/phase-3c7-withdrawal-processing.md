# Phase 3C.7: guarded withdrawal processing

Only `requested -> processing` is exposed. This records the beginning of manual
payout handling; it does not send money, release or pay cashback, create a payout,
or enqueue/send a Telegram processing notification. No bot changes are required.

## Database boundary

`admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)`
is owned by the isolated NOLOGIN executor, uses a fixed search path, and is
executable only by `admin_actions` (not PUBLIC or `admin_readonly`). The login role
retains no direct application-table DML. The executor receives SELECT on the five
withdrawal/claim/item tables, UPDATE only on request status/timestamps, and
UPDATE(updated_at) on cashback items solely because PostgreSQL requires a column
UPDATE grant for row locking. The procedure does not change cashback timestamps.

Locks: withdrawal-specific advisory transaction lock using `withdrawal.decision`,
then request FOR UPDATE, then mapped cashback item locks ordered by item ID.
Future web withdrawal decisions must reuse this convention. The request lock
also blocks FK-backed concurrent payout insertion; any existing payout rejects
processing. There is no payout mutation privilege.

Guards: requested state, positive finite requested USD amount, nonempty mappings,
correct customer ownership, no other active withdrawal mapping, all items reserved,
finite nonnegative USD amounts, exact per-item snapshot equality, exact mapping
sum equality, no payout, supported method and required destination data. Zero-value
items remain valid, matching customer reservation behavior.

Idempotency is actor/action/target/key scoped. Target locking and state guards
prevent different keys or actors from repeating the business transition. Completed
replays return the current authoritative state without another successful audit.
Rejected requests retain 404/409 replay semantics. Audit and idempotency commit with
the request transition; any database/audit failure rolls everything back.

## Web boundary

Access JWT verification, `withdrawal_process` capability (operations or finance),
same Origin, JSON, CSRF and strict two-field body validation are required. The body
contains only a strong idempotency key and a 3-500 character plain-text reason.
No amount/destination/status/actor overrides are accepted.

The detail read service uses DATABASE_URL only. It returns masked destination,
exact mapped snapshot totals and current item states, consistency warnings, payout
existence and safe processing audit history via a SELECT-only view. No base audit
or idempotency access is granted to the read role.

The confirmation shows exact USD, masked destination and item count, states that
no money is sent, and requires a reason. The original key/reason is retained after
an ambiguous failure. Success and conflict reload detail and audit from the server.

## Migration/recovery

0015 adds the procedure, minimal executor grants and a safe audit view. It does
not update/backfill business rows. Recovery is forward-only: disable/revoke function
EXECUTE if needed; preserve committed audit/history. Do not revert real processing
requests automatically. Local integration tests apply all migrations to a temporary,
loopback-only PostgreSQL cluster; they never read an environment DATABASE_URL.

Production testing must not create a synthetic withdrawal or execute a transition
for demonstration. Future rejection/failure/payment actions remain unavailable.
