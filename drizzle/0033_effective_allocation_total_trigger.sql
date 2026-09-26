-- Allocation totals are defined over the effective payout plan. Historical
-- superseded legs remain stored for audit and therefore must not make the
-- parent appear over-allocated when a replacement is created.
CREATE OR REPLACE FUNCTION public.validate_withdrawal_allocation_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_withdrawal_id integer;
  target_model text;
  target_amount numeric;
  allocation_count integer;
  allocation_total numeric;
BEGIN
  IF TG_TABLE_NAME = 'withdrawal_requests' THEN
    target_withdrawal_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    target_withdrawal_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.withdrawal_request_id ELSE NEW.withdrawal_request_id END;
  END IF;
  SELECT request.allocation_model, request.requested_amount_usd
    INTO target_model, target_amount
    FROM public.withdrawal_requests request
   WHERE request.id = target_withdrawal_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*)::integer, coalesce(sum(amount_usd), 0)
    INTO allocation_count, allocation_total
    FROM public.withdrawal_payout_allocations a
   WHERE a.withdrawal_request_id = target_withdrawal_id
     AND NOT EXISTS (
       SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s
        WHERE s.original_allocation_id = a.id
     );
  IF target_model = 'split' THEN
    IF allocation_count < 1 OR allocation_count > 5 THEN
      RAISE EXCEPTION 'split withdrawal must contain between one and five effective allocations' USING ERRCODE = '23514';
    END IF;
    IF allocation_total IS DISTINCT FROM target_amount THEN
      RAISE EXCEPTION 'withdrawal effective allocation total must equal requested amount' USING ERRCODE = '23514';
    END IF;
  ELSIF allocation_count <> 0 THEN
    RAISE EXCEPTION 'legacy withdrawal cannot contain payout allocations' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
