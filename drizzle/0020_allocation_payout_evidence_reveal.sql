CREATE TABLE admin_actions_api.withdrawal_allocation_payouts (
  id serial PRIMARY KEY,
  allocation_id integer NOT NULL UNIQUE REFERENCES public.withdrawal_payout_allocations(id),
  allocated_usd_snapshot numeric(42,12) NOT NULL,
  actual_payout_amount numeric(42,12) NOT NULL,
  actual_payout_currency text NOT NULL,
  exchange_rate numeric(30,12),
  exchange_rate_source text,
  exchange_rate_quoted_at timestamp with time zone,
  evidence_type text NOT NULL,
  external_reference text,
  actor_type text NOT NULL,
  actor_reference text NOT NULL,
  actor_email_safe text,
  request_id text NOT NULL,
  idempotency_reference text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  paid_at timestamp with time zone NOT NULL,
  CONSTRAINT withdrawal_allocation_payouts_amounts_positive CHECK (
    allocated_usd_snapshot > 0 AND allocated_usd_snapshot < 'Infinity'::numeric
    AND actual_payout_amount > 0 AND actual_payout_amount < 'Infinity'::numeric),
  CONSTRAINT withdrawal_allocation_payouts_currency_format CHECK (
    actual_payout_currency ~ '^[A-Z0-9]{3,12}$'),
  CONSTRAINT withdrawal_allocation_payouts_rate_positive CHECK (
    exchange_rate IS NULL OR (exchange_rate > 0 AND exchange_rate < 'Infinity'::numeric)),
  CONSTRAINT withdrawal_allocation_payouts_evidence_type CHECK (
    evidence_type IN ('crypto_transaction', 'mobile_topup')),
  CONSTRAINT withdrawal_allocation_payouts_actor_type CHECK (
    actor_type IN ('cloudflare_access', 'telegram_admin')),
  CONSTRAINT withdrawal_allocation_payouts_actor_reference_safe CHECK (
    length(btrim(actor_reference)) BETWEEN 1 AND 256 AND actor_reference !~ '[[:cntrl:]]'),
  CONSTRAINT withdrawal_allocation_payouts_actor_email_safe CHECK (
    actor_email_safe IS NULL OR (length(btrim(actor_email_safe)) BETWEEN 3 AND 320
      AND actor_email_safe !~ '[[:cntrl:]]')),
  CONSTRAINT withdrawal_allocation_payouts_request_id_safe CHECK (
    request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND idempotency_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'),
  CONSTRAINT withdrawal_allocation_payouts_reference_safe CHECK (
    external_reference IS NULL OR (length(btrim(external_reference)) BETWEEN 1 AND 256
      AND external_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,255}$'))
);
CREATE INDEX withdrawal_allocation_payouts_paid_at_idx
  ON admin_actions_api.withdrawal_allocation_payouts(paid_at);
CREATE INDEX withdrawal_allocation_payouts_external_reference_idx
  ON admin_actions_api.withdrawal_allocation_payouts(actual_payout_currency, external_reference)
  WHERE external_reference IS NOT NULL;
ALTER TABLE admin_actions_api.withdrawal_allocation_payouts OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.withdrawal_allocation_payouts_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_payouts FROM PUBLIC, admin_actions, admin_readonly;
REVOKE ALL ON SEQUENCE admin_actions_api.withdrawal_allocation_payouts_id_seq FROM PUBLIC, admin_actions, admin_readonly;

CREATE FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  parent_status text;
BEGIN
  SELECT a.* INTO allocation_row
  FROM public.withdrawal_payout_allocations a
  WHERE a.id = NEW.allocation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allocation is not eligible for payout evidence' USING ERRCODE = '23514';
  END IF;
  SELECT w.status INTO parent_status FROM public.withdrawal_requests w
    WHERE w.id = allocation_row.withdrawal_request_id FOR UPDATE;
  IF NOT FOUND OR allocation_row.state <> 'processing' OR parent_status <> 'processing' THEN
    RAISE EXCEPTION 'allocation is not eligible for payout evidence' USING ERRCODE = '23514';
  END IF;
  IF NEW.allocated_usd_snapshot IS DISTINCT FROM allocation_row.amount_usd THEN
    RAISE EXCEPTION 'allocated USD snapshot mismatch' USING ERRCODE = '23514';
  END IF;
  IF NEW.actor_type = 'cloudflare_access' AND length(btrim(NEW.actor_reference)) < 8 THEN
    RAISE EXCEPTION 'invalid Access actor reference' USING ERRCODE = '23514';
  END IF;
  IF allocation_row.destination_type_snapshot = 'usdt_wallet' THEN
    IF allocation_row.method_code_snapshot <> 'usdt_wallet'
      OR NEW.evidence_type <> 'crypto_transaction'
      OR NEW.actual_payout_currency <> 'USDT'
      OR NEW.actual_payout_amount IS DISTINCT FROM allocation_row.amount_usd
      OR NEW.exchange_rate IS NOT NULL OR NEW.exchange_rate_source IS NOT NULL
      OR NEW.exchange_rate_quoted_at IS NOT NULL OR NEW.external_reference IS NULL THEN
      RAISE EXCEPTION 'invalid USDT payout evidence' USING ERRCODE = '23514';
    END IF;
  ELSIF allocation_row.destination_type_snapshot = 'mobile_topup' THEN
    IF NEW.evidence_type <> 'mobile_topup' OR NEW.actual_payout_currency <> 'DZD'
      OR NEW.exchange_rate IS NULL OR NEW.exchange_rate_source IS NULL
      OR length(btrim(NEW.exchange_rate_source)) NOT BETWEEN 2 AND 100
      OR NEW.exchange_rate_source ~ '[[:cntrl:]]'
      OR NEW.exchange_rate_quoted_at IS NULL
      OR NEW.actual_payout_amount IS DISTINCT FROM round(allocation_row.amount_usd * NEW.exchange_rate, 2) THEN
      RAISE EXCEPTION 'invalid mobile payout evidence' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'unsupported destination evidence type' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence() FROM PUBLIC;

CREATE FUNCTION admin_actions_api.prevent_withdrawal_allocation_payout_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'completed allocation payout evidence is immutable' USING ERRCODE = '55000';
END;
$$;
ALTER FUNCTION admin_actions_api.prevent_withdrawal_allocation_payout_change() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.prevent_withdrawal_allocation_payout_change() FROM PUBLIC;
CREATE TRIGGER withdrawal_allocation_payouts_validate_insert
BEFORE INSERT ON admin_actions_api.withdrawal_allocation_payouts
FOR EACH ROW EXECUTE FUNCTION admin_actions_api.validate_withdrawal_allocation_payout_evidence();
CREATE TRIGGER withdrawal_allocation_payouts_immutable
BEFORE UPDATE OR DELETE ON admin_actions_api.withdrawal_allocation_payouts
FOR EACH ROW EXECUTE FUNCTION admin_actions_api.prevent_withdrawal_allocation_payout_change();

CREATE VIEW admin_actions_api.withdrawal_allocation_payout_safe AS
SELECT id, allocation_id, allocated_usd_snapshot::text AS allocated_usd_snapshot,
  actual_payout_amount::text AS actual_payout_amount, actual_payout_currency, evidence_type,
  CASE WHEN external_reference IS NULL THEN NULL
    ELSE repeat(chr(8226), 4) || right(external_reference, 6) END AS masked_external_reference,
  actor_type, actor_email_safe, created_at, paid_at
FROM admin_actions_api.withdrawal_allocation_payouts;
ALTER VIEW admin_actions_api.withdrawal_allocation_payout_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_payout_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_allocation_payout_safe TO admin_readonly;

CREATE OR REPLACE VIEW admin_actions_api.withdrawal_action_audit_safe AS
SELECT occurred_at, actor_email, actor_role, action_type, target_reference,
  request_id, reason, outcome, before_state, after_state, error_category,
  CASE WHEN action_type = 'withdrawal.allocation.destination_reveal'
    THEN split_part(target_reference, ':', 1) ELSE target_reference END AS withdrawal_reference,
  CASE WHEN action_type = 'withdrawal.allocation.destination_reveal'
    THEN split_part(target_reference, ':', 2) ELSE NULL END AS allocation_reference
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('withdrawal.start_processing', 'withdrawal.reject',
    'withdrawal.allocation.destination_reveal')
  AND target_type IN ('withdrawal', 'withdrawal_allocation');
ALTER VIEW admin_actions_api.withdrawal_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_action_audit_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_action_audit_safe TO admin_readonly;

CREATE FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination(
  p_withdrawal_id integer, p_allocation_id integer,
  p_actor_subject text, p_actor_email text, p_actor_role text,
  p_request_id text, p_reason text
)
RETURNS TABLE(result_code text, method_code text, destination_type text, destination_data jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_amount numeric; w_user_id integer;
  allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  allocation_count integer; allocation_total numeric; allocation_invalid integer;
  mapped_count integer; owner_mismatch integer; reserved_count integer;
  mapped_total numeric; current_total numeric; invalid_item_count integer;
  legacy_payout_count integer; evidence_count integer; conflict_category text;
  safe_destination jsonb;
BEGIN
  IF p_withdrawal_id IS NULL OR p_withdrawal_id < 1
    OR p_allocation_id IS NULL OR p_allocation_id < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 1 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid destination reveal request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':', 'withdrawal.decision', p_withdrawal_id::text), 0));
  SELECT status, allocation_model, requested_amount_usd, user_id
  INTO w_status, w_model, w_amount, w_user_id
  FROM public.withdrawal_requests WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, reason, outcome, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role,
      'withdrawal.allocation.destination_reveal', 'withdrawal_allocation',
      concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
      left(btrim(p_reason), 500), 'rejected', 'not_found');
    RETURN QUERY SELECT 'not_found'::text, NULL::text, NULL::text, NULL::jsonb;
    RETURN;
  END IF;
  PERFORM a.id FROM public.withdrawal_payout_allocations a
    WHERE a.withdrawal_request_id = p_withdrawal_id ORDER BY a.id FOR SHARE;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations
    WHERE id = p_allocation_id AND withdrawal_request_id = p_withdrawal_id;
  IF NOT FOUND THEN conflict_category := 'allocation_not_found'; END IF;
  PERFORM item.id FROM public.withdrawal_request_items mapping
    JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
    WHERE mapping.withdrawal_request_id = p_withdrawal_id ORDER BY item.id FOR SHARE OF item;

  SELECT count(*)::integer, coalesce(sum(amount_usd), 0),
    count(*) FILTER (WHERE amount_usd <= 0 OR amount_usd >= 'Infinity'::numeric
      OR state NOT IN ('pending','processing','paid','failed','cancelled')
      OR method_code_snapshot !~ '^[a-z][a-z0-9_]{1,31}$'
      OR payout_currency_snapshot !~ '^[A-Z0-9]{3,12}$')::integer
  INTO allocation_count, allocation_total, allocation_invalid
  FROM public.withdrawal_payout_allocations WHERE withdrawal_request_id = p_withdrawal_id;
  SELECT count(*)::integer,
    count(*) FILTER (WHERE claim.user_id IS DISTINCT FROM w_user_id)::integer,
    count(*) FILTER (WHERE item.state = 'reserved_for_withdrawal')::integer,
    coalesce(sum(mapping.cashback_amount_usd), 0), coalesce(sum(item.cashback_amount), 0),
    count(*) FILTER (WHERE mapping.cashback_amount_usd IS NULL
      OR mapping.cashback_amount_usd < 0 OR mapping.cashback_amount_usd >= 'Infinity'::numeric
      OR item.cashback_amount IS NULL OR item.cashback_amount < 0
      OR item.cashback_amount >= 'Infinity'::numeric OR item.source_currency IS DISTINCT FROM 'USD'
      OR item.cashback_amount IS DISTINCT FROM mapping.cashback_amount_usd)::integer
  INTO mapped_count, owner_mismatch, reserved_count, mapped_total, current_total, invalid_item_count
  FROM public.withdrawal_request_items mapping
  JOIN public.cashback_items item ON item.id = mapping.cashback_item_id
  JOIN public.cashback_claims claim ON claim.id = item.claim_id
  WHERE mapping.withdrawal_request_id = p_withdrawal_id;
  SELECT count(*)::integer INTO legacy_payout_count FROM public.withdrawal_payouts
    WHERE withdrawal_request_id = p_withdrawal_id;
  SELECT count(*)::integer INTO evidence_count FROM admin_actions_api.withdrawal_allocation_payouts
    WHERE allocation_id = p_allocation_id;

  IF conflict_category IS NULL THEN
    conflict_category := CASE
      WHEN w_status <> 'processing' OR w_model <> 'split' THEN 'parent_not_processing'
      WHEN allocation_row.state <> 'processing' THEN 'allocation_not_processing'
      WHEN w_amount IS NULL OR w_amount <= 0 OR w_amount >= 'Infinity'::numeric
        THEN 'invalid_parent_amount'
      WHEN allocation_count NOT BETWEEN 1 AND 5 OR allocation_invalid > 0
        OR allocation_total <> w_amount THEN 'invalid_allocations'
      WHEN mapped_count < 1 OR owner_mismatch > 0 OR reserved_count <> mapped_count
        OR invalid_item_count > 0 OR mapped_total <> w_amount OR current_total <> mapped_total
        THEN 'invalid_cashback_reservation'
      WHEN legacy_payout_count > 0 OR evidence_count > 0 THEN 'payout_already_recorded'
      WHEN allocation_row.destination_type_snapshot = 'usdt_wallet' AND NOT (
        jsonb_typeof(allocation_row.destination_data) = 'object'
        AND allocation_row.destination_data ?& array['walletAddress','walletNetwork']
        AND allocation_row.destination_data - array['walletAddress','walletNetwork'] = '{}'::jsonb
        AND length(btrim(allocation_row.destination_data->>'walletAddress')) BETWEEN 8 AND 256
        AND (allocation_row.destination_data->>'walletAddress') !~ '[[:space:]]'
        AND length(btrim(allocation_row.destination_data->>'walletNetwork')) BETWEEN 2 AND 64
      ) THEN 'malformed_destination'
      WHEN allocation_row.destination_type_snapshot = 'mobile_topup' AND NOT (
        jsonb_typeof(allocation_row.destination_data) = 'object'
        AND allocation_row.destination_data ?& array['phoneNumber','mobileOperator']
        AND allocation_row.destination_data - array['phoneNumber','mobileOperator'] = '{}'::jsonb
        AND length(btrim(allocation_row.destination_data->>'phoneNumber')) BETWEEN 6 AND 32
        AND length(btrim(allocation_row.destination_data->>'mobileOperator')) BETWEEN 1 AND 100
      ) THEN 'malformed_destination'
      WHEN allocation_row.destination_type_snapshot NOT IN ('usdt_wallet','mobile_topup')
        THEN 'unsupported_destination'
      ELSE NULL END;
  END IF;
  IF conflict_category IS NOT NULL THEN
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
       request_id, reason, outcome, before_state, after_state, error_category)
    VALUES (p_actor_subject, p_actor_email, p_actor_role,
      'withdrawal.allocation.destination_reveal', 'withdrawal_allocation',
      concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
      left(btrim(p_reason), 500), 'rejected',
      concat('parent_status=', coalesce(w_status, 'unknown'),
        ';allocation_state=', coalesce(allocation_row.state, 'unknown')),
      NULL, conflict_category);
    RETURN QUERY SELECT
      CASE WHEN conflict_category = 'allocation_not_found' THEN 'not_found' ELSE 'conflict' END,
      NULL::text, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  safe_destination := CASE allocation_row.destination_type_snapshot
    WHEN 'usdt_wallet' THEN pg_catalog.jsonb_build_object(
      'walletAddress', allocation_row.destination_data->>'walletAddress',
      'walletNetwork', allocation_row.destination_data->>'walletNetwork')
    WHEN 'mobile_topup' THEN pg_catalog.jsonb_build_object(
      'phoneNumber', allocation_row.destination_data->>'phoneNumber',
      'mobileOperator', allocation_row.destination_data->>'mobileOperator')
    ELSE NULL END;
  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject, actor_email, actor_role, action_type, target_type, target_reference,
     request_id, reason, outcome, before_state, after_state)
  VALUES (p_actor_subject, p_actor_email, p_actor_role,
    'withdrawal.allocation.destination_reveal', 'withdrawal_allocation',
    concat(p_withdrawal_id::text, ':', p_allocation_id::text), p_request_id,
    left(btrim(p_reason), 500), 'completed',
    concat('parent_status=processing;allocation_state=processing;method=',
      allocation_row.method_code_snapshot),
    concat('destination_viewed=true;method=', allocation_row.method_code_snapshot));
  RETURN QUERY SELECT 'revealed'::text, allocation_row.method_code_snapshot,
    allocation_row.destination_type_snapshot, safe_destination;
END;
$$;
ALTER FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.reveal_withdrawal_allocation_destination(integer,integer,text,text,text,text,text)
  TO admin_actions;
