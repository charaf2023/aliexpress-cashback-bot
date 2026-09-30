-- Phase 3E.1: finance-only, immutable funding lifecycle.
ALTER TABLE public.funding_batches
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS external_reference text;
ALTER TABLE public.funding_batch_items
  ADD COLUMN IF NOT EXISTS source_commission_snapshot numeric,
  ADD COLUMN IF NOT EXISTS commission_basis_snapshot text,
  ADD COLUMN IF NOT EXISTS settled_at_snapshot timestamptz,
  ADD COLUMN IF NOT EXISTS reservation_state text NOT NULL DEFAULT 'active';
UPDATE public.funding_batch_items f SET reservation_state=CASE b.status WHEN 'confirmed' THEN 'funded' WHEN 'cancelled' THEN 'released' ELSE 'active' END
  FROM public.funding_batches b WHERE b.id=f.funding_batch_id;
ALTER TABLE public.funding_batch_items ADD CONSTRAINT funding_batch_items_reservation_state_valid
  CHECK (reservation_state IN ('active','funded','released'));
ALTER TABLE public.funding_batch_items DROP CONSTRAINT IF EXISTS funding_batch_items_cashback_item_id_unique;
CREATE UNIQUE INDEX funding_batch_items_cashback_active_unique ON public.funding_batch_items(cashback_item_id)
  WHERE reservation_state IN ('active','funded');

CREATE OR REPLACE FUNCTION admin_actions_api.guard_funding_snapshot_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
BEGIN
  IF ROW(NEW.funding_batch_id,NEW.cashback_item_id,NEW.cashback_amount,NEW.currency,
      NEW.source_commission_snapshot,NEW.commission_basis_snapshot,NEW.settled_at_snapshot,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.funding_batch_id,OLD.cashback_item_id,OLD.cashback_amount,OLD.currency,
      OLD.source_commission_snapshot,OLD.commission_basis_snapshot,OLD.settled_at_snapshot,OLD.created_at)
    OR NOT (OLD.reservation_state=NEW.reservation_state
      OR (OLD.reservation_state='active' AND NEW.reservation_state IN ('funded','released'))) THEN
    RAISE EXCEPTION 'funding snapshot is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END; $$;
ALTER FUNCTION admin_actions_api.guard_funding_snapshot_update() OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.guard_funding_snapshot_update() FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
DROP TRIGGER IF EXISTS funding_batch_items_snapshot_immutable ON public.funding_batch_items;
CREATE TRIGGER funding_batch_items_snapshot_immutable BEFORE UPDATE ON public.funding_batch_items
  FOR EACH ROW EXECUTE FUNCTION admin_actions_api.guard_funding_snapshot_update();

GRANT SELECT, INSERT ON public.funding_batches TO admin_action_executor;
REVOKE UPDATE ON public.funding_batches FROM admin_action_executor;
GRANT UPDATE (status,net_received_amount,received_at,external_reference,funded_cashback_total,
  item_count,confirmed_at,cancelled_at,cancellation_reason,updated_at)
  ON public.funding_batches TO admin_action_executor;
GRANT SELECT, INSERT ON public.funding_batch_items TO admin_action_executor;
REVOKE UPDATE ON public.funding_batch_items FROM admin_action_executor;
GRANT UPDATE (id, reservation_state) ON public.funding_batch_items TO admin_action_executor;
GRANT UPDATE (state, funded_at, updated_at) ON public.cashback_items TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.funding_batches_id_seq,
  public.funding_batch_items_id_seq, public.customer_notification_outbox_id_seq TO admin_action_executor;
GRANT INSERT ON public.customer_notification_outbox TO admin_action_executor;

CREATE OR REPLACE FUNCTION admin_actions_api.create_funding_draft(
  p_currency text, p_cashback_item_ids integer[], p_actor_subject text,
  p_actor_email text, p_actor_role text, p_request_id text,
  p_idempotency_key text, p_reason text
)
RETURNS TABLE(result_code text, batch_id integer, currency text, item_count integer, total numeric)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_currency text := upper(btrim(p_currency)); v_id integer; v_batch integer;
  v_count integer; v_total numeric; v_idem integer; v_status text;
BEGIN
  IF v_currency !~ '^[A-Z]{3,12}$' OR p_cashback_item_ids IS NULL
    OR cardinality(p_cashback_item_ids) NOT BETWEEN 1 AND 500 OR array_ndims(p_cashback_item_ids)<>1
    OR array_length(p_cashback_item_ids,1) <> cardinality(ARRAY(SELECT DISTINCT unnest(p_cashback_item_ids)))
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid funding draft request' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':',p_actor_subject,'funding.create',p_idempotency_key),0));
  SELECT i.id,i.status INTO v_idem,v_status FROM admin_actions_api.admin_action_idempotency i
    WHERE i.actor_subject=p_actor_subject AND i.action_type='funding.create'
      AND i.target_type='funding_batch' AND i.idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_idem IS NOT NULL THEN
    SELECT a.target_reference::integer INTO v_batch FROM admin_actions_api.admin_action_audit a
      WHERE a.actor_subject=p_actor_subject AND a.action_type='funding.create' AND a.idempotency_key=p_idempotency_key
        AND a.outcome='completed' ORDER BY a.id DESC LIMIT 1;
    IF v_batch IS NOT NULL THEN
      SELECT count(*)::integer,coalesce(sum(f.cashback_amount),0) INTO v_count,v_total
        FROM public.funding_batch_items f WHERE f.funding_batch_id=v_batch;
      RETURN QUERY SELECT 'duplicate'::text,v_batch,v_currency,v_count,v_total; RETURN;
    END IF;
    RETURN QUERY SELECT 'conflict'::text,NULL::integer,v_currency,0,0::numeric; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'funding.create','funding_batch','new',p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;

  -- Lock parent orders in the exact shared reconciliation order, then lock items by ID.
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended('order-reconciliation:'||q.order_id,0))
    FROM (SELECT DISTINCT c.order_id FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id
          WHERE ci.id=ANY(p_cashback_item_ids) ORDER BY c.order_id) q;
  PERFORM ci.id FROM public.cashback_items ci WHERE ci.id=ANY(p_cashback_item_ids) ORDER BY ci.id FOR UPDATE;
  IF (SELECT count(*) FROM public.cashback_items WHERE id=ANY(p_cashback_item_ids)) <> cardinality(p_cashback_item_ids)
    OR EXISTS (
      SELECT 1 FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id
      LEFT JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
      WHERE ci.id=ANY(p_cashback_item_ids) AND (
        ci.state<>'settled_waiting_withdrawal' OR ci.source_currency IS DISTINCT FROM v_currency
        OR ci.cashback_amount IS NULL OR ci.cashback_amount<=0 OR ci.cashback_amount='NaN'::numeric
        OR ci.cashback_amount='Infinity'::numeric OR ci.settled_at IS NULL
        OR ci.source_commission IS NULL OR ci.source_commission<0 OR ci.source_commission='NaN'::numeric
        OR ci.source_commission>='Infinity'::numeric
        OR ci.cashback_amount IS DISTINCT FROM ci.source_commission*ci.customer_share_bps/10000
        OR ao.sub_order_id IS NULL OR ao.order_id IS DISTINCT FROM c.order_id
        OR ao.tracking_id IS NULL OR c.user_id IS NULL
        OR EXISTS (SELECT 1 FROM public.withdrawal_request_items w WHERE w.cashback_item_id=ci.id)
        OR EXISTS (SELECT 1 FROM order_reconciliation_api.order_financial_reconciliation_conflicts x
          WHERE x.cashback_item_id=ci.id AND x.review_status IN ('open','acknowledged'))
        OR EXISTS (SELECT 1 FROM public.funding_batch_items f WHERE f.cashback_item_id=ci.id AND f.reservation_state IN ('active','funded'))
      )
    ) THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,completed_at=clock_timestamp() WHERE id=v_idem;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,error_category)
      VALUES(p_actor_subject,p_actor_email,'finance','funding.create','funding_batch','new',p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected','ineligible_or_inconsistent_items');
    RETURN QUERY SELECT 'conflict'::text,NULL::integer,v_currency,0,0::numeric; RETURN;
  END IF;
  SELECT count(*)::integer,coalesce(sum(ci.cashback_amount),0) INTO v_count,v_total
    FROM public.cashback_items ci WHERE ci.id=ANY(p_cashback_item_ids);
  INSERT INTO public.funding_batches(status,source,currency,eligibility_cutoff_at,item_count,note)
    VALUES('draft','aliexpress',v_currency,clock_timestamp(),v_count,left(btrim(p_reason),500)) RETURNING id INTO v_batch;
  INSERT INTO public.funding_batch_items(funding_batch_id,cashback_item_id,cashback_amount,currency,
      source_commission_snapshot,commission_basis_snapshot,settled_at_snapshot)
    SELECT v_batch,ci.id,ci.cashback_amount,v_currency,ci.source_commission,ci.commission_basis_field,ci.settled_at
      FROM public.cashback_items ci WHERE ci.id=ANY(p_cashback_item_ids) ORDER BY ci.id;
  UPDATE admin_actions_api.admin_action_idempotency SET target_reference=v_batch::text WHERE id=v_idem;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,after_state)
    VALUES(p_actor_subject,p_actor_email,'finance','funding.create','funding_batch',v_batch::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed','draft');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=clock_timestamp() WHERE id=v_idem;
  RETURN QUERY SELECT 'created'::text,v_batch,v_currency,v_count,v_total;
END; $$;

CREATE OR REPLACE FUNCTION admin_actions_api.confirm_funding_received(
  p_batch_id integer,p_net_received_amount numeric,p_external_reference text,
  p_confirm_funds_received boolean,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text
)
RETURNS TABLE(result_code text,batch_id integer,resulting_status text,currency text,funded_total numeric,item_count integer,confirmed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE b public.funding_batches%ROWTYPE; v_total numeric; v_count integer; v_idem integer; v_idem_status text;
  v_notification_count integer; v_now timestamptz:=clock_timestamp(); v_conflicts integer;
BEGIN
  IF p_batch_id IS NULL OR p_batch_id<1 OR p_net_received_amount IS NULL OR p_net_received_amount<0
    OR p_net_received_amount='NaN'::numeric OR p_net_received_amount='Infinity'::numeric
    OR p_external_reference IS NULL OR length(btrim(p_external_reference)) NOT BETWEEN 1 AND 200
    OR p_external_reference ~ '[[:cntrl:]]' OR p_confirm_funds_received IS DISTINCT FROM true
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256 OR p_actor_role<>'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid funding confirmation request' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','funding.batch',p_batch_id::text),0));
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':',p_actor_subject,'funding.confirm',p_batch_id::text,p_idempotency_key),0));
  SELECT i.id,i.status INTO v_idem,v_idem_status FROM admin_actions_api.admin_action_idempotency i
    WHERE i.actor_subject=p_actor_subject AND i.action_type='funding.confirm' AND i.target_type='funding_batch'
      AND i.target_reference=p_batch_id::text AND i.idempotency_key=p_idempotency_key FOR UPDATE;
  SELECT * INTO b FROM public.funding_batches WHERE id=p_batch_id FOR UPDATE;
  IF v_idem IS NOT NULL AND v_idem_status='completed' THEN
    RETURN QUERY SELECT 'duplicate'::text,b.id,b.status,b.currency,b.funded_cashback_total,b.item_count,b.confirmed_at; RETURN;
  END IF;
  IF b.id IS NULL OR b.status<>'draft' THEN
    RETURN QUERY SELECT CASE WHEN b.id IS NULL THEN 'not_found' ELSE 'conflict' END::text,b.id,b.status,b.currency,b.funded_cashback_total,b.item_count,b.confirmed_at; RETURN;
  END IF;
  IF v_idem IS NOT NULL THEN
    RETURN QUERY SELECT 'conflict'::text,b.id,b.status,b.currency,b.funded_cashback_total,b.item_count,b.confirmed_at; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'funding.confirm','funding_batch',p_batch_id::text,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended('order-reconciliation:'||q.order_id,0))
    FROM (SELECT DISTINCT c.order_id FROM public.funding_batch_items f JOIN public.cashback_items ci ON ci.id=f.cashback_item_id
          JOIN public.cashback_claims c ON c.id=ci.claim_id WHERE f.funding_batch_id=p_batch_id ORDER BY c.order_id) q;
  PERFORM ci.id FROM public.funding_batch_items f JOIN public.cashback_items ci ON ci.id=f.cashback_item_id
    WHERE f.funding_batch_id=p_batch_id ORDER BY ci.id FOR UPDATE OF ci;
  SELECT count(*)::integer,coalesce(sum(f.cashback_amount),0) INTO v_count,v_total
    FROM public.funding_batch_items f WHERE f.funding_batch_id=p_batch_id AND f.reservation_state='active';
  SELECT count(*)::integer INTO v_conflicts FROM public.funding_batch_items f
    JOIN order_reconciliation_api.order_financial_reconciliation_conflicts x ON x.cashback_item_id=f.cashback_item_id
    WHERE f.funding_batch_id=p_batch_id AND x.review_status IN ('open','acknowledged');
  IF v_count=0 OR v_count<>b.item_count OR v_total<=0 OR v_total>p_net_received_amount OR v_conflicts>0
    OR EXISTS(SELECT 1 FROM public.funding_batch_items f JOIN public.cashback_items ci ON ci.id=f.cashback_item_id
       JOIN public.cashback_claims c ON c.id=ci.claim_id LEFT JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
       WHERE f.funding_batch_id=p_batch_id AND (f.reservation_state<>'active' OR ci.state<>'settled_waiting_withdrawal'
         OR ci.source_currency IS DISTINCT FROM b.currency OR f.currency IS DISTINCT FROM b.currency
         OR f.cashback_amount IS DISTINCT FROM ci.cashback_amount OR f.source_commission_snapshot IS DISTINCT FROM ci.source_commission
         OR f.commission_basis_snapshot IS DISTINCT FROM ci.commission_basis_field OR f.settled_at_snapshot IS DISTINCT FROM ci.settled_at
         OR ci.cashback_amount<=0 OR ci.source_commission IS NULL OR ci.source_commission<0
         OR ci.source_commission='NaN'::numeric OR ci.source_commission>='Infinity'::numeric
         OR ci.cashback_amount IS DISTINCT FROM ci.source_commission*ci.customer_share_bps/10000
         OR ao.order_id IS DISTINCT FROM c.order_id OR c.user_id IS NULL
         OR EXISTS(SELECT 1 FROM public.withdrawal_request_items w WHERE w.cashback_item_id=ci.id)
         OR EXISTS(SELECT 1 FROM public.funding_batch_items other WHERE other.cashback_item_id=ci.id AND other.id<>f.id AND other.reservation_state IN ('active','funded')))) THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,completed_at=v_now WHERE id=v_idem;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,error_category)
      VALUES(p_actor_subject,p_actor_email,'finance','funding.confirm','funding_batch',p_batch_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'rejected','draft','funding_readiness_conflict');
    RETURN QUERY SELECT 'conflict'::text,b.id,b.status,b.currency,b.funded_cashback_total,b.item_count,b.confirmed_at; RETURN;
  END IF;
  UPDATE public.funding_batch_items SET reservation_state='funded'
    WHERE funding_batch_id=p_batch_id AND reservation_state='active';
  GET DIAGNOSTICS v_notification_count=ROW_COUNT;
  IF v_notification_count<>v_count THEN RAISE EXCEPTION 'funding snapshot transition failed' USING ERRCODE='40001'; END IF;
  UPDATE public.cashback_items ci SET state='available',funded_at=v_now,updated_at=v_now
    FROM public.funding_batch_items f WHERE f.funding_batch_id=p_batch_id AND f.cashback_item_id=ci.id AND ci.state='settled_waiting_withdrawal';
  GET DIAGNOSTICS v_notification_count = ROW_COUNT;
  IF v_notification_count<>v_count THEN RAISE EXCEPTION 'funding item transition failed' USING ERRCODE='40001'; END IF;
  -- Existing cashback_available notification semantics, deduped by claim and funding batch.
  INSERT INTO public.customer_notification_outbox(user_id,event_type,dedupe_key,payload,status,available_at)
    SELECT c.user_id,'cashback_available','cashback_available:'||c.id::text||':'||p_batch_id::text,
      jsonb_build_object('kind','available','orderSuffix',right(c.order_id,4),
        'amount',sum(f.cashback_amount)::text,
        'partial',EXISTS(SELECT 1 FROM public.cashback_items remain WHERE remain.claim_id=c.id AND remain.state IN ('pending','settled_waiting_withdrawal')))::text,
      'pending',v_now
    FROM public.funding_batch_items f JOIN public.cashback_items ci ON ci.id=f.cashback_item_id
      JOIN public.cashback_claims c ON c.id=ci.claim_id WHERE f.funding_batch_id=p_batch_id
    GROUP BY c.id,c.user_id,c.order_id
    ON CONFLICT(dedupe_key) DO NOTHING;
  IF EXISTS (
    SELECT 1 FROM (SELECT DISTINCT c.id,c.user_id FROM public.funding_batch_items f
      JOIN public.cashback_items ci ON ci.id=f.cashback_item_id JOIN public.cashback_claims c ON c.id=ci.claim_id
      WHERE f.funding_batch_id=p_batch_id) expected
    WHERE NOT EXISTS (SELECT 1 FROM public.customer_notification_outbox n
      WHERE n.dedupe_key='cashback_available:'||expected.id::text||':'||p_batch_id::text
        AND n.user_id=expected.user_id AND n.event_type='cashback_available')
  ) THEN RAISE EXCEPTION 'funding notification enqueue failed' USING ERRCODE='40001'; END IF;
  UPDATE public.funding_batches SET status='confirmed',net_received_amount=p_net_received_amount,
    received_at=v_now,external_reference=left(btrim(p_external_reference),200),funded_cashback_total=v_total,
    item_count=v_count,confirmed_at=v_now,updated_at=v_now WHERE id=p_batch_id AND status='draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'funding batch transition failed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,'finance','funding.confirm','funding_batch',p_batch_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed','draft','confirmed');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'confirmed'::text,p_batch_id,'confirmed'::text,b.currency,v_total,v_count,v_now;
END; $$;

CREATE OR REPLACE FUNCTION admin_actions_api.cancel_funding_draft(
  p_batch_id integer,p_actor_subject text,p_actor_email text,p_actor_role text,
  p_request_id text,p_idempotency_key text,p_reason text
)
RETURNS TABLE(result_code text,batch_id integer,resulting_status text,cancelled_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE b public.funding_batches%ROWTYPE; v_idem integer; v_status text; v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_batch_id IS NULL OR p_batch_id<1 OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role<>'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid funding cancellation request' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws(':','funding.batch',p_batch_id::text),0));
  SELECT id,status INTO v_idem,v_status FROM admin_actions_api.admin_action_idempotency
    WHERE actor_subject=p_actor_subject AND action_type='funding.cancel' AND target_type='funding_batch'
      AND target_reference=p_batch_id::text AND idempotency_key=p_idempotency_key FOR UPDATE;
  SELECT * INTO b FROM public.funding_batches WHERE id=p_batch_id FOR UPDATE;
  IF v_idem IS NOT NULL AND v_status='completed' THEN
    RETURN QUERY SELECT 'duplicate'::text,b.id,b.status,b.cancelled_at; RETURN; END IF;
  IF b.id IS NULL OR b.status<>'draft' THEN
    RETURN QUERY SELECT CASE WHEN b.id IS NULL THEN 'not_found' ELSE 'conflict' END::text,b.id,b.status,NULL::timestamptz; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
    VALUES(p_actor_subject,'funding.cancel','funding_batch',p_batch_id::text,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  UPDATE public.funding_batch_items SET reservation_state='released'
    WHERE funding_batch_id=p_batch_id AND reservation_state='active';
  UPDATE public.funding_batches SET status='cancelled',cancelled_at=v_now,cancellation_reason=left(btrim(p_reason),500),updated_at=v_now WHERE id=p_batch_id AND status='draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'funding batch transition failed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,'finance','funding.cancel','funding_batch',p_batch_id::text,p_request_id,p_idempotency_key,left(btrim(p_reason),500),'completed','draft','cancelled');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'cancelled'::text,p_batch_id,'cancelled'::text,v_now;
END; $$;

ALTER FUNCTION admin_actions_api.create_funding_draft(text,integer[],text,text,text,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.confirm_funding_received(integer,numeric,text,boolean,text,text,text,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.cancel_funding_draft(integer,text,text,text,text,text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.create_funding_draft(text,integer[],text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.confirm_funding_received(integer,numeric,text,boolean,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.cancel_funding_draft(integer,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.create_funding_draft(text,integer[],text,text,text,text,text,text) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.confirm_funding_received(integer,numeric,text,boolean,text,text,text,text,text,text) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.cancel_funding_draft(integer,text,text,text,text,text,text) TO admin_actions;

CREATE OR REPLACE VIEW admin_actions_api.funding_action_audit_safe AS
SELECT id,occurred_at,actor_email,actor_role,action_type,target_reference,request_id,reason,outcome,before_state,after_state,error_category
FROM admin_actions_api.admin_action_audit WHERE action_type IN ('funding.create','funding.confirm','funding.cancel') AND target_type='funding_batch';
ALTER VIEW admin_actions_api.funding_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.funding_action_audit_safe FROM PUBLIC,admin_actions;
GRANT SELECT ON admin_actions_api.funding_action_audit_safe TO admin_readonly;
