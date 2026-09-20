# Phase 3C.11 payout evidence and destination reveal

## Security boundary

Destination reveal is a read-sensitive finance action. It does not change the
withdrawal, payout allocation, cashback reservation, customer balance, or
payout state. The only database write is the mandatory sanitized access audit.
If that audit insert fails, the function does not return the destination.

The route is:

`POST /api/admin/actions/withdrawals/:withdrawalId/allocations/:allocationId/reveal-destination`

It requires the existing Access JWT, the verified `finance` capability,
same-origin/CSRF/JSON checks, a reason, and a recent interactive Access login.
The Worker verifies recent login by sending the existing Access authorization
cookie over HTTPS to the configured team domain's
`/cdn-cgi/access/get-identity` endpoint. The returned `user_uuid` must match
the subject from the already signature-verified application JWT. The identity
endpoint login timestamp must be no more than five minutes old. Application
JWT `iat` is deliberately not treated as login time.

Successful responses are `Cache-Control: no-store, private`. The frontend
keeps the full destination in component memory only and clears it when the
dialog closes; route navigation unmounts the component. It is never placed in
a URL, storage, general read API, audit record, analytics event, or log field.

## Reveal eligibility

The database function takes the same withdrawal advisory lock used by the
other withdrawal decisions and locks the parent, allocations, and mapped
cashback records. It requires:

- split parent withdrawal in `processing`;
- target allocation belonging to that withdrawal and in `processing`;
- one to five allocations whose exact sum equals the parent amount;
- mapped and currently reserved USD cashback exactly matching the parent;
- no legacy parent payout and no allocation payout evidence;
- a structurally valid supported USDT-wallet or mobile-top-up snapshot.

Unknown destination types fail closed. Account-identifier methods need their
own explicit field-validation design before destination reveal is enabled.

## Payout evidence foundation

`admin_actions_api.withdrawal_allocation_payouts` is allocation-scoped and allows one
completed evidence record per allocation. It does not replace or rewrite the
legacy parent-scoped `withdrawal_payouts` table.

The new model stores exact allocation and delivered amounts, payout currency,
optional rate metadata, typed evidence, bounded external reference,
generalized actor type/reference, safe descriptive email, request reference,
idempotency reference, and paid time. It never stores the payout destination.

Application roles have no direct access to the base evidence table. The
NOLOGIN executor owns it. Completed evidence is protected by update/delete
triggers. A separate safe read view exposes only approved fields and a masked
external reference to `admin_readonly`.

## Evidence policies for the future paid action

No paid action exists in this phase. Insert-time validation establishes these
future rules:

- USDT wallet: evidence type `crypto_transaction`, currency `USDT`,
  transaction reference required, no exchange-rate fields, and the nominal
  payout amount must exactly equal the allocated USD amount (1 USD allocation
  unit = 1 USDT under the current product policy).
- Mobile top-up: evidence type `mobile_topup`, currency `DZD`, positive
  DZD-per-USD rate, bounded rate source, quote timestamp, and delivered DZD
  exactly equal to PostgreSQL `round(allocation_usd * rate, 2)`.

The initial DZD policy has zero tolerance. If real provider denominations make
this impractical, a separately reviewed denomination/tolerance policy is
required; the application must not silently loosen the constraint.

External references are indexed but not globally unique in this phase.
Provider behavior has not established that one provider reference can never
cover multiple allocations. Allocation uniqueness remains the authoritative
duplicate-payout boundary.

## Generalized actors

New allocation evidence uses:

- `cloudflare_access` with the verified stable Access subject; or
- `telegram_admin` for future explicit legacy-compatible workflows.

The safe email is descriptive only. A web action never fabricates a Telegram
administrator ID.

## Deliberately absent

There is no allocation paid route, allocation failed route, parent paid/failed
route, external transfer integration, or allocation-level cashback release.
