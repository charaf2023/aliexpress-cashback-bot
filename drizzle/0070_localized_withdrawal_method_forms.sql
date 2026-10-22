-- Presentation only. Destination keys and payout semantics remain processor-owned.
ALTER TABLE public.withdrawal_payment_methods
  ADD COLUMN customer_presentation jsonb;

CREATE FUNCTION public.valid_withdrawal_localized_text(value jsonb, max_length integer)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_typeof(value) = 'object'
    AND value ?& array['ar','en','fr']
    AND value - array['ar','en','fr'] = '{}'::jsonb
    AND (SELECT bool_and(jsonb_typeof(value->locale) = 'string'
      AND length(btrim(value->>locale)) BETWEEN 1 AND max_length
      AND (value->>locale) !~ '[[:cntrl:]<>]')
      FROM unnest(array['ar','en','fr']) AS locale), false);
$$;

CREATE FUNCTION public.valid_withdrawal_method_presentation(value jsonb, processor text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  field jsonb;
  expected text[];
  seen_keys text[] := array[]::text[];
  seen_orders integer[] := array[]::integer[];
  field_order integer;
BEGIN
  IF processor NOT IN ('usdt_wallet','mobile_topup') OR jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR jsonb_typeof(value->'version') IS DISTINCT FROM 'number'
    OR value->>'version' IS DISTINCT FROM '1'
    OR NOT (value ?& array['version','name','instructions','fields'])
    OR value - array['version','name','instructions','fields'] <> '{}'::jsonb
    OR NOT public.valid_withdrawal_localized_text(value->'name',80)
    OR NOT public.valid_withdrawal_localized_text(value->'instructions',500)
    OR jsonb_typeof(value->'fields') IS DISTINCT FROM 'array'
    OR jsonb_array_length(value->'fields') <> 2 THEN RETURN false; END IF;
  expected := CASE WHEN processor='usdt_wallet' THEN array['walletNetwork','walletAddress']
    ELSE array['phoneNumber','mobileOperator'] END;
  FOR field IN SELECT * FROM jsonb_array_elements(value->'fields') LOOP
    IF jsonb_typeof(field) IS DISTINCT FROM 'object'
      OR NOT (field ?& array['key','order','label','help'])
      OR field - array['key','order','label','help'] <> '{}'::jsonb
      OR jsonb_typeof(field->'key') IS DISTINCT FROM 'string'
      OR field->>'key' <> ALL(expected)
      OR field->>'key' = ANY(seen_keys)
      OR jsonb_typeof(field->'order') IS DISTINCT FROM 'number'
      OR field->>'order' !~ '^(0|[1-9][0-9]?|100)$'
      OR NOT public.valid_withdrawal_localized_text(field->'label',80)
      OR NOT public.valid_withdrawal_localized_text(field->'help',256) THEN RETURN false; END IF;
    field_order := (field->>'order')::integer;
    IF field_order = ANY(seen_orders) THEN RETURN false; END IF;
    seen_keys := array_append(seen_keys,field->>'key');
    seen_orders := array_append(seen_orders,field_order);
  END LOOP;
  RETURN true;
EXCEPTION WHEN others THEN RETURN false;
END;
$$;

UPDATE public.withdrawal_payment_methods SET customer_presentation = jsonb_build_object(
  'version',1,
  'name',jsonb_build_object('ar',CASE WHEN destination_type='usdt_wallet' THEN 'محفظة USDT' ELSE 'تعبئة الهاتف' END,
    'en',display_name,'fr',CASE WHEN destination_type='usdt_wallet' THEN 'Portefeuille USDT' ELSE 'Recharge mobile' END),
  'instructions',jsonb_build_object('ar',CASE WHEN destination_type='usdt_wallet' THEN 'أدخل شبكة المحفظة وعنوانها لاستلام السحب.' ELSE 'أدخل رقم الهاتف واسم المتعامل لاستلام التعبئة.' END,
    'en',customer_instructions,'fr',CASE WHEN destination_type='usdt_wallet' THEN 'Indiquez le réseau et l’adresse de votre portefeuille.' ELSE 'Indiquez le numéro de téléphone et l’opérateur.' END),
  'fields',CASE WHEN destination_type='usdt_wallet' THEN jsonb_build_array(
    jsonb_build_object('key','walletNetwork','order',10,'label',jsonb_build_object('ar','شبكة المحفظة','en','Wallet network','fr','Réseau du portefeuille'),'help',jsonb_build_object('ar','مثل TRC20 أو BEP20 أو ERC20','en','For example, TRC20, BEP20, or ERC20','fr','Par exemple TRC20, BEP20 ou ERC20')),
    jsonb_build_object('key','walletAddress','order',20,'label',jsonb_build_object('ar','عنوان المحفظة','en','Wallet address','fr','Adresse du portefeuille'),'help',jsonb_build_object('ar','أدخل عنوان محفظة USDT دون مسافات','en','Enter the USDT wallet address without spaces','fr','Saisissez l’adresse USDT sans espaces')))
  ELSE jsonb_build_array(
    jsonb_build_object('key','phoneNumber','order',10,'label',jsonb_build_object('ar','رقم الهاتف','en','Phone number','fr','Numéro de téléphone'),'help',jsonb_build_object('ar','أدخل رقم الهاتف المراد تعبئته','en','Enter the phone number to top up','fr','Saisissez le numéro à recharger')),
    jsonb_build_object('key','mobileOperator','order',20,'label',jsonb_build_object('ar','المتعامل','en','Mobile operator','fr','Opérateur mobile'),'help',jsonb_build_object('ar','أدخل اسم متعامل الهاتف','en','Enter the mobile operator','fr','Saisissez le nom de l’opérateur'))) END)
WHERE destination_type IN ('usdt_wallet','mobile_topup') AND customer_presentation IS NULL;

ALTER TABLE public.withdrawal_payment_methods ADD CONSTRAINT withdrawal_method_presentation_valid
  CHECK (customer_presentation IS NULL OR public.valid_withdrawal_method_presentation(customer_presentation,destination_type));
ALTER TABLE public.withdrawal_payment_methods ADD CONSTRAINT withdrawal_method_enabled_presentation_valid
  CHECK (NOT enabled OR public.valid_withdrawal_method_presentation(customer_presentation,destination_type));

-- Once created, a method's processor contract cannot be repointed by an
-- Admin form update or a direct action-function call.
CREATE FUNCTION public.prevent_withdrawal_method_processor_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.destination_type IS DISTINCT FROM OLD.destination_type THEN
    RAISE EXCEPTION 'withdrawal method processor contract is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER withdrawal_method_processor_immutable
  BEFORE UPDATE OF destination_type ON public.withdrawal_payment_methods
  FOR EACH ROW EXECUTE FUNCTION public.prevent_withdrawal_method_processor_change();

-- A narrow definer function retains Admin audit/idempotency without granting direct table writes.
CREATE FUNCTION admin_actions_api.configure_withdrawal_method_presentation(
  p_method_id integer, p_presentation jsonb, p_actor_subject text, p_actor_email text,
  p_actor_role text, p_request_id text, p_idempotency_key text, p_reason text)
RETURNS TABLE(result_code text, method_id integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE method_row public.withdrawal_payment_methods%ROWTYPE; idem_id integer;
BEGIN
  IF p_method_id IS NULL OR p_method_id < 1 OR p_actor_subject IS NULL
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid action request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','withdrawal_method.presentation',p_method_id::text),0));
  SELECT * INTO method_row FROM public.withdrawal_payment_methods m WHERE m.id=p_method_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::integer; RETURN; END IF;
  IF NOT public.valid_withdrawal_method_presentation(p_presentation,method_row.destination_type) THEN
    RETURN QUERY SELECT 'invalid_configuration'::text,p_method_id; RETURN; END IF;
  SELECT id INTO idem_id FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='withdrawal_method.presentation'
    AND target_type='withdrawal_payment_method' AND target_reference=p_method_id::text
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN RETURN QUERY SELECT 'duplicate'::text,p_method_id; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'withdrawal_method.presentation','withdrawal_payment_method',p_method_id::text,p_idempotency_key,'in_progress',p_request_id)
    RETURNING id INTO idem_id;
  UPDATE public.withdrawal_payment_methods SET customer_presentation=p_presentation,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_method_id;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal_method.presentation','withdrawal_payment_method',p_method_id::text,
      p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
      concat('version=',coalesce(method_row.customer_presentation->>'version','none')),'version=1');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'updated'::text,p_method_id;
END;
$$;
ALTER FUNCTION admin_actions_api.configure_withdrawal_method_presentation(integer,jsonb,text,text,text,text,text,text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.configure_withdrawal_method_presentation(integer,jsonb,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.configure_withdrawal_method_presentation(integer,jsonb,text,text,text,text,text,text) TO admin_actions;
GRANT UPDATE (customer_presentation) ON public.withdrawal_payment_methods TO admin_action_executor;

CREATE OR REPLACE VIEW admin_actions_api.withdrawal_method_action_audit_safe AS
  SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
    request_id, reason, outcome, before_state, after_state, error_category
  FROM admin_actions_api.admin_action_audit
  WHERE action_type IN (
    'withdrawal_method.create', 'withdrawal_method.update',
    'withdrawal_method.enable', 'withdrawal_method.disable',
    'withdrawal_method.presentation'
  ) AND target_type = 'withdrawal_payment_method';

-- Keep the old replacement reader for compatibility; the bot moves to this
-- customer-safe form reader without receiving processor internals.
CREATE FUNCTION bot_actions_api.list_enabled_replacement_method_forms()
RETURNS TABLE(payment_method_id integer, code text, display_name text,
  destination_type text, payout_currency text, customer_presentation jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT id, code, display_name, destination_type, payout_currency, customer_presentation
  FROM public.withdrawal_payment_methods
  WHERE enabled = true
    AND destination_type IN ('usdt_wallet','mobile_topup')
    AND public.valid_withdrawal_method_presentation(customer_presentation,destination_type)
  ORDER BY display_order,id;
$$;
ALTER FUNCTION bot_actions_api.list_enabled_replacement_method_forms() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.list_enabled_replacement_method_forms() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.list_enabled_replacement_method_forms() TO bot_replacement_actions;
