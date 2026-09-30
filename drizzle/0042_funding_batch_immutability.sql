-- Phase 3E.2: exact receipt matching and immutable funding batch history.
CREATE OR REPLACE FUNCTION admin_actions_api.guard_funding_batch_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,admin_actions_api
AS $$
DECLARE v_count integer; v_funded integer; v_total numeric; v_valid integer;
BEGIN
  IF OLD.status<>'draft' THEN
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'terminal funding batch is immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status='draft' THEN
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'funding draft snapshot is immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status='confirmed' THEN
    IF ROW(NEW.id,NEW.source,NEW.currency,NEW.gross_withdrawal_amount,NEW.withdrawal_fee,
        NEW.eligibility_cutoff_at,NEW.item_count,NEW.note,NEW.created_at,NEW.cancelled_at,NEW.cancellation_reason)
       IS DISTINCT FROM ROW(OLD.id,OLD.source,OLD.currency,OLD.gross_withdrawal_amount,OLD.withdrawal_fee,
        OLD.eligibility_cutoff_at,OLD.item_count,OLD.note,OLD.created_at,OLD.cancelled_at,OLD.cancellation_reason)
       OR NEW.net_received_amount IS NULL OR NEW.funded_cashback_total IS NULL
       OR NEW.received_at IS NULL OR NEW.confirmed_at IS NULL
       OR NEW.external_reference IS NULL OR length(btrim(NEW.external_reference)) NOT BETWEEN 1 AND 200
       OR NEW.external_reference<>btrim(NEW.external_reference) OR NEW.external_reference ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'invalid confirmed funding snapshot' USING ERRCODE='23514';
    END IF;
    SELECT count(*)::integer,count(*) FILTER (WHERE f.reservation_state='funded')::integer,
      coalesce(sum(f.cashback_amount),0),count(*) FILTER (WHERE f.reservation_state='funded'
        AND ci.state='available' AND ci.funded_at IS NOT NULL
        AND ci.cashback_amount IS NOT DISTINCT FROM f.cashback_amount
        AND ci.source_currency IS NOT DISTINCT FROM f.currency)::integer
      INTO v_count,v_funded,v_total,v_valid
      FROM public.funding_batch_items f JOIN public.cashback_items ci ON ci.id=f.cashback_item_id
      WHERE f.funding_batch_id=NEW.id;
    IF v_count=0 OR v_count<>NEW.item_count OR v_funded<>v_count OR v_valid<>v_count
       OR NEW.net_received_amount IS DISTINCT FROM v_total
       OR NEW.funded_cashback_total IS DISTINCT FROM v_total THEN
      RAISE EXCEPTION 'received funding amount must exactly equal the immutable batch total' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status='cancelled' THEN
    IF ROW(NEW.id,NEW.source,NEW.currency,NEW.gross_withdrawal_amount,NEW.withdrawal_fee,
        NEW.net_received_amount,NEW.received_at,NEW.eligibility_cutoff_at,NEW.item_count,NEW.note,
        NEW.funded_cashback_total,NEW.created_at,NEW.confirmed_at,NEW.external_reference)
       IS DISTINCT FROM ROW(OLD.id,OLD.source,OLD.currency,OLD.gross_withdrawal_amount,OLD.withdrawal_fee,
        OLD.net_received_amount,OLD.received_at,OLD.eligibility_cutoff_at,OLD.item_count,OLD.note,
        OLD.funded_cashback_total,OLD.created_at,OLD.confirmed_at,OLD.external_reference)
       OR NEW.cancelled_at IS NULL OR NEW.cancellation_reason IS NULL
       OR length(btrim(NEW.cancellation_reason)) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'invalid cancelled funding history' USING ERRCODE='23514';
    END IF;
    SELECT count(*)::integer,count(*) FILTER (WHERE reservation_state='released')::integer
      INTO v_count,v_funded FROM public.funding_batch_items WHERE funding_batch_id=NEW.id;
    IF v_count<>NEW.item_count OR v_funded<>v_count THEN
      RAISE EXCEPTION 'cancelled funding selection history is incomplete' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid funding batch transition' USING ERRCODE='23514';
END;
$$;
ALTER FUNCTION admin_actions_api.guard_funding_batch_transition() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.guard_funding_batch_transition() FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
DROP TRIGGER IF EXISTS funding_batches_terminal_immutable ON public.funding_batches;
CREATE TRIGGER funding_batches_terminal_immutable BEFORE UPDATE ON public.funding_batches
  FOR EACH ROW EXECUTE FUNCTION admin_actions_api.guard_funding_batch_transition();

CREATE INDEX IF NOT EXISTS cashback_items_funding_candidate_idx
  ON public.cashback_items(source_currency,settled_at,id)
  WHERE state='settled_waiting_withdrawal';
