CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category,
  CASE WHEN action_type LIKE 'withdrawal.allocation.%' THEN split_part(target_reference, ':', 1) ELSE target_reference END AS withdrawal_reference,
  CASE WHEN action_type LIKE 'withdrawal.allocation.%' THEN split_part(target_reference, ':', 2) ELSE NULL END AS allocation_reference
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('withdrawal.start_processing','withdrawal.reject','withdrawal.allocation.destination_reveal',
  'withdrawal.allocation.mark_paid_usdt','withdrawal.allocation.mark_paid_mobile','withdrawal.allocation.mark_failed',
  'withdrawal.allocation.retry_failed','withdrawal.allocation.replacement_requested','withdrawal.allocation.replaced')
  AND target_type IN ('withdrawal','withdrawal_allocation');
ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

GRANT INSERT, SELECT, UPDATE ON admin_actions_api.withdrawal_allocation_replacement_requests TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE admin_actions_api.withdrawal_allocation_replacement_requests_id_seq TO admin_action_executor;

CREATE FUNCTION admin_actions_api.request_allocation_replacement(
  p_withdrawal_id integer, p_allocation_id integer, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text, p_confirm_fixed_amount boolean
)
RETURNS TABLE(result_code text, replacement_request_id integer, amount_usd numeric, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_user_id integer; allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  failure_count integer; payout_count integer; successor_count integer; open_count integer;
  idem_id integer; idem_status text; idem_code integer; request_row withdrawal_allocation_replacement_requests%ROWTYPE;
  expires_at_value timestamptz; normalized_reason text; conflict_category text;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id < 1 OR p_allocation_id < 1 OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_confirm_fixed_amount IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid replacement request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_code FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='withdrawal.allocation.replacement_requested'
      AND target_type='withdrawal_allocation' AND target_reference=concat(p_withdrawal_id,':',p_allocation_id)
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT id,exact_amount_usd,expires_at INTO request_row.id,request_row.exact_amount_usd,request_row.expires_at
      FROM admin_actions_api.withdrawal_allocation_replacement_requests
      WHERE request_reference=p_idempotency_key LIMIT 1;
    IF idem_status='completed' THEN RETURN QUERY SELECT 'duplicate'::text,request_row.id,request_row.exact_amount_usd,request_row.expires_at; ELSE RETURN QUERY SELECT CASE WHEN idem_code=404 THEN 'not_found' ELSE 'conflict' END,request_row.id,request_row.exact_amount_usd,request_row.expires_at; END IF; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  SELECT status,allocation_model,user_id INTO w_status,w_model,w_user_id FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category:='withdrawal_not_found'; END IF;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category:='allocation_not_found'; END IF;
  SELECT count(*) INTO failure_count FROM admin_actions_api.withdrawal_allocation_failure_events WHERE allocation_id=p_allocation_id;
  SELECT count(*) INTO payout_count FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id=p_allocation_id;
  SELECT count(*) INTO successor_count FROM admin_actions_api.withdrawal_allocation_supersessions WHERE original_allocation_id=p_allocation_id;
  SELECT count(*) INTO open_count FROM admin_actions_api.withdrawal_allocation_replacement_requests WHERE original_allocation_id=p_allocation_id AND status='pending_customer' AND expires_at>now();
  IF conflict_category IS NULL AND (w_status<>'processing' OR w_model<>'split') THEN conflict_category:='parent_not_processing'; END IF;
  IF conflict_category IS NULL AND allocation_row.state<>'failed' THEN conflict_category:='allocation_not_failed'; END IF;
  IF conflict_category IS NULL AND failure_count<1 THEN conflict_category:='missing_failure_history'; END IF;
  IF conflict_category IS NULL AND payout_count>0 THEN conflict_category:='payout_already_recorded'; END IF;
  IF conflict_category IS NULL AND successor_count>0 THEN conflict_category:='already_superseded'; END IF;
  IF conflict_category IS NULL AND open_count>0 THEN conflict_category:='replacement_already_requested'; END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 404 ELSE 409 END,completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_request_id,p_idempotency_key,normalized_reason,'rejected',concat('allocation_state=',coalesce(allocation_row.state,'unknown')),conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 'not_found' ELSE 'conflict' END,NULL::integer,NULL::numeric,NULL::timestamptz; RETURN;
  END IF;
  expires_at_value := clock_timestamp() + interval '24 hours';
  INSERT INTO admin_actions_api.withdrawal_allocation_replacement_requests(withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,requested_by_actor_reference,requested_by_email_safe,finance_reason,expires_at,request_reference)
    VALUES(p_withdrawal_id,p_allocation_id,w_user_id,allocation_row.amount_usd,'pending_customer','cloudflare_access',p_actor_subject,nullif(btrim(p_actor_email),''),normalized_reason,expires_at_value,p_idempotency_key)
    RETURNING id,exact_amount_usd,expires_at INTO request_row.id,request_row.exact_amount_usd,request_row.expires_at;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_request_id,p_idempotency_key,normalized_reason,'completed',concat('allocation_state=failed;amount_usd=',allocation_row.amount_usd::text),concat('replacement_request_id=',request_row.id,';status=pending_customer;expires_at=',expires_at_value));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'replacement_requested'::text,request_row.id,request_row.exact_amount_usd,request_row.expires_at;
END;
$$;
ALTER FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) TO admin_actions;
