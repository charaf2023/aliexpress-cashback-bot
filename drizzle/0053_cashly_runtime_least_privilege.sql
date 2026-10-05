-- Phase 3J.1D-D1.1: least-privilege Main Worker database boundary.
-- The LOGIN role and its password are provisioned operationally before this
-- migration. No production credential belongs in version control.

DO $$
DECLARE r record;
BEGIN
  SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    INTO r FROM pg_roles WHERE rolname = 'cashly_runtime';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cashly_runtime role must be provisioned before migration 0053';
  END IF;
  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
     OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'cashly_runtime role attributes are unsafe';
  END IF;
END $$;

-- Two legacy constraint/transition triggers were already fixed-search-path and
-- PUBLIC-revoked, but still inherited the migration login as owner. Transfer
-- them to the existing non-login executor without leaving schema CREATE behind.
GRANT CREATE ON SCHEMA public TO admin_action_executor;
ALTER FUNCTION public.validate_withdrawal_allocation_total()
  OWNER TO admin_action_executor;
ALTER FUNCTION public.cancel_withdrawal_payout_allocations()
  OWNER TO admin_action_executor;
REVOKE CREATE ON SCHEMA public FROM admin_action_executor;
REVOKE ALL ON FUNCTION public.validate_withdrawal_allocation_total(),
  public.cancel_withdrawal_payout_allocations()
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions, cashly_runtime;
GRANT UPDATE (state,cancelled_at,updated_at)
  ON public.withdrawal_payout_allocations TO admin_action_executor;

CREATE SCHEMA cashly_runtime_api AUTHORIZATION admin_action_executor;
REVOKE ALL ON SCHEMA cashly_runtime_api FROM PUBLIC;
GRANT USAGE ON SCHEMA cashly_runtime_api TO cashly_runtime;

-- The existing application transaction is retained behind a definer boundary.
-- The caller supplies customer intent, never an authoritative withdrawal amount.
CREATE FUNCTION cashly_runtime_api.create_withdrawal_request(
  p_user_id integer,
  p_allocations jsonb,
  p_legacy_destination jsonb,
  p_expected_amount_usd numeric,
  p_idempotency_key text,
  p_minimum_setting_version_id bigint
) RETURNS TABLE(
  withdrawal_request_id integer,
  status text,
  requested_amount_usd numeric,
  item_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, admin_actions_api
AS $$
DECLARE
  v_item_ids integer[];
  v_item_count integer;
  v_amount numeric;
  v_minimum numeric;
  v_request_id integer;
  v_allocation_count integer;
  v_inserted_count integer;
  v_legacy_method text;
BEGIN
  IF p_user_id IS NULL OR p_user_id <= 0
     OR (p_allocations IS NULL) = (p_legacy_destination IS NULL)
     OR (p_expected_amount_usd IS NOT NULL AND p_expected_amount_usd <= 0)
     OR (p_idempotency_key IS NOT NULL AND p_idempotency_key !~ '^[A-Za-z0-9_-]{16,128}$') THEN
    RAISE EXCEPTION 'invalid_customer_withdrawal_input';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('customer-withdrawal:' || p_user_id::text, 0));

  IF p_idempotency_key IS NOT NULL THEN
    RETURN QUERY
      SELECT w.id, w.status, w.requested_amount_usd, count(m.id)::integer
      FROM public.withdrawal_requests w
      LEFT JOIN public.withdrawal_request_items m ON m.withdrawal_request_id = w.id
      WHERE w.user_id = p_user_id AND w.customer_idempotency_key = p_idempotency_key
      GROUP BY w.id, w.status, w.requested_amount_usd;
    IF FOUND THEN RETURN; END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.withdrawal_requests w
             WHERE w.user_id = p_user_id AND w.status IN ('requested','processing')) THEN
    RETURN;
  END IF;

  PERFORM i.id
    FROM public.cashback_items i
    JOIN public.cashback_claims c ON c.id = i.claim_id
    WHERE c.user_id = p_user_id AND i.state = 'available'
    ORDER BY i.id FOR UPDATE OF i;

  SELECT array_agg(i.id ORDER BY i.id), count(*)::integer, coalesce(sum(i.cashback_amount),0)
    INTO v_item_ids, v_item_count, v_amount
  FROM public.cashback_items i
  JOIN public.cashback_claims c ON c.id = i.claim_id
  WHERE c.user_id = p_user_id AND i.state = 'available'
    AND i.source_currency = 'USD' AND i.cashback_amount IS NOT NULL
    AND i.cashback_amount >= 0 AND i.cashback_amount <> 'NaN'::numeric;

  SELECT numeric_value INTO v_minimum
  FROM admin_actions_api.business_setting_current_safe
  WHERE setting_code = 'minimum_withdrawal_usd'
    AND version_id = p_minimum_setting_version_id;

  IF v_item_count = 0 OR v_minimum IS NULL OR v_amount < v_minimum
     OR (p_expected_amount_usd IS NOT NULL AND v_amount <> p_expected_amount_usd) THEN
    RETURN;
  END IF;

  IF p_allocations IS NOT NULL THEN
    IF jsonb_typeof(p_allocations) <> 'array' THEN
      RAISE EXCEPTION 'invalid_withdrawal_allocations';
    END IF;
    SELECT count(*)::integer INTO v_allocation_count FROM jsonb_array_elements(p_allocations);
    IF v_allocation_count NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'invalid_withdrawal_allocations'; END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM (
        SELECT count(*)::integer AS input_count,
          count(DISTINCT m.id)::integer AS method_count,
          coalesce(sum((a->>'amount_usd')::numeric),0) AS total,
          bool_and(
            jsonb_typeof(a)='object'
            AND (a->>'amount_usd') ~ '^[0-9]+(\.[0-9]+)?$'
            AND (a->>'amount_usd')::numeric > 0
            AND (a->>'amount_usd')::numeric >= m.minimum_allocation_usd
            AND (m.maximum_allocation_usd IS NULL OR (a->>'amount_usd')::numeric <= m.maximum_allocation_usd)
            AND jsonb_typeof(a->'destination_data')='object'
            AND ((m.destination_type='usdt_wallet'
              AND a->'destination_data' ?& array['walletAddress','walletNetwork']
              AND (a->'destination_data') - array['walletAddress','walletNetwork']='{}'::jsonb
              AND length(btrim(a->'destination_data'->>'walletAddress')) BETWEEN 8 AND 256
              AND (a->'destination_data'->>'walletAddress') !~ '[[:space:]]'
              AND length(btrim(a->'destination_data'->>'walletNetwork')) BETWEEN 2 AND 64)
            OR (m.destination_type='mobile_topup'
              AND a->'destination_data' ?& array['phoneNumber','mobileOperator']
              AND (a->'destination_data') - array['phoneNumber','mobileOperator']='{}'::jsonb
              AND length(btrim(a->'destination_data'->>'phoneNumber')) BETWEEN 6 AND 32
              AND length(btrim(a->'destination_data'->>'mobileOperator')) BETWEEN 1 AND 100))
          ) AS valid
        FROM jsonb_array_elements(p_allocations) a
        JOIN public.withdrawal_payment_methods m
          ON m.id=(a->>'payment_method_id')::integer AND m.enabled
          AND m.destination_type IN ('usdt_wallet','mobile_topup')
      ) checked
      WHERE input_count=v_allocation_count AND method_count=v_allocation_count
        AND total=v_amount AND valid
    ) THEN RAISE EXCEPTION 'invalid_withdrawal_allocations'; END IF;

    INSERT INTO public.withdrawal_requests(
      user_id,status,allocation_model,requested_amount_usd,payout_method,
      minimum_withdrawal_setting_version_id,customer_idempotency_key
    ) VALUES (p_user_id,'requested','split',v_amount,'allocations',
      p_minimum_setting_version_id,p_idempotency_key) RETURNING id INTO v_request_id;

    INSERT INTO public.withdrawal_payout_allocations(
      withdrawal_request_id,payment_method_id,method_code_snapshot,
      method_display_name_snapshot,payout_currency_snapshot,destination_type_snapshot,
      destination_data,amount_usd,state
    ) SELECT v_request_id,m.id,m.code,m.display_name,m.payout_currency,m.destination_type,
      a->'destination_data',(a->>'amount_usd')::numeric,'pending'
      FROM jsonb_array_elements(p_allocations) a
      JOIN public.withdrawal_payment_methods m ON m.id=(a->>'payment_method_id')::integer;
  ELSE
    v_legacy_method := p_legacy_destination->>'payoutMethod';
    IF jsonb_typeof(p_legacy_destination) <> 'object'
       OR v_legacy_method NOT IN ('usdt_wallet','mobile_topup')
       OR p_legacy_destination - array['payoutMethod','walletAddress','walletNetwork','phoneNumber','mobileOperator'] <> '{}'::jsonb
       OR (v_legacy_method = 'usdt_wallet' AND (
         NOT coalesce(length(btrim(p_legacy_destination->>'walletAddress')) BETWEEN 8 AND 256,false)
         OR (p_legacy_destination->>'walletAddress') ~ '[[:space:]]'
         OR NOT coalesce(length(btrim(p_legacy_destination->>'walletNetwork')) BETWEEN 2 AND 64,false)
         OR p_legacy_destination->'phoneNumber' <> 'null'::jsonb
         OR p_legacy_destination->'mobileOperator' <> 'null'::jsonb
       ))
       OR (v_legacy_method = 'mobile_topup' AND (
         NOT coalesce(length(btrim(p_legacy_destination->>'phoneNumber')) BETWEEN 6 AND 32,false)
         OR (p_legacy_destination->>'mobileOperator' IS NOT NULL
           AND length(btrim(p_legacy_destination->>'mobileOperator')) NOT BETWEEN 1 AND 100)
         OR p_legacy_destination->'walletAddress' <> 'null'::jsonb
         OR p_legacy_destination->'walletNetwork' <> 'null'::jsonb
       )) THEN
      RAISE EXCEPTION 'invalid_legacy_withdrawal_destination';
    END IF;
    INSERT INTO public.withdrawal_requests(
      user_id,status,requested_amount_usd,payout_method,wallet_address,wallet_network,
      phone_number,mobile_operator,minimum_withdrawal_setting_version_id,customer_idempotency_key
    ) VALUES (p_user_id,'requested',v_amount,v_legacy_method,
      p_legacy_destination->>'walletAddress',p_legacy_destination->>'walletNetwork',
      p_legacy_destination->>'phoneNumber',p_legacy_destination->>'mobileOperator',
      p_minimum_setting_version_id,p_idempotency_key) RETURNING id INTO v_request_id;
  END IF;

  UPDATE public.cashback_items SET state='reserved_for_withdrawal',updated_at=now()
    WHERE id=ANY(v_item_ids) AND state='available';
  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  IF v_inserted_count <> v_item_count THEN RAISE EXCEPTION 'withdrawal_reservation_conflict'; END IF;

  INSERT INTO public.withdrawal_request_items(withdrawal_request_id,cashback_item_id,cashback_amount_usd)
    SELECT v_request_id,i.id,i.cashback_amount FROM public.cashback_items i WHERE i.id=ANY(v_item_ids);
  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  IF v_inserted_count <> v_item_count THEN RAISE EXCEPTION 'withdrawal_mapping_conflict'; END IF;

  RETURN QUERY SELECT v_request_id,'requested'::text,v_amount,v_item_count;
END;
$$;

ALTER FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
GRANT EXECUTE ON FUNCTION cashly_runtime_api.create_withdrawal_request(integer,jsonb,jsonb,numeric,text,bigint)
  TO cashly_runtime;

-- The definer owns the financial transaction. The public runtime role never does.
GRANT SELECT, INSERT ON public.withdrawal_requests, public.withdrawal_request_items,
  public.withdrawal_payout_allocations TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.withdrawal_requests_id_seq,
  public.withdrawal_request_items_id_seq, public.withdrawal_payout_allocations_id_seq
  TO admin_action_executor;
GRANT USAGE ON SCHEMA public, admin_actions_api, order_reconciliation_api, operations_api
  TO cashly_runtime;

GRANT SELECT ON public.users, public.customer_identities, public.customer_oidc_flows,
  public.customer_web_sessions, public.customer_web_handoffs, public.cashback_claims,
  public.affiliate_orders, public.cashback_items, public.funding_batch_items,
  public.withdrawal_payment_methods, public.withdrawal_requests, public.withdrawal_drafts,
  public.withdrawal_request_items, public.withdrawal_payout_allocations,
  public.customer_notification_outbox, public.public_activity_outbox,
  public.support_tickets, public.support_drafts, public.support_ticket_messages,
  public.support_delivery_outbox, admin_actions_api.business_setting_current_safe
  TO cashly_runtime;

GRANT INSERT (telegram_user_id,telegram_username,locale,destination_country_code,destination_country_confirmed_at)
  ON public.users TO cashly_runtime;
GRANT UPDATE (telegram_username,locale,destination_country_code,destination_country_confirmed_at)
  ON public.users TO cashly_runtime;
GRANT INSERT (user_id,provider,provider_subject,provider_user_id,verified_at)
  ON public.customer_identities TO cashly_runtime;
GRANT INSERT (state_hash,verifier_hash,nonce_hash,return_path,created_at,expires_at)
  ON public.customer_oidc_flows TO cashly_runtime;
GRANT UPDATE (consumed_at) ON public.customer_oidc_flows TO cashly_runtime;
GRANT DELETE ON public.customer_oidc_flows TO cashly_runtime;
GRANT INSERT (user_id,token_hash,csrf_hash,created_at,expires_at)
  ON public.customer_web_sessions TO cashly_runtime;
GRANT UPDATE (revoked_at) ON public.customer_web_sessions TO cashly_runtime;
GRANT DELETE ON public.customer_web_sessions TO cashly_runtime;
GRANT INSERT (user_id,token_hash,return_path,created_at,expires_at)
  ON public.customer_web_handoffs TO cashly_runtime;
GRANT UPDATE (consumed_at) ON public.customer_web_handoffs TO cashly_runtime;
GRANT INSERT (order_id,user_id,status,verification_expires_at,last_checked_at,verified_at,claimed_at,updated_at)
  ON public.cashback_claims TO cashly_runtime;
GRANT UPDATE (status,verification_expires_at,last_checked_at,verified_at,updated_at)
  ON public.cashback_claims TO cashly_runtime;
GRANT INSERT, UPDATE, DELETE ON public.withdrawal_drafts TO cashly_runtime;
GRANT INSERT (user_id,event_type,dedupe_key,payload)
  ON public.customer_notification_outbox TO cashly_runtime;
GRANT UPDATE (status,attempt_count,available_at,locked_at,sent_at,last_error)
  ON public.customer_notification_outbox TO cashly_runtime;
GRANT UPDATE (status,attempt_count,available_at,locked_at,sent_at,last_error_category)
  ON public.public_activity_outbox TO cashly_runtime;
GRANT INSERT (user_id,category,status,locale) ON public.support_tickets TO cashly_runtime;
GRANT UPDATE (status,topic_thread_id,topic_state,updated_at,closed_at)
  ON public.support_tickets TO cashly_runtime;
GRANT INSERT, UPDATE, DELETE ON public.support_drafts TO cashly_runtime;
GRANT INSERT (ticket_id,direction,source_message_id,source_reference,body)
  ON public.support_ticket_messages TO cashly_runtime;
GRANT INSERT (ticket_id,message_id,delivery_type,dedupe_key)
  ON public.support_delivery_outbox TO cashly_runtime;
GRANT UPDATE (status,attempt_count,available_at,locked_at,sent_at,destination_message_id,last_error_category)
  ON public.support_delivery_outbox TO cashly_runtime;

GRANT USAGE, SELECT ON SEQUENCE public.users_id_seq, public.customer_identities_id_seq,
  public.customer_web_sessions_id_seq, public.customer_web_handoffs_id_seq,
  public.cashback_claims_id_seq, public.withdrawal_drafts_id_seq,
  public.customer_notification_outbox_id_seq, public.support_tickets_id_seq,
  public.support_ticket_messages_id_seq, public.support_delivery_outbox_id_seq
  TO cashly_runtime;

GRANT EXECUTE ON FUNCTION public.resolve_verified_telegram_identity(text,text,text)
  TO cashly_runtime;
GRANT EXECUTE ON FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  TO cashly_runtime;
GRANT EXECUTE ON FUNCTION operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)
  TO cashly_runtime;

-- Explicitly keep privileged mutation surfaces outside the Main Worker role.
REVOKE INSERT, UPDATE, DELETE ON public.cashback_items, public.funding_batches,
  public.funding_batch_items, public.withdrawal_requests, public.withdrawal_request_items,
  public.withdrawal_payout_allocations, public.withdrawal_payouts,
  admin_actions_api.business_setting_versions,
  admin_actions_api.withdrawal_allocation_replacement_requests,
  admin_actions_api.withdrawal_allocation_replacement_drafts
  FROM cashly_runtime;
REVOKE ALL ON SEQUENCE public.cashback_items_id_seq, public.funding_batches_id_seq,
  public.withdrawal_requests_id_seq, public.withdrawal_request_items_id_seq,
  public.withdrawal_payout_allocations_id_seq,
  public.withdrawal_payouts_id_seq,
  admin_actions_api.withdrawal_allocation_replacement_requests_id_seq,
  admin_actions_api.withdrawal_allocation_replacement_drafts_id_seq
  FROM cashly_runtime;
REVOKE ALL ON SCHEMA admin_actions_api, bot_actions_api,
  order_reconciliation_api, operations_api FROM cashly_runtime;
GRANT USAGE ON SCHEMA admin_actions_api, order_reconciliation_api, operations_api TO cashly_runtime;

ALTER ROLE cashly_runtime SET search_path = pg_catalog, public;
