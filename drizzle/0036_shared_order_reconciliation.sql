-- Phase 3D.2: one guarded reconciliation boundary for scheduled and future manual order refreshes.

CREATE SCHEMA IF NOT EXISTS order_reconciliation_api;
ALTER SCHEMA order_reconciliation_api OWNER TO admin_action_executor;
REVOKE ALL ON SCHEMA order_reconciliation_api FROM PUBLIC;
REVOKE CREATE ON SCHEMA order_reconciliation_api FROM PUBLIC;

CREATE TABLE order_reconciliation_api.order_reconciliation_events (
  id bigserial PRIMARY KEY,
  parent_order_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('scheduled', 'manual_future')),
  observed_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('reconciled', 'stale', 'needs_review')),
  provider_order_count integer NOT NULL CHECK (provider_order_count >= 0),
  changed_order_count integer NOT NULL CHECK (changed_order_count >= 0),
  items_created integer NOT NULL CHECK (items_created >= 0),
  items_settled integer NOT NULL CHECK (items_settled >= 0),
  items_cancelled integer NOT NULL CHECK (items_cancelled >= 0),
  items_reversed integer NOT NULL CHECK (items_reversed >= 0),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX order_reconciliation_events_parent_idx
  ON order_reconciliation_api.order_reconciliation_events(parent_order_id, occurred_at DESC, id DESC);
ALTER TABLE order_reconciliation_api.order_reconciliation_events OWNER TO admin_action_executor;
ALTER SEQUENCE order_reconciliation_api.order_reconciliation_events_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON TABLE order_reconciliation_api.order_reconciliation_events FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE order_reconciliation_api.order_reconciliation_events_id_seq FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

CREATE VIEW order_reconciliation_api.order_reconciliation_events_safe AS
SELECT id, parent_order_id, source, observed_at, outcome, provider_order_count,
  changed_order_count, items_created, items_settled, items_cancelled,
  items_reversed, warnings, occurred_at
FROM order_reconciliation_api.order_reconciliation_events;
ALTER VIEW order_reconciliation_api.order_reconciliation_events_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_reconciliation_events_safe FROM PUBLIC, admin_actions;
GRANT USAGE ON SCHEMA order_reconciliation_api TO admin_readonly;
GRANT SELECT ON order_reconciliation_api.order_reconciliation_events_safe TO admin_readonly;

-- Funding detail already reads this mapping. Keep the read role SELECT-only.
GRANT SELECT ON public.funding_batch_items TO admin_readonly;

-- Existing production values were reviewed before adding these closed lifecycle sets.
ALTER TABLE public.cashback_claims
  ADD CONSTRAINT cashback_claims_status_valid
  CHECK (status IN ('awaiting_order', 'pending', 'cancelled', 'expired_unverified')) NOT VALID;
ALTER TABLE public.cashback_claims VALIDATE CONSTRAINT cashback_claims_status_valid;

ALTER TABLE public.cashback_items
  ADD CONSTRAINT cashback_items_state_valid
  CHECK (state IN ('pending', 'settled_waiting_withdrawal', 'available', 'reserved_for_withdrawal', 'paid', 'cancelled', 'reversed')) NOT VALID;
ALTER TABLE public.cashback_items VALIDATE CONSTRAINT cashback_items_state_valid;

ALTER TABLE public.funding_batches
  ADD CONSTRAINT funding_batches_status_valid
  CHECK (status IN ('draft', 'confirmed', 'cancelled')) NOT VALID;
ALTER TABLE public.funding_batches VALIDATE CONSTRAINT funding_batches_status_valid;

GRANT SELECT, INSERT, UPDATE ON public.affiliate_orders TO admin_action_executor;
GRANT SELECT, UPDATE ON public.cashback_claims TO admin_action_executor;
GRANT SELECT, INSERT, UPDATE ON public.cashback_items TO admin_action_executor;
GRANT SELECT ON public.users, public.funding_batches, public.funding_batch_items,
  public.withdrawal_requests, public.withdrawal_request_items TO admin_action_executor;
-- PostgreSQL requires UPDATE privilege for row-level FOR UPDATE locks. Limit it
-- to immutable surrogate keys; the function never updates either mapping.
REVOKE UPDATE ON public.withdrawal_request_items FROM admin_action_executor;
GRANT UPDATE (id) ON public.funding_batch_items, public.withdrawal_request_items
  TO admin_action_executor;
GRANT INSERT ON public.customer_notification_outbox TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.cashback_items_id_seq,
  public.customer_notification_outbox_id_seq,
  order_reconciliation_api.order_reconciliation_events_id_seq TO admin_action_executor;
GRANT INSERT, SELECT ON order_reconciliation_api.order_reconciliation_events TO admin_action_executor;

CREATE FUNCTION order_reconciliation_api.reconcile_parent_order(
  p_parent_order_id text,
  p_observed_at timestamptz,
  p_expected_tracking_id text,
  p_expected_ship_to_country text,
  p_customer_share_bps integer,
  p_source text,
  p_orders jsonb
)
RETURNS TABLE(
  result_code text,
  claim_before text,
  claim_after text,
  changed_order_count integer,
  items_created integer,
  items_settled integer,
  items_cancelled integer,
  items_reversed integer,
  settlement_issues integer,
  warnings jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, order_reconciliation_api
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_order jsonb;
  v_existing_parent text;
  v_claim_id integer;
  v_claim_user_id integer;
  v_claim_before text;
  v_claim_after text;
  v_changed integer := 0;
  v_created integer := 0;
  v_settled integer := 0;
  v_cancelled integer := 0;
  v_reversed integer := 0;
  v_issues integer := 0;
  v_provider_count integer := 0;
  v_warning jsonb := '[]'::jsonb;
  v_amount numeric;
  v_item_count integer;
  v_pending_count integer;
  v_invalid_count integer;
  v_suffix text;
  v_outcome text;
BEGIN
  IF p_parent_order_id IS NULL OR length(btrim(p_parent_order_id)) NOT BETWEEN 1 AND 128
     OR p_parent_order_id ~ '[[:cntrl:]]'
     OR p_observed_at IS NULL OR p_observed_at > v_now + interval '5 minutes'
     OR p_expected_tracking_id IS NULL OR p_expected_tracking_id !~ '^[A-Za-z0-9_-]{1,100}$'
     OR p_expected_ship_to_country IS NULL OR p_expected_ship_to_country !~ '^[A-Z]{2}$'
     OR p_customer_share_bps NOT BETWEEN 1 AND 10000
     OR p_source NOT IN ('scheduled', 'manual_future')
     OR p_orders IS NULL OR jsonb_typeof(p_orders) <> 'array'
     OR jsonb_array_length(p_orders) = 0
     OR jsonb_array_length(p_orders) > 100 THEN
    RAISE EXCEPTION 'invalid_order_reconciliation_input';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('order-reconciliation:' || btrim(p_parent_order_id), 0)
  );

  SELECT c.id, c.user_id, c.status
    INTO v_claim_id, v_claim_user_id, v_claim_before
  FROM public.cashback_claims c
  WHERE c.order_id = btrim(p_parent_order_id)
  FOR UPDATE;

  PERFORM ao.sub_order_id
  FROM public.affiliate_orders ao
  WHERE ao.order_id = btrim(p_parent_order_id)
     OR ao.sub_order_id IN (
       SELECT value->>'subOrderId' FROM jsonb_array_elements(p_orders)
     )
  ORDER BY ao.sub_order_id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_orders) e(value)
    WHERE jsonb_typeof(value) <> 'object'
       OR NOT (value ?& ARRAY['subOrderId','orderId','trackingId','shipToCountry','orderStatus','observedAt'])
       OR value - ARRAY[
         'subOrderId','orderId','trackingId','orderPlatform','shipToCountry','orderStatus',
         'productId','productTitle','productCount','settledCurrency','paidAmount',
         'commissionRate','estimatedPaidCommission','estimatedFinishedCommission',
         'finishedAmount','paidTime','finishedTime','completedSettlementTime','createdTime','observedAt'
       ] <> '{}'::jsonb
  ) THEN
    RAISE EXCEPTION 'invalid_order_reconciliation_shape';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_orders) e(value)
    WHERE value->>'subOrderId' IS NULL
       OR value->>'orderId' IS NULL
       OR value->>'trackingId' IS NULL
       OR value->>'shipToCountry' IS NULL
       OR value->>'orderStatus' IS NULL
       OR value->>'observedAt' IS NULL
       OR length(btrim(value->>'subOrderId')) NOT BETWEEN 1 AND 128
       OR value->>'subOrderId' ~ '[[:cntrl:]]'
       OR btrim(value->>'orderId') <> btrim(p_parent_order_id)
       OR btrim(value->>'trackingId') <> p_expected_tracking_id
       OR upper(btrim(value->>'shipToCountry')) <> p_expected_ship_to_country
       OR value->>'orderStatus' NOT IN ('Payment Completed','Buyer Confirmed Receipt','Completed Settlement','Invalid')
       OR (value->>'observedAt')::timestamptz > v_now + interval '5 minutes'
       OR (value->>'observedAt')::timestamptz IS DISTINCT FROM p_observed_at
       OR ((value->>'paidAmount') IS NOT NULL AND (value->>'paidAmount') !~ '^\d{1,30}(\.\d{1,12})?$')
       OR ((value->>'estimatedPaidCommission') IS NOT NULL AND (value->>'estimatedPaidCommission') !~ '^\d{1,30}(\.\d{1,12})?$')
       OR ((value->>'estimatedFinishedCommission') IS NOT NULL AND (value->>'estimatedFinishedCommission') !~ '^\d{1,30}(\.\d{1,12})?$')
       OR ((value->>'finishedAmount') IS NOT NULL AND (value->>'finishedAmount') !~ '^\d{1,30}(\.\d{1,12})?$')
       OR ((value->>'productCount') IS NOT NULL AND (
         (value->>'productCount') !~ '^\d+$'
         OR (value->>'productCount')::numeric > 2147483647
       ))
       OR length(coalesce(value->>'productTitle','')) > 1000
       OR length(coalesce(value->>'productId','')) > 128
       OR length(coalesce(value->>'orderPlatform','')) > 64
       OR length(coalesce(value->>'settledCurrency','')) > 12
       OR length(coalesce(value->>'commissionRate','')) > 64
       OR length(coalesce(value->>'paidTime','')) > 100
       OR length(coalesce(value->>'finishedTime','')) > 100
       OR length(coalesce(value->>'completedSettlementTime','')) > 100
       OR length(coalesce(value->>'createdTime','')) > 100
  ) THEN
    RAISE EXCEPTION 'invalid_order_reconciliation_value';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (
      SELECT value->>'subOrderId' AS sub_order_id, count(*)
      FROM jsonb_array_elements(p_orders) e(value)
      GROUP BY value->>'subOrderId' HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'duplicate_provider_sub_order';
  END IF;

  SELECT ao.order_id INTO v_existing_parent
  FROM public.affiliate_orders ao
  JOIN jsonb_array_elements(p_orders) e(value)
    ON ao.sub_order_id = value->>'subOrderId'
  WHERE ao.order_id <> btrim(p_parent_order_id)
  LIMIT 1;
  IF v_existing_parent IS NOT NULL THEN
    RAISE EXCEPTION 'provider_sub_order_parent_conflict';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.affiliate_orders ao
    JOIN jsonb_array_elements(p_orders) e(value)
      ON ao.sub_order_id = value->>'subOrderId'
    WHERE (ao.tracking_id IS NOT NULL AND ao.tracking_id <> p_expected_tracking_id)
       OR (ao.ship_to_country IS NOT NULL AND ao.ship_to_country <> p_expected_ship_to_country)
  ) THEN
    RAISE EXCEPTION 'provider_order_identity_conflict';
  END IF;

  FOR v_order IN SELECT value FROM jsonb_array_elements(p_orders)
  LOOP
    v_provider_count := v_provider_count + 1;
    INSERT INTO public.affiliate_orders(
      sub_order_id, order_id, tracking_id, order_platform, ship_to_country,
      order_status, product_id, product_title, product_count, settled_currency,
      paid_amount, commission_rate, estimated_paid_commission,
      estimated_finished_commission, finished_amount, paid_time, finished_time,
      completed_settlement_time, created_time, last_synced_at
    ) VALUES (
      btrim(v_order->>'subOrderId'), btrim(p_parent_order_id), btrim(v_order->>'trackingId'),
      nullif(btrim(v_order->>'orderPlatform'),''), upper(btrim(v_order->>'shipToCountry')),
      v_order->>'orderStatus', nullif(btrim(v_order->>'productId'),''),
      nullif(btrim(v_order->>'productTitle'),''),
      CASE WHEN (v_order->>'productCount') ~ '^-?\d+$' THEN (v_order->>'productCount')::integer ELSE NULL END,
      nullif(btrim(v_order->>'settledCurrency'),''),
      CASE WHEN v_order->>'paidAmount' IS NULL THEN NULL ELSE (v_order->>'paidAmount')::numeric END,
      nullif(btrim(v_order->>'commissionRate'),''),
      CASE WHEN v_order->>'estimatedPaidCommission' IS NULL THEN NULL ELSE (v_order->>'estimatedPaidCommission')::numeric END,
      CASE WHEN v_order->>'estimatedFinishedCommission' IS NULL THEN NULL ELSE (v_order->>'estimatedFinishedCommission')::numeric END,
      CASE WHEN v_order->>'finishedAmount' IS NULL THEN NULL ELSE (v_order->>'finishedAmount')::numeric END,
      nullif(btrim(v_order->>'paidTime'),''), nullif(btrim(v_order->>'finishedTime'),''),
      nullif(btrim(v_order->>'completedSettlementTime'),''), nullif(btrim(v_order->>'createdTime'),''),
      (v_order->>'observedAt')::timestamptz
    )
    ON CONFLICT (sub_order_id) DO UPDATE SET
      tracking_id = coalesce(EXCLUDED.tracking_id, public.affiliate_orders.tracking_id),
      order_platform = coalesce(EXCLUDED.order_platform, public.affiliate_orders.order_platform),
      ship_to_country = coalesce(EXCLUDED.ship_to_country, public.affiliate_orders.ship_to_country),
      order_status = EXCLUDED.order_status,
      product_id = coalesce(EXCLUDED.product_id, public.affiliate_orders.product_id),
      product_title = coalesce(EXCLUDED.product_title, public.affiliate_orders.product_title),
      product_count = coalesce(EXCLUDED.product_count, public.affiliate_orders.product_count),
      settled_currency = coalesce(EXCLUDED.settled_currency, public.affiliate_orders.settled_currency),
      paid_amount = coalesce(EXCLUDED.paid_amount, public.affiliate_orders.paid_amount),
      commission_rate = coalesce(EXCLUDED.commission_rate, public.affiliate_orders.commission_rate),
      estimated_paid_commission = coalesce(EXCLUDED.estimated_paid_commission, public.affiliate_orders.estimated_paid_commission),
      estimated_finished_commission = coalesce(EXCLUDED.estimated_finished_commission, public.affiliate_orders.estimated_finished_commission),
      finished_amount = coalesce(EXCLUDED.finished_amount, public.affiliate_orders.finished_amount),
      paid_time = coalesce(EXCLUDED.paid_time, public.affiliate_orders.paid_time),
      finished_time = coalesce(EXCLUDED.finished_time, public.affiliate_orders.finished_time),
      completed_settlement_time = coalesce(EXCLUDED.completed_settlement_time, public.affiliate_orders.completed_settlement_time),
      created_time = coalesce(EXCLUDED.created_time, public.affiliate_orders.created_time),
      last_synced_at = EXCLUDED.last_synced_at
    WHERE public.affiliate_orders.order_id = EXCLUDED.order_id
      AND public.affiliate_orders.last_synced_at < EXCLUDED.last_synced_at;
    GET DIAGNOSTICS v_item_count = ROW_COUNT;
    v_changed := v_changed + v_item_count;
  END LOOP;

  IF v_claim_id IS NOT NULL THEN
    PERFORM ci.id FROM public.cashback_items ci
      WHERE ci.claim_id = v_claim_id ORDER BY ci.id FOR UPDATE;
    PERFORM fbi.id FROM public.funding_batch_items fbi
      JOIN public.cashback_items ci ON ci.id = fbi.cashback_item_id
      WHERE ci.claim_id = v_claim_id ORDER BY fbi.id FOR UPDATE OF fbi;
    PERFORM wri.id FROM public.withdrawal_request_items wri
      JOIN public.cashback_items ci ON ci.id = wri.cashback_item_id
      WHERE ci.claim_id = v_claim_id ORDER BY wri.id FOR UPDATE OF wri;

    IF v_claim_before = 'awaiting_order' THEN
      IF EXISTS (
        SELECT 1 FROM public.affiliate_orders ao
        WHERE ao.order_id = btrim(p_parent_order_id)
          AND ao.tracking_id = p_expected_tracking_id
          AND ao.ship_to_country = p_expected_ship_to_country
          AND ao.order_status <> 'Invalid'
      ) THEN
        UPDATE public.cashback_claims SET status='pending', verified_at=coalesce(verified_at,v_now),
          last_checked_at=v_now, updated_at=v_now WHERE id=v_claim_id;
        v_claim_after := 'pending';
        v_suffix := right(btrim(p_parent_order_id),4);
        INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
        VALUES(v_claim_user_id,'order_detected','order_detected:'||v_claim_id,
          jsonb_build_object('kind','order_detected','orderSuffix',v_suffix)::text)
        ON CONFLICT (dedupe_key) DO NOTHING;
      ELSIF EXISTS (
        SELECT 1 FROM public.affiliate_orders ao
        WHERE ao.order_id=btrim(p_parent_order_id)
          AND ao.tracking_id=p_expected_tracking_id
          AND ao.ship_to_country=p_expected_ship_to_country
      ) THEN
        UPDATE public.cashback_claims SET status='cancelled',last_checked_at=v_now,updated_at=v_now
          WHERE id=v_claim_id;
        v_claim_after := 'cancelled';
      ELSE
        UPDATE public.cashback_claims SET last_checked_at=v_now,updated_at=v_now WHERE id=v_claim_id;
        v_claim_after := v_claim_before;
      END IF;
    ELSIF v_claim_before = 'pending' AND EXISTS (
      SELECT 1 FROM public.affiliate_orders ao
      WHERE ao.order_id=btrim(p_parent_order_id)
        AND ao.tracking_id=p_expected_tracking_id
        AND ao.ship_to_country=p_expected_ship_to_country
    ) AND NOT EXISTS (
      SELECT 1 FROM public.affiliate_orders ao
      WHERE ao.order_id=btrim(p_parent_order_id)
        AND ao.tracking_id=p_expected_tracking_id
        AND ao.ship_to_country=p_expected_ship_to_country
        AND ao.order_status <> 'Invalid'
    ) THEN
      UPDATE public.cashback_claims SET status='cancelled',last_checked_at=v_now,updated_at=v_now
        WHERE id=v_claim_id;
      v_claim_after := 'cancelled';
    ELSE
      v_claim_after := v_claim_before;
    END IF;

    IF v_claim_after = 'pending' THEN
      INSERT INTO public.cashback_items(claim_id,sub_order_id,state,customer_share_bps)
      SELECT v_claim_id,ao.sub_order_id,'pending',p_customer_share_bps
      FROM public.affiliate_orders ao
      WHERE ao.order_id=btrim(p_parent_order_id)
        AND ao.tracking_id=p_expected_tracking_id
        AND ao.ship_to_country=p_expected_ship_to_country
        AND ao.order_status <> 'Invalid'
      ORDER BY ao.sub_order_id
      ON CONFLICT (sub_order_id) DO NOTHING;
      GET DIAGNOSTICS v_created = ROW_COUNT;
    END IF;

    UPDATE public.cashback_items ci SET
      state='settled_waiting_withdrawal',
      source_currency=ao.settled_currency,
      source_commission=ao.estimated_finished_commission,
      commission_basis_field='estimated_finished_commission',
      cashback_amount=ao.estimated_finished_commission * ci.customer_share_bps / 10000,
      settled_at=v_now, updated_at=v_now
    FROM public.affiliate_orders ao
    WHERE ci.claim_id=v_claim_id AND ci.sub_order_id=ao.sub_order_id
      AND ci.state='pending' AND ao.order_status='Completed Settlement'
      AND ao.estimated_finished_commission IS NOT NULL
      AND ao.estimated_finished_commission >= 0
      AND ao.estimated_finished_commission <> 'NaN'::numeric
      AND ao.estimated_finished_commission < 'Infinity'::numeric
      AND length(btrim(coalesce(ao.settled_currency,''))) BETWEEN 1 AND 12;
    GET DIAGNOSTICS v_settled = ROW_COUNT;

    SELECT count(*)::integer INTO v_issues
    FROM public.cashback_items ci JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
    WHERE ci.claim_id=v_claim_id AND ci.state='pending' AND ao.order_status='Completed Settlement'
      AND (ao.estimated_finished_commission IS NULL OR ao.estimated_finished_commission < 0
        OR ao.estimated_finished_commission = 'NaN'::numeric
        OR ao.estimated_finished_commission >= 'Infinity'::numeric
        OR length(btrim(coalesce(ao.settled_currency,''))) NOT BETWEEN 1 AND 12);

    UPDATE public.cashback_items ci SET state='cancelled',cancelled_at=v_now,updated_at=v_now
    FROM public.affiliate_orders ao
    WHERE ci.claim_id=v_claim_id AND ci.sub_order_id=ao.sub_order_id
      AND ci.state='pending' AND ao.order_status='Invalid';
    GET DIAGNOSTICS v_cancelled = ROW_COUNT;

    UPDATE public.cashback_items ci SET state='reversed',reversed_at=v_now,updated_at=v_now
    FROM public.affiliate_orders ao
    WHERE ci.claim_id=v_claim_id AND ci.sub_order_id=ao.sub_order_id
      AND ci.state='settled_waiting_withdrawal' AND ao.order_status='Invalid';
    GET DIAGNOSTICS v_reversed = ROW_COUNT;

    IF v_settled > 0 THEN
      SELECT count(*)::integer,
        count(*) FILTER (WHERE state='pending')::integer,
        coalesce(sum(cashback_amount) FILTER (WHERE state='settled_waiting_withdrawal'),0)
      INTO v_item_count,v_pending_count,v_amount
      FROM public.cashback_items WHERE claim_id=v_claim_id;
      IF v_item_count > 0 AND v_pending_count = 0 AND v_amount > 0 THEN
        INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
        VALUES(v_claim_user_id,'order_settled','order_settled:'||v_claim_id,
          jsonb_build_object('kind','settled','orderSuffix',right(btrim(p_parent_order_id),4),'amount',v_amount::text)::text)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    END IF;

    IF v_cancelled + v_reversed > 0 THEN
      SELECT count(*)::integer,
        count(*) FILTER (WHERE state IN ('cancelled','reversed'))::integer
      INTO v_item_count,v_invalid_count
      FROM public.cashback_items WHERE claim_id=v_claim_id;
      IF v_item_count > 0 AND v_item_count = v_invalid_count THEN
        INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
        VALUES(v_claim_user_id,'order_invalid','order_invalid:'||v_claim_id,
          jsonb_build_object('kind','invalid','orderSuffix',right(btrim(p_parent_order_id),4))::text)
        ON CONFLICT (dedupe_key) DO NOTHING;
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
      WHERE ci.claim_id=v_claim_id AND ao.order_status='Invalid'
        AND ci.state IN ('available','reserved_for_withdrawal','paid')
    ) THEN
      v_warning := v_warning || '["provider_invalid_committed_cashback"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
      WHERE ci.claim_id=v_claim_id AND ci.state <> 'pending'
        AND ci.source_commission IS NOT NULL AND ao.estimated_finished_commission IS NOT NULL
        AND ci.source_commission IS DISTINCT FROM ao.estimated_finished_commission
    ) THEN
      v_warning := v_warning || '["provider_commission_differs_from_snapshot"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
      JOIN public.cashback_claims c ON c.id=ci.claim_id
      WHERE ci.claim_id=v_claim_id AND ao.order_id <> c.order_id
    ) THEN
      v_warning := v_warning || '["parent_sub_order_mismatch"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
      WHERE ci.claim_id=v_claim_id
        AND (ao.tracking_id IS DISTINCT FROM p_expected_tracking_id
          OR ao.ship_to_country IS DISTINCT FROM p_expected_ship_to_country)
    ) THEN
      v_warning := v_warning || '["tracking_or_country_mismatch"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      WHERE ci.claim_id=v_claim_id AND ci.state <> 'pending'
        AND (ci.source_currency IS NULL OR ci.source_commission IS NULL OR ci.cashback_amount IS NULL
          OR ci.source_commission < 0 OR ci.cashback_amount < 0
          OR ci.source_commission='NaN'::numeric OR ci.cashback_amount='NaN'::numeric
          OR ci.source_commission>='Infinity'::numeric OR ci.cashback_amount>='Infinity'::numeric
          OR ci.cashback_amount IS DISTINCT FROM ci.source_commission * ci.customer_share_bps / 10000)
    ) THEN
      v_warning := v_warning || '["invalid_settlement_snapshot"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      WHERE ci.claim_id=v_claim_id AND ci.state IN ('available','reserved_for_withdrawal','paid')
        AND NOT EXISTS (
          SELECT 1 FROM public.funding_batch_items fbi
          JOIN public.funding_batches fb ON fb.id=fbi.funding_batch_id AND fb.status='confirmed'
          WHERE fbi.cashback_item_id=ci.id AND fbi.cashback_amount=ci.cashback_amount
            AND fbi.currency=ci.source_currency
        )
    ) THEN
      v_warning := v_warning || '["committed_cashback_missing_confirmed_funding"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      WHERE ci.claim_id=v_claim_id AND ci.state='reserved_for_withdrawal'
        AND NOT EXISTS (
          SELECT 1 FROM public.withdrawal_request_items wri
          JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
          WHERE wri.cashback_item_id=ci.id AND wr.status IN ('requested','processing')
        )
    ) THEN
      v_warning := v_warning || '["reserved_cashback_missing_active_withdrawal"]'::jsonb;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.cashback_items ci
      WHERE ci.claim_id=v_claim_id AND ci.state='paid'
        AND NOT EXISTS (
          SELECT 1 FROM public.withdrawal_request_items wri
          JOIN public.withdrawal_requests wr ON wr.id=wri.withdrawal_request_id
          WHERE wri.cashback_item_id=ci.id AND wr.status='paid'
        )
    ) THEN
      v_warning := v_warning || '["paid_cashback_missing_paid_withdrawal"]'::jsonb;
    END IF;
  ELSE
    v_claim_after := NULL;
  END IF;

  IF v_warning <> '[]'::jsonb OR v_issues > 0 THEN v_outcome := 'needs_review';
  ELSIF v_changed = 0 AND v_provider_count > 0 THEN v_outcome := 'stale';
  ELSE v_outcome := 'reconciled'; END IF;

  INSERT INTO order_reconciliation_api.order_reconciliation_events(
    parent_order_id,source,observed_at,outcome,provider_order_count,
    changed_order_count,items_created,items_settled,items_cancelled,items_reversed,warnings
  ) VALUES (
    btrim(p_parent_order_id),p_source,p_observed_at,v_outcome,v_provider_count,
    v_changed,v_created,v_settled,v_cancelled,v_reversed,v_warning
  );

  RETURN QUERY SELECT v_outcome,v_claim_before,v_claim_after,v_changed,v_created,
    v_settled,v_cancelled,v_reversed,v_issues,v_warning;
END;
$$;

ALTER FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
GRANT EXECUTE ON FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  TO neondb_owner;
