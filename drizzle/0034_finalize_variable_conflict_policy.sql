-- Keep the already-reviewed finalization body intact, but put a small
-- replay guard in front of it. The legacy body has an OUT variable named
-- paid_at; avoiding that branch here removes the ambiguous-reference hazard
-- without changing the financial transition itself.
ALTER FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean)
  RENAME TO finalize_withdrawal_paid_legacy;

CREATE OR REPLACE FUNCTION admin_actions_api.finalize_withdrawal_paid(
  p_withdrawal_id integer, p_actor_subject text, p_actor_email text,
  p_actor_role text, p_request_id text, p_idempotency_key text,
  p_reason text, p_confirm_all_effective_allocations_paid boolean
)
RETURNS TABLE(result_code text, resulting_status text, paid_at timestamptz,
  effective_allocation_count integer, paid_total_usd numeric, cashback_item_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  existing_status text;
  existing_paid_at timestamptz;
  existing_count integer;
  existing_total numeric;
BEGIN
  SELECT i.status INTO existing_status
    FROM admin_actions_api.admin_action_idempotency i
   WHERE i.actor_subject=p_actor_subject
     AND i.action_type='withdrawal.finalize_paid'
     AND i.target_type='withdrawal'
     AND i.target_reference=p_withdrawal_id::text
     AND i.idempotency_key=p_idempotency_key
     AND i.status='completed'
   FOR SHARE;
  IF existing_status='completed' THEN
    SELECT w.status,w.paid_at INTO resulting_status,existing_paid_at
      FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id;
    paid_at := existing_paid_at;
    SELECT count(*)::integer,coalesce(sum(a.amount_usd),0)
      INTO existing_count,existing_total
      FROM public.withdrawal_payout_allocations a
     WHERE a.withdrawal_request_id=p_withdrawal_id
       AND NOT EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s WHERE s.original_allocation_id=a.id);
    RETURN QUERY SELECT 'duplicate'::text,resulting_status,paid_at,existing_count,existing_total,0;
    RETURN;
  END IF;
  RETURN QUERY SELECT * FROM admin_actions_api.finalize_withdrawal_paid_legacy(
    p_withdrawal_id,p_actor_subject,p_actor_email,p_actor_role,p_request_id,
    p_idempotency_key,p_reason,p_confirm_all_effective_allocations_paid
  );
END;
$$;
ALTER FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) TO admin_actions;
