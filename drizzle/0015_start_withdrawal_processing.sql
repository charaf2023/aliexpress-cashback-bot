CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type = 'withdrawal.start_processing'
  AND target_type = 'withdrawal';

ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

GRANT USAGE ON SCHEMA public TO admin_action_executor;
GRANT SELECT ON public.withdrawal_requests, public.withdrawal_request_items,
  public.cashback_items, public.cashback_claims, public.withdrawal_payouts
  TO admin_action_executor;
GRANT UPDATE (status, processing_at, updated_at) ON public.withdrawal_requests
  TO admin_action_executor;
-- PostgreSQL requires column UPDATE privilege for SELECT ... FOR UPDATE.
-- The isolated NOLOGIN executor uses this privilege only for reserved-item locks.
GRANT UPDATE (updated_at) ON public.cashback_items TO admin_action_executor;

CREATE OR REPLACE FUNCTION admin_actions_api.start_withdrawal_processing(
  p_withdrawal_id integer,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text
)
RETURNS TABLE(result_code text, resulting_status text, processing_at timestamp with time zone)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  w_status text;
  w_user_id integer;
  w_amount numeric;
  w_method text;
  w_wallet_address text;
  w_wallet_network text;
  w_phone_number text;
  w_processing_at timestamp with time zone;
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
    AND action_type = 'withdrawal.start_processing'
    AND target_type = 'withdrawal'
    AND target_reference = p_withdrawal_id::text
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    SELECT w.status, w.processing_at INTO w_status, w_processing_at
    FROM public.withdrawal_requests w
    WHERE w.id = p_withdrawal_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, w_status, w_processing_at;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, w_status, w_processing_at;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, w_status, w_processing_at;
    END IF;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference,
    idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'withdrawal.start_processing', 'withdrawal', p_withdrawal_id::text,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT w.status, w.user_id, w.requested_amount_usd, w.payout_method,
    w.wallet_address, w.wallet_network, w.phone_number, w.processing_at
  INTO w_status, w_user_id, w_amount, w_method,
    w_wallet_address, w_wallet_network, w_phone_number, w_processing_at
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
      p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.start_processing', 'withdrawal',
      p_withdrawal_id::text, p_request_id, p_idempotency_key,
      left(btrim(p_reason), 500), 'rejected', 'not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamp with time zone;
    RETURN;
  END IF;

  PERFORM item.id
  FROM public.withdrawal_request_items mapping
  INNER JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id
  ORDER BY item.id
  FOR UPDATE OF item;

  -- The request FOR UPDATE lock blocks concurrent FK-backed payout inserts.
  -- Existing payouts are checked without granting payout mutation privileges.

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
    WHEN w_method NOT IN ('usdt_wallet', 'mobile_topup') THEN 'unsupported_method'
    WHEN w_method = 'usdt_wallet' AND (
      w_wallet_address IS NULL OR length(btrim(w_wallet_address)) < 8
      OR w_wallet_network IS NULL OR length(btrim(w_wallet_network)) < 2
    ) THEN 'incomplete_destination'
    WHEN w_method = 'mobile_topup' AND (
      w_phone_number IS NULL OR length(btrim(w_phone_number)) < 6
    ) THEN 'incomplete_destination'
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
      p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.start_processing', 'withdrawal',
      p_withdrawal_id::text, p_request_id, p_idempotency_key,
      left(btrim(p_reason), 500), 'rejected', w_status, w_status, conflict_category
    );
    RETURN QUERY SELECT 'conflict'::text, w_status, w_processing_at;
    RETURN;
  END IF;

  UPDATE public.withdrawal_requests
  SET status = 'processing',
    processing_at = pg_catalog.clock_timestamp(),
    updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_withdrawal_id
    AND status = 'requested'
  RETURNING withdrawal_requests.processing_at INTO w_processing_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'withdrawal state changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit (
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state
  ) VALUES (
    p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.start_processing', 'withdrawal',
    p_withdrawal_id::text, p_request_id, p_idempotency_key,
    left(btrim(p_reason), 500), 'completed',
    concat('status=requested;amount_usd=', w_amount::text),
    concat('status=processing;amount_usd=', w_amount::text)
  );

  UPDATE admin_actions_api.admin_action_idempotency
  SET status = 'completed', response_code = 200,
    completed_at = pg_catalog.clock_timestamp()
  WHERE id = idem_id;

  RETURN QUERY SELECT 'processing_started'::text, 'processing'::text, w_processing_at;
END;
$$;

ALTER FUNCTION admin_actions_api.start_withdrawal_processing(integer, text, text, text, text, text, text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.start_withdrawal_processing(integer, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.start_withdrawal_processing(integer, text, text, text, text, text, text) TO admin_actions;
