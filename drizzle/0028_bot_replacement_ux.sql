CREATE TABLE IF NOT EXISTS admin_actions_api.withdrawal_allocation_replacement_drafts (
  id serial PRIMARY KEY,
  replacement_request_id integer NOT NULL UNIQUE REFERENCES admin_actions_api.withdrawal_allocation_replacement_requests(id),
  customer_id integer NOT NULL REFERENCES public.users(id),
  payment_method_id integer REFERENCES public.withdrawal_payment_methods(id),
  destination_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(destination_data) = 'object')
);
ALTER TABLE admin_actions_api.withdrawal_allocation_replacement_drafts OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_replacement_drafts FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE admin_actions_api.withdrawal_allocation_replacement_drafts_id_seq FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.get_replacement_request_for_customer(p_request_id integer, p_customer_reference text)
RETURNS TABLE(request_id integer, amount_usd numeric, status text, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT r.id, r.exact_amount_usd,
    CASE WHEN r.status = 'pending_customer' AND r.expires_at <= now() THEN 'expired' ELSE r.status END,
    r.expires_at
  FROM admin_actions_api.withdrawal_allocation_replacement_requests r
  JOIN public.users u ON u.id = r.customer_id
  WHERE r.id = $1 AND u.telegram_user_id = btrim($2);
$$;
ALTER FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.list_enabled_replacement_methods()
RETURNS TABLE(payment_method_id integer, code text, display_name text, destination_type text, payout_currency text)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT id, code, display_name, destination_type, payout_currency
  FROM public.withdrawal_payment_methods
  WHERE enabled = true
  ORDER BY display_order, id;
$$;
ALTER FUNCTION bot_actions_api.list_enabled_replacement_methods() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.list_enabled_replacement_methods() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.list_enabled_replacement_methods() TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.save_replacement_draft(
  p_request_id integer, p_customer_reference text, p_payment_method_id integer, p_destination_data jsonb
)
RETURNS TABLE(result_code text, payment_method_id integer, destination_data jsonb, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
DECLARE r admin_actions_api.withdrawal_allocation_replacement_requests%ROWTYPE; uid integer; method_exists boolean;
BEGIN
  IF p_request_id IS NULL OR p_request_id < 1 OR p_payment_method_id IS NULL OR p_payment_method_id < 1
     OR p_customer_reference IS NULL OR length(btrim(p_customer_reference)) NOT BETWEEN 1 AND 256
     OR p_customer_reference ~ '[[:cntrl:]]' OR jsonb_typeof(p_destination_data) <> 'object'
     OR length(p_destination_data::text) > 4096 THEN RAISE EXCEPTION 'invalid replacement draft' USING ERRCODE='22023'; END IF;
  SELECT * INTO r FROM admin_actions_api.withdrawal_allocation_replacement_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text, NULL::integer, NULL::jsonb, NULL::timestamptz; RETURN; END IF;
  SELECT id INTO uid FROM public.users WHERE telegram_user_id=btrim(p_customer_reference);
  IF uid IS NULL OR uid <> r.customer_id THEN RETURN QUERY SELECT 'forbidden'::text,NULL::integer,NULL::jsonb,NULL::timestamptz; RETURN; END IF;
  IF r.status <> 'pending_customer' OR r.expires_at <= now() THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::jsonb,r.expires_at; RETURN; END IF;
  SELECT EXISTS(SELECT 1 FROM public.withdrawal_payment_methods WHERE id=p_payment_method_id AND enabled) INTO method_exists;
  IF NOT method_exists THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::jsonb,r.expires_at; RETURN; END IF;
  INSERT INTO admin_actions_api.withdrawal_allocation_replacement_drafts(replacement_request_id,customer_id,payment_method_id,destination_data,expires_at,updated_at)
    VALUES(r.id,r.customer_id,p_payment_method_id,p_destination_data,r.expires_at,now())
    ON CONFLICT (replacement_request_id) DO UPDATE SET customer_id=excluded.customer_id,payment_method_id=excluded.payment_method_id,destination_data=excluded.destination_data,expires_at=excluded.expires_at,updated_at=now();
  RETURN QUERY SELECT 'saved'::text,p_payment_method_id,p_destination_data,r.expires_at;
END; $$;
ALTER FUNCTION bot_actions_api.save_replacement_draft(integer,text,integer,jsonb) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.save_replacement_draft(integer,text,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.save_replacement_draft(integer,text,integer,jsonb) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.get_replacement_draft(p_request_id integer, p_customer_reference text)
RETURNS TABLE(request_id integer, payment_method_id integer, destination_data jsonb, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT d.replacement_request_id,d.payment_method_id,d.destination_data,d.expires_at
  FROM admin_actions_api.withdrawal_allocation_replacement_drafts d
  JOIN admin_actions_api.withdrawal_allocation_replacement_requests r ON r.id=d.replacement_request_id
  JOIN public.users u ON u.id=d.customer_id AND u.id=r.customer_id
  WHERE d.replacement_request_id=$1 AND u.telegram_user_id=btrim($2) AND r.status='pending_customer' AND r.expires_at>now();
$$;
ALTER FUNCTION bot_actions_api.get_replacement_draft(integer,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.get_replacement_draft(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.get_replacement_draft(integer,text) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.get_active_replacement_draft_for_customer(p_customer_reference text)
RETURNS TABLE(request_id integer, payment_method_id integer, destination_data jsonb, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT d.replacement_request_id,d.payment_method_id,d.destination_data,d.expires_at
  FROM admin_actions_api.withdrawal_allocation_replacement_drafts d
  JOIN admin_actions_api.withdrawal_allocation_replacement_requests r ON r.id=d.replacement_request_id
  JOIN public.users u ON u.id=d.customer_id AND u.id=r.customer_id
  WHERE u.telegram_user_id=btrim($1) AND r.status='pending_customer' AND r.expires_at>now()
  ORDER BY d.updated_at DESC LIMIT 1;
$$;
ALTER FUNCTION bot_actions_api.get_active_replacement_draft_for_customer(text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.get_active_replacement_draft_for_customer(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.get_active_replacement_draft_for_customer(text) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.clear_replacement_draft(p_request_id integer, p_customer_reference text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, bot_actions_api AS $$
DECLARE uid integer;
BEGIN
  SELECT id INTO uid FROM public.users WHERE telegram_user_id=btrim(p_customer_reference);
  DELETE FROM admin_actions_api.withdrawal_allocation_replacement_drafts WHERE replacement_request_id=p_request_id AND customer_id=uid;
  RETURN 'cleared';
END; $$;
ALTER FUNCTION bot_actions_api.clear_replacement_draft(integer,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.clear_replacement_draft(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.clear_replacement_draft(integer,text) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.confirm_allocation_replacement(
  p_request_id integer, p_customer_reference text, p_payment_method_id integer,
  p_destination_data jsonb, p_confirmation_reference text
)
RETURNS TABLE(result_code text, replacement_allocation_id integer, resulting_state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
DECLARE request_row admin_actions_api.withdrawal_allocation_replacement_requests%ROWTYPE; original public.withdrawal_payout_allocations%ROWTYPE; method_row public.withdrawal_payment_methods%ROWTYPE; new_id integer; now_at timestamptz := clock_timestamp(); customer_id_value integer; successor_count integer; payout_count integer; failure_count integer;
BEGIN
  IF p_request_id IS NULL OR p_request_id < 1 OR p_payment_method_id IS NULL OR p_payment_method_id < 1 OR p_customer_reference IS NULL OR length(btrim(p_customer_reference)) NOT BETWEEN 1 AND 256 OR p_customer_reference ~ '[[:cntrl:]]' OR p_confirmation_reference IS NULL OR length(btrim(p_confirmation_reference)) NOT BETWEEN 16 AND 128 OR p_confirmation_reference !~ '^[A-Za-z0-9._:-]+$' OR jsonb_typeof(p_destination_data) <> 'object' THEN RAISE EXCEPTION 'invalid replacement confirmation' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','replacement.request',p_request_id::text),0));
  SELECT * INTO request_row FROM admin_actions_api.withdrawal_allocation_replacement_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::text; RETURN; END IF;
  IF request_row.status='completed' THEN RETURN QUERY SELECT 'duplicate'::text,request_row.replacement_allocation_id,'processing'::text; RETURN; END IF;
  IF request_row.status <> 'pending_customer' OR request_row.expires_at <= now() THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,CASE WHEN request_row.status='pending_customer' THEN 'expired' ELSE request_row.status END; RETURN; END IF;
  SELECT id INTO customer_id_value FROM public.users WHERE telegram_user_id=btrim(p_customer_reference);
  IF customer_id_value IS NULL OR customer_id_value <> request_row.customer_id THEN RETURN QUERY SELECT 'forbidden'::text,NULL::integer,NULL::text; RETURN; END IF;
  SELECT * INTO original FROM public.withdrawal_payout_allocations WHERE id=request_row.original_allocation_id AND withdrawal_request_id=request_row.withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  PERFORM 1 FROM public.withdrawal_requests WHERE id=request_row.withdrawal_id AND status='processing' FOR UPDATE;
  IF NOT FOUND OR original.state <> 'failed' OR original.amount_usd <> request_row.exact_amount_usd THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  SELECT count(*) INTO failure_count FROM admin_actions_api.withdrawal_allocation_failure_events WHERE allocation_id=original.id;
  SELECT count(*) INTO payout_count FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id=original.id;
  SELECT count(*) INTO successor_count FROM admin_actions_api.withdrawal_allocation_supersessions WHERE original_allocation_id=original.id;
  IF failure_count < 1 OR payout_count > 0 OR successor_count > 0 THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  SELECT * INTO method_row FROM public.withdrawal_payment_methods WHERE id=p_payment_method_id AND enabled=true FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  IF method_row.destination_type='usdt_wallet' AND NOT (p_destination_data ?& array['walletNetwork','walletAddress'] AND p_destination_data-array['walletNetwork','walletAddress']='{}'::jsonb AND length(btrim(p_destination_data->>'walletNetwork')) BETWEEN 2 AND 64 AND length(btrim(p_destination_data->>'walletAddress')) BETWEEN 8 AND 256 AND (p_destination_data->>'walletAddress') !~ '[[:space:]]') THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  IF method_row.destination_type='mobile_topup' AND NOT (p_destination_data ?& array['phoneNumber','mobileOperator'] AND p_destination_data-array['phoneNumber','mobileOperator']='{}'::jsonb AND (p_destination_data->>'phoneNumber') ~ '^\+?[0-9 ()-]+$' AND length(regexp_replace(p_destination_data->>'phoneNumber','[^0-9]','','g')) >= 6 AND length(btrim(p_destination_data->>'mobileOperator')) BETWEEN 1 AND 100) THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,NULL::text; RETURN; END IF;
  INSERT INTO public.withdrawal_payout_allocations(withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,amount_usd,destination_data,state,processing_at,created_at,updated_at) VALUES(original.withdrawal_request_id,method_row.id,method_row.code,method_row.display_name,method_row.payout_currency,method_row.destination_type,original.amount_usd,p_destination_data,'processing',now_at,now_at,now_at) RETURNING id INTO new_id;
  INSERT INTO admin_actions_api.withdrawal_allocation_supersessions(original_allocation_id,replacement_allocation_id) VALUES(original.id,new_id);
  UPDATE admin_actions_api.withdrawal_allocation_replacement_requests SET status='completed',completed_at=now_at,replacement_allocation_id=new_id WHERE id=request_row.id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state) VALUES(btrim(p_customer_reference),NULL,'customer','withdrawal.allocation.replaced', 'withdrawal_allocation',concat(request_row.withdrawal_id,':',original.id),p_confirmation_reference,p_confirmation_reference,'Customer confirmed replacement','completed',concat('failed;request=',request_row.id),concat('replacement_allocation_id=',new_id,';state=processing'));
  DELETE FROM admin_actions_api.withdrawal_allocation_replacement_drafts WHERE replacement_request_id=request_row.id;
  RETURN QUERY SELECT 'created'::text,new_id,'processing'::text;
END; $$;
ALTER FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) TO bot_replacement_actions;
