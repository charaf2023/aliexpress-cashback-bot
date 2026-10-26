-- Owner-only removal of an untouched erroneous claim. Any provider, financial,
-- reconciliation, resync, or notification history makes the claim immutable.
CREATE FUNCTION admin_actions_api.delete_unprocessed_order(
  p_order_id text,p_reason text,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_confirmation text,p_acknowledged boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
DECLARE v public.cashback_claims%ROWTYPE;
BEGIN
  IF p_actor_role IS DISTINCT FROM 'owner' OR p_confirmation IS DISTINCT FROM 'DELETE'
    OR p_acknowledged IS DISTINCT FROM true
    OR p_order_id IS NULL OR p_order_id !~ '^[0-9]{10,30}$'
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
    OR p_reason ~ '[[:cntrl:]]'
    OR p_actor_subject IS NULL OR length(p_actor_subject) NOT BETWEEN 1 AND 256
    OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid_order_deletion' USING ERRCODE='22023';
  END IF;

  -- Match the provider reconciliation lock order, then retain the claim row
  -- lock through all checks, deletion, and audit insertion.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('order-reconciliation:'||p_order_id,0));
  SELECT * INTO v FROM public.cashback_claims WHERE order_id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.status<>'awaiting_order' OR v.verified_at IS NOT NULL OR v.last_checked_at IS NOT NULL THEN
    RETURN 'processed_order';
  END IF;
  IF EXISTS(SELECT 1 FROM public.cashback_items WHERE claim_id=v.id)
    OR EXISTS(SELECT 1 FROM public.affiliate_orders WHERE order_id=p_order_id)
    OR EXISTS(SELECT 1 FROM admin_actions_api.order_resync_attempts WHERE parent_order_id=p_order_id)
    OR EXISTS(SELECT 1 FROM order_reconciliation_api.order_reconciliation_events
      WHERE parent_order_id=p_order_id)
    OR EXISTS(SELECT 1 FROM public.customer_notification_outbox
      WHERE user_id=v.user_id AND (dedupe_key LIKE '%:claim:'||v.id::text
        OR dedupe_key LIKE '%:claim:'||v.id::text||':%'
        OR dedupe_key='order_detected:'||v.id::text))
    OR EXISTS(SELECT 1 FROM order_reconciliation_api.order_financial_reconciliation_conflicts_safe
      WHERE parent_order_id=p_order_id)
    OR EXISTS(SELECT 1 FROM admin_actions_api.admin_action_audit
      WHERE target_type='order' AND target_reference=p_order_id) THEN
    RETURN 'history_present';
  END IF;

  DELETE FROM public.cashback_claims WHERE id=v.id;
  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
    request_id,reason,outcome,before_state,after_state)
  VALUES(p_actor_subject,p_actor_email,p_actor_role,'unprocessed_order_deleted','order',
    p_order_id,p_request_id,btrim(p_reason),'completed',v.status,'deleted');
  RETURN 'deleted';
END $$;
ALTER FUNCTION admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)
  FROM PUBLIC,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.delete_unprocessed_order(text,text,text,text,text,text,text,boolean)
  TO admin_actions;
GRANT SELECT ON public.affiliate_orders,public.customer_notification_outbox TO admin_action_executor;
GRANT DELETE ON public.cashback_claims TO admin_action_executor;
