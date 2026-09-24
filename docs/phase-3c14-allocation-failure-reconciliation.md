# Phase 3C.14 allocation failure and reconciliation readiness

## Safety boundary

This phase is read-only. It adds no allocation failure, retry, replacement, cashback-release, or parent-finalization action. It changes no database schema or privileges.

An allocation is **Failed** only when a finance operator can truthfully attest: **no value was delivered for this allocation**. A timeout, missing transaction reference, delayed confirmation, unavailable provider status, or any other uncertain outcome is not failure. An uncertain allocation remains `processing` until reconciled.

## Controlled confirmed-unpaid categories

Future failure recording may accept only these controlled categories:

- `provider_rejected`
- `invalid_destination`
- `customer_unreachable`
- `transfer_not_initiated`
- `provider_cancelled`
- `technical_failure_confirmed_unpaid`
- `other_confirmed_unpaid`

`unknown`, `uncertain`, and generic timeout categories must never authorize a failure transition or financial release.

Supporting evidence may include a safe provider reference or bounded reconciliation notes, but fake evidence must never be required. Raw provider responses, destinations, credentials, and secrets must not enter audit or general logs.

## Method-specific classification

| Method | Confirmed unpaid | Uncertain; remain processing |
|---|---|---|
| USDT | Transfer rejected before broadcast; provider or wallet system confirms no transaction was submitted; operator never initiated transfer | Submission timed out; broadcast may have occurred; hash is missing after submission; network confirmation is pending; exchange/provider status is unavailable |
| Mobile Top-up | Provider explicitly declined before delivery; provider confirms cancellation with no credit delivered; top-up was never submitted | Timeout after submission; provider status is unavailable; acknowledgement was lost; recipient balance outcome cannot be verified |

## Read-only reconciliation model

The allocation presentation reports:

- `processing`: outcome is not yet finally recorded; if uncertain, keep processing;
- `paid`: immutable payout evidence exists, so failure is never eligible;
- `failed_confirmed_unpaid`: no value was delivered and guarded recovery is required;
- pending, cancelled, unknown, or inconsistent states as non-eligible.

Potential future failure eligibility is informational only. It requires parent `processing`, allocation `processing`, no payout evidence, and valid parent/allocation consistency. A future database procedure must recheck everything under locks.

Parent presentation rules:

- all processing: parent stays `processing`;
- some paid and some processing: parent stays `processing` with partial-success guidance;
- any failed leg: parent stays `processing` and requires reconciliation;
- paid plus failed: paid value remains final and must not be released;
- all paid: the read model may report readiness for a separately reviewed parent-finalization action, but does not finalize anything.

Exact future all-paid eligibility requires all of the following:

1. The parent uses the split-allocation model and is `processing`.
2. There are 1-5 allocations and every allocation belongs to the parent.
3. The exact allocation sum equals the parent requested USD amount.
4. Every allocation is `paid` and has valid immutable allocation-scoped payout evidence.
5. Method and destination snapshots remain structurally valid.
6. Mapped cashback snapshot/current totals exactly equal the parent amount.
7. Every mapped cashback item remains `reserved_for_withdrawal` and the exact reserved total equals the parent amount.
8. No legacy parent-level payout exists and no failed, cancelled, pending, or processing allocation remains.

## Partial success and cashback accounting

Cashback items are reserved for the parent withdrawal, not assigned to payout allocations. If USDT $2.27 is paid and Mobile $8.00 is confirmed unpaid, the application must not release the full $10.27 or select cashback items whose values happen to total $8.00. The parent remains processing, the paid leg remains paid, and all parent cashback remains reserved while recovery is unresolved.

If the business later chooses to return only an unpaid allocation value, it needs an immutable exact-USD recovery entitlement or a general double-entry customer balance ledger. A future `withdrawal_recovery_credits` concept would need a unique source allocation, credit/debit entries, exact currency and amount, lifecycle, audit actor, idempotency, and protections preventing the paid portion from becoming withdrawable again. Direct partial cashback-item release is not a valid accounting model.

## Recommended recovery order

The safest first recovery is a guarded retry of the same allocation. It preserves the allocation ID, exact USD amount, method, destination snapshot, parent total, and cashback reservation.

A later replacement workflow must preserve the original failed allocation and create a replacement that explicitly references it (for example, `supersedes_allocation_id`). The replacement must carry the same exact USD value, collect and validate a new immutable destination snapshot, prevent both original and replacement from becoming payable simultaneously, and preserve the complete audit chain. Never overwrite the failed allocation in place.

Partial customer credit should be considered only after the entitlement/ledger model exists and is independently reviewed.

## Future Mark Failed action (not implemented)

Use a dedicated `admin_actions_api.mark_allocation_failed(...)` SECURITY DEFINER function owned by `admin_action_executor`. It should require:

- finance capability and trusted recent Cloudflare Access authentication;
- parent `processing` and allocation `processing`;
- no allocation payout evidence and no incompatible legacy payout;
- a controlled confirmed-unpaid category;
- a bounded reason and explicit boolean no-value-delivered attestation;
- the parent withdrawal advisory transaction lock;
- parent, target allocation, mapped cashback, and payout-evidence guards under deterministic row locks;
- exact consistency checks, idempotency, and sanitized atomic audit;
- fixed safe `search_path`, fully qualified objects, no dynamic SQL, PUBLIC EXECUTE revoked, and explicit `admin_actions` EXECUTE only.

The function would change only the allocation from `processing` to `failed` and set `failed_at`. It must leave the parent `processing`, cashback `reserved_for_withdrawal`, amounts unchanged, and create no payout evidence. Failed/denied requests must not expose provider or destination data.

## Future Retry Failed Allocation action (not implemented)

A separate function should transition only `failed -> processing` after finance authorization, recent authentication, a reason, and confirmation that the failed outcome was recorded as confirmed unpaid. It must retain the same allocation amount, method, destination snapshot, and parent. It must not create payout evidence, duplicate an allocation, change parent totals, or alter cashback.

Retry history belongs in immutable audit events, not by erasing the prior failure. State, unique payout evidence, idempotency, and locks must prevent retrying a paid allocation or racing retry against payment or replacement.

## Failure evidence and audit design

Future failure audit should include the verified Access subject, safe email, finance capability, parent/allocation IDs, controlled category, bounded reason, optional safe provider reference, explicit no-value-delivered attestation, before/after state, request ID, idempotency key, outcome, and timestamp.

It must never include full destinations, raw provider responses, JWTs, authorization headers, credentials, or secrets. An uncertain-outcome investigation can be documented through sanitized operational notes later, but it must not create a `failed` transition.

## Future tests

Before a failure mutation is enabled, tests must prove finance/recent-auth enforcement, category and attestation validation, exact state/evidence guards, deterministic locking, idempotency across actors and keys, paid-vs-failed races, atomic rollback, audit atomicity, no cashback release, parent remaining processing, direct DML denial, PUBLIC EXECUTE denial, and absence of provider calls.

The retry phase must additionally prove that a failed leg can return to processing once without changing amount or reservation, while paid/evidence-bearing legs cannot retry. Replacement and credit-ledger workflows require separate threat models and migrations.
