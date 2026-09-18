CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('withdrawal.start_processing', 'withdrawal.reject')
  AND target_type = 'withdrawal';

ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

GRANT UPDATE (status, rejected_at, updated_at) ON public.withdrawal_requests
  TO admin_action_executor;
GRANT UPDATE (state, updated_at) ON public.cashback_items
  TO admin_action_executor;
GRANT INSERT (user_id, event_type, dedupe_key, payload)
  ON public.customer_notification_outbox TO admin_action_executor;
GRANT USAGE ON SEQUENCE public.customer_notification_outbox_id_seq
  TO admin_action_executor;

CREATE OR REPLACE FUNCTION admin_actions_api.reject_withdrawal(
  p_withdrawal_id integer,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text
)
RETURNS TABLE(
  result_code text,
  resulting_status text,
  rejected_at timestamp with time zone,
  released_item_count integer,
  released_amount_usd text,
  notification_queued boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  w_status text;
  w_user_id integer;
  w_amount numeric;
  w_rejected_at timestamp with time zone;
  idem_id integer;
  idem_status text;
  idem_response_code integer;
  mapped_count integer;
  owner_mismatch_count integer;
  reserved_count integer;
  invalid_amount_count integer;
  mapped_total numeric;
  current_total numeric;
  payout_count integer;
  other_active_mapping_count integer;
  notification_count integer;
  updated_item_count integer;
  outbox_inserted_count integer := 0;
  conflict_category text;
BEGIN
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
     OR p_actor_subject IS NULL OR length(p_actor_subject) = 0
     OR p_request_id IS NULL OR length(p_request_id) = 0
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) < 16
     OR length(p_idempotency_key) > 128
     OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
     OR p_reason IS NULL OR length(btrim(p_reason)) < 3
     OR length(p_reason) > 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));

  SELECT id, status, response_code
  INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject
    AND action_type = 'withdrawal.reject'
    AND target_type = 'withdrawal'
    AND target_reference = p_withdrawal_id::text
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    SELECT w.status, w.rejected_at
    INTO w_status, w_rejected_at
    FROM public.withdrawal_requests w
    WHERE w.id = p_withdrawal_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, w_status, w_rejected_at,
        0::integer, NULL::text, false;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, w_status, w_rejected_at,
        0::integer, NULL::text, false;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, w_status, w_rejected_at,
        0::integer, NULL::text, false;
    END IF;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference,
    idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'withdrawal.reject', 'withdrawal', p_withdrawal_id::text,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT w.status, w.user_id, w.requested_amount_usd, w.rejected_at
  INTO w_status, w_user_id, w_amount, w_rejected_at
  FROM public.withdrawal_requests w
  WHERE w.id = p_withdrawal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 404,
        completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.reject', 'withdrawal',
      p_withdrawal_id::text, p_request_id, p_idempotency_key,
      left(btrim(p_reason), 500), 'rejected', 'not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamp with time zone,
      0::integer, NULL::text, false;
    RETURN;
  END IF;

  PERFORM item.id
  FROM public.withdrawal_request_items mapping
  INNER JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id
  ORDER BY item.id
  FOR UPDATE OF item;

  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state = 'reserved_for_withdrawal')::integer,
    count(*) FILTER (
      WHERE mapping.cashback_amount_usd IS NULL
        OR mapping.cashback_amount_usd < 0
        OR mapping.cashback_amount_usd = 'NaN'::numeric
        OR item.cashback_amount IS NULL
        OR item.cashback_amount < 0
        OR item.cashback_amount = 'NaN'::numeric
        OR item.source_currency IS DISTINCT FROM 'USD'
        OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd
        OR mapping.cashback_amount_usd >= 'Infinity'::numeric
        OR item.cashback_amount >= 'Infinity'::numeric
    )::integer,
    coalesce(sum(mapping.cashback_amount_usd), 0),
    coalesce(sum(item.cashback_amount), 0)
  INTO mapped_count, owner_mismatch_count, reserved_count,
    invalid_amount_count, mapped_total, current_total
  FROM public.withdrawal_request_items mapping
  INNER JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
  INNER JOIN public.cashback_claims claim ON claim.id = item.claim_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id;

  SELECT count(*)::integer INTO payout_count
  FROM public.withdrawal_payouts
  WHERE withdrawal_request_id = p_withdrawal_id;

  SELECT count(*)::integer INTO other_active_mapping_count
  FROM public.withdrawal_request_items mapping
  INNER JOIN public.withdrawal_request_items other_mapping
    ON other_mapping.cashback_item_id = mapping.cashback_item_id
    AND other_mapping.withdrawal_request_id <> p_withdrawal_id
  INNER JOIN public.withdrawal_requests other_request
    ON other_request.id = other_mapping.withdrawal_request_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id
    AND other_request.status IN ('requested', 'processing');

  SELECT count(*)::integer INTO notification_count
  FROM public.customer_notification_outbox
  WHERE dedupe_key = concat('withdrawal_rejected:', p_withdrawal_id::text);

  conflict_category := CASE
    WHEN w_status <> 'requested' THEN 'not_requested'
    WHEN w_amount IS NULL OR w_amount <= 0 OR w_amount >= 'Infinity'::numeric THEN 'invalid_requested_amount'
    WHEN mapped_count < 1 THEN 'missing_mappings'
    WHEN owner_mismatch_count > 0 THEN 'customer_mismatch'
    WHEN other_active_mapping_count > 0 THEN 'other_active_mapping'
    WHEN reserved_count <> mapped_count THEN 'item_not_reserved'
    WHEN invalid_amount_count > 0 THEN 'invalid_item_amount'
    WHEN mapped_total <> w_amount THEN 'mapping_sum_mismatch'
    WHEN current_total <> mapped_total THEN 'cashback_sum_mismatch'
    WHEN payout_count > 0 THEN 'payout_exists'
    WHEN notification_count > 0 THEN 'notification_already_exists'
    ELSE NULL
  END;

  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 409,
        completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, after_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.reject', 'withdrawal',
      p_withdrawal_id::text, p_request_id, p_idempotency_key,
      left(btrim(p_reason), 500), 'rejected', w_status, w_status, conflict_category
    );
    RETURN QUERY SELECT 'conflict'::text, w_status, w_rejected_at,
      0::integer, NULL::text, false;
    RETURN;
  END IF;

  UPDATE public.cashback_items item
  SET state = 'available', updated_at = pg_catalog.clock_timestamp()
  FROM public.withdrawal_request_items mapping
  WHERE mapping.withdrawal_request_id = p_withdrawal_id
    AND mapping.cashback_item_id = item.id
    AND item.state = 'reserved_for_withdrawal';
  GET DIAGNOSTICS updated_item_count = ROW_COUNT;

  IF updated_item_count <> mapped_count THEN
    RAISE EXCEPTION 'cashback release count changed' USING ERRCODE = '40001';
  END IF;

  UPDATE public.withdrawal_requests
  SET status = 'rejected', rejected_at = pg_catalog.clock_timestamp(),
    updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_withdrawal_id AND status = 'requested'
  RETURNING withdrawal_requests.rejected_at INTO w_rejected_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal state changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.customer_notification_outbox (
    user_id, event_type, dedupe_key, payload
  ) VALUES (
    w_user_id,
    'withdrawal_rejected',
    concat('withdrawal_rejected:', p_withdrawal_id::text),
    pg_catalog.json_build_object(
      'kind', 'withdrawal_rejected',
      'amount', w_amount::text
    )::text
  ) ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS outbox_inserted_count = ROW_COUNT;

  IF outbox_inserted_count <> 1 THEN
    RAISE EXCEPTION 'withdrawal rejection notification was not queued'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit (
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state
  ) VALUES (
    p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.reject', 'withdrawal',
    p_withdrawal_id::text, p_request_id, p_idempotency_key,
    left(btrim(p_reason), 500), 'completed',
    concat('status=requested;amount_usd=', w_amount::text,
      ';mapped_items=', mapped_count::text),
    concat('status=rejected;released_amount_usd=', mapped_total::text,
      ';released_items=', mapped_count::text,
      ';notification_queued=true')
  );

  UPDATE admin_actions_api.admin_action_idempotency
  SET status = 'completed', response_code = 200,
    completed_at = pg_catalog.clock_timestamp()
  WHERE id = idem_id;

  RETURN QUERY SELECT 'withdrawal_rejected'::text, 'rejected'::text,
    w_rejected_at, mapped_count, mapped_total::text, true;
END;
$$;

ALTER FUNCTION admin_actions_api.reject_withdrawal(integer, text, text, text, text, text, text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.reject_withdrawal(integer, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.reject_withdrawal(integer, text, text, text, text, text, text) TO admin_actions;
