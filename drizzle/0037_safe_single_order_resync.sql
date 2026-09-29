-- Phase 3D.3: finance-only single-order resync using the shared reconciliation boundary.

CREATE TABLE admin_actions_api.order_resync_attempts (
  id bigserial PRIMARY KEY,
  idempotency_id integer NOT NULL UNIQUE
    REFERENCES admin_actions_api.admin_action_idempotency(id) ON DELETE CASCADE,
  parent_order_id text NOT NULL,
  actor_subject text NOT NULL,
  actor_email text,
  actor_role text NOT NULL CHECK (actor_role = 'finance'),
  request_id text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('fetching', 'completed')),
  lease_expires_at timestamptz NOT NULL,
  provider_observed_at timestamptz,
  normalized_response_hash text CHECK (
    normalized_response_hash IS NULL OR normalized_response_hash ~ '^[0-9a-f]{64}$'
  ),
  result_code text CHECK (result_code IS NULL OR result_code IN (
    'UPDATED', 'NO_CHANGE', 'NOT_FOUND', 'NEEDS_FINANCIAL_RECONCILIATION',
    'IDENTITY_CONFLICT', 'STALE_PROVIDER_RESPONSE', 'PROVIDER_UNAVAILABLE',
    'RATE_LIMITED', 'MALFORMED_PROVIDER_RESPONSE', 'COOLDOWN'
  )),
  claim_before text,
  claim_after text,
  changed_order_count integer NOT NULL DEFAULT 0 CHECK (changed_order_count >= 0),
  items_created integer NOT NULL DEFAULT 0 CHECK (items_created >= 0),
  items_settled integer NOT NULL DEFAULT 0 CHECK (items_settled >= 0),
  items_cancelled integer NOT NULL DEFAULT 0 CHECK (items_cancelled >= 0),
  items_reversed integer NOT NULL DEFAULT 0 CHECK (items_reversed >= 0),
  settlement_issues integer NOT NULL DEFAULT 0 CHECK (settlement_issues >= 0),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
  changed_fields text[] NOT NULL DEFAULT '{}'::text[],
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE INDEX order_resync_attempts_parent_started_idx
  ON admin_actions_api.order_resync_attempts(parent_order_id, started_at DESC, id DESC);
ALTER TABLE admin_actions_api.order_resync_attempts OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.order_resync_attempts_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON TABLE admin_actions_api.order_resync_attempts
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE admin_actions_api.order_resync_attempts_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
GRANT INSERT, SELECT, UPDATE ON admin_actions_api.order_resync_attempts TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE admin_actions_api.order_resync_attempts_id_seq TO admin_action_executor;

CREATE VIEW admin_actions_api.order_resync_action_safe AS
SELECT a.parent_order_id, a.actor_email, a.actor_role, a.request_id, a.reason,
  a.result_code, a.claim_before, a.claim_after, a.changed_order_count,
  a.items_created, a.items_settled, a.items_cancelled, a.items_reversed,
  a.settlement_issues, a.warnings, a.changed_fields, a.started_at,
  a.completed_at
FROM admin_actions_api.order_resync_attempts a;
ALTER VIEW admin_actions_api.order_resync_action_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.order_resync_action_safe FROM PUBLIC, admin_actions, bot_replacement_actions;
GRANT SELECT ON admin_actions_api.order_resync_action_safe TO admin_readonly;

CREATE FUNCTION admin_actions_api.prepare_order_resync(
  p_parent_order_id text,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text,
  p_confirm_resync boolean
)
RETURNS TABLE(
  result_code text,
  attempt_id bigint,
  stored_outcome text,
  cooldown_until timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_reason text := btrim(p_reason);
  v_idempotency admin_actions_api.admin_action_idempotency%ROWTYPE;
  v_attempt admin_actions_api.order_resync_attempts%ROWTYPE;
  v_cooldown_until timestamptz;
BEGIN
  IF p_parent_order_id IS NULL OR p_parent_order_id !~ '^\d{10,30}$'
     OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
     OR p_actor_role <> 'finance'
     OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
     OR length(v_reason) NOT BETWEEN 3 AND 500 OR v_reason ~ '[[:cntrl:]]'
     OR p_confirm_resync IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid_order_resync_request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('order-resync-gate:' || p_parent_order_id, 0)
  );

  SELECT * INTO v_idempotency
  FROM admin_actions_api.admin_action_idempotency i
  WHERE i.actor_subject = p_actor_subject
    AND i.action_type = 'order.resync'
    AND i.target_type = 'order'
    AND i.target_reference = p_parent_order_id
    AND i.idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    SELECT * INTO v_attempt
    FROM admin_actions_api.order_resync_attempts a
    WHERE a.idempotency_id = v_idempotency.id
    FOR UPDATE;
    IF v_attempt.id IS NULL THEN
      RAISE EXCEPTION 'order_resync_idempotency_inconsistent';
    END IF;
    IF v_attempt.status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, v_attempt.id,
        v_attempt.result_code, NULL::timestamptz;
      RETURN;
    END IF;
    IF v_attempt.lease_expires_at > v_now THEN
      RETURN QUERY SELECT 'in_progress'::text, v_attempt.id,
        NULL::text, v_attempt.lease_expires_at;
      RETURN;
    END IF;
    UPDATE admin_actions_api.order_resync_attempts
      SET request_id = p_request_id, lease_expires_at = v_now + interval '2 minutes',
        started_at = v_now
      WHERE id = v_attempt.id;
    UPDATE admin_actions_api.admin_action_idempotency
      SET request_id = p_request_id, status = 'in_progress', response_code = NULL,
        completed_at = NULL
      WHERE id = v_idempotency.id;
    RETURN QUERY SELECT 'ready'::text, v_attempt.id, NULL::text,
      (v_now + interval '2 minutes');
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency(
    actor_subject, action_type, target_type, target_reference,
    idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'order.resync', 'order', p_parent_order_id,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING * INTO v_idempotency;

  IF NOT EXISTS (
    SELECT 1 FROM public.cashback_claims c WHERE c.order_id = p_parent_order_id
  ) THEN
    INSERT INTO admin_actions_api.order_resync_attempts(
      idempotency_id, parent_order_id, actor_subject, actor_email, actor_role,
      request_id, reason, status, lease_expires_at, result_code, completed_at
    ) VALUES (
      v_idempotency.id, p_parent_order_id, p_actor_subject,
      nullif(btrim(p_actor_email), ''), p_actor_role, p_request_id, v_reason,
      'completed', v_now, 'NOT_FOUND', v_now
    ) RETURNING id INTO v_attempt.id;
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'completed', response_code = 404, completed_at = v_now
      WHERE id = v_idempotency.id;
    INSERT INTO admin_actions_api.admin_action_audit(
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, after_state, error_category
    ) VALUES (
      p_actor_subject, nullif(btrim(p_actor_email), ''), p_actor_role,
      'order.resync', 'order', p_parent_order_id, p_request_id,
      p_idempotency_key, v_reason, 'rejected', 'local_order=missing',
      'result=NOT_FOUND', 'local_order_not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, v_attempt.id,
      'NOT_FOUND'::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT max(
    CASE
      WHEN a.status = 'fetching' AND a.lease_expires_at > v_now
        THEN a.lease_expires_at
      ELSE a.started_at + interval '60 seconds'
    END
  ) INTO v_cooldown_until
  FROM admin_actions_api.order_resync_attempts a
  WHERE a.parent_order_id = p_parent_order_id
    AND (
      a.started_at > v_now - interval '60 seconds'
      OR (a.status = 'fetching' AND a.lease_expires_at > v_now)
    );

  IF v_cooldown_until IS NOT NULL AND v_cooldown_until > v_now THEN
    INSERT INTO admin_actions_api.order_resync_attempts(
      idempotency_id, parent_order_id, actor_subject, actor_email, actor_role,
      request_id, reason, status, lease_expires_at, result_code, completed_at
    ) VALUES (
      v_idempotency.id, p_parent_order_id, p_actor_subject,
      nullif(btrim(p_actor_email), ''), p_actor_role, p_request_id, v_reason,
      'completed', v_now, 'COOLDOWN', v_now
    ) RETURNING id INTO v_attempt.id;
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'completed', response_code = 409, completed_at = v_now
      WHERE id = v_idempotency.id;
    INSERT INTO admin_actions_api.admin_action_audit(
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, after_state, error_category
    ) VALUES (
      p_actor_subject, nullif(btrim(p_actor_email), ''), p_actor_role,
      'order.resync', 'order', p_parent_order_id, p_request_id,
      p_idempotency_key, v_reason, 'rejected', 'local_order=known',
      'result=COOLDOWN', 'manual_resync_cooldown'
    );
    RETURN QUERY SELECT 'cooldown'::text, v_attempt.id,
      'COOLDOWN'::text, v_cooldown_until;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.order_resync_attempts(
    idempotency_id, parent_order_id, actor_subject, actor_email, actor_role,
    request_id, reason, status, lease_expires_at
  ) VALUES (
    v_idempotency.id, p_parent_order_id, p_actor_subject,
    nullif(btrim(p_actor_email), ''), p_actor_role, p_request_id, v_reason,
    'fetching', v_now + interval '2 minutes'
  ) RETURNING id INTO v_attempt.id;

  RETURN QUERY SELECT 'ready'::text, v_attempt.id, NULL::text,
    (v_now + interval '2 minutes');
END;
$$;

CREATE FUNCTION admin_actions_api.complete_order_resync_failure(
  p_attempt_id bigint,
  p_actor_subject text,
  p_request_id text,
  p_result_code text,
  p_normalized_response_hash text DEFAULT NULL
)
RETURNS TABLE(result_code text, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_attempt admin_actions_api.order_resync_attempts%ROWTYPE;
  v_idempotency admin_actions_api.admin_action_idempotency%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_http integer;
BEGIN
  IF p_attempt_id < 1
     OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
     OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR p_result_code NOT IN ('NOT_FOUND', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED', 'MALFORMED_PROVIDER_RESPONSE', 'IDENTITY_CONFLICT')
     OR (p_normalized_response_hash IS NOT NULL AND p_normalized_response_hash !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'invalid_order_resync_failure' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_attempt FROM admin_actions_api.order_resync_attempts
    WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR v_attempt.actor_subject <> p_actor_subject THEN
    RAISE EXCEPTION 'order_resync_attempt_not_found';
  END IF;
  IF v_attempt.status = 'completed' THEN
    RETURN QUERY SELECT v_attempt.result_code, true;
    RETURN;
  END IF;
  IF v_attempt.request_id <> p_request_id THEN
    RAISE EXCEPTION 'order_resync_request_mismatch';
  END IF;

  SELECT * INTO v_idempotency FROM admin_actions_api.admin_action_idempotency
    WHERE id = v_attempt.idempotency_id FOR UPDATE;
  v_http := CASE p_result_code WHEN 'NOT_FOUND' THEN 404 WHEN 'RATE_LIMITED' THEN 429
    WHEN 'IDENTITY_CONFLICT' THEN 409
    WHEN 'MALFORMED_PROVIDER_RESPONSE' THEN 502 ELSE 503 END;

  UPDATE admin_actions_api.order_resync_attempts
    SET status = 'completed', result_code = p_result_code,
      normalized_response_hash = p_normalized_response_hash,
      completed_at = v_now
    WHERE id = v_attempt.id;
  UPDATE admin_actions_api.admin_action_idempotency
    SET status = 'completed', response_code = v_http, completed_at = v_now
    WHERE id = v_idempotency.id;
  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state, error_category
  ) VALUES (
    v_attempt.actor_subject, v_attempt.actor_email, v_attempt.actor_role,
    'order.resync', 'order', v_attempt.parent_order_id, v_attempt.request_id,
    v_idempotency.idempotency_key, v_attempt.reason,
    CASE WHEN p_result_code = 'NOT_FOUND' THEN 'completed' ELSE 'failed' END,
    'local_order=known', concat('result=', p_result_code,
      CASE WHEN p_normalized_response_hash IS NULL THEN '' ELSE ';response_hash=' || p_normalized_response_hash END),
    lower(p_result_code)
  );
  RETURN QUERY SELECT p_result_code, false;
END;
$$;

CREATE FUNCTION admin_actions_api.complete_order_resync(
  p_attempt_id bigint,
  p_actor_subject text,
  p_request_id text,
  p_observed_at timestamptz,
  p_expected_tracking_id text,
  p_expected_ship_to_country text,
  p_customer_share_bps integer,
  p_normalized_response_hash text,
  p_orders jsonb
)
RETURNS TABLE(
  result_code text,
  replayed boolean,
  claim_before text,
  claim_after text,
  changed_order_count integer,
  items_created integer,
  items_settled integer,
  items_cancelled integer,
  items_reversed integer,
  settlement_issues integer,
  warnings jsonb,
  changed_fields text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_attempt admin_actions_api.order_resync_attempts%ROWTYPE;
  v_idempotency admin_actions_api.admin_action_idempotency%ROWTYPE;
  v_reconciliation record;
  v_now timestamptz := clock_timestamp();
  v_before_orders jsonb;
  v_after_orders jsonb;
  v_before_provider text;
  v_after_provider text;
  v_before_cashback text;
  v_after_cashback text;
  v_changed_fields text[] := '{}'::text[];
  v_result text;
  v_error text;
  v_error_result text;
BEGIN
  IF p_attempt_id < 1
     OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
     OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR p_observed_at IS NULL OR p_observed_at > v_now + interval '5 minutes'
     OR p_expected_tracking_id !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_expected_ship_to_country !~ '^[A-Z]{2}$'
     OR p_customer_share_bps NOT BETWEEN 1 AND 10000
     OR p_normalized_response_hash !~ '^[0-9a-f]{64}$'
     OR p_orders IS NULL OR jsonb_typeof(p_orders) <> 'array'
     OR jsonb_array_length(p_orders) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid_order_resync_completion' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_attempt FROM admin_actions_api.order_resync_attempts
    WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR v_attempt.actor_subject <> p_actor_subject THEN
    RAISE EXCEPTION 'order_resync_attempt_not_found';
  END IF;
  IF v_attempt.status = 'completed' THEN
    RETURN QUERY SELECT v_attempt.result_code, true, v_attempt.claim_before,
      v_attempt.claim_after, v_attempt.changed_order_count, v_attempt.items_created,
      v_attempt.items_settled, v_attempt.items_cancelled, v_attempt.items_reversed,
      v_attempt.settlement_issues, v_attempt.warnings, v_attempt.changed_fields;
    RETURN;
  END IF;
  IF v_attempt.request_id <> p_request_id THEN
    RAISE EXCEPTION 'order_resync_request_mismatch';
  END IF;
  SELECT * INTO v_idempotency FROM admin_actions_api.admin_action_idempotency
    WHERE id = v_attempt.idempotency_id FOR UPDATE;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('order-reconciliation:' || v_attempt.parent_order_id, 0)
  );

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'subOrderId', ao.sub_order_id, 'orderId', ao.order_id,
      'trackingId', ao.tracking_id, 'shipToCountry', ao.ship_to_country,
      'orderStatus', ao.order_status, 'orderPlatform', ao.order_platform,
      'productId', ao.product_id, 'productTitle', ao.product_title,
      'productCount', ao.product_count, 'settledCurrency', ao.settled_currency,
      'paidAmount', ao.paid_amount, 'commissionRate', ao.commission_rate,
      'estimatedPaidCommission', ao.estimated_paid_commission,
      'estimatedFinishedCommission', ao.estimated_finished_commission,
      'finishedAmount', ao.finished_amount, 'paidTime', ao.paid_time,
      'finishedTime', ao.finished_time,
      'completedSettlementTime', ao.completed_settlement_time,
      'createdTime', ao.created_time
    ) ORDER BY ao.sub_order_id), '[]'::jsonb),
    string_agg(DISTINCT ao.order_status, ',' ORDER BY ao.order_status)
    INTO v_before_orders, v_before_provider
  FROM public.affiliate_orders ao
  WHERE ao.order_id = v_attempt.parent_order_id;
  SELECT string_agg(DISTINCT ci.state, ',' ORDER BY ci.state)
    INTO v_before_cashback
  FROM public.cashback_items ci
  JOIN public.cashback_claims c ON c.id = ci.claim_id
  WHERE c.order_id = v_attempt.parent_order_id;

  BEGIN
    SELECT * INTO v_reconciliation
    FROM order_reconciliation_api.reconcile_parent_order(
      v_attempt.parent_order_id, p_observed_at, p_expected_tracking_id,
      p_expected_ship_to_country, p_customer_share_bps, 'manual_future', p_orders
    );
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    v_error_result := CASE
      WHEN v_error IN ('provider_sub_order_parent_conflict', 'provider_order_identity_conflict')
        THEN 'IDENTITY_CONFLICT'
      WHEN v_error IN ('invalid_order_reconciliation_input', 'invalid_order_reconciliation_shape',
        'invalid_order_reconciliation_value', 'duplicate_provider_sub_order')
        THEN 'MALFORMED_PROVIDER_RESPONSE'
      ELSE NULL END;
    IF v_error_result IS NULL THEN RAISE; END IF;
  END;

  IF v_error_result IS NOT NULL THEN
    UPDATE admin_actions_api.order_resync_attempts
      SET status = 'completed', provider_observed_at = p_observed_at,
        normalized_response_hash = p_normalized_response_hash,
        result_code = v_error_result, completed_at = v_now
      WHERE id = v_attempt.id;
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'completed', response_code = 409, completed_at = v_now
      WHERE id = v_idempotency.id;
    INSERT INTO admin_actions_api.admin_action_audit(
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, after_state, error_category
    ) VALUES (
      v_attempt.actor_subject, v_attempt.actor_email, v_attempt.actor_role,
      'order.resync', 'order', v_attempt.parent_order_id, v_attempt.request_id,
      v_idempotency.idempotency_key, v_attempt.reason, 'rejected',
      concat('provider_status=', coalesce(v_before_provider, 'none'),
        ';cashback_state=', coalesce(v_before_cashback, 'none')),
      concat('result=', v_error_result, ';response_hash=', p_normalized_response_hash),
      lower(v_error_result)
    );
    RETURN QUERY SELECT v_error_result, false, NULL::text, NULL::text,
      0, 0, 0, 0, 0, 0, '[]'::jsonb, '{}'::text[];
    RETURN;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'subOrderId', ao.sub_order_id, 'orderId', ao.order_id,
      'trackingId', ao.tracking_id, 'shipToCountry', ao.ship_to_country,
      'orderStatus', ao.order_status, 'orderPlatform', ao.order_platform,
      'productId', ao.product_id, 'productTitle', ao.product_title,
      'productCount', ao.product_count, 'settledCurrency', ao.settled_currency,
      'paidAmount', ao.paid_amount, 'commissionRate', ao.commission_rate,
      'estimatedPaidCommission', ao.estimated_paid_commission,
      'estimatedFinishedCommission', ao.estimated_finished_commission,
      'finishedAmount', ao.finished_amount, 'paidTime', ao.paid_time,
      'finishedTime', ao.finished_time,
      'completedSettlementTime', ao.completed_settlement_time,
      'createdTime', ao.created_time
    ) ORDER BY ao.sub_order_id), '[]'::jsonb),
    string_agg(DISTINCT ao.order_status, ',' ORDER BY ao.order_status)
    INTO v_after_orders, v_after_provider
  FROM public.affiliate_orders ao
  WHERE ao.order_id = v_attempt.parent_order_id;
  SELECT string_agg(DISTINCT ci.state, ',' ORDER BY ci.state)
    INTO v_after_cashback
  FROM public.cashback_items ci
  JOIN public.cashback_claims c ON c.id = ci.claim_id
  WHERE c.order_id = v_attempt.parent_order_id;

  IF v_before_orders IS DISTINCT FROM v_after_orders THEN
    v_changed_fields := array_append(v_changed_fields, 'provider_order_fields');
  ELSIF v_reconciliation.changed_order_count > 0 THEN
    v_changed_fields := array_append(v_changed_fields, 'last_synced_at');
  END IF;
  IF v_reconciliation.claim_before IS DISTINCT FROM v_reconciliation.claim_after THEN
    v_changed_fields := array_append(v_changed_fields, 'claim_status');
  END IF;
  IF v_reconciliation.items_created > 0 THEN v_changed_fields := array_append(v_changed_fields, 'cashback_items_created'); END IF;
  IF v_reconciliation.items_settled > 0 THEN v_changed_fields := array_append(v_changed_fields, 'cashback_items_settled'); END IF;
  IF v_reconciliation.items_cancelled > 0 THEN v_changed_fields := array_append(v_changed_fields, 'cashback_items_cancelled'); END IF;
  IF v_reconciliation.items_reversed > 0 THEN v_changed_fields := array_append(v_changed_fields, 'cashback_items_reversed'); END IF;

  v_result := CASE
    WHEN v_reconciliation.result_code = 'needs_review' THEN 'NEEDS_FINANCIAL_RECONCILIATION'
    WHEN v_reconciliation.result_code = 'stale' THEN 'STALE_PROVIDER_RESPONSE'
    WHEN v_before_orders IS NOT DISTINCT FROM v_after_orders
      AND v_reconciliation.claim_before IS NOT DISTINCT FROM v_reconciliation.claim_after
      AND v_reconciliation.items_created = 0 AND v_reconciliation.items_settled = 0
      AND v_reconciliation.items_cancelled = 0 AND v_reconciliation.items_reversed = 0
      THEN 'NO_CHANGE'
    ELSE 'UPDATED' END;

  UPDATE admin_actions_api.order_resync_attempts SET
    status = 'completed', provider_observed_at = p_observed_at,
    normalized_response_hash = p_normalized_response_hash, result_code = v_result,
    claim_before = v_reconciliation.claim_before,
    claim_after = v_reconciliation.claim_after,
    changed_order_count = v_reconciliation.changed_order_count,
    items_created = v_reconciliation.items_created,
    items_settled = v_reconciliation.items_settled,
    items_cancelled = v_reconciliation.items_cancelled,
    items_reversed = v_reconciliation.items_reversed,
    settlement_issues = v_reconciliation.settlement_issues,
    warnings = v_reconciliation.warnings,
    changed_fields = v_changed_fields,
    completed_at = v_now
  WHERE id = v_attempt.id;
  UPDATE admin_actions_api.admin_action_idempotency
    SET status = 'completed', response_code = 200, completed_at = v_now
    WHERE id = v_idempotency.id;
  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state, error_category
  ) VALUES (
    v_attempt.actor_subject, v_attempt.actor_email, v_attempt.actor_role,
    'order.resync', 'order', v_attempt.parent_order_id, v_attempt.request_id,
    v_idempotency.idempotency_key, v_attempt.reason, 'completed',
    concat('provider_status=', coalesce(v_before_provider, 'none'),
      ';cashback_state=', coalesce(v_before_cashback, 'none')),
    concat('result=', v_result, ';provider_status=', coalesce(v_after_provider, 'none'),
      ';cashback_state=', coalesce(v_after_cashback, 'none'),
      ';changed_fields=', array_to_string(v_changed_fields, ','),
      ';response_hash=', p_normalized_response_hash),
    CASE WHEN v_result = 'NEEDS_FINANCIAL_RECONCILIATION'
      THEN 'financial_reconciliation_required'
      WHEN v_result = 'STALE_PROVIDER_RESPONSE' THEN 'stale_provider_response'
      ELSE NULL END
  );

  RETURN QUERY SELECT v_result, false, v_reconciliation.claim_before,
    v_reconciliation.claim_after, v_reconciliation.changed_order_count,
    v_reconciliation.items_created, v_reconciliation.items_settled,
    v_reconciliation.items_cancelled, v_reconciliation.items_reversed,
    v_reconciliation.settlement_issues, v_reconciliation.warnings,
    v_changed_fields;
END;
$$;

ALTER FUNCTION admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)
  OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.complete_order_resync_failure(bigint,text,text,text,text)
  OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)
  OWNER TO admin_action_executor;

REVOKE ALL ON FUNCTION admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)
  FROM PUBLIC, admin_readonly, bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.complete_order_resync_failure(bigint,text,text,text,text)
  FROM PUBLIC, admin_readonly, bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)
  FROM PUBLIC, admin_readonly, bot_replacement_actions;

GRANT EXECUTE ON FUNCTION admin_actions_api.prepare_order_resync(text,text,text,text,text,text,text,boolean)
  TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.complete_order_resync_failure(bigint,text,text,text,text)
  TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.complete_order_resync(bigint,text,text,timestamptz,text,text,integer,text,jsonb)
  TO admin_actions;
