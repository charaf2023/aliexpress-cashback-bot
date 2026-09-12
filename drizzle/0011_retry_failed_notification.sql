CREATE OR REPLACE FUNCTION admin_actions_api.retry_failed_notification(
  p_notification_id integer,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text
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
    concat_ws(':', p_actor_subject, 'notification.retry', p_notification_id::text, p_idempotency_key), 0));

  SELECT id, status INTO idem_id, n_status
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject
    AND action_type = 'notification.retry'
    AND target_type = 'notification'
    AND target_reference = p_notification_id::text
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text, n_status, NULL::integer;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency (
    actor_subject, action_type, target_type, target_reference,
    idempotency_key, status, request_id
  ) VALUES (
    p_actor_subject, 'notification.retry', 'notification', p_notification_id::text,
    p_idempotency_key, 'in_progress', p_request_id
  ) RETURNING id INTO idem_id;

  SELECT status, attempt_count INTO n_status, n_attempts
  FROM public.customer_notification_outbox
  WHERE id = p_notification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 404, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.retry', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', NULL, 'not_found'
    );
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::integer;
    RETURN;
  END IF;

  IF n_status <> 'failed' OR n_attempts >= 8 THEN
    UPDATE admin_actions_api.admin_action_idempotency
      SET status = 'rejected', response_code = 409, completed_at = pg_catalog.clock_timestamp()
      WHERE id = idem_id;
    INSERT INTO admin_actions_api.admin_action_audit (
      actor_subject, actor_email, actor_role, action_type, target_type,
      target_reference, request_id, idempotency_key, reason, outcome,
      before_state, error_category
    ) VALUES (
      p_actor_subject, p_actor_email, p_actor_role, 'notification.retry', 'notification',
      p_notification_id::text, p_request_id, p_idempotency_key, left(btrim(p_reason), 500),
      'rejected', n_status, CASE WHEN n_attempts >= 8 THEN 'retry_limit' ELSE 'not_retryable' END
    );
    RETURN QUERY SELECT 'not_retryable'::text, n_status, n_attempts;
    RETURN;
  END IF;

  UPDATE public.customer_notification_outbox
    SET status = 'pending',
        available_at = pg_catalog.clock_timestamp(),
        locked_at = NULL,
        last_error = NULL
    WHERE id = p_notification_id
      AND status = 'failed'
      AND attempt_count < 8;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'notification state changed' USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit (
    actor_subject, actor_email, actor_role, action_type, target_type,
    target_reference, request_id, idempotency_key, reason, outcome,
    before_state, after_state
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
GRANT USAGE ON SCHEMA public TO admin_action_executor;
GRANT SELECT ON public.customer_notification_outbox TO admin_action_executor;
GRANT UPDATE (status, available_at, locked_at, last_error) ON public.customer_notification_outbox TO admin_action_executor;
GRANT INSERT, SELECT, UPDATE ON admin_actions_api.admin_action_audit TO admin_action_executor;
GRANT INSERT, SELECT, UPDATE ON admin_actions_api.admin_action_idempotency TO admin_action_executor;

