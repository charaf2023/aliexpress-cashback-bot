CREATE TABLE admin_actions_api.withdrawal_allocation_failure_events (
  id serial PRIMARY KEY,
  allocation_id integer NOT NULL REFERENCES public.withdrawal_payout_allocations(id),
  failure_category text NOT NULL CHECK (failure_category IN (
    'provider_rejected', 'invalid_destination', 'customer_unreachable',
    'transfer_not_initiated', 'provider_cancelled',
    'technical_failure_confirmed_unpaid', 'other_confirmed_unpaid')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500 AND reason !~ '[[:cntrl:]]'),
  actor_type text NOT NULL CHECK (actor_type = 'cloudflare_access'),
  actor_reference text NOT NULL CHECK (
    length(btrim(actor_reference)) BETWEEN 8 AND 256 AND actor_reference !~ '[[:cntrl:]]'),
  actor_email_safe text CHECK (actor_email_safe IS NULL OR (
    length(actor_email_safe) BETWEEN 3 AND 254 AND actor_email_safe !~ '[[:cntrl:]]')),
  request_id text NOT NULL CHECK (request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  idempotency_reference text NOT NULL CHECK (
    idempotency_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'),
  failed_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (allocation_id, idempotency_reference)
);
CREATE INDEX withdrawal_allocation_failure_events_allocation_idx
  ON admin_actions_api.withdrawal_allocation_failure_events(allocation_id, failed_at DESC, id DESC);
ALTER TABLE admin_actions_api.withdrawal_allocation_failure_events OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.withdrawal_allocation_failure_events_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_failure_events FROM PUBLIC, admin_actions, admin_readonly;
REVOKE ALL ON SEQUENCE admin_actions_api.withdrawal_allocation_failure_events_id_seq FROM PUBLIC, admin_actions, admin_readonly;

CREATE FUNCTION admin_actions_api.reject_withdrawal_allocation_failure_event_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
BEGIN
  RAISE EXCEPTION 'allocation failure history is immutable' USING ERRCODE = '42501';
END;
$$;
ALTER FUNCTION admin_actions_api.reject_withdrawal_allocation_failure_event_mutation() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.reject_withdrawal_allocation_failure_event_mutation()
  FROM PUBLIC, admin_actions, admin_readonly;
CREATE TRIGGER withdrawal_allocation_failure_events_immutable
BEFORE UPDATE OR DELETE ON admin_actions_api.withdrawal_allocation_failure_events
FOR EACH ROW EXECUTE FUNCTION admin_actions_api.reject_withdrawal_allocation_failure_event_mutation();

CREATE VIEW admin_actions_api.withdrawal_allocation_failure_safe AS
SELECT id, allocation_id, failure_category, reason, actor_email_safe, request_id, failed_at
FROM admin_actions_api.withdrawal_allocation_failure_events;
ALTER VIEW admin_actions_api.withdrawal_allocation_failure_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_failure_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_allocation_failure_safe TO admin_readonly;

CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category,
  CASE WHEN action_type IN ('withdrawal.allocation.destination_reveal',
      'withdrawal.allocation.mark_paid_usdt', 'withdrawal.allocation.mark_paid_mobile',
      'withdrawal.allocation.mark_failed')
    THEN split_part(target_reference, ':', 1) ELSE target_reference END AS withdrawal_reference,
  CASE WHEN action_type IN ('withdrawal.allocation.destination_reveal',
      'withdrawal.allocation.mark_paid_usdt', 'withdrawal.allocation.mark_paid_mobile',
      'withdrawal.allocation.mark_failed')
    THEN split_part(target_reference, ':', 2) ELSE NULL END AS allocation_reference
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('withdrawal.start_processing', 'withdrawal.reject',
    'withdrawal.allocation.destination_reveal', 'withdrawal.allocation.mark_paid_usdt',
    'withdrawal.allocation.mark_paid_mobile', 'withdrawal.allocation.mark_failed')
  AND target_type IN ('withdrawal', 'withdrawal_allocation');
ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

GRANT UPDATE(failed_at) ON public.withdrawal_payout_allocations TO admin_action_executor;

CREATE FUNCTION admin_actions_api.mark_allocation_failed(
  p_withdrawal_id integer, p_allocation_id integer, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text, p_failure_category text,
  p_confirm_no_value_delivered boolean
)
RETURNS TABLE(result_code text, resulting_state text,
  failed_at timestamp with time zone, failure_category text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer; allocation_invalid integer; allocation_total numeric;
  allocation_evidence_mismatch integer; mapped_count integer; owner_mismatch integer;
  reserved_count integer; mapped_total numeric; current_total numeric;
  invalid_item_count integer; other_active_mapping_count integer;
  legacy_payout_count integer; evidence_count integer;
  idem_id integer; idem_status text; idem_response_code integer;
  failed_timestamp timestamp with time zone; conflict_category text;
  normalized_reason text;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_allocation_id IS NULL OR p_allocation_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_failure_category NOT IN ('provider_rejected', 'invalid_destination',
      'customer_unreachable', 'transfer_not_initiated', 'provider_cancelled',
      'technical_failure_confirmed_unpaid', 'other_confirmed_unpaid')
    OR p_confirm_no_value_delivered IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid allocation failure request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));
  SELECT id, status, response_code INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject AND action_type = 'withdrawal.allocation.mark_failed'
    AND target_type = 'withdrawal_allocation'
    AND target_reference = concat(p_withdrawal_id::text, ':', p_allocation_id::text)
    AND idempotency_key = p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT a.state, a.failed_at INTO allocation_row.state, failed_timestamp
    FROM public.withdrawal_payout_allocations a
    WHERE a.id = p_allocation_id AND a.withdrawal_request_id = p_withdrawal_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, allocation_row.state, failed_timestamp, p_failure_category;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, allocation_row.state, failed_timestamp, NULL::text;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, allocation_row.state, failed_timestamp, NULL::text;
    END IF;
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject, action_type, target_type, target_reference, idempotency_key, status, request_id)
  VALUES (p_actor_subject, 'withdrawal.allocation.mark_failed', 'withdrawal_allocation',
    concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_idempotency_key,
    'in_progress', p_request_id) RETURNING id INTO idem_id;

  SELECT status, allocation_model, requested_amount_usd, user_id
  INTO w_status, w_model, w_amount, w_user_id
  FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected', response_code=404,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, idempotency_key, reason, outcome, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.allocation.mark_failed',
      'withdrawal_allocation', concat(p_withdrawal_id::text, ':', p_allocation_id::text),
      p_request_id, p_idempotency_key, normalized_reason, 'rejected', 'not_found');
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamptz, NULL::text;
    RETURN;
  END IF;

  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id;
  IF NOT FOUND THEN conflict_category := 'allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR SHARE OF item;
  PERFORM p.id FROM admin_actions_api.withdrawal_allocation_payouts p
    WHERE p.allocation_id=p_allocation_id FOR UPDATE;

  SELECT count(*)::integer, coalesce(sum(a.amount_usd),0),
    count(*) FILTER (WHERE a.amount_usd<=0 OR a.amount_usd>='Infinity'::numeric
      OR a.state NOT IN ('pending','processing','paid','failed','cancelled')
      OR a.method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR length(btrim(a.method_display_name_snapshot)) NOT BETWEEN 1 AND 80
      OR a.method_display_name_snapshot ~ '[[:cntrl:]]'
      OR a.payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$'
      OR a.destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup','account_identifier')
      OR jsonb_typeof(a.destination_data)<>'object')::integer,
    count(*) FILTER (WHERE (a.state='paid') IS DISTINCT FROM EXISTS (
      SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p WHERE p.allocation_id=a.id))::integer
  INTO allocation_count, allocation_total, allocation_invalid, allocation_evidence_mismatch
  FROM public.withdrawal_payout_allocations a WHERE a.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd),0), coalesce(sum(item.cashback_amount),0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL OR mapping.cashback_amount_usd<0
      OR mapping.cashback_amount_usd>='Infinity'::numeric OR item.cashback_amount IS NULL
      OR item.cashback_amount<0 OR item.cashback_amount>='Infinity'::numeric
      OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
  INTO mapped_count, owner_mismatch, reserved_count, mapped_total, current_total, invalid_item_count
  FROM public.withdrawal_request_items mapping
  JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
  JOIN public.cashback_claims claim ON claim.id=item.claim_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_mapping_count
  FROM public.withdrawal_request_items mapping
  JOIN public.withdrawal_request_items other_mapping ON other_mapping.cashback_item_id=mapping.cashback_item_id
    AND other_mapping.withdrawal_request_id<>p_withdrawal_id
  JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id
    AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts
    WHERE allocation_id=p_allocation_id;

  IF conflict_category IS NULL THEN
    conflict_category := CASE
      WHEN w_status<>'processing' OR w_model<>'split' THEN 'parent_not_processing'
      WHEN allocation_row.state<>'processing' THEN 'allocation_not_processing'
      WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_parent_amount'
      WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid>0
        OR allocation_evidence_mismatch>0 OR allocation_total<>w_amount THEN 'invalid_allocations'
      WHEN mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count
        OR invalid_item_count>0 OR other_active_mapping_count>0
        OR mapped_total<>w_amount OR current_total<>mapped_total THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count>0 OR evidence_count>0 THEN 'payout_already_recorded'
      WHEN allocation_row.processing_at IS NULL OR allocation_row.paid_at IS NOT NULL
        OR allocation_row.failed_at IS NOT NULL OR allocation_row.cancelled_at IS NOT NULL
        THEN 'invalid_allocation_lifecycle'
      WHEN NOT (
        (allocation_row.destination_type_snapshot='usdt_wallet'
          AND allocation_row.destination_data ?& array['walletNetwork','walletAddress']
          AND allocation_row.destination_data-array['walletNetwork','walletAddress']='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'walletNetwork')) BETWEEN 2 AND 64
          AND length(btrim(allocation_row.destination_data->>'walletAddress')) BETWEEN 8 AND 256
          AND (allocation_row.destination_data->>'walletAddress') !~ '[[:space:]]')
        OR (allocation_row.destination_type_snapshot='mobile_topup'
          AND allocation_row.destination_data ?& array['phoneNumber','mobileOperator']
          AND allocation_row.destination_data-array['phoneNumber','mobileOperator']='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'phoneNumber')) BETWEEN 6 AND 32
          AND (allocation_row.destination_data->>'phoneNumber') ~ '^\+?[0-9 ()-]+$'
          AND length(regexp_replace(allocation_row.destination_data->>'phoneNumber','[^0-9]','','g'))>=6
          AND length(btrim(allocation_row.destination_data->>'mobileOperator')) BETWEEN 1 AND 100
          AND (allocation_row.destination_data->>'mobileOperator') !~ '[[:cntrl:]]')
        OR (allocation_row.destination_type_snapshot='account_identifier'
          AND allocation_row.destination_data ? 'accountIdentifier'
          AND allocation_row.destination_data-'accountIdentifier'='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'accountIdentifier')) BETWEEN 4 AND 256
          AND (allocation_row.destination_data->>'accountIdentifier') !~ '[[:cntrl:]]'))
        THEN 'malformed_destination'
      ELSE NULL END;
  END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
      response_code=CASE WHEN conflict_category='allocation_not_found' THEN 404 ELSE 409 END,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, idempotency_key, reason, outcome, before_state, error_category)
    VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_failed',
      'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
      p_request_id,p_idempotency_key,normalized_reason,'rejected',
      concat('parent_status=',coalesce(w_status,'unknown'),';allocation_state=',coalesce(allocation_row.state,'unknown')),
      conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category='allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      allocation_row.state, allocation_row.failed_at, NULL::text;
    RETURN;
  END IF;

  failed_timestamp := clock_timestamp();
  INSERT INTO admin_actions_api.withdrawal_allocation_failure_events
    (allocation_id,failure_category,reason,actor_type,actor_reference,actor_email_safe,
     request_id,idempotency_reference,failed_at)
  VALUES (p_allocation_id,p_failure_category,normalized_reason,'cloudflare_access',p_actor_subject,
    nullif(btrim(p_actor_email),''),p_request_id,p_idempotency_key,failed_timestamp);
  UPDATE public.withdrawal_payout_allocations
    SET state='failed', failed_at=failed_timestamp, updated_at=failed_timestamp
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id AND state='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_failed',
    'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
    p_request_id,p_idempotency_key,normalized_reason,'completed',
    concat('parent_status=processing;allocation_state=processing;method=',allocation_row.method_code_snapshot,
      ';allocated_usd=',allocation_row.amount_usd::text),
    concat('parent_status=processing;allocation_state=failed;failure_category=',p_failure_category,
      ';confirmed_no_value_delivered=true'));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'failed_recorded'::text,'failed'::text,failed_timestamp,p_failure_category;
END;
$$;
ALTER FUNCTION admin_actions_api.mark_allocation_failed(
  integer,integer,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.mark_allocation_failed(
  integer,integer,text,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.mark_allocation_failed(
  integer,integer,text,text,text,text,text,text,text,boolean) TO admin_actions;
