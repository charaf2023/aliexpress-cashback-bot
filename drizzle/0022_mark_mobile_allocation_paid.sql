CREATE OR REPLACE VIEW admin_actions_api.withdrawal_allocation_payout_safe AS
SELECT id, allocation_id, allocated_usd_snapshot::text AS allocated_usd_snapshot,
  actual_payout_amount::text AS actual_payout_amount, actual_payout_currency, evidence_type,
  CASE WHEN external_reference IS NULL THEN NULL
    ELSE repeat(chr(8226), 4) || right(external_reference, 6) END AS masked_external_reference,
  actor_type, actor_email_safe, created_at, paid_at,
  exchange_rate::text AS exchange_rate,
  exchange_rate_source,
  exchange_rate_quoted_at
FROM admin_actions_api.withdrawal_allocation_payouts;
ALTER VIEW admin_actions_api.withdrawal_allocation_payout_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_payout_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_allocation_payout_safe TO admin_readonly;

CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category,
  CASE WHEN action_type IN (
      'withdrawal.allocation.destination_reveal',
      'withdrawal.allocation.mark_paid_usdt',
      'withdrawal.allocation.mark_paid_mobile')
    THEN split_part(target_reference, ':', 1) ELSE target_reference END AS withdrawal_reference,
  CASE WHEN action_type IN (
      'withdrawal.allocation.destination_reveal',
      'withdrawal.allocation.mark_paid_usdt',
      'withdrawal.allocation.mark_paid_mobile')
    THEN split_part(target_reference, ':', 2) ELSE NULL END AS allocation_reference
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('withdrawal.start_processing', 'withdrawal.reject',
    'withdrawal.allocation.destination_reveal',
    'withdrawal.allocation.mark_paid_usdt',
    'withdrawal.allocation.mark_paid_mobile')
  AND target_type IN ('withdrawal', 'withdrawal_allocation');
ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

CREATE FUNCTION admin_actions_api.mark_mobile_allocation_paid(
  p_withdrawal_id integer,
  p_allocation_id integer,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text,
  p_allocated_usd_confirmation text,
  p_usd_to_dzd_rate text,
  p_rate_source text,
  p_rate_quoted_at timestamp with time zone,
  p_actual_dzd_amount text,
  p_external_reference text,
  p_confirmed_external_topup boolean
)
RETURNS TABLE(
  result_code text,
  resulting_state text,
  paid_at timestamp with time zone,
  actual_payout_amount text,
  actual_payout_currency text,
  exchange_rate text,
  exchange_rate_source text,
  exchange_rate_quoted_at timestamp with time zone,
  masked_external_reference text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  w_status text;
  w_model text;
  w_amount numeric;
  w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer;
  allocation_invalid integer;
  allocation_total numeric;
  allocation_evidence_mismatch integer;
  mapped_count integer;
  owner_mismatch integer;
  reserved_count integer;
  mapped_total numeric;
  current_total numeric;
  invalid_item_count integer;
  other_active_mapping_count integer;
  legacy_payout_count integer;
  evidence_count integer;
  reused_reference_count integer := 0;
  idem_id integer;
  idem_status text;
  idem_response_code integer;
  allocated_confirmation numeric;
  rate numeric;
  actual_amount numeric;
  expected_amount numeric;
  normalized_source text;
  normalized_reference text;
  paid_timestamp timestamp with time zone;
  conflict_category text;
BEGIN
  normalized_source := btrim(p_rate_source);
  normalized_reference := nullif(btrim(p_external_reference), '');
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_allocation_id IS NULL OR p_allocation_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR p_allocated_usd_confirmation !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$'
    OR p_usd_to_dzd_rate !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?$'
    OR p_actual_dzd_amount !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,2})?$'
    OR length(normalized_source) NOT BETWEEN 2 AND 100 OR normalized_source ~ '[[:cntrl:]]'
    OR p_rate_quoted_at IS NULL OR p_rate_quoted_at > clock_timestamp() + interval '5 minutes'
    OR (normalized_reference IS NOT NULL AND (
      length(normalized_reference) NOT BETWEEN 1 AND 256
      OR normalized_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$'))
    OR p_confirmed_external_topup IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid mobile payout request' USING ERRCODE = '22023';
  END IF;

  allocated_confirmation := p_allocated_usd_confirmation::numeric;
  rate := p_usd_to_dzd_rate::numeric;
  actual_amount := p_actual_dzd_amount::numeric;
  IF allocated_confirmation <= 0 OR allocated_confirmation >= 'Infinity'::numeric
    OR rate <= 0 OR rate >= 'Infinity'::numeric
    OR actual_amount <= 0 OR actual_amount >= 'Infinity'::numeric THEN
    RAISE EXCEPTION 'invalid mobile payout amount' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));
  IF normalized_reference IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
      concat_ws(':', 'mobile.provider_reference', lower(normalized_reference)), 0));
  END IF;

  SELECT id, status, response_code
  INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject
    AND action_type = 'withdrawal.allocation.mark_paid_mobile'
    AND target_type = 'withdrawal_allocation'
    AND target_reference = concat(p_withdrawal_id::text, ':', p_allocation_id::text)
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    SELECT a.state, a.paid_at INTO allocation_row.state, paid_timestamp
    FROM public.withdrawal_payout_allocations a
    WHERE a.id = p_allocation_id AND a.withdrawal_request_id = p_withdrawal_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, allocation_row.state, paid_timestamp,
        NULL::text, NULL::text, NULL::text, NULL::text,
        NULL::timestamp with time zone, NULL::text;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, allocation_row.state, paid_timestamp,
        NULL::text, NULL::text, NULL::text, NULL::text,
        NULL::timestamp with time zone, NULL::text;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, allocation_row.state, paid_timestamp,
        NULL::text, NULL::text, NULL::text, NULL::text,
        NULL::timestamp with time zone, NULL::text;
    END IF;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference,
    idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'withdrawal.allocation.mark_paid_mobile',
    'withdrawal_allocation', concat(p_withdrawal_id::text, ':', p_allocation_id::text),
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT status, allocation_model, requested_amount_usd, user_id
  INTO w_status, w_model, w_amount, w_user_id
  FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 404, completed_at = clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type,
       target_reference, request_id, idempotency_key, reason, outcome, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role,
      'withdrawal.allocation.mark_paid_mobile', 'withdrawal_allocation',
      concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
      p_idempotency_key, left(btrim(p_reason), 500), 'rejected', 'not_found');
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamp with time zone,
      NULL::text, NULL::text, NULL::text, NULL::text,
      NULL::timestamp with time zone, NULL::text;
    RETURN;
  END IF;

  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id = p_withdrawal_id ORDER BY a.id FOR UPDATE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id = p_allocation_id AND withdrawal_request_id = p_withdrawal_id;
  IF NOT FOUND THEN conflict_category := 'allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id = p_withdrawal_id
    ORDER BY item.id FOR SHARE OF item;

  SELECT count(*)::integer, coalesce(sum(a.amount_usd), 0),
    count(*) FILTER (WHERE a.amount_usd <= 0 OR a.amount_usd >= 'Infinity'::numeric
      OR a.state NOT IN ('pending','processing','paid','failed','cancelled')
      OR a.method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR a.payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$'
      OR jsonb_typeof(a.destination_data) <> 'object')::integer,
    count(*) FILTER (WHERE
      (a.state = 'paid') IS DISTINCT FROM EXISTS (
        SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p
        WHERE p.allocation_id = a.id))::integer
  INTO allocation_count, allocation_total, allocation_invalid, allocation_evidence_mismatch
  FROM public.withdrawal_payout_allocations a
  WHERE a.withdrawal_request_id = p_withdrawal_id;

  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state = 'reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd), 0), coalesce(sum(item.cashback_amount), 0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL
      OR mapping.cashback_amount_usd < 0 OR mapping.cashback_amount_usd >= 'Infinity'::numeric
      OR item.cashback_amount IS NULL OR item.cashback_amount < 0
      OR item.cashback_amount >= 'Infinity'::numeric OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
  INTO mapped_count, owner_mismatch, reserved_count, mapped_total, current_total, invalid_item_count
  FROM public.withdrawal_request_items mapping
  JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
  JOIN public.cashback_claims claim ON claim.id = item.claim_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id;

  SELECT count(*)::integer INTO other_active_mapping_count
  FROM public.withdrawal_request_items mapping
  JOIN public.withdrawal_request_items other_mapping
    ON other_mapping.cashback_item_id = mapping.cashback_item_id
    AND other_mapping.withdrawal_request_id <> p_withdrawal_id
  JOIN public.withdrawal_requests other_request
    ON other_request.id = other_mapping.withdrawal_request_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id
    AND other_request.status IN ('requested', 'processing');
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id = p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count
    FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id = p_allocation_id;
  IF normalized_reference IS NOT NULL THEN
    SELECT count(*)::integer INTO reused_reference_count
    FROM admin_actions_api.withdrawal_allocation_payouts existing_payout
    WHERE existing_payout.actual_payout_currency = 'DZD'
      AND lower(existing_payout.external_reference) = lower(normalized_reference)
      AND existing_payout.allocation_id <> p_allocation_id;
  END IF;

  IF conflict_category IS NULL THEN
    expected_amount := round(allocation_row.amount_usd * rate, 2);
    conflict_category := CASE
      WHEN w_status <> 'processing' OR w_model <> 'split' THEN 'parent_not_processing'
      WHEN allocation_row.state <> 'processing' THEN 'allocation_not_processing'
      WHEN w_amount IS NULL OR w_amount <= 0 OR w_amount >= 'Infinity'::numeric
        THEN 'invalid_parent_amount'
      WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid > 0
        OR allocation_evidence_mismatch > 0 OR allocation_total <> w_amount
        THEN 'invalid_allocations'
      WHEN mapped_count < 1 OR owner_mismatch > 0 OR reserved_count <> mapped_count
        OR invalid_item_count > 0 OR other_active_mapping_count > 0
        OR mapped_total <> w_amount OR current_total <> mapped_total
        THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count > 0 OR evidence_count > 0 THEN 'payout_already_recorded'
      WHEN allocation_row.method_code_snapshot <> 'mobile_topup'
        OR allocation_row.destination_type_snapshot <> 'mobile_topup'
        OR allocation_row.payout_currency_snapshot <> 'DZD' THEN 'wrong_method'
      WHEN NOT (jsonb_typeof(allocation_row.destination_data) = 'object'
        AND allocation_row.destination_data ?& array['phoneNumber','mobileOperator']
        AND allocation_row.destination_data - array['phoneNumber','mobileOperator'] = '{}'::jsonb
        AND length(btrim(allocation_row.destination_data->>'phoneNumber')) BETWEEN 6 AND 32
        AND (allocation_row.destination_data->>'phoneNumber') ~ '^\+?[0-9 ()-]+$'
        AND length(regexp_replace(allocation_row.destination_data->>'phoneNumber', '[^0-9]', '', 'g')) >= 6
        AND length(btrim(allocation_row.destination_data->>'mobileOperator')) BETWEEN 1 AND 100
        AND (allocation_row.destination_data->>'mobileOperator') !~ '[[:cntrl:]]')
        THEN 'malformed_destination'
      WHEN allocated_confirmation <> allocation_row.amount_usd THEN 'amount_mismatch'
      WHEN actual_amount <> expected_amount THEN 'amount_mismatch'
      WHEN reused_reference_count > 0 THEN 'provider_reference_reused'
      ELSE NULL END;
  END IF;

  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected',
        response_code = CASE WHEN conflict_category = 'allocation_not_found' THEN 404 ELSE 409 END,
        completed_at = clock_timestamp() WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type,
       target_reference, request_id, idempotency_key, reason, outcome,
       before_state, after_state, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role,
      'withdrawal.allocation.mark_paid_mobile', 'withdrawal_allocation',
      concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
      p_idempotency_key, left(btrim(p_reason), 500), 'rejected',
      concat('parent_status=', coalesce(w_status, 'unknown'),
        ';allocation_state=', coalesce(allocation_row.state, 'unknown')),
      NULL, conflict_category);
    RETURN QUERY SELECT
      CASE WHEN conflict_category = 'allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      allocation_row.state, allocation_row.paid_at, NULL::text, NULL::text,
      NULL::text, NULL::text, NULL::timestamp with time zone, NULL::text;
    RETURN;
  END IF;

  paid_timestamp := clock_timestamp();
  INSERT INTO admin_actions_api.withdrawal_allocation_payouts (
    allocation_id, allocated_usd_snapshot, actual_payout_amount,
    actual_payout_currency, exchange_rate, exchange_rate_source,
    exchange_rate_quoted_at, evidence_type, external_reference,
    actor_type, actor_reference, actor_email_safe, request_id,
    idempotency_reference, paid_at
  ) VALUES (
    p_allocation_id, allocation_row.amount_usd, actual_amount,
    'DZD', rate, normalized_source, p_rate_quoted_at, 'mobile_topup', normalized_reference,
    'cloudflare_access', p_actor_subject, nullif(btrim(p_actor_email), ''),
    p_request_id, p_idempotency_key, paid_timestamp
  );

  UPDATE public.withdrawal_payout_allocations
  SET state = 'paid', paid_at = paid_timestamp, updated_at = paid_timestamp
  WHERE id = p_allocation_id AND withdrawal_request_id = p_withdrawal_id
    AND state = 'processing';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allocation state changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject, actor_email, actor_role, action_type, target_type,
     target_reference, request_id, idempotency_key, reason, outcome,
     before_state, after_state)
  VALUES (p_actor_subject, p_actor_email, p_actor_role,
    'withdrawal.allocation.mark_paid_mobile', 'withdrawal_allocation',
    concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
    p_idempotency_key, left(btrim(p_reason), 500), 'completed',
    concat('parent_status=processing;allocation_state=processing;method=mobile_topup;',
      'allocated_usd=', allocation_row.amount_usd::text),
    concat('parent_status=processing;allocation_state=paid;method=mobile_topup;',
      'actual_dzd=', actual_amount::text, ';usd_to_dzd_rate=', rate::text,
      ';rate_source=', normalized_source,
      CASE WHEN normalized_reference IS NULL THEN ';provider_reference=absent'
        ELSE concat(';reference_suffix=', right(normalized_reference, 6)) END));

  UPDATE admin_actions_api.admin_action_idempotency
  SET status = 'completed', response_code = 200, completed_at = clock_timestamp()
  WHERE id = idem_id;

  RETURN QUERY SELECT 'paid_recorded'::text, 'paid'::text, paid_timestamp,
    actual_amount::text, 'DZD'::text, rate::text, normalized_source,
    p_rate_quoted_at,
    CASE WHEN normalized_reference IS NULL THEN NULL::text
      ELSE repeat(chr(8226), 4) || right(normalized_reference, 6) END;
END;
$$;

ALTER FUNCTION admin_actions_api.mark_mobile_allocation_paid(
  integer, integer, text, text, text, text, text, text, text, text,
  text, timestamp with time zone, text, text, boolean)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.mark_mobile_allocation_paid(
  integer, integer, text, text, text, text, text, text, text, text,
  text, timestamp with time zone, text, text, boolean)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.mark_mobile_allocation_paid(
  integer, integer, text, text, text, text, text, text, text, text,
  text, timestamp with time zone, text, text, boolean)
  TO admin_actions;
