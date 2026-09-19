# Phase 3C.10 allocation payout readiness

## Current boundary

The application does not send USDT or perform mobile top-ups. Payment is made outside the application. A future **Mark allocation paid** action must mean only: a finance operator confirms that value was already delivered externally and records evidence. Phase 3C.10 adds no such action.

Split withdrawals retain the full parent reservation. Cashback items are mapped to the parent withdrawal and are never assigned to individual payout allocations.

## Read-only consistency contract

The admin read model reports a split withdrawal as consistent only when:

- it has one to five allocations;
- every allocation belongs to the parent, has a positive finite exact USD amount, valid method snapshots, a known state, and a structurally valid typed destination snapshot;
- the exact allocation sum equals the parent requested USD amount;
- the mapped cashback snapshot and current mapped cashback total equal the parent amount;
- while the parent is requested or processing, every mapped item remains reserved and the exact reserved USD total equals the parent amount; and
- no legacy parent-level `withdrawal_payouts` row exists for the split withdrawal.

This presentation result is informational. Every future mutation must repeat its checks under database locks.

## Destination types and masking

The current customer-supported destination types are:

| Type | Required future finance view | Normal admin mask |
|---|---|---|
| `usdt_wallet` | Full wallet address and immutable network snapshot | First 3 characters, eight bullets, last 3 characters; network remains visible |
| `mobile_topup` | Full phone number and immutable operator snapshot | First 2 characters, six bullets, last 2 characters; operator remains visible |

`account_identifier` is reserved for a future validated method. Historical snapshots can render generically, but the customer flow continues to fail closed until a validator exists.

### Future destination reveal

A destination reveal should be a dedicated audited POST endpoint, not a general detail field. It should require a `withdrawal_destination_reveal` finance capability, a validated recent Cloudflare Access authentication (recommended maximum age: five minutes, backed by a step-up/short-session Access policy), same-origin and CSRF checks, JSON input, a bounded reason, and a fresh server-side authorization decision.

The response must use `Cache-Control: no-store`, return the destination only in the response body, and never put it in a URL, analytics event, structured log, persistent browser storage, or general audit JSON. The frontend should keep it only in short-lived component memory and clear it when the dialog closes. Audit stores that the actor viewed allocation X, never the destination value.

## Future payout evidence

The immutable allocation USD amount remains the customer accounting amount. Actual delivered value is recorded separately.

Common evidence fields should be typed columns:

- allocation ID (unique);
- allocated USD snapshot;
- actual payout currency and exact actual payout amount;
- optional exact exchange rate and rate source/quoted timestamp;
- evidence kind;
- optional external reference;
- verified actor type/reference;
- paid timestamp and request/idempotency references.

Method rules then apply:

- USDT: network comes from the allocation snapshot; transaction hash/reference is required; actual token amount and currency are required.
- Mobile top-up: operator comes from the allocation snapshot; actual delivered DZD amount is required; a provider reference is optional only when that channel genuinely supplies none.

Arbitrary evidence JSON should not be the authorization or accounting boundary. If limited metadata is later needed, validate it against the payment method's server-side evidence schema and whitelist it in read DTOs.

## Exchange-rate and rounding recommendation

For DZD delivery, define the rate as **DZD per 1 USD**. Store it as a positive finite exact numeric with at most 12 decimal places. Record its source and quote timestamp and require finance confirmation.

Calculate expected DZD in PostgreSQL numeric arithmetic:

`round(allocation_usd * usd_to_dzd_rate, 2)`

For positive amounts this is half-up at two DZD decimal places. Start with zero tolerance: the actual delivered DZD must equal the calculated amount. If a provider requires denomination increments, introduce an explicit method-specific denomination policy and test it before payment confirmation; do not use an undocumented tolerance. Never overwrite `amount_usd`.

## Allocation and parent lifecycle

Current allocation states are `pending`, `processing`, `paid`, `failed`, and `cancelled`.

- `pending -> processing` is already performed atomically when parent processing starts.
- Future `processing -> paid` is terminal and requires external-payment evidence.
- Future `processing -> failed` means the operator attests that no value was delivered. An uncertain external outcome must stay processing until reconciled.
- Paid is irreversible through ordinary admin actions.
- Failed must not release parent cashback automatically.

The current parent status set has no partial-completion state. Until a deliberately reviewed parent-state migration exists, a split parent remains `processing` whenever payout legs are mixed or any leg needs reconciliation. A paid + failed combination is shown as an attention state derived from allocations, not as globally failed or paid.

## Failed-leg recovery

Safest progression:

1. Reconcile uncertain external outcomes while the leg stays processing.
2. If failure is certain, mark only that leg failed without releasing cashback.
3. Prefer a separately guarded retry of the same allocation where destination and method remain valid.
4. A replacement method requires an explicit supersession model so the failed leg remains historical and exact parent totals cannot be duplicated.
5. Releasing only the unpaid value requires a new exact customer-credit/entitlement ledger. Do not select cashback items whose amounts happen to resemble the failed leg: allocations have no item-level ownership.

The system must never release the full parent reservation after any allocation has been paid.

## Future Mark allocation paid procedure

Use a dedicated `admin_actions_api.mark_withdrawal_allocation_paid(...)` SECURITY DEFINER function owned by `admin_action_executor`. Require finance capability, recent authentication, explicit irreversible confirmation, exact amount/currency/evidence validation, idempotency, sanitized audit, the standard withdrawal advisory lock, parent and allocation `FOR UPDATE` locks, and deterministic cashback mapping locks.

The function must require allocation `processing`, parent `processing`, valid parent/allocation consistency, no allocation payout record, and a recently verified destination where policy requires it. It inserts exactly one allocation payout-evidence row, changes only that allocation to paid, and updates the parent to paid only when every allocation is paid and payout evidence exactly covers the parent total. Cashback items become paid only with that final parent transition. No external transfer is performed.

## Future Mark allocation failed procedure

Use a separate `admin_actions_api.mark_withdrawal_allocation_failed(...)` function with the same locking/idempotency/audit boundary. Require finance capability, a reason, and an explicit no-value-delivered attestation. It must require allocation and parent processing state and no completed payout evidence. It changes only that allocation to failed and leaves the parent processing and cashback reserved. Uncertain outcomes are rejected.

## Payout schema migration plan (not applied in Phase 3C.10)

The existing `withdrawal_payouts` table is parent-scoped, has `UNIQUE(withdrawal_request_id)`, and requires `processed_by_admin_telegram_user_id`. It cannot represent several split allocation payments or a web actor without fabricating a Telegram ID.

Add a new allocation-scoped table rather than weakening the legacy uniqueness rule:

`withdrawal_allocation_payouts`

- `allocation_id` foreign key and unique constraint (one completed payout per allocation);
- parent withdrawal ID for indexed investigation, constrained/validated against the allocation parent by the action procedure;
- immutable allocated USD snapshot;
- actual payout currency, exact amount, optional exact exchange rate, rate source and quote timestamp;
- evidence kind and optional external reference;
- `actor_type` (`telegram_admin` or `cloudflare_access`), `actor_reference`, optional safe actor email;
- optional legacy Telegram actor ID only for Telegram-originated records;
- request ID, idempotency reference, created/paid timestamps.

Do not migrate or guess old records. Keep `withdrawal_payouts` as the legacy parent payout table. New split procedures use only the allocation table; legacy Telegram behavior remains compatible until it is deliberately retired.

The actor constraint should require one truthful generalized actor identity and must never fabricate `processed_by_admin_telegram_user_id`. Cloudflare Access subject is the canonical web actor reference.

## Locking and duplicate-payment protection

Future allocation actions must use the existing withdrawal advisory-lock key, then lock the parent withdrawal, all allocations in ID order, mapped cashback items in ID order, and the target payout-evidence row/key. Database uniqueness on allocation ID is the final duplicate-payment guard. Idempotency handles replay but cannot replace the state guard or unique constraint.

## No changes in this phase

Phase 3C.10 does not add migrations, grants, payout functions, reveal endpoints, allocation paid/failed routes, external payment calls, or changes to production financial records.
