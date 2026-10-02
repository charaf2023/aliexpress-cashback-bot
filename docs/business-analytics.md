# Business analytics and expense ledger

The Admin Analytics page is a Finance-only reporting surface. It reads the
financial system; it does not update orders, cashback, funding, withdrawals,
allocations, payout evidence, users, or claims.

## Accounting bases

- **Provider-observed commission** is the provider estimate recorded on an
  affiliate order. It is neither settlement nor proof of receipt.
- **Settled affiliate commission** is the `source_commission` frozen on USD
  cashback items when they reached settlement during the selected period.
- **Customer cashback cost** is the matching `cashback_amount` snapshot. Its
  `customer_share_bps` is historical and is never recalculated from the current
  global setting.
- **Gross platform margin** is settled affiliate commission less the matching
  customer cashback cost.
- **Estimated net operating profit** is gross platform margin less active manual
  expenses incurred in the same period.
- Confirmed funding records are operator attestations about customer-cashback
  funding. They are not independent evidence of gross affiliate cash received.

The database does not currently store independently proven gross affiliate cash
receipts, so realized cash profit is unavailable. The UI says this explicitly.
All reports use USD and UTC with half-open `[start, end)` periods. Non-USD
expenses require an exact operator-supplied reporting amount, conversion rate,
conversion date, and source note; no automatic FX lookup occurs.

## Expense ledger

Finance records actual costs only. Recurrence is descriptive and never creates
future entries. Categories have stable codes, editable display names, and an
enabled flag. Used categories are retained.

Ledger history is append-only from the Admin application's perspective:

- create records a new active expense;
- void retains the record and reason;
- correct supersedes the original and creates a replacement.

There is no destructive-delete endpoint. Mutations require Cloudflare Access,
the Finance capability, recent authentication, Origin and CSRF checks,
`application/json`, an explicit confirmation, a reason, and an idempotency key.
The Admin database roles cannot write the ledger tables directly; narrowly
granted `SECURITY DEFINER` procedures owned by the non-login executor role are
the only write path.

Payout fees may be linked to a withdrawal or allocation. Fee analytics use only
manually recorded links and never infer a provider/network fee. Marketing
metrics are blended because campaign attribution is not stored.

## Period comparison

Rolling 7-day and 30-day periods compare with the immediately preceding equal
duration. This month compares with the previous calendar month; this year with
the previous calendar year. Custom periods compare with the immediately
preceding equal duration. All-time has no previous-period comparison.
