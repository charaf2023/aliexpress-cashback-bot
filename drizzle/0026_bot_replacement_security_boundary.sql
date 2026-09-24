DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bot_replacement_actions') THEN
    CREATE ROLE bot_replacement_actions LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS bot_actions_api;
REVOKE ALL ON SCHEMA bot_actions_api FROM PUBLIC;
GRANT USAGE ON SCHEMA bot_actions_api TO bot_replacement_actions;
GRANT USAGE ON SCHEMA bot_actions_api TO admin_action_executor;
GRANT CREATE ON SCHEMA bot_actions_api TO admin_action_executor;

CREATE TABLE admin_actions_api.withdrawal_allocation_replacement_requests (
  id serial PRIMARY KEY,
  withdrawal_id integer NOT NULL REFERENCES public.withdrawal_requests(id),
  original_allocation_id integer NOT NULL REFERENCES public.withdrawal_payout_allocations(id),
  customer_id integer NOT NULL REFERENCES public.users(id),
  exact_amount_usd numeric NOT NULL CHECK (exact_amount_usd > 0 AND exact_amount_usd < 'Infinity'::numeric),
  status text NOT NULL CHECK (status IN ('pending_customer','completed','cancelled','expired')),
  requested_by_actor_type text NOT NULL CHECK (requested_by_actor_type = 'cloudflare_access'),
  requested_by_actor_reference text NOT NULL,
  requested_by_email_safe text,
  finance_reason text NOT NULL CHECK (length(btrim(finance_reason)) BETWEEN 3 AND 500 AND finance_reason !~ '[[:cntrl:]]'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  cancelled_at timestamptz,
  replacement_allocation_id integer REFERENCES public.withdrawal_payout_allocations(id),
  request_reference text NOT NULL UNIQUE
);
CREATE UNIQUE INDEX withdrawal_replacement_one_open_idx
  ON admin_actions_api.withdrawal_allocation_replacement_requests(original_allocation_id)
  WHERE status = 'pending_customer';
CREATE INDEX withdrawal_replacement_customer_idx
  ON admin_actions_api.withdrawal_allocation_replacement_requests(customer_id, status, expires_at);
ALTER TABLE admin_actions_api.withdrawal_allocation_replacement_requests OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.withdrawal_allocation_replacement_requests_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_replacement_requests FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE admin_actions_api.withdrawal_allocation_replacement_requests_id_seq FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
GRANT SELECT ON public.users, public.withdrawal_requests, public.withdrawal_payout_allocations,
  public.withdrawal_payment_methods TO admin_action_executor;
GRANT INSERT ON public.withdrawal_payout_allocations TO admin_action_executor;
GRANT SELECT ON admin_actions_api.withdrawal_allocation_replacement_requests,
  admin_actions_api.withdrawal_allocation_failure_events,
  admin_actions_api.withdrawal_allocation_payouts,
  admin_actions_api.withdrawal_allocation_supersessions TO admin_action_executor;

CREATE VIEW bot_actions_api.replacement_request_safe AS
SELECT id, customer_id, exact_amount_usd, status, expires_at, created_at
FROM admin_actions_api.withdrawal_allocation_replacement_requests;
REVOKE ALL ON bot_actions_api.replacement_request_safe FROM PUBLIC;

CREATE FUNCTION bot_actions_api.confirm_allocation_replacement(
  p_request_id integer, p_customer_reference text, p_payment_method_id integer,
  p_destination_data jsonb, p_confirmation_reference text
)
RETURNS TABLE(result_code text, replacement_allocation_id integer, resulting_state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
DECLARE
  request_row admin_actions_api.withdrawal_allocation_replacement_requests%ROWTYPE;
  original public.withdrawal_payout_allocations%ROWTYPE;
  method_row public.withdrawal_payment_methods%ROWTYPE;
  new_id integer; now_at timestamptz := clock_timestamp();
  customer_id_value integer; successor_count integer; payout_count integer; failure_count integer;
BEGIN
  IF p_request_id IS NULL OR p_request_id < 1
    OR p_payment_method_id IS NULL OR p_payment_method_id < 1
    OR p_customer_reference IS NULL OR length(btrim(p_customer_reference)) NOT BETWEEN 1 AND 256
    OR p_customer_reference ~ '[[:cntrl:]]'
    OR p_confirmation_reference IS NULL OR length(btrim(p_confirmation_reference)) NOT BETWEEN 16 AND 128
    OR p_confirmation_reference !~ '^[A-Za-z0-9._:-]+$'
    OR jsonb_typeof(p_destination_data) <> 'object' THEN
    RAISE EXCEPTION 'invalid replacement confirmation' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','replacement.request',p_request_id::text),0));
  SELECT * INTO request_row FROM admin_actions_api.withdrawal_allocation_replacement_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text, NULL::integer, NULL::text; RETURN; END IF;
  IF request_row.status='completed' THEN RETURN QUERY SELECT 'duplicate'::text, request_row.replacement_allocation_id, 'processing'::text; RETURN; END IF;
  IF request_row.status <> 'pending_customer' OR request_row.expires_at <= now() THEN
    RETURN QUERY SELECT 'conflict'::text, NULL::integer, request_row.status; RETURN;
  END IF;
  SELECT id INTO customer_id_value FROM public.users WHERE telegram_user_id = btrim(p_customer_reference) LIMIT 1;
  IF customer_id_value IS NULL OR customer_id_value <> request_row.customer_id THEN
    RETURN QUERY SELECT 'forbidden'::text, NULL::integer, NULL::text; RETURN;
  END IF;
  SELECT * INTO original FROM public.withdrawal_payout_allocations WHERE id=request_row.original_allocation_id AND withdrawal_request_id=request_row.withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN; END IF;
  SELECT status INTO request_row.status FROM public.withdrawal_requests WHERE id=request_row.withdrawal_id AND status='processing' FOR UPDATE;
  IF NOT FOUND OR original.state <> 'failed' OR original.amount_usd <> request_row.exact_amount_usd THEN RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN; END IF;
  SELECT count(*) INTO failure_count FROM admin_actions_api.withdrawal_allocation_failure_events WHERE allocation_id=original.id;
  SELECT count(*) INTO payout_count FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id=original.id;
  SELECT count(*) INTO successor_count FROM admin_actions_api.withdrawal_allocation_supersessions WHERE original_allocation_id=original.id;
  IF failure_count < 1 OR payout_count > 0 OR successor_count > 0 THEN RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN; END IF;
  SELECT * INTO method_row FROM public.withdrawal_payment_methods WHERE id=p_payment_method_id AND enabled=true FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN; END IF;
  IF method_row.destination_type = 'usdt_wallet'
    AND NOT (p_destination_data ?& array['walletNetwork','walletAddress'] AND p_destination_data - array['walletNetwork','walletAddress']='{}'::jsonb
      AND length(btrim(p_destination_data->>'walletNetwork')) BETWEEN 2 AND 64
      AND length(btrim(p_destination_data->>'walletAddress')) BETWEEN 8 AND 256
      AND (p_destination_data->>'walletAddress') !~ '[[:space:]]') THEN
    RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN;
  ELSIF method_row.destination_type = 'mobile_topup'
    AND NOT (p_destination_data ?& array['phoneNumber','mobileOperator'] AND p_destination_data - array['phoneNumber','mobileOperator']='{}'::jsonb
      AND (p_destination_data->>'phoneNumber') ~ '^\+?[0-9 ()-]+$'
      AND length(regexp_replace(p_destination_data->>'phoneNumber','[^0-9]','','g')) >= 6
      AND length(btrim(p_destination_data->>'mobileOperator')) BETWEEN 1 AND 100) THEN
    RETURN QUERY SELECT 'conflict'::text, NULL::integer, NULL::text; RETURN;
  END IF;
  INSERT INTO public.withdrawal_payout_allocations
    (withdrawal_request_id, payment_method_id, method_code_snapshot, method_display_name_snapshot,
     payout_currency_snapshot, destination_type_snapshot, amount_usd, destination_data, state, processing_at, created_at, updated_at)
  VALUES (original.withdrawal_request_id, method_row.id, method_row.code, method_row.display_name,
    method_row.payout_currency, method_row.destination_type, original.amount_usd, p_destination_data, 'processing', now_at, now_at, now_at)
  RETURNING id INTO new_id;
  INSERT INTO admin_actions_api.withdrawal_allocation_supersessions(original_allocation_id, replacement_allocation_id)
    VALUES (original.id, new_id);
  UPDATE admin_actions_api.withdrawal_allocation_replacement_requests
    SET status='completed', completed_at=now_at, replacement_allocation_id=new_id WHERE id=request_row.id;
  RETURN QUERY SELECT 'created'::text, new_id, 'processing'::text;
END;
$$;
ALTER FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.confirm_allocation_replacement(integer,text,integer,jsonb,text) TO bot_replacement_actions;

CREATE FUNCTION bot_actions_api.get_replacement_request_for_customer(p_request_id integer, p_customer_reference text)
RETURNS TABLE(request_id integer, amount_usd numeric, status text, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT r.id, r.exact_amount_usd, r.status, r.expires_at
  FROM admin_actions_api.withdrawal_allocation_replacement_requests r
  JOIN public.users u ON u.id=r.customer_id
  WHERE r.id=$1 AND u.telegram_user_id=btrim($2) AND r.status='pending_customer';
$$;
ALTER FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.get_replacement_request_for_customer(integer,text) TO bot_replacement_actions;
