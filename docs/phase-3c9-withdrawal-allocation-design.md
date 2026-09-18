# Phase 3C.9 withdrawal allocation design

## Invariants

- A customer request always reserves every eligible available USD cashback item. Customers cannot choose a smaller parent withdrawal amount.
- A split request contains one to five positive payout allocations, with at most one allocation per payment method.
- The exact PostgreSQL `numeric` allocation sum must equal `withdrawal_requests.requested_amount_usd`. A deferred constraint trigger enforces this at commit.
- Payout allocations never divide, reassign, or change the parent request's cashback items.
- A payment method is selected only while enabled. Allocations retain immutable method code, name, currency, destination type, and destination snapshots so later catalog changes do not rewrite history.
- Catalog deletion is not an admin operation. Disabling is the normal retirement mechanism; foreign keys protect methods already used by allocations.

## Destination model

Each allocation has a typed JSON destination snapshot. Application and database validation whitelist the exact keys for currently supported types:

- `usdt_wallet`: `walletNetwork`, `walletAddress`
- `mobile_topup`: `phoneNumber`, `mobileOperator`

The catalog also reserves `account_identifier` for future methods, but such a method cannot be enabled until a customer validator and conversation flow exist. Admin lists and details expose only masked destination suffixes.

## Allocation and parent lifecycle

Allocation states are `pending`, `processing`, `paid`, `failed`, and `cancelled`. Phase 3C.9 creates allocations as `pending`; the existing guarded parent start-processing action moves all pending legs to `processing` atomically. This phase does not expose paid or failed transitions.

The parent remains `processing` while any leg is not paid. A future parent-paid action may succeed only when every allocation is paid and the exact paid allocation sum equals the parent amount.

If some legs are paid and another fails, the parent must remain a non-terminal processing/attention state. The system must never release the entire parent reservation or make already-delivered value withdrawable again. A later phase must design allocation-level retry, replacement, or narrowly calculated release before adding failure or payout-completion actions.

## External side effects

Creating or configuring an allocation never sends money. Phase 3C.9 adds no external payout integration and no allocation paid/failed action. Payment execution remains outside this foundation.
