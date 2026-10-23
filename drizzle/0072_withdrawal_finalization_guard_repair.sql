-- Forward-only repair of the public finalization entry point. Production's
-- 0030 legacy body lacks an independent supersession-topology check. Keep the
-- 0034 idempotent replay policy and delegate ordinary transitions to the
-- existing legacy body only after the missing invariant has been checked.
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
  topology_bad integer;
BEGIN
  -- Preserve migration 0034's completed-replay behavior exactly.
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

  -- All supported replacement and payout paths serialize on the parent row.
  -- Hold that lock through the legacy call so the topology cannot change
  -- between this check and the paid transition. Match the legacy lock order.
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  PERFORM w.id FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id FOR UPDATE;
  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;

  SELECT count(*)::integer INTO topology_bad
    FROM admin_actions_api.withdrawal_allocation_supersessions s
    JOIN public.withdrawal_payout_allocations original ON original.id=s.original_allocation_id
    JOIN public.withdrawal_payout_allocations replacement ON replacement.id=s.replacement_allocation_id
   WHERE original.withdrawal_request_id=p_withdrawal_id
     AND (replacement.withdrawal_request_id<>p_withdrawal_id
       OR replacement.amount_usd IS DISTINCT FROM original.amount_usd
       OR original.state<>'failed'
       OR EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts payout
                   WHERE payout.allocation_id=original.id));
  IF topology_bad>0 THEN
    SELECT w.status INTO resulting_status FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id;
    RETURN QUERY SELECT 'conflict'::text,coalesce(resulting_status,'unknown'),NULL::timestamptz,0,0::numeric,0;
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
REVOKE ALL ON FUNCTION admin_actions_api.finalize_withdrawal_paid_legacy(
  integer,text,text,text,text,text,text,boolean
) FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
