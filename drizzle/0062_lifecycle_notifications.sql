-- Phase 19: one canonical lifecycle event history with safe Telegram delivery states.
-- Function ownership remains with the established non-login action owner. It
-- receives schema CREATE only for this transaction so PostgreSQL can transfer
-- newly-created public functions to it; the privilege is revoked below.
DO $$
BEGIN
  IF has_schema_privilege('admin_action_executor','public','CREATE') THEN
    RAISE EXCEPTION 'unexpected admin action executor schema create privilege' USING ERRCODE='42501';
  END IF;
END $$;
GRANT CREATE ON SCHEMA public TO admin_action_executor;

ALTER TABLE public.customer_notification_outbox
  ADD CONSTRAINT customer_notification_outbox_status_valid
  CHECK (status IN ('pending','sending','sent','failed','manual_review','not_applicable')) NOT VALID;

UPDATE public.customer_notification_outbox n
SET status='not_applicable',locked_at=NULL,last_error=NULL
FROM public.users u
WHERE u.id=n.user_id AND u.telegram_user_id IS NULL AND n.status IN ('pending','sending');

ALTER TABLE public.customer_notification_outbox
  VALIDATE CONSTRAINT customer_notification_outbox_status_valid;

CREATE OR REPLACE FUNCTION public.normalize_customer_lifecycle_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE
  v_claim_id integer;
  v_batch_id integer;
  v_currency text;
  v_amount numeric;
  v_currency_count integer;
BEGIN
  -- Old settlement/invalid producers are superseded by transactional item-state triggers below.
  IF NEW.event_type IN ('order_settled','order_invalid') THEN
    RETURN NULL;
  END IF;

  IF NEW.event_type='order_detected' AND NEW.dedupe_key ~ '^order_detected:[0-9]+$' THEN
    v_claim_id := split_part(NEW.dedupe_key,':',2)::integer;
    SELECT count(DISTINCT ci.source_currency)::integer,
      min(ci.source_currency),coalesce(sum(ci.cashback_amount),0)
      INTO v_currency_count,v_currency,v_amount
    FROM public.cashback_items ci
    WHERE ci.claim_id=v_claim_id AND ci.state='pending'
      AND ci.source_currency IS NOT NULL AND ci.cashback_amount IS NOT NULL;
    NEW.dedupe_key := 'order_detected:claim:'||v_claim_id::text;
    NEW.payload := CASE WHEN v_currency_count=1 AND v_amount>0 THEN
      jsonb_build_object('kind','order_detected','orderSuffix',right((NEW.payload::jsonb)->>'orderSuffix',4),
        'amount',v_amount::text,'currency',v_currency)::text
      ELSE jsonb_build_object('kind','order_detected','orderSuffix',right((NEW.payload::jsonb)->>'orderSuffix',4))::text END;
  ELSIF NEW.event_type='cashback_available' AND NEW.dedupe_key ~ '^cashback_available:[0-9]+:[0-9]+$' THEN
    v_batch_id := split_part(NEW.dedupe_key,':',3)::integer;
    SELECT b.currency INTO v_currency FROM public.funding_batches b WHERE b.id=v_batch_id;
    NEW.payload := jsonb_set(NEW.payload::jsonb,'{kind}',to_jsonb('cashback_available'::text),true)::text;
    NEW.payload := jsonb_set(NEW.payload::jsonb,'{currency}',to_jsonb(coalesce(v_currency,'USD')),true)::text;
  ELSIF NEW.event_type='withdrawal_replacement_requested' THEN
    NEW.event_type := 'payout_destination_replacement_required';
    NEW.payload := jsonb_set(NEW.payload::jsonb,'{kind}',to_jsonb('payout_destination_replacement_required'::text),true)::text;
    NEW.payload := jsonb_set(NEW.payload::jsonb,'{currency}',to_jsonb('USD'::text),true)::text;
  ELSIF NEW.event_type IN ('withdrawal_processing','withdrawal_paid','withdrawal_failed','withdrawal_rejected') THEN
    NEW.payload := jsonb_set(NEW.payload::jsonb,'{currency}',to_jsonb(coalesce((NEW.payload::jsonb)->>'currency','USD')),true)::text;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.normalize_customer_lifecycle_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.normalize_customer_lifecycle_notification() FROM PUBLIC;

CREATE TRIGGER a_normalize_customer_lifecycle_notification
BEFORE INSERT ON public.customer_notification_outbox
FOR EACH ROW EXECUTE FUNCTION public.normalize_customer_lifecycle_notification();

CREATE OR REPLACE FUNCTION public.route_customer_notification_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  -- Staff replies already use the canonical support delivery outbox, so the
  -- lifecycle-history row must not create a duplicate Telegram message.
  IF NEW.status='pending' AND (NEW.event_type='support_reply_received' OR NOT EXISTS(
    SELECT 1 FROM public.users u WHERE u.id=NEW.user_id AND u.telegram_user_id IS NOT NULL
  )) THEN
    NEW.status := 'not_applicable';
    NEW.locked_at := NULL;
    NEW.last_error := NULL;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.route_customer_notification_delivery() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.route_customer_notification_delivery() FROM PUBLIC;

CREATE TRIGGER z_route_customer_notification_delivery
BEFORE INSERT ON public.customer_notification_outbox
FOR EACH ROW EXECUTE FUNCTION public.route_customer_notification_delivery();

CREATE OR REPLACE FUNCTION public.enqueue_claim_expiry_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='expired_unverified' THEN
    INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
    VALUES(NEW.user_id,'order_verification_expired','order_expired:claim:'||NEW.id::text,
      jsonb_build_object('kind','order_verification_expired','orderSuffix',right(NEW.order_id,4))::text)
    ON CONFLICT(dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_claim_expiry_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.enqueue_claim_expiry_notification() FROM PUBLIC;
CREATE TRIGGER cashback_claim_expiry_notification
AFTER UPDATE OF status ON public.cashback_claims
FOR EACH ROW EXECUTE FUNCTION public.enqueue_claim_expiry_notification();

CREATE OR REPLACE FUNCTION public.enqueue_cashback_lifecycle_notifications()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
  SELECT c.user_id,'cashback_settled',
    'cashback_settled:claim:'||c.id::text||':currency:'||n.source_currency,
    jsonb_build_object('kind','cashback_settled','orderSuffix',right(c.order_id,4),
      'amount',sum(ci.cashback_amount)::text,'currency',n.source_currency)::text
  FROM new_cashback_rows n JOIN old_cashback_rows o ON o.id=n.id
  JOIN public.cashback_claims c ON c.id=n.claim_id
  JOIN public.cashback_items ci ON ci.claim_id=n.claim_id
    AND ci.state='settled_waiting_withdrawal' AND ci.source_currency=n.source_currency
  WHERE o.state='pending' AND n.state='settled_waiting_withdrawal'
    AND NOT EXISTS (
      SELECT 1 FROM public.cashback_items remaining
      WHERE remaining.claim_id=n.claim_id
        AND remaining.source_currency=n.source_currency
        AND remaining.state='pending'
    )
  GROUP BY c.id,c.user_id,c.order_id,n.source_currency
  ON CONFLICT(dedupe_key) DO NOTHING;

  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
  SELECT c.user_id,'cashback_cancelled',
    'cashback_cancelled:claim:'||c.id::text,
    jsonb_build_object('kind','cashback_cancelled','orderSuffix',right(c.order_id,4))::text
  FROM new_cashback_rows n JOIN old_cashback_rows o ON o.id=n.id
  JOIN public.cashback_claims c ON c.id=n.claim_id
  WHERE o.state IS DISTINCT FROM 'cancelled' AND n.state='cancelled'
    AND NOT EXISTS (
      SELECT 1 FROM public.cashback_items remaining
      WHERE remaining.claim_id=n.claim_id AND remaining.state<>'cancelled'
    )
  GROUP BY c.id,c.user_id,c.order_id
  ON CONFLICT(dedupe_key) DO NOTHING;

  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
  SELECT c.user_id,'cashback_reversed',
    'cashback_reversed:claim:'||c.id::text||':currency:'||n.source_currency,
    jsonb_build_object('kind','cashback_reversed','orderSuffix',right(c.order_id,4),
      'currency',n.source_currency)::text
  FROM new_cashback_rows n JOIN old_cashback_rows o ON o.id=n.id
  JOIN public.cashback_claims c ON c.id=n.claim_id
  WHERE o.state IS DISTINCT FROM 'reversed' AND n.state='reversed'
    AND n.source_currency IS NOT NULL
  GROUP BY c.id,c.user_id,c.order_id,n.source_currency
  ON CONFLICT(dedupe_key) DO NOTHING;
  RETURN NULL;
END $$;
ALTER FUNCTION public.enqueue_cashback_lifecycle_notifications() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.enqueue_cashback_lifecycle_notifications() FROM PUBLIC;
CREATE TRIGGER cashback_item_lifecycle_notifications
AFTER UPDATE ON public.cashback_items
REFERENCING OLD TABLE AS old_cashback_rows NEW TABLE AS new_cashback_rows
FOR EACH STATEMENT EXECUTE FUNCTION public.enqueue_cashback_lifecycle_notifications();

CREATE OR REPLACE FUNCTION public.enqueue_withdrawal_lifecycle_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE v_event text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  v_event := CASE NEW.status WHEN 'processing' THEN 'withdrawal_processing'
    WHEN 'paid' THEN 'withdrawal_paid' WHEN 'failed' THEN 'withdrawal_failed' ELSE NULL END;
  IF v_event IS NOT NULL THEN
    INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
    VALUES(NEW.user_id,v_event,v_event||':'||NEW.id::text,
      jsonb_build_object('kind',v_event,'amount',NEW.requested_amount_usd::text,'currency','USD')::text)
    ON CONFLICT(dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_withdrawal_lifecycle_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.enqueue_withdrawal_lifecycle_notification() FROM PUBLIC;
CREATE TRIGGER withdrawal_lifecycle_notification
AFTER UPDATE OF status ON public.withdrawal_requests
FOR EACH ROW EXECUTE FUNCTION public.enqueue_withdrawal_lifecycle_notification();

-- PostgreSQL 18 resolves the legacy unqualified expires_at reference against
-- both the table and the function output column. Keep the authoritative
-- function unchanged except for explicitly qualifying that table column.
CREATE OR REPLACE FUNCTION admin_actions_api.request_allocation_replacement(
  p_withdrawal_id integer, p_allocation_id integer, p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text, p_confirm_fixed_amount boolean
)
RETURNS TABLE(result_code text, replacement_request_id integer, amount_usd numeric, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE
  w_status text; w_model text; w_user_id integer; allocation_row public.withdrawal_payout_allocations%ROWTYPE;
  failure_count integer; payout_count integer; successor_count integer; open_count integer;
  idem_id integer; idem_status text; idem_code integer; request_row withdrawal_allocation_replacement_requests%ROWTYPE;
  expires_at_value timestamptz; normalized_reason text; conflict_category text;
BEGIN
  normalized_reason := btrim(p_reason);
  IF p_withdrawal_id < 1 OR p_allocation_id < 1 OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(normalized_reason) NOT BETWEEN 3 AND 500 OR normalized_reason ~ '[[:cntrl:]]'
    OR p_confirm_fixed_amount IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid replacement request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','withdrawal.decision',p_withdrawal_id::text),0));
  SELECT id,status,response_code INTO idem_id,idem_status,idem_code FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='withdrawal.allocation.replacement_requested'
      AND target_type='withdrawal_allocation' AND target_reference=concat(p_withdrawal_id,':',p_allocation_id)
      AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF idem_id IS NOT NULL THEN
    SELECT r.id,r.exact_amount_usd,r.expires_at INTO request_row.id,request_row.exact_amount_usd,request_row.expires_at
      FROM admin_actions_api.withdrawal_allocation_replacement_requests r
      WHERE r.request_reference=p_idempotency_key LIMIT 1;
    IF idem_status='completed' THEN RETURN QUERY SELECT 'duplicate'::text,request_row.id,request_row.exact_amount_usd,request_row.expires_at; ELSE RETURN QUERY SELECT CASE WHEN idem_code=404 THEN 'not_found' ELSE 'conflict' END,request_row.id,request_row.exact_amount_usd,request_row.expires_at; END IF; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO idem_id;
  SELECT status,allocation_model,user_id INTO w_status,w_model,w_user_id FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category:='withdrawal_not_found'; END IF;
  SELECT * INTO allocation_row FROM public.withdrawal_payout_allocations WHERE id=p_allocation_id AND withdrawal_request_id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN conflict_category:='allocation_not_found'; END IF;
  SELECT count(*) INTO failure_count FROM admin_actions_api.withdrawal_allocation_failure_events WHERE allocation_id=p_allocation_id;
  SELECT count(*) INTO payout_count FROM admin_actions_api.withdrawal_allocation_payouts WHERE allocation_id=p_allocation_id;
  SELECT count(*) INTO successor_count FROM admin_actions_api.withdrawal_allocation_supersessions WHERE original_allocation_id=p_allocation_id;
  SELECT count(*) INTO open_count
    FROM admin_actions_api.withdrawal_allocation_replacement_requests r
    WHERE r.original_allocation_id=p_allocation_id AND r.status='pending_customer' AND r.expires_at>now();
  IF conflict_category IS NULL AND (w_status<>'processing' OR w_model<>'split') THEN conflict_category:='parent_not_processing'; END IF;
  IF conflict_category IS NULL AND allocation_row.state<>'failed' THEN conflict_category:='allocation_not_failed'; END IF;
  IF conflict_category IS NULL AND failure_count<1 THEN conflict_category:='missing_failure_history'; END IF;
  IF conflict_category IS NULL AND payout_count>0 THEN conflict_category:='payout_already_recorded'; END IF;
  IF conflict_category IS NULL AND successor_count>0 THEN conflict_category:='already_superseded'; END IF;
  IF conflict_category IS NULL AND open_count>0 THEN conflict_category:='replacement_already_requested'; END IF;
  IF conflict_category IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 404 ELSE 409 END,completed_at=clock_timestamp() WHERE id=idem_id;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)
      VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_request_id,p_idempotency_key,normalized_reason,'rejected',concat('allocation_state=',coalesce(allocation_row.state,'unknown')),conflict_category);
    RETURN QUERY SELECT CASE WHEN conflict_category IN ('withdrawal_not_found','allocation_not_found') THEN 'not_found' ELSE 'conflict' END,NULL::integer,NULL::numeric,NULL::timestamptz; RETURN;
  END IF;
  expires_at_value := clock_timestamp() + interval '24 hours';
  INSERT INTO admin_actions_api.withdrawal_allocation_replacement_requests AS r(withdrawal_id,original_allocation_id,customer_id,exact_amount_usd,status,requested_by_actor_type,requested_by_actor_reference,requested_by_email_safe,finance_reason,expires_at,request_reference)
    VALUES(p_withdrawal_id,p_allocation_id,w_user_id,allocation_row.amount_usd,'pending_customer','cloudflare_access',p_actor_subject,nullif(btrim(p_actor_email),''),normalized_reason,expires_at_value,p_idempotency_key)
    RETURNING r.id,r.exact_amount_usd,r.expires_at INTO request_row.id,request_row.exact_amount_usd,request_row.expires_at;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'withdrawal.allocation.replacement_requested','withdrawal_allocation',concat(p_withdrawal_id,':',p_allocation_id),p_request_id,p_idempotency_key,normalized_reason,'completed',concat('allocation_state=failed;amount_usd=',allocation_row.amount_usd::text),concat('replacement_request_id=',request_row.id,';status=pending_customer;expires_at=',expires_at_value));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp() WHERE id=idem_id;
  RETURN QUERY SELECT 'replacement_requested'::text,request_row.id,request_row.exact_amount_usd,request_row.expires_at;
END;
$$;
ALTER FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_actions_api.request_allocation_replacement(integer,integer,text,text,text,text,text,text,boolean) TO admin_actions;

CREATE OR REPLACE FUNCTION admin_actions_api.enqueue_replacement_required_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,admin_actions_api AS $$
BEGIN
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
  VALUES(NEW.customer_id,'payout_destination_replacement_required',
    'withdrawal_replacement_requested:'||NEW.id::text,
    jsonb_build_object('kind','payout_destination_replacement_required','amount',NEW.exact_amount_usd::text,
      'currency','USD','replacementRequestId',NEW.id)::text)
  ON CONFLICT(dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;
ALTER FUNCTION admin_actions_api.enqueue_replacement_required_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.enqueue_replacement_required_notification() FROM PUBLIC;
CREATE TRIGGER allocation_replacement_required_notification
AFTER INSERT ON admin_actions_api.withdrawal_allocation_replacement_requests
FOR EACH ROW EXECUTE FUNCTION admin_actions_api.enqueue_replacement_required_notification();

CREATE OR REPLACE FUNCTION public.enqueue_support_reply_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE v_ticket public.support_tickets%ROWTYPE;
BEGIN
  IF NEW.direction<>'staff_to_customer' THEN RETURN NEW; END IF;
  SELECT * INTO v_ticket FROM public.support_tickets WHERE id=NEW.ticket_id;
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
  VALUES(v_ticket.user_id,'support_reply_received','support_message:staff:'||NEW.id::text,
    jsonb_build_object('kind','support_reply_received','ticketReference',v_ticket.web_reference::text)::text)
  ON CONFLICT(dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_support_reply_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.enqueue_support_reply_notification() FROM PUBLIC;
CREATE TRIGGER support_reply_lifecycle_notification
AFTER INSERT ON public.support_ticket_messages
FOR EACH ROW EXECUTE FUNCTION public.enqueue_support_reply_notification();

CREATE OR REPLACE FUNCTION public.enqueue_support_resolved_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='closed' THEN
    INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload)
    VALUES(NEW.user_id,'support_ticket_resolved',
      'support_ticket_resolved:'||NEW.id::text||':'||extract(epoch from NEW.closed_at)::bigint::text,
      jsonb_build_object('kind','support_ticket_resolved','ticketReference',NEW.web_reference::text)::text)
    ON CONFLICT(dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_support_resolved_notification() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.enqueue_support_resolved_notification() FROM PUBLIC;
CREATE TRIGGER support_resolved_lifecycle_notification
AFTER UPDATE OF status ON public.support_tickets
FOR EACH ROW EXECUTE FUNCTION public.enqueue_support_resolved_notification();

-- Existing roles keep only their established transition authority. Trigger functions are not callable directly.
REVOKE EXECUTE ON FUNCTION public.normalize_customer_lifecycle_notification(),
  public.route_customer_notification_delivery(),
  public.enqueue_claim_expiry_notification(),
  public.enqueue_cashback_lifecycle_notifications(),
  public.enqueue_withdrawal_lifecycle_notification(),
  public.enqueue_support_reply_notification(),
  public.enqueue_support_resolved_notification(),
  admin_actions_api.enqueue_replacement_required_notification()
FROM PUBLIC,cashly_runtime,admin_actions,admin_readonly,bot_replacement_actions;

REVOKE CREATE ON SCHEMA public FROM admin_action_executor;
