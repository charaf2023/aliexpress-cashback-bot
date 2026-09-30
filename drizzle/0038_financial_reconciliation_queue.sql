-- Phase 3D.4: durable, finance-reviewed visibility for provider divergence
-- after cashback has crossed the financial mutation boundary.

CREATE TABLE order_reconciliation_api.order_financial_reconciliation_conflicts (
  id bigserial PRIMARY KEY,
  claim_id integer NOT NULL REFERENCES public.cashback_claims(id) ON DELETE RESTRICT,
  parent_order_id text NOT NULL,
  sub_order_id text NOT NULL REFERENCES public.affiliate_orders(sub_order_id) ON DELETE RESTRICT,
  cashback_item_id integer NOT NULL REFERENCES public.cashback_items(id) ON DELETE RESTRICT,
  customer_id integer NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  conflict_type text NOT NULL CHECK (conflict_type IN (
    'provider_invalid_after_funding',
    'provider_reversal_after_reservation',
    'provider_reversal_after_payment',
    'commission_reduced_after_funding',
    'settlement_amount_changed_after_funding',
    'settlement_currency_changed_after_funding'
  )),
  provider_status text NOT NULL,
  cashback_state text NOT NULL CHECK (cashback_state IN ('available','reserved_for_withdrawal','paid')),
  committed_cashback_amount numeric CHECK (
    committed_cashback_amount IS NULL OR (
      committed_cashback_amount >= 0 AND committed_cashback_amount <> 'NaN'::numeric
      AND committed_cashback_amount < 'Infinity'::numeric
    )
  ),
  committed_currency text CHECK (
    committed_currency IS NULL OR length(btrim(committed_currency)) BETWEEN 1 AND 12
  ),
  committed_source_commission numeric CHECK (
    committed_source_commission IS NULL OR (
      committed_source_commission >= 0 AND committed_source_commission <> 'NaN'::numeric
      AND committed_source_commission < 'Infinity'::numeric
    )
  ),
  provider_source_commission numeric CHECK (
    provider_source_commission IS NULL OR (
      provider_source_commission >= 0 AND provider_source_commission <> 'NaN'::numeric
      AND provider_source_commission < 'Infinity'::numeric
    )
  ),
  provider_cashback_equivalent numeric CHECK (
    provider_cashback_equivalent IS NULL OR (
      provider_cashback_equivalent >= 0 AND provider_cashback_equivalent <> 'NaN'::numeric
      AND provider_cashback_equivalent < 'Infinity'::numeric
    )
  ),
  provider_currency text CHECK (
    provider_currency IS NULL OR length(btrim(provider_currency)) BETWEEN 1 AND 12
  ),
  first_detection_source text NOT NULL CHECK (first_detection_source IN ('scheduled','manual_future')),
  last_detection_source text NOT NULL CHECK (last_detection_source IN ('scheduled','manual_future')),
  review_status text NOT NULL DEFAULT 'open' CHECK (review_status IN ('open','acknowledged','resolved_external')),
  first_detected_at timestamptz NOT NULL,
  last_observed_at timestamptz NOT NULL CHECK (last_observed_at >= first_detected_at),
  acknowledged_at timestamptz,
  acknowledged_by_subject text,
  acknowledged_by_email text,
  acknowledgement_note text,
  resolved_external_at timestamptz,
  resolved_external_by_subject text,
  resolved_external_by_email text,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT order_financial_conflict_logical_unique UNIQUE (cashback_item_id, conflict_type)
);
CREATE INDEX order_financial_conflicts_queue_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(review_status, first_detected_at, id);
CREATE INDEX order_financial_conflicts_parent_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(parent_order_id, id);
CREATE INDEX order_financial_conflicts_filter_idx
  ON order_reconciliation_api.order_financial_reconciliation_conflicts(conflict_type, cashback_state, provider_status, last_detection_source);
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts OWNER TO admin_action_executor;
ALTER SEQUENCE order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

CREATE TABLE order_reconciliation_api.order_financial_reconciliation_reviews (
  id bigserial PRIMARY KEY,
  conflict_id bigint NOT NULL REFERENCES order_reconciliation_api.order_financial_reconciliation_conflicts(id) ON DELETE RESTRICT,
  idempotency_id integer NOT NULL UNIQUE REFERENCES admin_actions_api.admin_action_idempotency(id) ON DELETE RESTRICT,
  review_action text NOT NULL CHECK (review_action IN ('acknowledge','resolve_external')),
  previous_status text NOT NULL CHECK (previous_status IN ('open','acknowledged')),
  resulting_status text NOT NULL CHECK (resulting_status IN ('acknowledged','resolved_external')),
  actor_subject text NOT NULL,
  actor_email text,
  actor_role text NOT NULL CHECK (actor_role = 'finance'),
  request_id text NOT NULL,
  reason text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX order_financial_reviews_conflict_idx
  ON order_reconciliation_api.order_financial_reconciliation_reviews(conflict_id, reviewed_at DESC, id DESC);
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_reviews OWNER TO admin_action_executor;
ALTER SEQUENCE order_reconciliation_api.order_financial_reconciliation_reviews_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON TABLE order_reconciliation_api.order_financial_reconciliation_reviews
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

CREATE VIEW order_reconciliation_api.order_financial_reconciliation_conflicts_safe AS
SELECT c.id, c.claim_id, c.parent_order_id, c.sub_order_id, c.cashback_item_id,
  c.customer_id, c.conflict_type, c.provider_status, c.cashback_state,
  c.committed_cashback_amount, c.committed_currency,
  c.committed_source_commission, c.provider_source_commission,
  c.provider_cashback_equivalent, c.provider_currency,
  CASE WHEN c.provider_cashback_equivalent IS NOT NULL
      AND c.committed_cashback_amount IS NOT NULL
      AND c.provider_currency IS NOT DISTINCT FROM c.committed_currency
    THEN c.provider_cashback_equivalent - c.committed_cashback_amount
    ELSE NULL END AS cashback_difference,
  (c.provider_cashback_equivalent IS NOT NULL
    AND c.committed_cashback_amount IS NOT NULL
    AND c.provider_currency IS NOT DISTINCT FROM c.committed_currency) AS amounts_comparable,
  c.first_detection_source, c.last_detection_source, c.review_status,
  c.first_detected_at, c.last_observed_at, c.acknowledged_at,
  c.acknowledged_by_email, c.acknowledgement_note,
  c.resolved_external_at, c.resolved_external_by_email, c.resolution_note,
  c.created_at, c.updated_at
FROM order_reconciliation_api.order_financial_reconciliation_conflicts c;
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_conflicts_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_conflicts_safe
  FROM PUBLIC, admin_actions, bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_conflicts_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.order_financial_reconciliation_reviews_safe AS
SELECT r.conflict_id, r.review_action, r.previous_status, r.resulting_status,
  r.actor_email, r.actor_role, r.request_id, r.reason, r.reviewed_at
FROM order_reconciliation_api.order_financial_reconciliation_reviews r;
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_reviews_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_reviews_safe
  FROM PUBLIC, admin_actions, bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_reviews_safe TO admin_readonly;

CREATE VIEW order_reconciliation_api.order_financial_reconciliation_audit_safe AS
SELECT a.target_reference AS conflict_reference, a.actor_email, a.actor_role,
  a.action_type, a.request_id, a.reason, a.outcome, a.before_state,
  a.after_state, a.error_category, a.occurred_at
FROM admin_actions_api.admin_action_audit a
WHERE a.action_type IN (
  'financial_reconciliation.detected',
  'financial_reconciliation.acknowledged',
  'financial_reconciliation.resolved_external'
);
ALTER VIEW order_reconciliation_api.order_financial_reconciliation_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON order_reconciliation_api.order_financial_reconciliation_audit_safe
  FROM PUBLIC, admin_actions, bot_replacement_actions;
GRANT SELECT ON order_reconciliation_api.order_financial_reconciliation_audit_safe TO admin_readonly;

GRANT SELECT, INSERT, UPDATE ON order_reconciliation_api.order_financial_reconciliation_conflicts
  TO admin_action_executor;
GRANT SELECT, INSERT ON order_reconciliation_api.order_financial_reconciliation_reviews
  TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE
  order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq,
  order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  TO admin_action_executor;

CREATE FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  p_event_id bigint,
  p_claim_id integer,
  p_parent_order_id text,
  p_sub_order_id text,
  p_cashback_item_id integer,
  p_customer_id integer,
  p_conflict_type text,
  p_provider_status text,
  p_cashback_state text,
  p_committed_cashback_amount numeric,
  p_committed_currency text,
  p_committed_source_commission numeric,
  p_provider_source_commission numeric,
  p_provider_cashback_equivalent numeric,
  p_provider_currency text,
  p_detection_source text,
  p_observed_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, order_reconciliation_api
AS $$
DECLARE
  v_existing order_reconciliation_api.order_financial_reconciliation_conflicts%ROWTYPE;
  v_conflict_id bigint;
  v_before_status text;
  v_after_status text;
  v_record_detection_audit boolean := false;
BEGIN
  IF p_event_id < 1 OR p_claim_id < 1 OR p_cashback_item_id < 1 OR p_customer_id < 1
     OR p_conflict_type NOT IN (
       'provider_invalid_after_funding','provider_reversal_after_reservation',
       'provider_reversal_after_payment','commission_reduced_after_funding',
       'settlement_amount_changed_after_funding','settlement_currency_changed_after_funding'
     )
     OR p_cashback_state NOT IN ('available','reserved_for_withdrawal','paid')
     OR p_detection_source NOT IN ('scheduled','manual_future')
     OR p_observed_at IS NULL THEN
    RAISE EXCEPTION 'invalid_financial_reconciliation_conflict';
  END IF;

  SELECT * INTO v_existing
  FROM order_reconciliation_api.order_financial_reconciliation_conflicts c
  WHERE c.cashback_item_id = p_cashback_item_id AND c.conflict_type = p_conflict_type
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO order_reconciliation_api.order_financial_reconciliation_conflicts(
      claim_id,parent_order_id,sub_order_id,cashback_item_id,customer_id,
      conflict_type,provider_status,cashback_state,committed_cashback_amount,
      committed_currency,committed_source_commission,provider_source_commission,
      provider_cashback_equivalent,provider_currency,first_detection_source,
      last_detection_source,first_detected_at,last_observed_at
    ) VALUES (
      p_claim_id,p_parent_order_id,p_sub_order_id,p_cashback_item_id,p_customer_id,
      p_conflict_type,p_provider_status,p_cashback_state,p_committed_cashback_amount,
      p_committed_currency,p_committed_source_commission,p_provider_source_commission,
      p_provider_cashback_equivalent,p_provider_currency,p_detection_source,
      p_detection_source,p_observed_at,p_observed_at
    ) RETURNING id, review_status INTO v_conflict_id, v_after_status;
    v_before_status := 'none';
    v_record_detection_audit := true;
  ELSIF p_observed_at > v_existing.last_observed_at THEN
    v_conflict_id := v_existing.id;
    v_before_status := v_existing.review_status;
    v_after_status := CASE WHEN v_existing.review_status='resolved_external' THEN 'open'
      ELSE v_existing.review_status END;
    v_record_detection_audit := v_existing.review_status='resolved_external';
    UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts SET
      provider_status=p_provider_status, cashback_state=p_cashback_state,
      committed_cashback_amount=p_committed_cashback_amount,
      committed_currency=p_committed_currency,
      committed_source_commission=p_committed_source_commission,
      provider_source_commission=p_provider_source_commission,
      provider_cashback_equivalent=p_provider_cashback_equivalent,
      provider_currency=p_provider_currency,last_detection_source=p_detection_source,
      last_observed_at=p_observed_at,review_status=v_after_status,
      updated_at=clock_timestamp()
    WHERE id=v_existing.id;
  ELSE
    RETURN;
  END IF;

  IF v_record_detection_audit THEN
  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
    request_id,idempotency_key,reason,outcome,before_state,after_state,error_category
  ) VALUES (
    'system:order-reconciliation',NULL,p_detection_source,
    'financial_reconciliation.detected','order_financial_reconciliation_conflict',
    v_conflict_id::text,concat('reconciliation:',p_event_id::text,':',v_conflict_id::text),
    NULL,'Provider observation conflicts with committed cashback','completed',
    concat('review_status=',v_before_status),
    concat('review_status=',v_after_status,';type=',p_conflict_type,
      ';cashback_state=',p_cashback_state,';source=',p_detection_source),
    p_conflict_type
  );
  END IF;
END;
$$;

CREATE FUNCTION order_reconciliation_api.detect_financial_reconciliation_conflicts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, order_reconciliation_api
AS $$
DECLARE
  v_item record;
  v_conflict_type text;
BEGIN
  FOR v_item IN
    SELECT c.id AS claim_id,c.order_id,c.user_id,ci.id AS cashback_item_id,
      ci.sub_order_id,ci.state,ci.cashback_amount,ci.source_currency,
      ci.source_commission,ci.customer_share_bps,ao.order_status,
      ao.estimated_finished_commission,ao.settled_currency
    FROM public.cashback_claims c
    JOIN public.cashback_items ci ON ci.claim_id=c.id
    JOIN public.affiliate_orders ao ON ao.sub_order_id=ci.sub_order_id
    WHERE c.order_id=NEW.parent_order_id
      AND ci.state IN ('available','reserved_for_withdrawal','paid')
      AND ao.last_synced_at=NEW.observed_at
    ORDER BY ci.id
  LOOP
    IF v_item.order_status='Invalid' THEN
      v_conflict_type := CASE v_item.state
        WHEN 'reserved_for_withdrawal' THEN 'provider_reversal_after_reservation'
        WHEN 'paid' THEN 'provider_reversal_after_payment'
        ELSE 'provider_invalid_after_funding' END;
      PERFORM order_reconciliation_api.record_financial_reconciliation_conflict(
        NEW.id,v_item.claim_id,v_item.order_id,v_item.sub_order_id,
        v_item.cashback_item_id,v_item.user_id,v_conflict_type,v_item.order_status,
        v_item.state,v_item.cashback_amount,v_item.source_currency,
        v_item.source_commission,v_item.estimated_finished_commission,
        CASE WHEN v_item.estimated_finished_commission IS NULL THEN NULL
          ELSE v_item.estimated_finished_commission*v_item.customer_share_bps/10000 END,
        v_item.settled_currency,NEW.source,NEW.observed_at
      );
    END IF;

    IF v_item.source_commission IS NOT NULL
       AND v_item.estimated_finished_commission IS NOT NULL
       AND v_item.source_commission IS DISTINCT FROM v_item.estimated_finished_commission THEN
      v_conflict_type := CASE
        WHEN v_item.estimated_finished_commission < v_item.source_commission
          THEN 'commission_reduced_after_funding'
        ELSE 'settlement_amount_changed_after_funding' END;
      PERFORM order_reconciliation_api.record_financial_reconciliation_conflict(
        NEW.id,v_item.claim_id,v_item.order_id,v_item.sub_order_id,
        v_item.cashback_item_id,v_item.user_id,v_conflict_type,v_item.order_status,
        v_item.state,v_item.cashback_amount,v_item.source_currency,
        v_item.source_commission,v_item.estimated_finished_commission,
        v_item.estimated_finished_commission*v_item.customer_share_bps/10000,
        v_item.settled_currency,NEW.source,NEW.observed_at
      );
    END IF;

    IF v_item.source_currency IS NOT NULL AND v_item.settled_currency IS NOT NULL
       AND v_item.source_currency IS DISTINCT FROM v_item.settled_currency THEN
      PERFORM order_reconciliation_api.record_financial_reconciliation_conflict(
        NEW.id,v_item.claim_id,v_item.order_id,v_item.sub_order_id,
        v_item.cashback_item_id,v_item.user_id,'settlement_currency_changed_after_funding',
        v_item.order_status,v_item.state,v_item.cashback_amount,v_item.source_currency,
        v_item.source_commission,v_item.estimated_finished_commission,NULL,
        v_item.settled_currency,NEW.source,NEW.observed_at
      );
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER order_reconciliation_financial_conflicts
AFTER INSERT ON order_reconciliation_api.order_reconciliation_events
FOR EACH ROW EXECUTE FUNCTION order_reconciliation_api.detect_financial_reconciliation_conflicts();

ALTER FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  bigint,integer,text,text,integer,integer,text,text,text,numeric,text,numeric,numeric,numeric,text,text,timestamptz
) OWNER TO admin_action_executor;
ALTER FUNCTION order_reconciliation_api.detect_financial_reconciliation_conflicts()
  OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION order_reconciliation_api.record_financial_reconciliation_conflict(
  bigint,integer,text,text,integer,integer,text,text,text,numeric,text,numeric,numeric,numeric,text,text,timestamptz
) FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON FUNCTION order_reconciliation_api.detect_financial_reconciliation_conflicts()
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

CREATE FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(
  p_conflict_id bigint,
  p_review_action text,
  p_actor_subject text,
  p_actor_email text,
  p_actor_role text,
  p_request_id text,
  p_idempotency_key text,
  p_reason text
)
RETURNS TABLE(result_code text,resulting_status text,reviewed_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_action_type text;
  v_reason text := btrim(p_reason);
  v_idempotency admin_actions_api.admin_action_idempotency%ROWTYPE;
  v_conflict order_reconciliation_api.order_financial_reconciliation_conflicts%ROWTYPE;
  v_review order_reconciliation_api.order_financial_reconciliation_reviews%ROWTYPE;
  v_resulting_status text;
  v_conflict_result text;
  v_parent_order_id text;
BEGIN
  IF p_conflict_id IS NULL OR p_conflict_id < 1
     OR p_review_action IS NULL OR p_review_action NOT IN ('acknowledge','resolve_external')
     OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
     OR p_actor_role IS DISTINCT FROM 'finance'
     OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
     OR v_reason IS NULL OR length(v_reason) NOT BETWEEN 3 AND 500 OR v_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_financial_reconciliation_review' USING ERRCODE='22023';
  END IF;
  v_action_type := CASE p_review_action WHEN 'acknowledge'
    THEN 'financial_reconciliation.acknowledged'
    ELSE 'financial_reconciliation.resolved_external' END;

  SELECT parent_order_id INTO v_parent_order_id
  FROM order_reconciliation_api.order_financial_reconciliation_conflicts
  WHERE id=p_conflict_id;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    CASE WHEN v_parent_order_id IS NULL
      THEN 'financial-reconciliation-review:'||p_conflict_id::text
      ELSE 'order-reconciliation:'||v_parent_order_id END,0
  ));
  SELECT * INTO v_idempotency FROM admin_actions_api.admin_action_idempotency i
  WHERE i.actor_subject=p_actor_subject AND i.action_type=v_action_type
    AND i.target_type='order_financial_reconciliation_conflict'
    AND i.target_reference=p_conflict_id::text AND i.idempotency_key=p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO v_review FROM order_reconciliation_api.order_financial_reconciliation_reviews r
    WHERE r.idempotency_id=v_idempotency.id;
    IF v_review.id IS NOT NULL THEN
      RETURN QUERY SELECT 'duplicate'::text,v_review.resulting_status,v_review.reviewed_at;
    ELSE
      SELECT review_status INTO v_resulting_status
      FROM order_reconciliation_api.order_financial_reconciliation_conflicts
      WHERE id=p_conflict_id;
      RETURN QUERY SELECT 'conflict'::text,v_resulting_status,v_idempotency.completed_at;
    END IF;
    RETURN;
  END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency(
    actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id
  ) VALUES (
    p_actor_subject,v_action_type,'order_financial_reconciliation_conflict',
    p_conflict_id::text,p_idempotency_key,'in_progress',p_request_id
  ) RETURNING * INTO v_idempotency;

  SELECT * INTO v_conflict
  FROM order_reconciliation_api.order_financial_reconciliation_conflicts c
  WHERE c.id=p_conflict_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=404,completed_at=v_now
      WHERE id=v_idempotency.id;
    INSERT INTO admin_actions_api.admin_action_audit(
      actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
      request_id,idempotency_key,reason,outcome,before_state,error_category
    ) VALUES (
      p_actor_subject,nullif(btrim(p_actor_email),''),p_actor_role,v_action_type,
      'order_financial_reconciliation_conflict',p_conflict_id::text,p_request_id,
      p_idempotency_key,v_reason,'rejected','missing','not_found'
    );
    RETURN QUERY SELECT 'not_found'::text,NULL::text,NULL::timestamptz;
    RETURN;
  END IF;

  v_conflict_result := CASE
    WHEN p_review_action='acknowledge' AND v_conflict.review_status='acknowledged' THEN 'already_acknowledged'
    WHEN p_review_action='acknowledge' AND v_conflict.review_status='resolved_external' THEN 'conflict'
    WHEN p_review_action='resolve_external' AND v_conflict.review_status='resolved_external' THEN 'already_resolved'
    ELSE NULL END;
  IF v_conflict_result IS NOT NULL THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,completed_at=v_now
      WHERE id=v_idempotency.id;
    INSERT INTO admin_actions_api.admin_action_audit(
      actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
      request_id,idempotency_key,reason,outcome,before_state,after_state,error_category
    ) VALUES (
      p_actor_subject,nullif(btrim(p_actor_email),''),p_actor_role,v_action_type,
      'order_financial_reconciliation_conflict',p_conflict_id::text,p_request_id,
      p_idempotency_key,v_reason,'rejected',v_conflict.review_status,
      v_conflict.review_status,v_conflict_result
    );
    RETURN QUERY SELECT v_conflict_result,v_conflict.review_status,NULL::timestamptz;
    RETURN;
  END IF;

  v_resulting_status := CASE p_review_action WHEN 'acknowledge' THEN 'acknowledged'
    ELSE 'resolved_external' END;
  UPDATE order_reconciliation_api.order_financial_reconciliation_conflicts SET
    review_status=v_resulting_status,updated_at=v_now,
    acknowledged_at=CASE WHEN p_review_action='acknowledge' THEN v_now ELSE acknowledged_at END,
    acknowledged_by_subject=CASE WHEN p_review_action='acknowledge' THEN p_actor_subject ELSE acknowledged_by_subject END,
    acknowledged_by_email=CASE WHEN p_review_action='acknowledge' THEN nullif(btrim(p_actor_email),'') ELSE acknowledged_by_email END,
    acknowledgement_note=CASE WHEN p_review_action='acknowledge' THEN v_reason ELSE acknowledgement_note END,
    resolved_external_at=CASE WHEN p_review_action='resolve_external' THEN v_now ELSE resolved_external_at END,
    resolved_external_by_subject=CASE WHEN p_review_action='resolve_external' THEN p_actor_subject ELSE resolved_external_by_subject END,
    resolved_external_by_email=CASE WHEN p_review_action='resolve_external' THEN nullif(btrim(p_actor_email),'') ELSE resolved_external_by_email END,
    resolution_note=CASE WHEN p_review_action='resolve_external' THEN v_reason ELSE resolution_note END
  WHERE id=p_conflict_id;

  INSERT INTO order_reconciliation_api.order_financial_reconciliation_reviews(
    conflict_id,idempotency_id,review_action,previous_status,resulting_status,
    actor_subject,actor_email,actor_role,request_id,reason,reviewed_at
  ) VALUES (
    p_conflict_id,v_idempotency.id,p_review_action,v_conflict.review_status,
    v_resulting_status,p_actor_subject,nullif(btrim(p_actor_email),''),p_actor_role,
    p_request_id,v_reason,v_now
  ) RETURNING * INTO v_review;
  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
    request_id,idempotency_key,reason,outcome,before_state,after_state
  ) VALUES (
    p_actor_subject,nullif(btrim(p_actor_email),''),p_actor_role,v_action_type,
    'order_financial_reconciliation_conflict',p_conflict_id::text,p_request_id,
    p_idempotency_key,v_reason,'completed',v_conflict.review_status,v_resulting_status
  );
  UPDATE admin_actions_api.admin_action_idempotency
    SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idempotency.id;
  RETURN QUERY SELECT CASE p_review_action WHEN 'acknowledge' THEN 'acknowledged'
    ELSE 'resolved_external' END,v_resulting_status,v_now;
END;
$$;

ALTER FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(
  bigint,text,text,text,text,text,text,text
) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(
  bigint,text,text,text,text,text,text,text
) FROM PUBLIC, admin_readonly, bot_replacement_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.review_order_financial_reconciliation_conflict(
  bigint,text,text,text,text,text,text,text
) TO admin_actions;
