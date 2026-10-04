CREATE INDEX IF NOT EXISTS cashback_claims_user_claimed_at_idx
  ON public.cashback_claims (user_id, claimed_at DESC);
