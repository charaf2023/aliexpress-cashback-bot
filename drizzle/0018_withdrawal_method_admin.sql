GRANT INSERT, UPDATE (display_name, enabled, payout_currency, display_order,
  minimum_allocation_usd, maximum_allocation_usd, destination_type,
  customer_instructions, admin_instructions, updated_at)
  ON public.withdrawal_payment_methods TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.withdrawal_payment_methods_id_seq
  TO admin_action_executor;

CREATE OR REPLACE VIEW admin_actions_api.withdrawal_method_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type IN (
  'withdrawal_method.create', 'withdrawal_method.update',
  'withdrawal_method.enable', 'withdrawal_method.disable'
) AND target_type = 'withdrawal_payment_method';

ALTER VIEW admin_actions_api.withdrawal_method_action_audit_safe
  OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_method_action_audit_safe
  FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_method_action_audit_safe
  TO admin_readonly;

CREATE OR REPLACE FUNCTION admin_actions_api.configure_withdrawal_method(
  p_operation text, p_method_id integer, p_code text, p_display_name text,
  p_payout_currency text, p_display_order integer,
  p_minimum_allocation_usd numeric, p_maximum_allocation_usd numeric,
  p_destination_type text, p_customer_instructions text,
  p_admin_instructions text, p_actor_subject text, p_actor_email text,
  p_actor_role text, p_request_id text, p_idempotency_key text, p_reason text
)
RETURNS TABLE(result_code text, method_id integer, enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  action_name text;
  target_ref text;
  idem_id integer;
  idem_status text;
  existing public.withdrawal_payment_methods%ROWTYPE;
  resulting public.withdrawal_payment_methods%ROWTYPE;
BEGIN
  action_name := 'withdrawal_method.' || p_operation;
  target_ref := CASE WHEN p_operation = 'create' THEN p_code ELSE p_method_id::text END;
  IF p_operation NOT IN ('create', 'update')
    OR (p_operation = 'update' AND (p_method_id IS NULL OR p_method_id < 1))
    OR p_code !~ '^[a-z][a-z0-9_]{1,31}$'
    OR length(btrim(p_display_name)) NOT BETWEEN 1 AND 80
    OR p_display_name ~ '[[:cntrl:]]'
    OR p_payout_currency !~ '^[A-Z0-9]{3,12}$'
    OR p_display_order NOT BETWEEN 0 AND 10000
    OR p_minimum_allocation_usd <= 0
    OR p_minimum_allocation_usd >= 'Infinity'::numeric
    OR p_maximum_allocation_usd IS NOT NULL
      AND (p_maximum_allocation_usd < p_minimum_allocation_usd
        OR p_maximum_allocation_usd >= 'Infinity'::numeric)
    OR p_destination_type NOT IN ('usdt_wallet','mobile_topup','account_identifier')
    OR length(btrim(p_customer_instructions)) NOT BETWEEN 1 AND 500
    OR p_customer_instructions ~ '[[:cntrl:]]'
    OR length(btrim(p_admin_instructions)) NOT BETWEEN 1 AND 1000
    OR p_admin_instructions ~ '[[:cntrl:]]'
    OR p_actor_subject IS NULL OR length(p_actor_subject) = 0
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
    OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal_method.configure', coalesce(target_ref, 'new')), 0));
  SELECT id, status INTO idem_id, idem_status
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject AND action_type = action_name
    AND target_type = 'withdrawal_payment_method'
    AND target_reference = target_ref AND idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text, p_method_id,
      (SELECT m.enabled FROM public.withdrawal_payment_methods m
       WHERE m.id = p_method_id OR (p_method_id IS NULL AND m.code = p_code) LIMIT 1);
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject, action_type, target_type, target_reference,
     idempotency_key, status, request_id)
  VALUES (p_actor_subject, action_name, 'withdrawal_payment_method',
    target_ref, p_idempotency_key, 'in_progress', p_request_id)
  RETURNING id INTO idem_id;

  IF p_operation = 'create' THEN
    SELECT * INTO existing FROM public.withdrawal_payment_methods m
      WHERE m.code = p_code FOR UPDATE;
    IF FOUND THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
        response_code=409, completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      INSERT INTO admin_actions_api.admin_action_audit
        (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
         request_id,idempotency_key,reason,outcome,error_category)
      VALUES (p_actor_subject,p_actor_email,p_actor_role,action_name,
        'withdrawal_payment_method',target_ref,p_request_id,p_idempotency_key,
        left(btrim(p_reason),500),'rejected','duplicate_code');
      RETURN QUERY SELECT 'conflict'::text, existing.id, existing.enabled;
      RETURN;
    END IF;
    INSERT INTO public.withdrawal_payment_methods
      (code,display_name,enabled,payout_currency,display_order,
       minimum_allocation_usd,maximum_allocation_usd,destination_type,
       customer_instructions,admin_instructions)
    VALUES (p_code,btrim(p_display_name),false,p_payout_currency,p_display_order,
      p_minimum_allocation_usd,p_maximum_allocation_usd,p_destination_type,
      btrim(p_customer_instructions),btrim(p_admin_instructions))
    RETURNING * INTO resulting;
  ELSE
    SELECT * INTO existing FROM public.withdrawal_payment_methods m
      WHERE m.id = p_method_id FOR UPDATE;
    IF NOT FOUND THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
        response_code=404, completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      RETURN QUERY SELECT 'not_found'::text, NULL::integer, NULL::boolean;
      RETURN;
    END IF;
    IF existing.code <> p_code THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
        response_code=409, completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      RETURN QUERY SELECT 'conflict'::text, existing.id, existing.enabled;
      RETURN;
    END IF;
    UPDATE public.withdrawal_payment_methods SET
      display_name=btrim(p_display_name), payout_currency=p_payout_currency,
      display_order=p_display_order, minimum_allocation_usd=p_minimum_allocation_usd,
      maximum_allocation_usd=p_maximum_allocation_usd,
      destination_type=p_destination_type,
      customer_instructions=btrim(p_customer_instructions),
      admin_instructions=btrim(p_admin_instructions),
      updated_at=pg_catalog.clock_timestamp()
    WHERE id=p_method_id RETURNING * INTO resulting;
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,action_name,
    'withdrawal_payment_method',resulting.id::text,p_request_id,p_idempotency_key,
    left(btrim(p_reason),500),'completed',
    CASE WHEN p_operation='create' THEN NULL ELSE
      concat('code=',existing.code,';enabled=',existing.enabled::text,';display_name=',existing.display_name) END,
    concat('code=',resulting.code,';enabled=',resulting.enabled::text,';display_name=',resulting.display_name));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',
    response_code=200, completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT CASE WHEN p_operation='create' THEN 'created' ELSE 'updated' END,
    resulting.id,resulting.enabled;
END;
$$;

ALTER FUNCTION admin_actions_api.configure_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,
  text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.configure_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,
  text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.configure_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,
  text,text,text,text,text,text) TO admin_actions;

CREATE OR REPLACE FUNCTION admin_actions_api.set_withdrawal_method_enabled(
  p_method_id integer, p_enabled boolean, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text
)
RETURNS TABLE(result_code text, method_id integer, enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  action_name text := CASE WHEN p_enabled THEN 'withdrawal_method.enable' ELSE 'withdrawal_method.disable' END;
  idem_id integer;
  method_row public.withdrawal_payment_methods%ROWTYPE;
BEGIN
  IF p_method_id IS NULL OR p_method_id < 1 OR p_actor_subject IS NULL
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal_method.enabled',p_method_id::text),0));
  SELECT id INTO idem_id FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject=p_actor_subject AND action_type=action_name
    AND target_type='withdrawal_payment_method' AND target_reference=p_method_id::text
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text,p_method_id,
      (SELECT m.enabled FROM public.withdrawal_payment_methods m WHERE m.id=p_method_id);
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES (p_actor_subject,action_name,'withdrawal_payment_method',p_method_id::text,
    p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  SELECT * INTO method_row FROM public.withdrawal_payment_methods m
    WHERE m.id=p_method_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::boolean;
    RETURN;
  END IF;
  IF p_enabled AND method_row.destination_type NOT IN ('usdt_wallet','mobile_topup') THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'conflict'::text,method_row.id,method_row.enabled;
    RETURN;
  END IF;
  UPDATE public.withdrawal_payment_methods SET enabled=p_enabled,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_method_id;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,action_name,
    'withdrawal_payment_method',p_method_id::text,p_request_id,p_idempotency_key,
    left(btrim(p_reason),500),'completed',
    concat('code=',method_row.code,';enabled=',method_row.enabled::text),
    concat('code=',method_row.code,';enabled=',p_enabled::text));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,
    p_method_id,p_enabled;
END;
$$;

ALTER FUNCTION admin_actions_api.set_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.set_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.set_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) TO admin_actions;
