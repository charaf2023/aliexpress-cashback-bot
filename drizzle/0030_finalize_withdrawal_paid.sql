GRANT UPDATE(status, paid_at, updated_at) ON public.withdrawal_requests TO admin_action_executor;
GRANT UPDATE(state, paid_at, updated_at) ON public.cashback_items TO admin_action_executor;
GRANT INSERT ON public.customer_notification_outbox TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.customer_notification_outbox_id_seq TO admin_action_executor;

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
  w public.withdrawal_requests%ROWTYPE;
  idem_id integer; idem_status text; idem_response_code integer;
  normalized_reason text; now_ts timestamptz := clock_timestamp();
  allocation_count integer; effective_count integer; paid_count integer;
  effective_total numeric; mapped_count integer; mapped_total numeric;
  reserved_count integer; owner_mismatch integer; invalid_item_count integer;
  legacy_count integer; active_request_count integer; evidence_bad integer;
  topology_bad integer; unpaid_count integer; conflict_category text; notification_id integer;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_confirm_all_effective_allocations_paid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid withdrawal finalization request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_response_code
    FROM admin_actions_api.admin_action_idempotency
   WHERE actor_subject=p_actor_subject AND action_type='withdrawal.finalize_paid'
     AND target_type='withdrawal' AND target_reference=p_withdrawal_id::text
     AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT status,paid_at INTO resulting_status,paid_at FROM public.withdrawal_requests WHERE id=p_withdrawal_id;
    IF idem_status='completed' THEN
      SELECT count(*)::integer, coalesce(sum(a.amount_usd),0) INTO effective_allocation_count,paid_total_usd
        FROM public.withdrawal_payout_allocations a
        WHERE a.withdrawal_request_id=p_withdrawal_id
          AND NOT EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s WHERE s.original_allocation_id=a.id);
      RETURN QUERY SELECT 'duplicate'::text,resulting_status,paid_at,effective_allocation_count,paid_total_usd,0; RETURN;
    END IF;
    RETURN QUERY SELECT CASE WHEN idem_response_code=404 THEN 'not_found' ELSE 'conflict' END,
      coalesce(resulting_status,'unknown'),paid_at,0,0::numeric,0; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES (p_actor_subject,'withdrawal.finalize_paid','withdrawal',p_withdrawal_id::text,p_idempotency_key,'in_progress',p_request_id)
  RETURNING id INTO idem_id;

  SELECT * INTO w FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category := 'withdrawal_not_found'; END IF;
  IF conflict_category IS NULL THEN
    PERFORM a.id FROM public.withdrawal_payout_allocations a WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;
    PERFORM p.id FROM admin_actions_api.withdrawal_allocation_payouts p
      JOIN public.withdrawal_payout_allocations a ON a.id=p.allocation_id
      WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY p.id FOR UPDATE;
    PERFORM item.id FROM public.withdrawal_request_items m JOIN public.cashback_items item ON item.id=m.cashback_item_id
      WHERE m.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR UPDATE;
    SELECT count(*)::integer INTO legacy_count FROM public.withdrawal_payouts WHERE withdrawal_request_id=p_withdrawal_id;
    SELECT count(*)::integer INTO active_request_count
      FROM admin_actions_api.withdrawal_allocation_replacement_requests r
      WHERE r.withdrawal_id=p_withdrawal_id AND r.status='pending_customer' AND r.expires_at>clock_timestamp();
    SELECT count(*)::integer, count(*) FILTER (WHERE x.state='paid')::integer,
      coalesce(sum(x.amount_usd),0)
      INTO allocation_count,paid_count,effective_total
      FROM public.withdrawal_payout_allocations x
      WHERE x.withdrawal_request_id=p_withdrawal_id
        AND NOT EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s WHERE s.original_allocation_id=x.id);
    effective_count := allocation_count;
    SELECT count(*) FILTER (WHERE x.state<>'paid')::integer,
      count(*) FILTER (WHERE p.id IS NULL OR p.allocated_usd_snapshot IS DISTINCT FROM x.amount_usd OR p.paid_at IS NULL OR p.actor_reference IS NULL)::integer
      INTO unpaid_count,evidence_bad
      FROM public.withdrawal_payout_allocations x
      LEFT JOIN admin_actions_api.withdrawal_allocation_payouts p ON p.allocation_id=x.id
      WHERE x.withdrawal_request_id=p_withdrawal_id
        AND NOT EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_supersessions s WHERE s.original_allocation_id=x.id);
    SELECT count(*)::integer INTO topology_bad
      FROM admin_actions_api.withdrawal_allocation_supersessions s
      JOIN public.withdrawal_payout_allocations o ON o.id=s.original_allocation_id
      JOIN public.withdrawal_payout_allocations n ON n.id=s.replacement_allocation_id
      WHERE o.withdrawal_request_id=p_withdrawal_id
        AND (n.withdrawal_request_id<>p_withdrawal_id OR n.amount_usd IS DISTINCT FROM o.amount_usd OR o.state<>'failed'
          OR EXISTS (SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p WHERE p.allocation_id=o.id));
    SELECT count(*)::integer, count(*) FILTER (WHERE c.user_id IS DISTINCT FROM w.user_id)::integer,
      count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
      coalesce(sum(m.cashback_amount_usd),0), count(*) FILTER (WHERE m.cashback_amount_usd IS NULL OR item.cashback_amount IS DISTINCT FROM m.cashback_amount_usd)::integer
      INTO mapped_count,owner_mismatch,reserved_count,mapped_total,invalid_item_count
      FROM public.withdrawal_request_items m JOIN public.cashback_items item ON item.id=m.cashback_item_id
      JOIN public.cashback_claims c ON c.id=item.claim_id WHERE m.withdrawal_request_id=p_withdrawal_id;
    IF w.status<>'processing' OR w.allocation_model<>'split' THEN conflict_category := 'parent_not_processing';
    ELSIF allocation_count<1 OR effective_total IS DISTINCT FROM w.requested_amount_usd OR paid_count<>allocation_count THEN conflict_category := 'allocations_not_paid';
    ELSIF unpaid_count>0 OR topology_bad>0 OR evidence_bad>0 THEN conflict_category := 'invalid_payout_evidence';
    ELSIF active_request_count>0 THEN conflict_category := 'active_replacement_request';
    ELSIF legacy_count>0 THEN conflict_category := 'legacy_payout_conflict';
    ELSIF mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count OR invalid_item_count>0 OR mapped_total IS DISTINCT FROM w.requested_amount_usd THEN conflict_category := 'invalid_cashback_reservation';
    END IF;
  END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN conflict_category='withdrawal_not_found' THEN 404 ELSE 409 END,completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.finalize_paid','withdrawal',p_withdrawal_id::text,p_request_id,p_idempotency_key,normalized_reason,'rejected',coalesce(w.status,'unknown'),conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category='withdrawal_not_found' THEN 'not_found' ELSE 'conflict' END,coalesce(w.status,'unknown'),NULL::timestamptz,0,0::numeric,0; RETURN;
  END IF;

  UPDATE public.cashback_items item SET state='paid',paid_at=now_ts,updated_at=now_ts
    FROM public.withdrawal_request_items m WHERE m.withdrawal_request_id=p_withdrawal_id AND m.cashback_item_id=item.id AND item.state='reserved_for_withdrawal';
  IF NOT FOUND THEN RAISE EXCEPTION 'cashback transition failed' USING ERRCODE='40001'; END IF;
  UPDATE public.withdrawal_requests SET status='paid',paid_at=now_ts,updated_at=now_ts WHERE id=p_withdrawal_id AND status='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload,status,available_at)
    VALUES(w.user_id,'withdrawal_paid',concat('withdrawal_paid:',p_withdrawal_id::text),jsonb_build_object('kind','withdrawal_paid','amount',w.requested_amount_usd::text)::text,'pending',now_ts)
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO notification_id;
  IF notification_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.customer_notification_outbox WHERE dedupe_key=concat('withdrawal_paid:',p_withdrawal_id::text) AND user_id=w.user_id) THEN
    RAISE EXCEPTION 'notification enqueue failed' USING ERRCODE='40001';
  END IF;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.finalize_paid','withdrawal',p_withdrawal_id::text,p_request_id,p_idempotency_key,normalized_reason,'completed','processing','paid');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'finalized'::text,'paid'::text,now_ts,effective_count,effective_total,mapped_count;
END; $$;
ALTER FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.finalize_withdrawal_paid(integer,text,text,text,text,text,text,boolean) TO admin_actions;
