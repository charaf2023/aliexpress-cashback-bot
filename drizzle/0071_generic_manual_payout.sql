-- Stage 2: manual payout forms remain presentation metadata; USD remains the
-- canonical accounting currency. No historical allocation is rewritten.
ALTER TABLE public.withdrawal_payment_methods
  DROP CONSTRAINT withdrawal_payment_methods_destination_type_check,
  ADD CONSTRAINT withdrawal_payment_methods_destination_type_check
    CHECK (destination_type IN ('usdt_wallet','mobile_topup','account_identifier','manual_payout')),
  ADD CONSTRAINT withdrawal_payment_methods_manual_currency_check
    CHECK (destination_type <> 'manual_payout' OR payout_currency IN ('USD','DZD'));

ALTER TABLE public.withdrawal_payment_methods
  ADD COLUMN customer_presentation_revision integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT withdrawal_method_presentation_revision_positive
    CHECK (customer_presentation_revision > 0);

CREATE FUNCTION public.advance_withdrawal_method_presentation_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_presentation IS DISTINCT FROM OLD.customer_presentation THEN
    NEW.customer_presentation_revision := OLD.customer_presentation_revision + 1;
  ELSE
    NEW.customer_presentation_revision := OLD.customer_presentation_revision;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER withdrawal_method_presentation_revision
  BEFORE UPDATE ON public.withdrawal_payment_methods
  FOR EACH ROW EXECUTE FUNCTION public.advance_withdrawal_method_presentation_revision();

ALTER TABLE public.withdrawal_payout_allocations
  DROP CONSTRAINT withdrawal_payout_allocations_destination_type_check,
  ADD CONSTRAINT withdrawal_payout_allocations_destination_type_check
    CHECK (destination_type_snapshot IN ('usdt_wallet','mobile_topup','account_identifier','manual_payout')),
  ADD COLUMN destination_schema_snapshot jsonb,
  ADD COLUMN destination_schema_revision_snapshot integer,
  ADD CONSTRAINT withdrawal_manual_schema_revision_positive
    CHECK (destination_type_snapshot <> 'manual_payout' OR coalesce(destination_schema_revision_snapshot > 0,false));

ALTER TABLE public.withdrawal_drafts
  ADD COLUMN pending_destination_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN pending_field_index integer NOT NULL DEFAULT 0,
  ADD COLUMN pending_presentation_revision integer,
  ADD CONSTRAINT withdrawal_drafts_pending_destination_object
    CHECK (jsonb_typeof(pending_destination_data) = 'object'),
  ADD CONSTRAINT withdrawal_drafts_pending_field_index_valid
    CHECK (pending_field_index BETWEEN 0 AND 8),
  ADD CONSTRAINT withdrawal_drafts_pending_presentation_revision_valid
    CHECK (pending_presentation_revision IS NULL OR pending_presentation_revision > 0);

CREATE FUNCTION public.valid_manual_payout_presentation(value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE field jsonb; opt jsonb; field_keys text[] := array[]::text[];
  orders integer[] := array[]::integer[]; option_keys text[]; required_count integer:=0;
  field_type text; field_validation text;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR value - array['version','name','instructions','fields'] <> '{}'::jsonb
    OR NOT (value ?& array['version','name','instructions','fields'])
    OR jsonb_typeof(value->'version') IS DISTINCT FROM 'number'
    OR value->>'version' <> '2'
    OR NOT public.valid_withdrawal_localized_text(value->'name',80)
    OR NOT public.valid_withdrawal_localized_text(value->'instructions',500)
    OR jsonb_typeof(value->'fields') IS DISTINCT FROM 'array'
    OR jsonb_array_length(value->'fields') NOT BETWEEN 1 AND 8 THEN RETURN false; END IF;
  FOR field IN SELECT * FROM jsonb_array_elements(value->'fields') LOOP
    field_type := field->>'type'; field_validation := field->>'validation';
    IF jsonb_typeof(field) IS DISTINCT FROM 'object'
      OR NOT (field ?& array['key','order','required','type','validation','label','help'])
      OR field - (CASE WHEN field_type='select'
        THEN array['key','order','required','type','validation','label','help','options']
        ELSE array['key','order','required','type','validation','label','help'] END) <> '{}'::jsonb
      OR jsonb_typeof(field->'key') IS DISTINCT FROM 'string'
      OR field->>'key' !~ '^[a-z][A-Za-z0-9]{1,31}$'
      OR field->>'key' IN ('id','methodId','processor','amountUsd','currency','metadata','__proto__','constructor')
      OR field->>'key'=ANY(field_keys)
      OR jsonb_typeof(field->'order') IS DISTINCT FROM 'number'
      OR field->>'order' !~ '^(0|[1-9][0-9]?|100)$'
      OR (field->>'order')::integer=ANY(orders)
      OR jsonb_typeof(field->'required') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(field->'type') IS DISTINCT FROM 'string'
      OR jsonb_typeof(field->'validation') IS DISTINCT FROM 'string'
      OR field_type NOT IN ('text','number','phone','select')
      OR field_validation NOT IN ('plain_text','numeric','phone','account_identifier')
      OR (field_type='number' AND field_validation<>'numeric')
      OR (field_type='phone' AND field_validation<>'phone')
      OR (field_type='select' AND field_validation<>'plain_text')
      OR NOT public.valid_withdrawal_localized_text(field->'label',80)
      OR NOT public.valid_withdrawal_localized_text(field->'help',256)
    THEN RETURN false; END IF;
    IF field_type='select' THEN
      IF NOT field ? 'options' OR jsonb_typeof(field->'options') IS DISTINCT FROM 'array'
        OR jsonb_array_length(field->'options') NOT BETWEEN 2 AND 20 THEN RETURN false; END IF;
      option_keys := array[]::text[];
      FOR opt IN SELECT * FROM jsonb_array_elements(field->'options') LOOP
        IF jsonb_typeof(opt) IS DISTINCT FROM 'object'
          OR NOT (opt ?& array['value','label'])
          OR opt - array['value','label'] <> '{}'::jsonb
          OR jsonb_typeof(opt->'value') IS DISTINCT FROM 'string'
          OR opt->>'value' !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
          OR opt->>'value'=ANY(option_keys)
          OR NOT public.valid_withdrawal_localized_text(opt->'label',80) THEN RETURN false; END IF;
        option_keys := array_append(option_keys,opt->>'value');
      END LOOP;
    ELSIF field ? 'options' THEN RETURN false;
    END IF;
    field_keys := array_append(field_keys,field->>'key');
    orders := array_append(orders,(field->>'order')::integer);
    IF (field->>'required')::boolean THEN required_count:=required_count+1; END IF;
  END LOOP;
  RETURN required_count>0;
EXCEPTION WHEN others THEN RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.valid_withdrawal_method_presentation(value jsonb, processor text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE field jsonb; expected text[]; seen_keys text[] := array[]::text[];
  seen_orders integer[] := array[]::integer[]; field_order integer;
BEGIN
  IF processor='manual_payout' THEN RETURN public.valid_manual_payout_presentation(value); END IF;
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

-- The immutable snapshot carries the field labels and validation contract
-- that were current when the customer submitted, not the editable method row.
CREATE FUNCTION public.valid_manual_payout_destination(p_schema jsonb, destination jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE field jsonb; v_value text; key_name text; allowed text[] := array[]::text[];
BEGIN
  IF NOT public.valid_manual_payout_presentation(p_schema)
    OR jsonb_typeof(destination) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  FOR field IN SELECT * FROM jsonb_array_elements(p_schema->'fields') LOOP
    key_name := field->>'key'; allowed := array_append(allowed,key_name);
    IF destination ? key_name THEN
      IF jsonb_typeof(destination->key_name) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
      v_value := btrim(destination->>key_name);
      IF length(v_value) NOT BETWEEN 1 AND 256 OR v_value ~ '[[:cntrl:]<>]'
        OR (field->>'type'='select' AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(field->'options') opt WHERE opt->>'value'=v_value))
        OR (field->>'validation'='numeric' AND v_value !~ '^[0-9]{1,64}(\.[0-9]{1,12})?$')
        OR (field->>'validation'='phone' AND (v_value !~ '^\+?[0-9 ()-]{6,32}$'
          OR length(regexp_replace(v_value,'[^0-9]','','g'))<6))
        OR (field->>'validation'='account_identifier'
          AND v_value !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{1,127}$')
      THEN RETURN false; END IF;
    ELSIF (field->>'required')::boolean THEN RETURN false;
    END IF;
  END LOOP;
  RETURN destination - allowed = '{}'::jsonb;
EXCEPTION WHEN others THEN RETURN false;
END;
$$;

ALTER TABLE public.withdrawal_payout_allocations
  ADD CONSTRAINT withdrawal_manual_destination_schema_valid
    CHECK (destination_type_snapshot <> 'manual_payout' OR
      (payout_currency_snapshot IN ('USD','DZD')
       AND public.valid_manual_payout_destination(destination_schema_snapshot,destination_data)));

ALTER TABLE admin_actions_api.withdrawal_allocation_payouts
  DROP CONSTRAINT withdrawal_allocation_payouts_evidence_type,
  ADD CONSTRAINT withdrawal_allocation_payouts_evidence_type
    CHECK (evidence_type IN ('crypto_transaction','mobile_topup','manual_payout'));

-- Preserve the existing single transactional USD reservation path; only the
-- split-allocation destination validation and immutable form snapshot grow.
CREATE OR REPLACE FUNCTION cashly_runtime_api.create_withdrawal_request(
  p_user_id integer, p_allocations jsonb, p_legacy_destination jsonb,
  p_expected_amount_usd numeric, p_idempotency_key text,
  p_minimum_setting_version_id bigint
) RETURNS TABLE(withdrawal_request_id integer, status text,
  requested_amount_usd numeric, item_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, admin_actions_api AS $$
DECLARE v_item_ids integer[]; v_item_count integer; v_amount numeric;
  v_minimum numeric; v_request_id integer; v_allocation_count integer;
  v_inserted_count integer; v_legacy_method text;
BEGIN
  IF p_user_id IS NULL OR p_user_id <= 0
    OR (p_allocations IS NULL) = (p_legacy_destination IS NULL)
    OR (p_expected_amount_usd IS NOT NULL AND p_expected_amount_usd <= 0)
    OR (p_idempotency_key IS NOT NULL AND p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$')
    THEN RAISE EXCEPTION 'invalid_customer_withdrawal_input'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-withdrawal:' || p_user_id::text,0));
  IF p_idempotency_key IS NOT NULL THEN
    RETURN QUERY SELECT w.id,w.status,w.requested_amount_usd,count(m.id)::integer
      FROM public.withdrawal_requests w
      LEFT JOIN public.withdrawal_request_items m ON m.withdrawal_request_id=w.id
      WHERE w.user_id=p_user_id AND w.customer_idempotency_key=p_idempotency_key
      GROUP BY w.id,w.status,w.requested_amount_usd;
    IF FOUND THEN RETURN; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawal_requests w WHERE w.user_id=p_user_id
    AND w.status IN ('requested','processing')) THEN RETURN; END IF;
  PERFORM i.id FROM public.cashback_items i JOIN public.cashback_claims c ON c.id=i.claim_id
    WHERE c.user_id=p_user_id AND i.state='available' ORDER BY i.id FOR UPDATE OF i;
  SELECT array_agg(i.id ORDER BY i.id),count(*)::integer,coalesce(sum(i.cashback_amount),0)
    INTO v_item_ids,v_item_count,v_amount FROM public.cashback_items i
    JOIN public.cashback_claims c ON c.id=i.claim_id
    WHERE c.user_id=p_user_id AND i.state='available' AND i.source_currency='USD'
      AND i.cashback_amount IS NOT NULL AND i.cashback_amount>=0
      AND i.cashback_amount<>'NaN'::numeric;
  SELECT numeric_value INTO v_minimum FROM admin_actions_api.business_setting_current_safe
    WHERE setting_code='minimum_withdrawal_usd' AND version_id=p_minimum_setting_version_id;
  IF v_item_count=0 OR v_minimum IS NULL OR v_amount<v_minimum
    OR (p_expected_amount_usd IS NOT NULL AND v_amount<>p_expected_amount_usd) THEN RETURN; END IF;

  IF p_allocations IS NOT NULL THEN
    IF jsonb_typeof(p_allocations)<>'array' THEN RAISE EXCEPTION 'invalid_withdrawal_allocations'; END IF;
    SELECT count(*)::integer INTO v_allocation_count FROM jsonb_array_elements(p_allocations);
    IF v_allocation_count NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'invalid_withdrawal_allocations'; END IF;
    -- Keep validation and the immutable snapshot on the same method revision.
    PERFORM m.id FROM public.withdrawal_payment_methods m
      WHERE m.id IN (SELECT (a->>'payment_method_id')::integer
        FROM jsonb_array_elements(p_allocations) a)
      ORDER BY m.id FOR SHARE;
    IF NOT EXISTS (
      SELECT 1 FROM (
        SELECT count(*)::integer AS input_count,count(DISTINCT m.id)::integer AS method_count,
          coalesce(sum((a->>'amount_usd')::numeric),0) AS total,
          bool_and(jsonb_typeof(a)='object'
            AND (a->>'amount_usd') ~ '^[0-9]+(\.[0-9]+)?$'
            AND (a->>'amount_usd')::numeric>0
            AND (a->>'amount_usd')::numeric>=m.minimum_allocation_usd
            AND (m.maximum_allocation_usd IS NULL OR (a->>'amount_usd')::numeric<=m.maximum_allocation_usd)
            AND jsonb_typeof(a->'destination_data')='object'
            AND ((m.destination_type='usdt_wallet'
              AND a->'destination_data' ?& array['walletAddress','walletNetwork']
              AND (a->'destination_data')-array['walletAddress','walletNetwork']='{}'::jsonb
              AND length(btrim(a->'destination_data'->>'walletAddress')) BETWEEN 8 AND 256
              AND (a->'destination_data'->>'walletAddress') !~ '[[:space:]]'
              AND length(btrim(a->'destination_data'->>'walletNetwork')) BETWEEN 2 AND 64)
            OR (m.destination_type='mobile_topup'
              AND a->'destination_data' ?& array['phoneNumber','mobileOperator']
              AND (a->'destination_data')-array['phoneNumber','mobileOperator']='{}'::jsonb
              AND length(btrim(a->'destination_data'->>'phoneNumber')) BETWEEN 6 AND 32
              AND length(btrim(a->'destination_data'->>'mobileOperator')) BETWEEN 1 AND 100)
            OR (m.destination_type='manual_payout'
              AND m.payout_currency IN ('USD','DZD')
              AND (a->>'presentation_revision') ~ '^[1-9][0-9]{0,8}$'
              AND (a->>'presentation_revision')::integer=m.customer_presentation_revision
              AND public.valid_manual_payout_destination(m.customer_presentation,a->'destination_data')))
          ) AS valid
        FROM jsonb_array_elements(p_allocations) a
        JOIN public.withdrawal_payment_methods m
          ON m.id=(a->>'payment_method_id')::integer AND m.enabled
          AND m.destination_type IN ('usdt_wallet','mobile_topup','manual_payout')
      ) checked WHERE input_count=v_allocation_count AND method_count=v_allocation_count
        AND total=v_amount AND valid
    ) THEN RAISE EXCEPTION 'invalid_withdrawal_allocations'; END IF;
    INSERT INTO public.withdrawal_requests(user_id,status,allocation_model,requested_amount_usd,payout_method,
      minimum_withdrawal_setting_version_id,customer_idempotency_key)
    VALUES(p_user_id,'requested','split',v_amount,'allocations',p_minimum_setting_version_id,p_idempotency_key)
    RETURNING id INTO v_request_id;
    INSERT INTO public.withdrawal_payout_allocations(
      withdrawal_request_id,payment_method_id,method_code_snapshot,method_display_name_snapshot,
      payout_currency_snapshot,destination_type_snapshot,destination_data,
      destination_schema_snapshot,destination_schema_revision_snapshot,amount_usd,state)
    SELECT v_request_id,m.id,m.code,m.display_name,m.payout_currency,m.destination_type,
      a->'destination_data',CASE WHEN m.destination_type='manual_payout' THEN m.customer_presentation ELSE NULL END,
      CASE WHEN m.destination_type='manual_payout' THEN m.customer_presentation_revision ELSE NULL END,
      (a->>'amount_usd')::numeric,'pending'
    FROM jsonb_array_elements(p_allocations) a JOIN public.withdrawal_payment_methods m
      ON m.id=(a->>'payment_method_id')::integer;
  ELSE
    v_legacy_method:=p_legacy_destination->>'payoutMethod';
    IF jsonb_typeof(p_legacy_destination)<>'object'
      OR v_legacy_method NOT IN ('usdt_wallet','mobile_topup')
      OR p_legacy_destination-array['payoutMethod','walletAddress','walletNetwork','phoneNumber','mobileOperator']<>'{}'::jsonb
      OR (v_legacy_method='usdt_wallet' AND (
        NOT coalesce(length(btrim(p_legacy_destination->>'walletAddress')) BETWEEN 8 AND 256,false)
        OR (p_legacy_destination->>'walletAddress') ~ '[[:space:]]'
        OR NOT coalesce(length(btrim(p_legacy_destination->>'walletNetwork')) BETWEEN 2 AND 64,false)
        OR p_legacy_destination->'phoneNumber'<>'null'::jsonb
        OR p_legacy_destination->'mobileOperator'<>'null'::jsonb))
      OR (v_legacy_method='mobile_topup' AND (
        NOT coalesce(length(btrim(p_legacy_destination->>'phoneNumber')) BETWEEN 6 AND 32,false)
        OR (p_legacy_destination->>'mobileOperator' IS NOT NULL
          AND length(btrim(p_legacy_destination->>'mobileOperator')) NOT BETWEEN 1 AND 100)
        OR p_legacy_destination->'walletAddress'<>'null'::jsonb
        OR p_legacy_destination->'walletNetwork'<>'null'::jsonb))
      THEN RAISE EXCEPTION 'invalid_legacy_withdrawal_destination'; END IF;
    INSERT INTO public.withdrawal_requests(user_id,status,requested_amount_usd,payout_method,
      wallet_address,wallet_network,phone_number,mobile_operator,
      minimum_withdrawal_setting_version_id,customer_idempotency_key)
    VALUES(p_user_id,'requested',v_amount,v_legacy_method,
      p_legacy_destination->>'walletAddress',p_legacy_destination->>'walletNetwork',
      p_legacy_destination->>'phoneNumber',p_legacy_destination->>'mobileOperator',
      p_minimum_setting_version_id,p_idempotency_key) RETURNING id INTO v_request_id;
  END IF;
  UPDATE public.cashback_items SET state='reserved_for_withdrawal',updated_at=now()
    WHERE id=ANY(v_item_ids) AND state='available';
  GET DIAGNOSTICS v_inserted_count=ROW_COUNT;
  IF v_inserted_count<>v_item_count THEN RAISE EXCEPTION 'withdrawal_reservation_conflict'; END IF;
  INSERT INTO public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd)
    SELECT v_request_id,i.id,i.cashback_amount FROM public.cashback_items i WHERE i.id=ANY(v_item_ids);
  GET DIAGNOSTICS v_inserted_count=ROW_COUNT;
  IF v_inserted_count<>v_item_count THEN RAISE EXCEPTION 'withdrawal_mapping_conflict'; END IF;
  RETURN QUERY SELECT v_request_id,'requested'::text,v_amount,v_item_count;
END;
$$;
ALTER FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint) TO cashly_runtime;

-- New processor gets its own narrow configuration actions. Existing fixed
-- processor actions retain their established machine-contract checks.
CREATE FUNCTION admin_actions_api.configure_manual_withdrawal_method(
  p_operation text,p_method_id integer,p_code text,p_display_name text,
  p_payout_currency text,p_display_order integer,p_minimum_allocation_usd numeric,
  p_maximum_allocation_usd numeric,p_customer_instructions text,p_admin_instructions text,
  p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,
  p_idempotency_key text,p_reason text)
RETURNS TABLE(result_code text,method_id integer,enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE action_name text; target_ref text; idem_id integer;
  existing public.withdrawal_payment_methods%ROWTYPE;
  resulting public.withdrawal_payment_methods%ROWTYPE;
BEGIN
  action_name:='withdrawal_method.'||p_operation;
  target_ref:=CASE WHEN p_operation='create' THEN p_code ELSE p_method_id::text END;
  IF p_operation NOT IN ('create','update') OR (p_operation='update' AND (p_method_id IS NULL OR p_method_id<1))
    OR p_code !~ '^[a-z][a-z0-9_]{1,31}$'
    OR length(btrim(p_display_name)) NOT BETWEEN 1 AND 80 OR p_display_name ~ '[[:cntrl:]]'
    OR p_payout_currency NOT IN ('USD','DZD') OR p_display_order NOT BETWEEN 0 AND 10000
    OR p_minimum_allocation_usd<=0 OR p_minimum_allocation_usd>='Infinity'::numeric
    OR (p_maximum_allocation_usd IS NOT NULL AND
      (p_maximum_allocation_usd<p_minimum_allocation_usd OR p_maximum_allocation_usd>='Infinity'::numeric))
    OR length(btrim(p_customer_instructions)) NOT BETWEEN 1 AND 500
    OR p_customer_instructions ~ '[[:cntrl:]]'
    OR length(btrim(p_admin_instructions)) NOT BETWEEN 1 AND 1000
    OR p_admin_instructions ~ '[[:cntrl:]]'
    OR p_actor_subject IS NULL OR length(p_actor_subject)=0
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'invalid manual method configuration' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal_method.configure',coalesce(target_ref,'new')),0));
  SELECT id INTO idem_id FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type=action_name
      AND target_type='withdrawal_payment_method' AND target_reference=target_ref
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text,p_method_id,
      (SELECT m.enabled FROM public.withdrawal_payment_methods m
        WHERE m.id=p_method_id OR (p_method_id IS NULL AND m.code=p_code) LIMIT 1); RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,action_name,'withdrawal_payment_method',target_ref,
      p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  IF p_operation='create' THEN
    SELECT * INTO existing FROM public.withdrawal_payment_methods m WHERE m.code=p_code FOR UPDATE;
    IF FOUND THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
        completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      RETURN QUERY SELECT 'conflict'::text,existing.id,existing.enabled; RETURN;
    END IF;
    INSERT INTO public.withdrawal_payment_methods
      (code,display_name,enabled,payout_currency,display_order,minimum_allocation_usd,
       maximum_allocation_usd,destination_type,customer_instructions,admin_instructions)
      VALUES(p_code,btrim(p_display_name),false,p_payout_currency,p_display_order,
        p_minimum_allocation_usd,p_maximum_allocation_usd,'manual_payout',
        btrim(p_customer_instructions),btrim(p_admin_instructions)) RETURNING * INTO resulting;
  ELSE
    SELECT * INTO existing FROM public.withdrawal_payment_methods m WHERE m.id=p_method_id FOR UPDATE;
    IF NOT FOUND THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
        completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::boolean; RETURN;
    END IF;
    IF existing.code<>p_code OR existing.destination_type<>'manual_payout' THEN
      UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
        completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
      RETURN QUERY SELECT 'conflict'::text,existing.id,existing.enabled; RETURN;
    END IF;
    UPDATE public.withdrawal_payment_methods SET display_name=btrim(p_display_name),
      payout_currency=p_payout_currency,display_order=p_display_order,
      minimum_allocation_usd=p_minimum_allocation_usd,maximum_allocation_usd=p_maximum_allocation_usd,
      customer_instructions=btrim(p_customer_instructions),admin_instructions=btrim(p_admin_instructions),
      updated_at=pg_catalog.clock_timestamp() WHERE id=p_method_id RETURNING * INTO resulting;
  END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,action_name,'withdrawal_payment_method',
      resulting.id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
      CASE WHEN p_operation='create' THEN NULL ELSE concat('code=',existing.code,';enabled=',existing.enabled::text) END,
      concat('code=',resulting.code,';enabled=',resulting.enabled::text,';processor=manual_payout'));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT CASE WHEN p_operation='create' THEN 'created' ELSE 'updated' END,
    resulting.id,resulting.enabled;
END;
$$;
ALTER FUNCTION admin_actions_api.configure_manual_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.configure_manual_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.configure_manual_withdrawal_method(
  text,integer,text,text,text,integer,numeric,numeric,text,text,text,text,text,text,text,text) TO admin_actions;

CREATE FUNCTION admin_actions_api.set_manual_withdrawal_method_enabled(
  p_method_id integer,p_enabled boolean,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text)
RETURNS TABLE(result_code text,method_id integer,enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE action_name text:=CASE WHEN p_enabled THEN 'withdrawal_method.enable' ELSE 'withdrawal_method.disable' END;
  idem_id integer; method_row public.withdrawal_payment_methods%ROWTYPE;
BEGIN
  IF p_method_id IS NULL OR p_method_id<1 OR p_actor_subject IS NULL OR length(p_actor_subject)=0
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'invalid action request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal_method.enabled',p_method_id::text),0));
  SELECT id INTO idem_id FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type=action_name
      AND target_type='withdrawal_payment_method' AND target_reference=p_method_id::text
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    RETURN QUERY SELECT 'duplicate'::text,p_method_id,
      (SELECT m.enabled FROM public.withdrawal_payment_methods m WHERE m.id=p_method_id); RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,action_name,'withdrawal_payment_method',p_method_id::text,
      p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  SELECT * INTO method_row FROM public.withdrawal_payment_methods m WHERE m.id=p_method_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::boolean; RETURN;
  END IF;
  IF method_row.destination_type<>'manual_payout'
    OR (p_enabled AND (method_row.payout_currency NOT IN ('USD','DZD')
      OR NOT public.valid_manual_payout_presentation(method_row.customer_presentation))) THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'conflict'::text,method_row.id,method_row.enabled; RETURN;
  END IF;
  UPDATE public.withdrawal_payment_methods SET enabled=p_enabled,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_method_id;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,action_name,'withdrawal_payment_method',
      p_method_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
      concat('code=',method_row.code,';enabled=',method_row.enabled::text),
      concat('code=',method_row.code,';enabled=',p_enabled::text));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,p_method_id,p_enabled;
END;
$$;
ALTER FUNCTION admin_actions_api.set_manual_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.set_manual_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.set_manual_withdrawal_method_enabled(
  integer,boolean,text,text,text,text,text,text) TO admin_actions;

CREATE OR REPLACE FUNCTION admin_actions_api.start_withdrawal_processing(
  p_withdrawal_id integer,p_actor_subject text,p_actor_email text,p_actor_role text,
  p_request_id text,p_idempotency_key text,p_reason text)
RETURNS TABLE(result_code text,resulting_status text,processing_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE w_status text; w_user_id integer; w_amount numeric; w_method text; w_model text;
  w_wallet text; w_network text; w_phone text; w_processing_at timestamptz;
  idem_id integer; idem_status text; idem_response integer; mapped_count integer;
  owner_mismatch integer; reserved_count integer; invalid_amount_count integer;
  mapped_total numeric; current_total numeric; payout_count integer; other_active_count integer;
  allocation_count integer; allocation_total numeric; allocation_pending_count integer;
  allocation_invalid_count integer; conflict_category text;
BEGIN
  IF p_withdrawal_id IS NULL OR p_withdrawal_id<1 OR p_actor_subject IS NULL
    OR length(p_actor_subject)=0 OR p_request_id IS NULL OR length(p_request_id)=0
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'invalid action request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_response
    FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='withdrawal.start_processing'
      AND target_type='withdrawal' AND target_reference=p_withdrawal_id::text
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT w.status,w.processing_at INTO w_status,w_processing_at FROM public.withdrawal_requests w
      WHERE w.id=p_withdrawal_id;
    RETURN QUERY SELECT CASE WHEN idem_status='completed' THEN 'duplicate'
      WHEN idem_response=404 THEN 'not_found' ELSE 'conflict' END,w_status,w_processing_at; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'withdrawal.start_processing','withdrawal',p_withdrawal_id::text,
      p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  SELECT w.status,w.user_id,w.requested_amount_usd,w.payout_method,w.allocation_model,
    w.wallet_address,w.wallet_network,w.phone_number,w.processing_at
    INTO w_status,w_user_id,w_amount,w_method,w_model,w_wallet,w_network,w_phone,w_processing_at
    FROM public.withdrawal_requests w WHERE w.id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::timestamptz; RETURN;
  END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR UPDATE OF item;
  PERFORM allocation.id FROM public.withdrawal_payout_allocations allocation
    WHERE allocation.withdrawal_request_id=p_withdrawal_id ORDER BY allocation.id FOR UPDATE;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL
      OR mapping.cashback_amount_usd<0 OR mapping.cashback_amount_usd>='Infinity'::numeric
      OR item.cashback_amount IS NULL OR item.cashback_amount<0
      OR item.cashback_amount>='Infinity'::numeric OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer,
    coalesce(sum(mapping.cashback_amount_usd),0),coalesce(sum(item.cashback_amount),0)
    INTO mapped_count,owner_mismatch,reserved_count,invalid_amount_count,mapped_total,current_total
    FROM public.withdrawal_request_items mapping JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    JOIN public.cashback_claims claim ON claim.id=item.claim_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO payout_count FROM public.withdrawal_payouts WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_count FROM public.withdrawal_request_items mapping
    JOIN public.withdrawal_request_items other_mapping ON other_mapping.cashback_item_id=mapping.cashback_item_id
      AND other_mapping.withdrawal_request_id<>p_withdrawal_id
    JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer,coalesce(sum(amount_usd),0),
    count(*) FILTER (WHERE state='pending')::integer,
    count(*) FILTER (WHERE amount_usd<=0 OR amount_usd>='Infinity'::numeric
      OR jsonb_typeof(destination_data)<>'object'
      OR (destination_type_snapshot='usdt_wallet' AND
        (coalesce(length(btrim(destination_data->>'walletNetwork')),0)<2
        OR coalesce(length(btrim(destination_data->>'walletAddress')),0)<8))
      OR (destination_type_snapshot='mobile_topup' AND
        (coalesce(length(btrim(destination_data->>'phoneNumber')),0)<6
        OR coalesce(length(btrim(destination_data->>'mobileOperator')),0)<1))
      OR (destination_type_snapshot='manual_payout' AND NOT public.valid_manual_payout_destination(
        destination_schema_snapshot,destination_data))
      OR destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup','manual_payout'))::integer
    INTO allocation_count,allocation_total,allocation_pending_count,allocation_invalid_count
    FROM public.withdrawal_payout_allocations WHERE withdrawal_request_id=p_withdrawal_id;
  conflict_category:=CASE
    WHEN w_status<>'requested' THEN 'not_requested'
    WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_requested_amount'
    WHEN mapped_count<1 THEN 'missing_mappings'
    WHEN owner_mismatch>0 THEN 'customer_mismatch'
    WHEN other_active_count>0 THEN 'other_active_mapping'
    WHEN reserved_count<>mapped_count THEN 'item_not_reserved'
    WHEN invalid_amount_count>0 THEN 'invalid_item_amount'
    WHEN mapped_total<>w_amount THEN 'mapping_sum_mismatch'
    WHEN current_total<>mapped_total THEN 'cashback_sum_mismatch'
    WHEN payout_count>0 THEN 'payout_exists'
    WHEN w_model='split' AND (w_method<>'allocations' OR allocation_count NOT BETWEEN 1 AND 5
      OR allocation_total<>w_amount OR allocation_pending_count<>allocation_count
      OR allocation_invalid_count>0) THEN 'invalid_allocations'
    WHEN w_model='legacy_single' AND allocation_count<>0 THEN 'unexpected_allocations'
    WHEN w_model='legacy_single' AND w_method NOT IN ('usdt_wallet','mobile_topup') THEN 'unsupported_method'
    WHEN w_model='legacy_single' AND w_method='usdt_wallet'
      AND (coalesce(length(btrim(w_wallet)),0)<8 OR coalesce(length(btrim(w_network)),0)<2) THEN 'incomplete_destination'
    WHEN w_model='legacy_single' AND w_method='mobile_topup'
      AND coalesce(length(btrim(w_phone)),0)<6 THEN 'incomplete_destination'
    WHEN w_model NOT IN ('legacy_single','split') THEN 'unsupported_allocation_model'
    ELSE NULL END;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,
      completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
       request_id,idempotency_key,reason,outcome,before_state,after_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.start_processing','withdrawal',
        p_withdrawal_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),
        'rejected',w_status,w_status,conflict_category);
    RETURN QUERY SELECT 'conflict'::text,w_status,w_processing_at; RETURN;
  END IF;
  UPDATE public.withdrawal_requests SET status='processing',processing_at=pg_catalog.clock_timestamp(),
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_withdrawal_id AND status='requested'
    RETURNING withdrawal_requests.processing_at INTO w_processing_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal state changed' USING ERRCODE='40001'; END IF;
  IF w_model='split' THEN
    UPDATE public.withdrawal_payout_allocations SET state='processing',processing_at=w_processing_at,
      updated_at=pg_catalog.clock_timestamp() WHERE withdrawal_request_id=p_withdrawal_id AND state='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.start_processing','withdrawal',
      p_withdrawal_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
      concat('status=requested;amount_usd=',w_amount::text),
      concat('status=processing;amount_usd=',w_amount::text));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'processing_started'::text,'processing'::text,w_processing_at;
END;
$$;
ALTER FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.start_withdrawal_processing(integer,text,text,text,text,text,text) TO admin_actions;

CREATE OR REPLACE FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE allocation_row public.withdrawal_payout_allocations%ROWTYPE; parent_status text;
BEGIN
  SELECT a.* INTO allocation_row FROM public.withdrawal_payout_allocations a
    WHERE a.id=NEW.allocation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation is not eligible for payout evidence' USING ERRCODE='23514'; END IF;
  SELECT w.status INTO parent_status FROM public.withdrawal_requests w
    WHERE w.id=allocation_row.withdrawal_request_id FOR UPDATE;
  IF NOT FOUND OR allocation_row.state<>'processing' OR parent_status<>'processing'
    THEN RAISE EXCEPTION 'allocation is not eligible for payout evidence' USING ERRCODE='23514'; END IF;
  IF NEW.allocated_usd_snapshot IS DISTINCT FROM allocation_row.amount_usd
    THEN RAISE EXCEPTION 'allocated USD snapshot mismatch' USING ERRCODE='23514'; END IF;
  IF NEW.actor_type='cloudflare_access' AND length(btrim(NEW.actor_reference))<8
    THEN RAISE EXCEPTION 'invalid Access actor reference' USING ERRCODE='23514'; END IF;
  IF allocation_row.destination_type_snapshot='usdt_wallet' THEN
    IF allocation_row.method_code_snapshot<>'usdt_wallet' OR NEW.evidence_type<>'crypto_transaction'
      OR NEW.actual_payout_currency<>'USDT'
      OR NEW.actual_payout_amount IS DISTINCT FROM allocation_row.amount_usd
      OR NEW.exchange_rate IS NOT NULL OR NEW.exchange_rate_source IS NOT NULL
      OR NEW.exchange_rate_quoted_at IS NOT NULL OR NEW.external_reference IS NULL
      THEN RAISE EXCEPTION 'invalid USDT payout evidence' USING ERRCODE='23514'; END IF;
  ELSIF allocation_row.destination_type_snapshot='mobile_topup' THEN
    IF NEW.evidence_type<>'mobile_topup' OR NEW.actual_payout_currency<>'DZD'
      OR NEW.exchange_rate IS NULL OR NEW.exchange_rate_source IS NULL
      OR length(btrim(NEW.exchange_rate_source)) NOT BETWEEN 2 AND 100
      OR NEW.exchange_rate_source ~ '[[:cntrl:]]' OR NEW.exchange_rate_quoted_at IS NULL
      OR NEW.actual_payout_amount IS DISTINCT FROM round(allocation_row.amount_usd*NEW.exchange_rate,2)
      THEN RAISE EXCEPTION 'invalid mobile payout evidence' USING ERRCODE='23514'; END IF;
  ELSIF allocation_row.destination_type_snapshot='manual_payout' THEN
    IF NOT public.valid_manual_payout_destination(allocation_row.destination_schema_snapshot,allocation_row.destination_data)
      OR allocation_row.payout_currency_snapshot NOT IN ('USD','DZD')
      OR NEW.evidence_type<>'manual_payout'
      OR NEW.actual_payout_currency<>allocation_row.payout_currency_snapshot
      OR NEW.external_reference IS NULL
      OR (NEW.actual_payout_currency='USD' AND (
        NEW.actual_payout_amount IS DISTINCT FROM allocation_row.amount_usd
        OR NEW.exchange_rate IS NOT NULL OR NEW.exchange_rate_source IS NOT NULL
        OR NEW.exchange_rate_quoted_at IS NOT NULL))
      OR (NEW.actual_payout_currency='DZD' AND (
        NEW.exchange_rate IS NULL OR NEW.exchange_rate_source IS NULL
        OR length(btrim(NEW.exchange_rate_source)) NOT BETWEEN 2 AND 100
        OR NEW.exchange_rate_source ~ '[[:cntrl:]]' OR NEW.exchange_rate_quoted_at IS NULL
        OR NEW.actual_payout_amount IS DISTINCT FROM round(allocation_row.amount_usd*NEW.exchange_rate,2)))
      THEN RAISE EXCEPTION 'invalid manual payout evidence' USING ERRCODE='23514'; END IF;
  ELSE RAISE EXCEPTION 'unsupported destination evidence type' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence()
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence() FROM PUBLIC;

CREATE FUNCTION admin_actions_api.mark_manual_allocation_paid(
  p_withdrawal_id integer,p_allocation_id integer,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text,
  p_allocated_usd_confirmation text,p_actual_amount text,p_payout_currency text,
  p_usd_to_dzd_rate text,p_rate_source text,p_rate_quoted_at timestamptz,
  p_external_reference text,p_confirmed_external_payment boolean)
RETURNS TABLE(result_code text,resulting_state text,paid_at timestamptz,
  actual_payout_amount text,actual_payout_currency text,exchange_rate text,
  exchange_rate_source text,exchange_rate_quoted_at timestamptz,masked_external_reference text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer; allocation_invalid integer; allocation_total numeric;
  allocation_evidence_mismatch integer; mapped_count integer; owner_mismatch integer;
  reserved_count integer; mapped_total numeric; current_total numeric; invalid_item_count integer;
  other_active_mapping_count integer; legacy_payout_count integer; evidence_count integer;
  reused_reference_count integer:=0; idem_id integer; idem_status text;
  idem_response_code integer; allocated_confirmation numeric; rate numeric;
  actual_amount numeric; expected_amount numeric; normalized_source text;
  normalized_reference text; paid_timestamp timestamptz; conflict_category text;
BEGIN
  normalized_source:=nullif(btrim(p_rate_source),'');
  normalized_reference:=nullif(btrim(p_external_reference),'');
  IF p_withdrawal_id IS NULL OR p_withdrawal_id<1 OR p_allocation_id IS NULL OR p_allocation_id<1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role<>'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR p_allocated_usd_confirmation !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$'
    OR p_actual_amount !~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,12})?$'
    OR p_payout_currency NOT IN ('USD','DZD')
    OR normalized_reference IS NULL OR length(normalized_reference) NOT BETWEEN 1 AND 256
    OR normalized_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$'
    OR p_confirmed_external_payment IS DISTINCT FROM true
    THEN RAISE EXCEPTION 'invalid manual payout request' USING ERRCODE='22023'; END IF;
  IF p_payout_currency='DZD' AND (
    p_usd_to_dzd_rate !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?$'
    OR length(normalized_source) NOT BETWEEN 2 AND 100 OR normalized_source ~ '[[:cntrl:]]'
    OR p_rate_quoted_at IS NULL OR p_rate_quoted_at>clock_timestamp()+interval '5 minutes')
    THEN RAISE EXCEPTION 'invalid DZD payout quote' USING ERRCODE='22023'; END IF;
  IF p_payout_currency='USD' AND (p_usd_to_dzd_rate IS NOT NULL OR p_rate_source IS NOT NULL
    OR p_rate_quoted_at IS NOT NULL) THEN RAISE EXCEPTION 'USD payout must not contain FX evidence' USING ERRCODE='22023'; END IF;
  allocated_confirmation:=p_allocated_usd_confirmation::numeric;
  actual_amount:=p_actual_amount::numeric;
  rate:=CASE WHEN p_payout_currency='DZD' THEN p_usd_to_dzd_rate::numeric ELSE NULL END;
  IF allocated_confirmation<=0 OR allocated_confirmation>='Infinity'::numeric
    OR actual_amount<=0 OR actual_amount>='Infinity'::numeric
    OR (rate IS NOT NULL AND (rate<=0 OR rate>='Infinity'::numeric))
    THEN RAISE EXCEPTION 'invalid manual payout amount' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','manual.payout_reference',p_payout_currency,lower(normalized_reference)),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_response_code
    FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='withdrawal.allocation.mark_paid_manual'
      AND target_type='withdrawal_allocation'
      AND target_reference=concat(p_withdrawal_id::text,':',p_allocation_id::text)
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT a.state,a.paid_at INTO allocation_row.state,paid_timestamp
      FROM public.withdrawal_payout_allocations a
      WHERE a.id=p_allocation_id AND a.withdrawal_request_id=p_withdrawal_id;
    RETURN QUERY SELECT CASE WHEN idem_status='completed' THEN 'duplicate'
      WHEN idem_response_code=404 THEN 'not_found' ELSE 'conflict' END,
      allocation_row.state,paid_timestamp,NULL::text,NULL::text,NULL::text,NULL::text,
      NULL::timestamptz,NULL::text; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'withdrawal.allocation.mark_paid_manual','withdrawal_allocation',
      concat(p_withdrawal_id::text,':',p_allocation_id::text),p_idempotency_key,'in_progress',p_request_id)
    RETURNING id INTO idem_id;
  SELECT status,allocation_model,requested_amount_usd,user_id
    INTO w_status,w_model,w_amount,w_user_id FROM public.withdrawal_requests
    WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
       request_id,idempotency_key,reason,outcome,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_paid_manual',
        'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
        p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected','not_found');
    RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::timestamptz,NULL::text,
      NULL::text,NULL::text,NULL::text,NULL::timestamptz,NULL::text; RETURN;
  END IF;
  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id;
  IF NOT FOUND THEN conflict_category:='allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR SHARE OF item;
  SELECT count(*)::integer,coalesce(sum(a.amount_usd),0),
    count(*) FILTER (WHERE a.amount_usd<=0 OR a.amount_usd>='Infinity'::numeric
      OR a.state NOT IN ('pending','processing','paid','failed','cancelled')
      OR a.method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR a.payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$'
      OR jsonb_typeof(a.destination_data)<>'object')::integer,
    count(*) FILTER (WHERE (a.state='paid') IS DISTINCT FROM EXISTS (
      SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p WHERE p.allocation_id=a.id))::integer
    INTO allocation_count,allocation_total,allocation_invalid,allocation_evidence_mismatch
    FROM public.withdrawal_payout_allocations a WHERE a.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd),0),coalesce(sum(item.cashback_amount),0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL OR mapping.cashback_amount_usd<0
      OR mapping.cashback_amount_usd>='Infinity'::numeric OR item.cashback_amount IS NULL
      OR item.cashback_amount<0 OR item.cashback_amount>='Infinity'::numeric
      OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
    INTO mapped_count,owner_mismatch,reserved_count,mapped_total,current_total,invalid_item_count
    FROM public.withdrawal_request_items mapping JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    JOIN public.cashback_claims claim ON claim.id=item.claim_id WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_mapping_count FROM public.withdrawal_request_items mapping
    JOIN public.withdrawal_request_items other_mapping ON other_mapping.cashback_item_id=mapping.cashback_item_id
      AND other_mapping.withdrawal_request_id<>p_withdrawal_id
    JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts
    WHERE allocation_id=p_allocation_id;
  SELECT count(*)::integer INTO reused_reference_count FROM admin_actions_api.withdrawal_allocation_payouts p
    WHERE p.actual_payout_currency=p_payout_currency
      AND lower(p.external_reference)=lower(normalized_reference) AND p.allocation_id<>p_allocation_id;
  expected_amount:=CASE WHEN p_payout_currency='DZD' THEN round(allocation_row.amount_usd*rate,2)
    ELSE allocation_row.amount_usd END;
  IF conflict_category IS NULL THEN
    conflict_category:=CASE
      WHEN w_status<>'processing' OR w_model<>'split' THEN 'parent_not_processing'
      WHEN allocation_row.state<>'processing' THEN 'allocation_not_processing'
      WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_parent_amount'
      WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid>0
        OR allocation_evidence_mismatch>0 OR allocation_total<>w_amount THEN 'invalid_allocations'
      WHEN mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count
        OR invalid_item_count>0 OR other_active_mapping_count>0
        OR mapped_total<>w_amount OR current_total<>mapped_total THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count>0 OR evidence_count>0 THEN 'payout_already_recorded'
      WHEN allocation_row.destination_type_snapshot<>'manual_payout'
        OR allocation_row.payout_currency_snapshot<>p_payout_currency THEN 'wrong_method'
      WHEN NOT public.valid_manual_payout_destination(
        allocation_row.destination_schema_snapshot,allocation_row.destination_data) THEN 'malformed_destination'
      WHEN allocated_confirmation<>allocation_row.amount_usd OR actual_amount<>expected_amount
        THEN 'amount_mismatch'
      WHEN reused_reference_count>0 THEN 'provider_reference_reused'
      ELSE NULL END;
  END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
      response_code=CASE WHEN conflict_category='allocation_not_found' THEN 404 ELSE 409 END,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
       request_id,idempotency_key,reason,outcome,before_state,after_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_paid_manual',
        'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
        p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected',
        concat('parent_status=',coalesce(w_status,'unknown'),';allocation_state=',coalesce(allocation_row.state,'unknown')),
        NULL,conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category='allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      allocation_row.state,allocation_row.paid_at,NULL::text,NULL::text,NULL::text,NULL::text,
      NULL::timestamptz,NULL::text; RETURN;
  END IF;
  paid_timestamp:=clock_timestamp();
  INSERT INTO admin_actions_api.withdrawal_allocation_payouts
    (allocation_id,allocated_usd_snapshot,actual_payout_amount,actual_payout_currency,
     exchange_rate,exchange_rate_source,exchange_rate_quoted_at,evidence_type,external_reference,
     actor_type,actor_reference,actor_email_safe,request_id,idempotency_reference,paid_at)
    VALUES(p_allocation_id,allocation_row.amount_usd,actual_amount,p_payout_currency,
      rate,normalized_source,p_rate_quoted_at,'manual_payout',normalized_reference,
      'cloudflare_access',p_actor_subject,nullif(btrim(p_actor_email),''),p_request_id,
      p_idempotency_key,paid_timestamp);
  UPDATE public.withdrawal_payout_allocations SET state='paid',paid_at=paid_timestamp,
    updated_at=paid_timestamp WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id
      AND state='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_paid_manual',
      'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
      p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed',
      concat('parent_status=processing;allocation_state=processing;method=',allocation_row.method_code_snapshot,
        ';allocated_usd=',allocation_row.amount_usd::text),
      concat('parent_status=processing;allocation_state=paid;currency=',p_payout_currency,
        ';actual_amount=',actual_amount::text,';rate=',coalesce(rate::text,'none'),
        ';rate_source=',coalesce(normalized_source,'none'),';reference_suffix=',right(normalized_reference,6)));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'paid_recorded'::text,'paid'::text,paid_timestamp,actual_amount::text,
    p_payout_currency,rate::text,normalized_source,p_rate_quoted_at,
    repeat(chr(8226),4)||right(normalized_reference,6);
END;
$$;
ALTER FUNCTION admin_actions_api.mark_manual_allocation_paid(
  integer,integer,text,text,text,text,text,text,text,text,text,text,text,timestamptz,text,boolean)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.mark_manual_allocation_paid(
  integer,integer,text,text,text,text,text,text,text,text,text,text,text,timestamptz,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.mark_manual_allocation_paid(
  integer,integer,text,text,text,text,text,text,text,text,text,text,text,timestamptz,text,boolean) TO admin_actions;

CREATE FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination_v2(
  p_withdrawal_id integer,p_allocation_id integer,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_reason text)
RETURNS TABLE(result_code text,method_code text,destination_type text,destination_data jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_count integer; allocation_total numeric; allocation_invalid integer;
  mapped_count integer; owner_mismatch integer; reserved_count integer;
  mapped_total numeric; current_total numeric; invalid_item_count integer;
  payout_count integer; evidence_count integer; conflict_category text; safe_fields jsonb;
BEGIN
  IF p_withdrawal_id IS NULL OR p_withdrawal_id<1 OR p_allocation_id IS NULL OR p_allocation_id<1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role<>'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'invalid destination reveal request' USING ERRCODE='22023'; END IF;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations a
    WHERE a.id=p_allocation_id AND a.withdrawal_request_id=p_withdrawal_id;
  IF allocation_row.destination_type_snapshot IS DISTINCT FROM 'manual_payout' THEN
    RETURN QUERY SELECT * FROM admin_actions_api.reveal_withdrawal_allocation_destination(
      p_withdrawal_id,p_allocation_id,p_actor_subject,p_actor_email,p_actor_role,p_request_id,p_reason);
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT status,allocation_model,requested_amount_usd,user_id
    INTO w_status,w_model,w_amount,w_user_id FROM public.withdrawal_requests
    WHERE id=p_withdrawal_id FOR SHARE;
  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR SHARE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations a
    WHERE a.id=p_allocation_id AND a.withdrawal_request_id=p_withdrawal_id;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR SHARE OF item;
  SELECT count(*)::integer,coalesce(sum(amount_usd),0),
    count(*) FILTER (WHERE amount_usd<=0 OR amount_usd>='Infinity'::numeric
      OR state NOT IN ('pending','processing','paid','failed','cancelled')
      OR method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$')::integer
    INTO allocation_count,allocation_total,allocation_invalid
    FROM public.withdrawal_payout_allocations WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd),0),coalesce(sum(item.cashback_amount),0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL OR mapping.cashback_amount_usd<0
      OR mapping.cashback_amount_usd>='Infinity'::numeric OR item.cashback_amount IS NULL
      OR item.cashback_amount<0 OR item.cashback_amount>='Infinity'::numeric
      OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
    INTO mapped_count,owner_mismatch,reserved_count,mapped_total,current_total,invalid_item_count
    FROM public.withdrawal_request_items mapping JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    JOIN public.cashback_claims claim ON claim.id=item.claim_id WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO payout_count FROM public.withdrawal_payouts WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts
    WHERE allocation_id=p_allocation_id;
  conflict_category:=CASE
    WHEN w_status<>'processing' OR w_model<>'split' THEN 'parent_not_processing'
    WHEN allocation_row.id IS NULL THEN 'allocation_not_found'
    WHEN allocation_row.state<>'processing' THEN 'allocation_not_processing'
    WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_parent_amount'
    WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid>0 OR allocation_total<>w_amount
      THEN 'invalid_allocations'
    WHEN mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count
      OR invalid_item_count>0 OR mapped_total<>w_amount OR current_total<>mapped_total
      THEN 'invalid_cashback_reservation'
    WHEN payout_count>0 OR evidence_count>0 THEN 'payout_already_recorded'
    WHEN allocation_row.payout_currency_snapshot NOT IN ('USD','DZD')
      OR NOT public.valid_manual_payout_destination(
        allocation_row.destination_schema_snapshot,allocation_row.destination_data)
      THEN 'malformed_destination'
    ELSE NULL END;
  IF conflict_category IS NOT NULL THEN
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
       request_id,reason,outcome,before_state,after_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.destination_reveal',
        'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
        p_request_id,left(btrim(p_reason),500),'rejected',w_status,NULL,conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category='allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      NULL::text,NULL::text,NULL::jsonb; RETURN;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('key',field->>'key','label',field->'label'->>'en',
      'value',allocation_row.destination_data->>(field->>'key')) ORDER BY (field->>'order')::integer)
    INTO safe_fields FROM jsonb_array_elements(allocation_row.destination_schema_snapshot->'fields') field
    WHERE allocation_row.destination_data ? (field->>'key');
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.destination_reveal',
      'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
      p_request_id,left(btrim(p_reason),500),'completed','method=manual_payout','destination_viewed=true');
  RETURN QUERY SELECT 'revealed'::text,allocation_row.method_code_snapshot,'manual_payout'::text,
    jsonb_build_object('fields',safe_fields);
END;
$$;
ALTER FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination_v2(
  integer,integer,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination_v2(
  integer,integer,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination_v2(
  integer,integer,text,text,text,text,text) TO admin_actions;

-- Preserve the existing audited failure/retry lifecycle for manual destinations.
CREATE OR REPLACE FUNCTION admin_actions_api.configure_withdrawal_method_presentation(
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
      concat('version=',coalesce(method_row.customer_presentation->>'version','none')),concat('version=',p_presentation->>'version'));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=pg_catalog.clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'updated'::text,p_method_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_actions_api.mark_allocation_failed(
  p_withdrawal_id integer, p_allocation_id integer, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text, p_failure_category text,
  p_confirm_no_value_delivered boolean
)
RETURNS TABLE(result_code text, resulting_state text,
  failed_at timestamp with time zone, failure_category text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer; allocation_invalid integer; allocation_total numeric;
  allocation_evidence_mismatch integer; mapped_count integer; owner_mismatch integer;
  reserved_count integer; mapped_total numeric; current_total numeric;
  invalid_item_count integer; other_active_mapping_count integer;
  legacy_payout_count integer; evidence_count integer;
  idem_id integer; idem_status text; idem_response_code integer;
  failed_timestamp timestamp with time zone; conflict_category text;
  normalized_reason text;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_allocation_id IS NULL OR p_allocation_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_failure_category NOT IN ('provider_rejected', 'invalid_destination',
      'customer_unreachable', 'transfer_not_initiated', 'provider_cancelled',
      'technical_failure_confirmed_unpaid', 'other_confirmed_unpaid')
    OR p_confirm_no_value_delivered IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid allocation failure request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));
  SELECT id, status, response_code INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject = p_actor_subject AND action_type = 'withdrawal.allocation.mark_failed'
    AND target_type = 'withdrawal_allocation'
    AND target_reference = concat(p_withdrawal_id::text, ':', p_allocation_id::text)
    AND idempotency_key = p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT a.state, a.failed_at INTO allocation_row.state, failed_timestamp
    FROM public.withdrawal_payout_allocations a
    WHERE a.id = p_allocation_id AND a.withdrawal_request_id = p_withdrawal_id;
    IF idem_status = 'completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, allocation_row.state, failed_timestamp, p_failure_category;
    ELSIF idem_response_code = 404 THEN
      RETURN QUERY SELECT 'not_found'::text, allocation_row.state, failed_timestamp, NULL::text;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, allocation_row.state, failed_timestamp, NULL::text;
    END IF;
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject, action_type, target_type, target_reference, idempotency_key, status, request_id)
  VALUES (p_actor_subject, 'withdrawal.allocation.mark_failed', 'withdrawal_allocation',
    concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_idempotency_key,
    'in_progress', p_request_id) RETURNING id INTO idem_id;

  SELECT status, allocation_model, requested_amount_usd, user_id
  INTO w_status, w_model, w_amount, w_user_id
  FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected', response_code=404,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, idempotency_key, reason, outcome, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role, 'withdrawal.allocation.mark_failed',
      'withdrawal_allocation', concat(p_withdrawal_id::text, ':', p_allocation_id::text),
      p_request_id, p_idempotency_key, normalized_reason, 'rejected', 'not_found');
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::timestamptz, NULL::text;
    RETURN;
  END IF;

  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id;
  IF NOT FOUND THEN conflict_category := 'allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR SHARE OF item;
  PERFORM p.id FROM admin_actions_api.withdrawal_allocation_payouts p
    WHERE p.allocation_id=p_allocation_id FOR UPDATE;

  SELECT count(*)::integer, coalesce(sum(a.amount_usd),0),
    count(*) FILTER (WHERE a.amount_usd<=0 OR a.amount_usd>='Infinity'::numeric
      OR a.state NOT IN ('pending','processing','paid','failed','cancelled')
      OR a.method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR length(btrim(a.method_display_name_snapshot)) NOT BETWEEN 1 AND 80
      OR a.method_display_name_snapshot ~ '[[:cntrl:]]'
      OR a.payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$'
      OR a.destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup','account_identifier','manual_payout')
      OR jsonb_typeof(a.destination_data)<>'object')::integer,
    count(*) FILTER (WHERE (a.state='paid') IS DISTINCT FROM EXISTS (
      SELECT 1 FROM admin_actions_api.withdrawal_allocation_payouts p WHERE p.allocation_id=a.id))::integer
  INTO allocation_count, allocation_total, allocation_invalid, allocation_evidence_mismatch
  FROM public.withdrawal_payout_allocations a WHERE a.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd),0), coalesce(sum(item.cashback_amount),0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL OR mapping.cashback_amount_usd<0
      OR mapping.cashback_amount_usd>='Infinity'::numeric OR item.cashback_amount IS NULL
      OR item.cashback_amount<0 OR item.cashback_amount>='Infinity'::numeric
      OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
  INTO mapped_count, owner_mismatch, reserved_count, mapped_total, current_total, invalid_item_count
  FROM public.withdrawal_request_items mapping
  JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
  JOIN public.cashback_claims claim ON claim.id=item.claim_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_mapping_count
  FROM public.withdrawal_request_items mapping
  JOIN public.withdrawal_request_items other_mapping ON other_mapping.cashback_item_id=mapping.cashback_item_id
    AND other_mapping.withdrawal_request_id<>p_withdrawal_id
  JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
  WHERE mapping.withdrawal_request_id=p_withdrawal_id
    AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts
    WHERE allocation_id=p_allocation_id;

  IF conflict_category IS NULL THEN
    conflict_category := CASE
      WHEN w_status<>'processing' OR w_model<>'split' THEN 'parent_not_processing'
      WHEN allocation_row.state<>'processing' THEN 'allocation_not_processing'
      WHEN w_amount IS NULL OR w_amount<=0 OR w_amount>='Infinity'::numeric THEN 'invalid_parent_amount'
      WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid>0
        OR allocation_evidence_mismatch>0 OR allocation_total<>w_amount THEN 'invalid_allocations'
      WHEN mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count
        OR invalid_item_count>0 OR other_active_mapping_count>0
        OR mapped_total<>w_amount OR current_total<>mapped_total THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count>0 OR evidence_count>0 THEN 'payout_already_recorded'
      WHEN allocation_row.processing_at IS NULL OR allocation_row.paid_at IS NOT NULL
        OR allocation_row.failed_at IS NOT NULL OR allocation_row.cancelled_at IS NOT NULL
        THEN 'invalid_allocation_lifecycle'
      WHEN NOT (
        (allocation_row.destination_type_snapshot='usdt_wallet'
          AND allocation_row.destination_data ?& array['walletNetwork','walletAddress']
          AND allocation_row.destination_data-array['walletNetwork','walletAddress']='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'walletNetwork')) BETWEEN 2 AND 64
          AND length(btrim(allocation_row.destination_data->>'walletAddress')) BETWEEN 8 AND 256
          AND (allocation_row.destination_data->>'walletAddress') !~ '[[:space:]]')
        OR (allocation_row.destination_type_snapshot='mobile_topup'
          AND allocation_row.destination_data ?& array['phoneNumber','mobileOperator']
          AND allocation_row.destination_data-array['phoneNumber','mobileOperator']='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'phoneNumber')) BETWEEN 6 AND 32
          AND (allocation_row.destination_data->>'phoneNumber') ~ '^\+?[0-9 ()-]+$'
          AND length(regexp_replace(allocation_row.destination_data->>'phoneNumber','[^0-9]','','g'))>=6
          AND length(btrim(allocation_row.destination_data->>'mobileOperator')) BETWEEN 1 AND 100
          AND (allocation_row.destination_data->>'mobileOperator') !~ '[[:cntrl:]]')
        OR (allocation_row.destination_type_snapshot='manual_payout'
          AND public.valid_manual_payout_destination(allocation_row.destination_schema_snapshot,allocation_row.destination_data))
        OR (allocation_row.destination_type_snapshot='account_identifier'
          AND allocation_row.destination_data ? 'accountIdentifier'
          AND allocation_row.destination_data-'accountIdentifier'='{}'::jsonb
          AND length(btrim(allocation_row.destination_data->>'accountIdentifier')) BETWEEN 4 AND 256
          AND (allocation_row.destination_data->>'accountIdentifier') !~ '[[:cntrl:]]'))
        THEN 'malformed_destination'
      ELSE NULL END;
  END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',
      response_code=CASE WHEN conflict_category='allocation_not_found' THEN 404 ELSE 409 END,
      completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, idempotency_key, reason, outcome, before_state, error_category)
    VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_failed',
      'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
      p_request_id,p_idempotency_key,normalized_reason,'rejected',
      concat('parent_status=',coalesce(w_status,'unknown'),';allocation_state=',coalesce(allocation_row.state,'unknown')),
      conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category='allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      allocation_row.state, allocation_row.failed_at, NULL::text;
    RETURN;
  END IF;

  failed_timestamp := clock_timestamp();
  INSERT INTO admin_actions_api.withdrawal_allocation_failure_events
    (allocation_id,failure_category,reason,actor_type,actor_reference,actor_email_safe,
     request_id,idempotency_reference,failed_at)
  VALUES (p_allocation_id,p_failure_category,normalized_reason,'cloudflare_access',p_actor_subject,
    nullif(btrim(p_actor_email),''),p_request_id,p_idempotency_key,failed_timestamp);
  UPDATE public.withdrawal_payout_allocations
    SET state='failed', failed_at=failed_timestamp, updated_at=failed_timestamp
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id AND state='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
     request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.mark_failed',
    'withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),
    p_request_id,p_idempotency_key,normalized_reason,'completed',
    concat('parent_status=processing;allocation_state=processing;method=',allocation_row.method_code_snapshot,
      ';allocated_usd=',allocation_row.amount_usd::text),
    concat('parent_status=processing;allocation_state=failed;failure_category=',p_failure_category,
      ';confirmed_no_value_delivered=true'));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,
    completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'failed_recorded'::text,'failed'::text,failed_timestamp,p_failure_category;
END;
$$;

CREATE OR REPLACE FUNCTION admin_actions_api.retry_failed_allocation(
  p_withdrawal_id integer, p_allocation_id integer, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text, p_confirm_retry boolean
)
RETURNS TABLE(result_code text, resulting_state text,
  processing_at timestamp with time zone, retry_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer; allocation_total numeric; mapped_count integer;
  owner_mismatch integer; reserved_count integer; mapped_total numeric; current_total numeric;
  invalid_item_count integer; other_active_mapping_count integer;
  legacy_payout_count integer; evidence_count integer; failure_count integer;
  idem_id integer; idem_status text; idem_response_code integer;
  retry_timestamp timestamptz; conflict_category text; normalized_reason text;
  prior_retry_count integer;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_allocation_id IS NULL OR p_allocation_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_confirm_retry IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid allocation retry request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));
  SELECT id, status, response_code INTO idem_id, idem_status, idem_response_code
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject=p_actor_subject AND action_type='withdrawal.allocation.retry_failed'
    AND target_type='withdrawal_allocation'
    AND target_reference=concat(p_withdrawal_id::text,':',p_allocation_id::text)
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT a.state, a.processing_at INTO allocation_row.state, retry_timestamp
      FROM public.withdrawal_payout_allocations a
      WHERE a.id=p_allocation_id AND a.withdrawal_request_id=p_withdrawal_id;
    SELECT count(*)::integer INTO prior_retry_count FROM admin_actions_api.admin_action_audit
      WHERE action_type='withdrawal.allocation.retry_failed' AND target_type='withdrawal_allocation'
        AND target_reference=concat(p_withdrawal_id::text,':',p_allocation_id::text) AND outcome='completed';
    IF idem_status='completed' THEN
      RETURN QUERY SELECT 'duplicate'::text, allocation_row.state, retry_timestamp, prior_retry_count;
    ELSIF idem_response_code=404 THEN
      RETURN QUERY SELECT 'not_found'::text, allocation_row.state, retry_timestamp, prior_retry_count;
    ELSE
      RETURN QUERY SELECT 'conflict'::text, allocation_row.state, retry_timestamp, prior_retry_count;
    END IF;
    RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject, action_type, target_type, target_reference, idempotency_key, status, request_id)
  VALUES (p_actor_subject,'withdrawal.allocation.retry_failed','withdrawal_allocation',
    concat(p_withdrawal_id::text,':',p_allocation_id::text),p_idempotency_key,'in_progress',p_request_id)
  RETURNING id INTO idem_id;

  SELECT status, allocation_model, requested_amount_usd, user_id
    INTO w_status, w_model, w_amount, w_user_id
    FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category := 'withdrawal_not_found'; END IF;
  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id=p_withdrawal_id ORDER BY a.id FOR UPDATE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id;
  IF NOT FOUND THEN conflict_category := 'allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id ORDER BY item.id FOR SHARE OF item;
  PERFORM p.id FROM admin_actions_api.withdrawal_allocation_payouts p
    WHERE p.allocation_id=p_allocation_id FOR UPDATE;

  SELECT count(*)::integer, coalesce(sum(a.amount_usd),0)
    INTO allocation_count, allocation_total
    FROM public.withdrawal_payout_allocations a WHERE a.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state='reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd),0), coalesce(sum(item.cashback_amount),0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL OR item.cashback_amount IS NULL
      OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
    INTO mapped_count, owner_mismatch, reserved_count, mapped_total, current_total, invalid_item_count
    FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id=mapping.cashback_item_id
    JOIN public.cashback_claims claim ON claim.id=item.claim_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO other_active_mapping_count
    FROM public.withdrawal_request_items mapping
    JOIN public.withdrawal_request_items other_mapping ON other_mapping.cashback_item_id=mapping.cashback_item_id
      AND other_mapping.withdrawal_request_id<>p_withdrawal_id
    JOIN public.withdrawal_requests other_request ON other_request.id=other_mapping.withdrawal_request_id
    WHERE mapping.withdrawal_request_id=p_withdrawal_id AND other_request.status IN ('requested','processing');
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts WHERE withdrawal_request_id=p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id=p_allocation_id;
  SELECT count(*)::integer INTO failure_count FROM admin_actions_api.withdrawal_allocation_failure_events WHERE allocation_id=p_allocation_id;

  IF conflict_category IS NULL THEN
    conflict_category := CASE
      WHEN w_status<>'processing' OR w_model<>'split' THEN 'parent_not_processing'
      WHEN allocation_row.state<>'failed' THEN 'allocation_not_failed'
      WHEN w_amount IS NULL OR w_amount<=0 OR allocation_count NOT BETWEEN 1 AND 5 OR allocation_total<>w_amount THEN 'invalid_allocations'
      WHEN mapped_count<1 OR owner_mismatch>0 OR reserved_count<>mapped_count OR invalid_item_count>0
        OR other_active_mapping_count>0 OR mapped_total<>w_amount OR current_total<>mapped_total THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count>0 OR evidence_count>0 THEN 'payout_already_recorded'
      WHEN failure_count<1 THEN 'missing_failure_history'
      WHEN allocation_row.method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
        OR allocation_row.destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup','account_identifier','manual_payout')
        OR jsonb_typeof(allocation_row.destination_data)<>'object'
        OR (allocation_row.destination_type_snapshot='manual_payout' AND NOT public.valid_manual_payout_destination(allocation_row.destination_schema_snapshot,allocation_row.destination_data)) THEN 'invalid_snapshot'
      ELSE NULL END;
  END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected', response_code=CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 404 ELSE 409 END, completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)
    VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.retry_failed','withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),p_request_id,p_idempotency_key,normalized_reason,'rejected',concat('parent_status=',coalesce(w_status,'unknown'),';allocation_state=',coalesce(allocation_row.state,'unknown')),conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 'not_found' ELSE 'conflict' END, allocation_row.state, allocation_row.processing_at, 0;
    RETURN;
  END IF;

  retry_timestamp := clock_timestamp();
  UPDATE public.withdrawal_payout_allocations
    SET state='processing', processing_at=retry_timestamp, failed_at=NULL, updated_at=retry_timestamp
    WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id AND state='failed';
  IF NOT FOUND THEN RAISE EXCEPTION 'allocation state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES (p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.retry_failed','withdrawal_allocation',concat(p_withdrawal_id::text,':',p_allocation_id::text),p_request_id,p_idempotency_key,normalized_reason,'completed',concat('parent_status=processing;allocation_state=failed;failure_count=',failure_count),concat('parent_status=processing;allocation_state=processing;amount_usd=',allocation_row.amount_usd::text));
  SELECT count(*)::integer INTO prior_retry_count FROM admin_actions_api.admin_action_audit
    WHERE action_type='withdrawal.allocation.retry_failed' AND target_type='withdrawal_allocation'
      AND target_reference=concat(p_withdrawal_id::text,':',p_allocation_id::text) AND outcome='completed';
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed', response_code=200, completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'retry_recorded'::text,'processing'::text,retry_timestamp,prior_retry_count;
END;
$$;
