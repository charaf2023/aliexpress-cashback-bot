GRANT SELECT ON public.users TO admin_action_executor;
GRANT INSERT ON public.customer_notification_outbox TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.customer_notification_outbox_id_seq TO admin_action_executor;

CREATE OR REPLACE FUNCTION admin_actions_api.enqueue_replacement_notification(p_replacement_request_id integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE r admin_actions_api.withdrawal_allocation_replacement_requests%ROWTYPE; inserted_id integer;
BEGIN
  SELECT * INTO r FROM admin_actions_api.withdrawal_allocation_replacement_requests WHERE id=p_replacement_request_id;
  IF NOT FOUND OR r.status <> 'pending_customer' THEN RETURN 'conflict'; END IF;
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload,status,available_at)
    VALUES(r.customer_id,'withdrawal_replacement_requested',concat('withdrawal_replacement_requested:',r.id),json_build_object('kind','withdrawal_replacement_requested','amount',r.exact_amount_usd::text,'replacementRequestId',r.id)::text,'pending',now())
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO inserted_id;
  RETURN CASE WHEN inserted_id IS NULL THEN 'duplicate' ELSE 'enqueued' END;
END; $$;
ALTER FUNCTION admin_actions_api.enqueue_replacement_notification(integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.enqueue_replacement_notification(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.enqueue_replacement_notification(integer) TO admin_actions;
