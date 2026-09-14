CREATE TABLE admin_actions_api.notification_acknowledgements (
  notification_id integer PRIMARY KEY REFERENCES public.customer_notification_outbox(id),
  acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
  actor_subject text NOT NULL,
  actor_email text,
  actor_role text NOT NULL,
  reason text NOT NULL,
  request_id text NOT NULL,
  idempotency_key text NOT NULL
);

ALTER TABLE admin_actions_api.notification_acknowledgements OWNER TO admin_action_executor;
REVOKE ALL ON TABLE admin_actions_api.notification_acknowledgements FROM PUBLIC, admin_actions, admin_readonly;

CREATE OR REPLACE VIEW admin_actions_api.notification_acknowledgements_safe AS
SELECT notification_id, acknowledged_at, actor_email, actor_role, reason, request_id
FROM admin_actions_api.notification_acknowledgements;

ALTER VIEW admin_actions_api.notification_acknowledgements_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.notification_acknowledgements_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.notification_acknowledgements_safe TO admin_readonly;

CREATE OR REPLACE VIEW admin_actions_api.notification_action_audit_safe AS
SELECT id, occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('notification.retry', 'notification.acknowledge')
  AND target_type = 'notification';

ALTER VIEW admin_actions_api.notification_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.notification_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.notification_action_audit_safe TO admin_readonly;

CREATE OR REPLACE FUNCTION admin_actions_api.acknowledge_failed_notification(
  p_notification_id integer,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text
)
RETURNS TABLE(result_code text, resulting_status text, acknowledged_at timestamp with time zone)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  n_status text;
  n_attempts integer;
  n_locked_at timestamp with time zone;
  idem_id integer;
  idem_status text;
  idem_response_code integer;
  manual_retries integer;
  existing_acknowledged_at timestamp with time zone;
BEGIN
  IF p_notification_id IS NULL OR p_notification_id < 1
     OR p_actor_subject IS NULL OR length(p_actor_subject) = 0
     OR p_request_id IS NULL OR length(p_request_id) = 0
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) < 16
     OR p_reason IS NULL OR length(btrim(p_reason)) < 3
     OR length(p_reason) > 500 THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'notification.decision', p_notification_id::text), 0));

  SELECT id, status, response_code INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject
    AND action_type = 'notification.acknowledge'
    AND target_type = 'notification'
    AND target_reference = p_notification_id::text
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    SELECT n.status, a.acknowledged_at INTO n_status, existing_acknowledged_at
    FROM public.customer_notification_outbox n
    LEFT JOIN admin_actions_api.notification_acknowledgements a ON a.notification_id = n.id
    WHERE n.id = p_notification_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, n_status, existing_acknowledged_at;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, n_status, existing_acknowledged_at;
    ELSE
      RETURN QUERY SELECT 'not_acknowledgeable'::text, n_status, existing_acknowledged_at;
    END IF;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference, idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'notification.acknowledge', 'notification', p_notification_id::text,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT status, attempt_count, locked_at INTO n_status, n_attempts, n_locked_at
  FROM public.customer_notification_outbox
  WHERE id = p_notification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 404, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.acknowledge', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', 'not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamp with time zone;
    RETURN;
  END IF;

  SELECT acknowledged_at INTO existing_acknowledged_at
  FROM admin_actions_api.notification_acknowledgements
  WHERE notification_id = p_notification_id;

  IF existing_acknowledged_at IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 409, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, after_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.acknowledge', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', n_status, 'failed:acknowledged', 'already_acknowledged'
    );
    RETURN QUERY SELECT 'already_acknowledged'::text, n_status, existing_acknowledged_at;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO manual_retries
  FROM admin_actions_api.admin_action_audit
  WHERE action_type = 'notification.retry'
    AND target_type = 'notification'
    AND target_reference = p_notification_id::text
    AND outcome = 'completed';

  IF n_status <> 'failed' OR n_locked_at IS NOT NULL OR n_attempts <= 8 OR manual_retries < 1 THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 409, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.acknowledge', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', n_status,
      CASE
        WHEN n_status <> 'failed' THEN 'not_failed'
        WHEN n_locked_at IS NOT NULL THEN 'locked'
        ELSE 'retry_path_not_exhausted'
      END
    );
    RETURN QUERY SELECT 'not_acknowledgeable'::text, n_status, NULL::timestamp with time zone;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.notification_acknowledgements (
    notification_id, actor_subject, actor_email, actor_role, reason, request_id, idempotency_key
  ) VALUES (
    p_notification_id, p_actor_subject, p_actor_email, p_actor_role,
    left(btrim(p_reason), 500), p_request_id, p_idempotency_key
  ) RETURNING notification_acknowledgements.acknowledged_at INTO existing_acknowledged_at;

  INSERT INTO admin_actions_api.admin_action_audit (
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state
  ) VALUES (
    p_actor_subject, p_actor_email, p_actor_role, 'notification.acknowledge', 'notification',
    p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
    'completed', 'failed', 'failed:acknowledged'
  );

  UPDATE admin_actions_api.admin_action_idempotency
    SET status = 'completed', response_code = 200, completed_at = pg_catalog.clock_timestamp()
    WHERE id = idem_id;

  RETURN QUERY SELECT 'acknowledged'::text, 'failed'::text, existing_acknowledged_at;
END;
$$;

ALTER FUNCTION admin_actions_api.acknowledge_failed_notification(integer, text, text, text, text, text, text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.acknowledge_failed_notification(integer, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.acknowledge_failed_notification(integer, text, text, text, text, text, text) TO admin_actions;

CREATE OR REPLACE FUNCTION admin_actions_api.retry_failed_notification(
  p_notification_id integer, p_actor_subject text, p_actor_email text,
  p_actor_role text, p_request_id text, p_idempotency_key text, p_reason text
)
RETURNS TABLE(result_code text, resulting_status text, resulting_attempt_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  n_status text;
  n_attempts integer;
  idem_id integer;
  manual_retries integer;
  acknowledgements integer;
BEGIN
  IF p_notification_id IS NULL OR p_notification_id < 1
     OR p_actor_subject IS NULL OR length(p_actor_subject) = 0
     OR p_request_id IS NULL OR length(p_request_id) = 0
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) < 16
     OR p_reason IS NULL OR length(btrim(p_reason)) < 3
     OR length(p_reason) > 500 THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'notification.decision', p_notification_id::text), 0));
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', p_actor_subject, 'notification.retry', p_notification_id::text, p_idempotency_key), 0));

  SELECT id, status INTO idem_id, n_status
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject AND action_type = 'notification.retry'
    AND target_type = 'notification' AND target_reference = p_notification_id::text
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text, n_status, NULL::integer;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference, idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'notification.retry', 'notification', p_notification_id::text,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT status, attempt_count INTO n_status, n_attempts
  FROM public.customer_notification_outbox WHERE id = p_notification_id FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 404, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome, before_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.retry', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', NULL, 'not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO manual_retries
  FROM admin_actions_api.admin_action_audit
  WHERE action_type = 'notification.retry' AND target_type = 'notification'
    AND target_reference = p_notification_id::text AND outcome = 'completed';
  SELECT count(*)::integer INTO acknowledgements
  FROM admin_actions_api.notification_acknowledgements
  WHERE notification_id = p_notification_id;

  IF acknowledgements > 0 OR n_status <> 'failed' OR n_attempts > 8 OR (n_attempts >= 8 AND manual_retries >= 1) THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 409, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome, before_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.retry', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', n_status,
      CASE WHEN acknowledgements > 0 THEN 'acknowledged'
        WHEN n_attempts >= 8 THEN 'retry_limit' ELSE 'not_retryable' END
    );
    RETURN QUERY SELECT 'not_retryable'::text, n_status, n_attempts;
    RETURN;
  END IF;

  UPDATE public.customer_notification_outbox
    SET status = 'pending', available_at = pg_catalog.clock_timestamp(), locked_at = NULL, last_error = NULL
    WHERE id = p_notification_id AND status = 'failed'
      AND (attempt_count < 8 OR (attempt_count = 8 AND manual_retries = 0))
      AND NOT EXISTS (
        SELECT 1 FROM admin_actions_api.notification_acknowledgements a
        WHERE a.notification_id = p_notification_id
      );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'notification state changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit (
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome, before_state, after_state
  ) VALUES (
    p_actor_subject, p_actor_email, p_actor_role, 'notification.retry', 'notification',
    p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
    'completed', 'failed', 'pending'
  );

  UPDATE admin_actions_api.admin_action_idempotency
    SET status = 'completed', response_code = 200, completed_at = pg_catalog.clock_timestamp()
    WHERE id = idem_id;

  RETURN QUERY SELECT 'retry_scheduled'::text, 'pending'::text, n_attempts;
END;
$$;

ALTER FUNCTION admin_actions_api.retry_failed_notification(integer, text, text, text, text, text, text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.retry_failed_notification(integer, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.retry_failed_notification(integer, text, text, text, text, text, text) TO admin_actions;
