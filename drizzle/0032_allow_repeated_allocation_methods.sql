-- Split withdrawals and replacement chains may legitimately contain more
-- than one allocation for the same payment method (for example, two USDT
-- legs). The original method uniqueness constraint prevented a valid
-- replacement topology from being recorded. Allocation identity and
-- supersession guards remain the duplicate-payment protections.
ALTER TABLE public.withdrawal_payout_allocations
  DROP CONSTRAINT IF EXISTS withdrawal_payout_allocations_request_method_unique;
