# Funding operations runbook

Funding records finance's confirmation that affiliate funds for a batch have
actually arrived outside the application. The application does not contact a
bank, AliExpress, or a payout provider to verify receipt.

## Create and review a legitimate batch

1. Wait until genuine cashback items are eligible in `settled_waiting_withdrawal`.
2. Verify the corresponding affiliate funds were actually received externally.
3. Open Admin → Funding and create a draft from the eligible items shown there.
4. Review every item, customer/order reference, currency, item count, frozen
   amount, and any readiness/conflict warnings.
5. Compare the draft's exact total with the external affiliate receipt for that
   currency. There is no conversion, partial funding, or over/under funding.
6. Confirm only when the received amount equals the frozen batch total exactly.
   Record a bounded, non-secret external reference and a reason.
7. Verify the batch is confirmed, the selected items are `available`, the
   `cashback_available` notification is in the outbox, and audit/idempotency
   history exists.
8. Verify unrelated cashback rows did not change.

Do not confirm when funds have not arrived, the amount/currency differs, a
financial reconciliation conflict is open or acknowledged, or an item/readiness
warning is present. A draft older than seven days is marked stale and must be
reviewed again; staleness alone does not mutate it or bypass database checks.

## Cancellation and later provider divergence

An untouched draft may be cancelled. Cancellation preserves its selected item
snapshots, actor, reason, and timestamps; released items may be selected into a
new eligible draft. Confirmed and cancelled batches are terminal and immutable.
Confirmed funding means the external receipt was attested by Finance and the
batch's frozen entitlement was funded. If AliExpress later reports a reversal or
amount discrepancy, leave funding and cashback history unchanged and review the
Financial Reconciliation queue. There is no clawback or balance adjustment in
this workflow.

Outbox insertion failure during confirmation rolls back the funding transaction.
A Telegram delivery failure after commit does not reverse funding; use the
notification retry/operations workflow.

## First-real-batch acceptance checklist

- [ ] Record before counts: eligible items by currency, funding batches/items,
      conflicts, cashback states, and withdrawals.
- [ ] Record the exact target cashback item IDs, states, currency, and expected
      exact total; record relevant open/acknowledged conflict count.
- [ ] Create a draft only from the displayed eligible selection.
- [ ] Verify the stored draft item count, currency, exact frozen total, and each
      mapping/snapshot against the selected items.
- [ ] Independently compare the exact total with the actual external receipt.
- [ ] Finance explicitly confirms funds received, with a safe reference/reason.
- [ ] Verify confirmed terminal batch state and exact received/funded totals.
- [ ] Verify only the target items changed to `available`; unrelated rows are
      unchanged.
- [ ] Verify one appropriate notification outbox entry, audit, and completed
      idempotency outcome.
- [ ] Record after counts and reconcile them to the before counts plus this
      batch. Do not execute this checklist with synthetic production records.
