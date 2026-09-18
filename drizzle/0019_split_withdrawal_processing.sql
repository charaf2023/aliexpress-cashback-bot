GRANT UPDATE (state, processing_at, updated_at)
  ON public.withdrawal_payout_allocations TO admin_action_executor;

CREATE OR REPLACE FUNCTION admin_actions_api.start_withdrawal_processing(
  p_withdrawal_id integer, p_actor_subject text, p_actor_email text,
  p_actor_role text, p_request_id text, p_idempotency_key text, p_reason text
)
RETURNS TABLE(result_code text, resulting_status text, processing_at timestamp with time zone)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  w_status text; w_user_id integer; w_amount numeric; w_method text;
  w_model text; w_wallet text; w_network text; w_phone text;
  w_processing_at timestamp with time zone; idem_id integer; idem_status text; idem_response integer;
  mapped_count integer; owner_mismatch integer; reserved_count integer;
  invalid_amount_count integer; mapped_total numeric; current_total numeric;
  payout_count integer; other_active_count integer;
  allocation_count integer; allocation_total numeric; allocation_pending_count integer;
  allocation_invalid_count integer; conflict_category text;
BEGIN
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_actor_subject IS NULL OR length(p_actor_subject)=0
    OR p_request_id IS NULL OR length(p_request_id)=0
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
    OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_response
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject=p_actor_subject AND action_type='withdrawal.start_processing'
    AND target_type='withdrawal' AND target_reference=p_withdrawal_id::text
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT w.status,w.processing_at INTO w_status,w_processing_at
      FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id;
    RETURN QUERY SELECT CASE WHEN idem_status='completed' THEN 'duplicate' WHEN idem_response=404 THEN 'not_found' ELSE 'conflict' END,
      w_status,w_processing_at;
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES (p_actor_subject,'withdrawal.start_processing','withdrawal',p_withdrawal_id::text,
    p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;

  SELECT w.status,w.user_id,w.requested_amount_usd,w.payout_method,w.allocation_model,
    w.wallet_address,w.wallet_network,w.phone_number,w.processing_at
  INTO w_status,w_user_id,w_amount,w_method,w_model,w_wallet,w_network,w_phone,w_processing_at
  FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::timestamp with time zone;
    RETURN;
  END IF;

  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR UPDATE OF item;
  PERFORM allocation.id FROM public.withdrawal_payout_allocations allocation
    WHERE allocation.withdrawal_request_id=p_withdrawal_id ORDER BY allocation.id FOR UPDATE;

  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL
      OR mapping.cashback_amount_usd < 0 OR mapping.cashback_amount_usd >= 'Infinity'::numeric
      OR item.cashback_amount IS NULL OR item.cashback_amount < 0
      OR item.cashback_amount >= 'Infinity'::numeric OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer,
    coalesce(sum(mapping.cashback_amount_usd),0),coalesce(sum(item.cashback_amount),0)
  INTO mapped_count,owner_mismatch,reserved_count,invalid_amount_count,mapped_total,current_total
  FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    JOIN public.cashback_claims claim ON claim.id=item.claim_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_count
  FROM public.withdrawal_request_items mapping
    JOIN public.withdrawal_request_items other_mapping
      ON other_mapping.cashback_item_id=mapping.cashback_item_id
      AND other_mapping.withdrawal_request_id<>p_withdrawal_id
    JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id
    AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer,coalesce(sum(amount_usd),0),
    count(*) FILTER (WHERE state='pending')::integer,
    count(*) FILTER (WHERE amount_usd<=0 OR amount_usd>='Infinity'::numeric
      OR jsonb_typeof(destination_data)<>'object'
      OR (destination_type_snapshot='usdt_wallet' AND
        (coalesce(length(btrim(destination_data->>'walletNetwork')),0)<2
         OR coalesce(length(btrim(destination_data->>'walletAddress')),0)<8))
      OR (destination_type_snapshot='mobile_topup' AND
        (coalesce(length(btrim(destination_data->>'phoneNumber')),0)<6
         OR coalesce(length(btrim(destination_data->>'mobileOperator')),0)<1))
      OR destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup'))::integer
  INTO allocation_count,allocation_total,allocation_pending_count,allocation_invalid_count
  FROM public.withdrawal_payout_allocations WHERE withdrawal_request_id=p_withdrawal_id;

  conflict_category := CASE
    WHEN w_status<>'requested' THEN 'not_requested'
    WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_requested_amount'
    WHEN mapped_count<1 THEN 'missing_mappings'
    WHEN owner_mismatch>0 THEN 'customer_mismatch'
    WHEN other_active_count>0 THEN 'other_active_mapping'
    WHEN reserved_count<>mapped_count THEN 'item_not_reserved'
    WHEN invalid_amount_count>0 THEN 'invalid_item_amount'
    WHEN mapped_total<>w_amount THEN 'mapping_sum_mismatch'
    WHEN current_total<>mapped_total THEN 'cashback_sum_mismatch'
    WHEN payout_count>0 THEN 'payout_exists'
    WHEN w_model='split' AND (w_method<>'allocations' OR allocation_count NOT BETWEEN 1 AND 5
      OR allocation_total<>w_amount OR allocation_pending_count<>allocation_count
      OR allocation_invalid_count>0) THEN 'invalid_allocations'
    WHEN w_model='legacy_single' AND allocation_count<>0 THEN 'unexpected_allocations'
    WHEN w_model='legacy_single' AND w_method NOT IN ('usdt_wallet','mobile_topup') THEN 'unsupported_method'
    WHEN w_model='legacy_single' AND w_method='usdt_wallet'
      AND (coalesce(length(btrim(w_wallet)),0)<8 OR coalesce(length(btrim(w_network)),0)<2) THEN 'incomplete_destination'
    WHEN w_model='legacy_single' AND w_method='mobile_topup'
      AND coalesce(length(btrim(w_phone)),0)<6 THEN 'incomplete_destination'
    WHEN w_model NOT IN ('legacy_single','split') THEN 'unsupported_allocation_model'
    ELSE NULL END;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
       request_id,idempotency_key,reason,outcome,before_state,after_state,error_category)
    VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.start_processing','withdrawal',
      p_withdrawal_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),
      'rejected',w_status,w_status,conflict_category);
    RETURN QUERY SELECT 'conflict'::text,w_status,w_processing_at;
    RETURN;
  END IF;
  UPDATE public.withdrawal_requests SET status='processing',
    processing_at=pg_catalog.clock_timestamp(),updated_at=pg_catalog.clock_timestamp()
    WHERE id=p_withdrawal_id AND status='requested'
    RETURNING withdrawal_requests.processing_at INTO w_processing_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal state changed' USING ERRCODE='40001'; END IF;
  IF w_model='split' THEN
    UPDATE public.withdrawal_payout_allocations SET state='processing',
      processing_at=w_processing_at,updated_at=pg_catalog.clock_timestamp()
    WHERE withdrawal_request_id=p_withdrawal_id AND state='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.start_processing','withdrawal',
    p_withdrawal_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
    concat('status=requested;amount_usd=',w_amount::text),
    concat('status=processing;amount_usd=',w_amount::text));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'processing_started'::text,'processing'::text,w_processing_at;
END;
$$;

ALTER FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)
  TO admin_actions;
