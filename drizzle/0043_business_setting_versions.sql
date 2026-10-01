CREATE TABLE admin_actions_api.business_setting_versions (
  id serial PRIMARY KEY,
  setting_code text NOT NULL CHECK (setting_code IN ('minimum_withdrawal_usd','customer_share_bps')),
  numeric_value numeric(24,6),
  integer_value integer,
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  actor_subject text NOT NULL,
  actor_email text,
  actor_role text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT business_setting_versions_typed_value_check CHECK (
    (setting_code='minimum_withdrawal_usd' AND numeric_value > 0 AND numeric_value < 'Infinity'::numeric AND integer_value IS NULL)
    OR (setting_code='customer_share_bps' AND numeric_value IS NULL AND integer_value BETWEEN 0 AND 10000)
  ),
  CONSTRAINT business_setting_versions_period_check CHECK (effective_to IS NULL OR effective_to > effective_from)
);
--> statement-breakpoint
ALTER TABLE admin_actions_api.business_setting_versions OWNER TO admin_action_executor;
--> statement-breakpoint
ALTER SEQUENCE admin_actions_api.business_setting_versions_id_seq OWNER TO admin_action_executor;
--> statement-breakpoint
CREATE UNIQUE INDEX business_setting_one_current_version_idx
  ON admin_actions_api.business_setting_versions(setting_code) WHERE effective_to IS NULL;
--> statement-breakpoint
CREATE INDEX business_setting_history_idx
  ON admin_actions_api.business_setting_versions(setting_code,effective_from DESC,id DESC);
--> statement-breakpoint
REVOKE ALL ON admin_actions_api.business_setting_versions FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
--> statement-breakpoint
GRANT SELECT ON admin_actions_api.business_setting_versions TO admin_readonly,neondb_owner,admin_action_executor;
--> statement-breakpoint
GRANT INSERT ON admin_actions_api.business_setting_versions TO admin_action_executor;
--> statement-breakpoint
GRANT UPDATE(effective_to) ON admin_actions_api.business_setting_versions TO admin_action_executor;
--> statement-breakpoint
GRANT USAGE,SELECT ON SEQUENCE admin_actions_api.business_setting_versions_id_seq TO admin_action_executor;

--> statement-breakpoint
INSERT INTO admin_actions_api.business_setting_versions
  (setting_code,numeric_value,integer_value,effective_from,actor_subject,actor_role,reason,idempotency_key)
VALUES
  ('minimum_withdrawal_usd',5.000000,NULL,clock_timestamp(),'system:migration-0043','system','Seeded to preserve the deployed USD 5 minimum withdrawal rule.','migration-0043-minimum-seed'),
  ('customer_share_bps',NULL,3000,clock_timestamp(),'system:migration-0043','system','Seeded to preserve the deployed 30 percent customer commission share.','migration-0043-share-seed');

--> statement-breakpoint
ALTER TABLE public.withdrawal_requests
  ADD COLUMN minimum_withdrawal_setting_version_id integer;
--> statement-breakpoint
ALTER TABLE public.withdrawal_requests
  ADD CONSTRAINT withdrawal_requests_minimum_withdrawal_setting_version_id_business_setting_versions_id_fk
  FOREIGN KEY (minimum_withdrawal_setting_version_id)
  REFERENCES admin_actions_api.business_setting_versions(id);

--> statement-breakpoint
CREATE VIEW admin_actions_api.business_setting_current_safe AS
SELECT id AS version_id,setting_code,numeric_value,integer_value,effective_from,
  actor_email,actor_role,reason
FROM admin_actions_api.business_setting_versions WHERE effective_to IS NULL;
--> statement-breakpoint
ALTER VIEW admin_actions_api.business_setting_current_safe OWNER TO admin_action_executor;
--> statement-breakpoint
CREATE VIEW admin_actions_api.business_setting_history_safe AS
SELECT id AS version_id,setting_code,numeric_value,integer_value,effective_from,
  effective_to,actor_email,actor_role,reason,created_at
FROM admin_actions_api.business_setting_versions;
--> statement-breakpoint
ALTER VIEW admin_actions_api.business_setting_history_safe OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON admin_actions_api.business_setting_current_safe,admin_actions_api.business_setting_history_safe FROM PUBLIC,admin_actions;
--> statement-breakpoint
GRANT SELECT ON admin_actions_api.business_setting_current_safe,admin_actions_api.business_setting_history_safe TO admin_readonly,neondb_owner;
--> statement-breakpoint
GRANT USAGE ON SCHEMA admin_actions_api TO order_reconciliation_data_owner;
--> statement-breakpoint
GRANT SELECT ON admin_actions_api.business_setting_versions TO order_reconciliation_data_owner;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.record_business_setting_version(
  p_setting_code text,p_numeric_value numeric,p_integer_value integer,p_expected_version_id integer,
  p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text
) RETURNS TABLE(result_code text,version_id integer,numeric_value numeric,integer_value integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_current admin_actions_api.business_setting_versions%ROWTYPE; v_idem integer; v_idem_status text;
  v_new_id integer; v_now timestamptz:=clock_timestamp(); v_action text:='business_setting.update';
BEGIN
  IF p_setting_code NOT IN ('minimum_withdrawal_usd','customer_share_bps')
    OR p_expected_version_id IS NULL OR p_expected_version_id<1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role IS NULL OR p_actor_role<>'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR (p_setting_code='minimum_withdrawal_usd' AND (p_numeric_value IS NULL OR p_numeric_value<=0 OR p_numeric_value>'999999999999999999.999999'::numeric OR p_numeric_value<>round(p_numeric_value,6) OR p_integer_value IS NOT NULL))
    OR (p_setting_code='customer_share_bps' AND (p_integer_value NOT BETWEEN 0 AND 10000 OR p_numeric_value IS NOT NULL)) THEN
    RAISE EXCEPTION 'invalid business setting action' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business-setting:'||p_setting_code,0));
  SELECT id,status INTO v_idem,v_idem_status FROM admin_actions_api.admin_action_idempotency
   WHERE actor_subject=p_actor_subject AND action_type=v_action AND target_type=p_setting_code
    AND target_reference=p_expected_version_id::text AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_idem IS NOT NULL THEN
    SELECT * INTO v_current FROM admin_actions_api.business_setting_versions
     WHERE setting_code=p_setting_code AND idempotency_key=p_idempotency_key AND actor_subject=p_actor_subject;
    IF FOUND THEN
      RETURN QUERY SELECT 'duplicate'::text,v_current.id,v_current.numeric_value,v_current.integer_value; RETURN;
    END IF;
    SELECT * INTO v_current FROM admin_actions_api.business_setting_versions
     WHERE setting_code=p_setting_code AND effective_to IS NULL;
    IF v_idem_status='rejected' THEN
      RETURN QUERY SELECT 'stale'::text,v_current.id,v_current.numeric_value,v_current.integer_value; RETURN;
    END IF;
    RETURN QUERY SELECT 'duplicate'::text,v_current.id,v_current.numeric_value,v_current.integer_value; RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
   VALUES(p_actor_subject,v_action,p_setting_code,p_expected_version_id::text,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  SELECT * INTO v_current FROM admin_actions_api.business_setting_versions
   WHERE setting_code=p_setting_code AND effective_to IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'business setting is not seeded'; END IF;
  IF v_current.id<>p_expected_version_id THEN
    UPDATE admin_actions_api.admin_action_idempotency SET status='rejected',response_code=409,completed_at=v_now WHERE id=v_idem;
    INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state,error_category)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,v_action,p_setting_code,p_setting_code,p_request_id,p_idempotency_key,btrim(p_reason),'rejected','version='||v_current.id,'version='||v_current.id,'stale_version');
    RETURN QUERY SELECT 'stale'::text,v_current.id,v_current.numeric_value,v_current.integer_value; RETURN;
  END IF;
  UPDATE admin_actions_api.business_setting_versions SET effective_to=v_now WHERE id=v_current.id;
  INSERT INTO admin_actions_api.business_setting_versions(setting_code,numeric_value,integer_value,effective_from,actor_subject,actor_email,actor_role,reason,idempotency_key)
  VALUES(p_setting_code,p_numeric_value,p_integer_value,v_now,p_actor_subject,p_actor_email,p_actor_role,btrim(p_reason),p_idempotency_key)
  RETURNING id INTO v_new_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES(p_actor_subject,p_actor_email,p_actor_role,v_action,p_setting_code,p_setting_code,p_request_id,p_idempotency_key,btrim(p_reason),'completed',
    'version='||v_current.id||';value='||coalesce(v_current.numeric_value::text,v_current.integer_value::text),
    'version='||v_new_id||';value='||coalesce(p_numeric_value::text,p_integer_value::text));
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'updated'::text,v_new_id,p_numeric_value,p_integer_value;
END; $$;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.record_business_setting_version(text,numeric,integer,integer,text,text,text,text,text,text) OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.record_business_setting_version(text,numeric,integer,integer,text,text,text,text,text,text) FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.set_minimum_withdrawal_usd(
  p_value numeric,p_expected_version_id integer,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text
) RETURNS TABLE(result_code text,version_id integer,value numeric)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
  SELECT r.result_code,r.version_id,r.numeric_value FROM admin_actions_api.record_business_setting_version(
    'minimum_withdrawal_usd',p_value,NULL,p_expected_version_id,p_actor_subject,p_actor_email,p_actor_role,p_request_id,p_idempotency_key,p_reason) r
$$;
--> statement-breakpoint
CREATE FUNCTION admin_actions_api.set_customer_share_bps(
  p_value integer,p_expected_version_id integer,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text
) RETURNS TABLE(result_code text,version_id integer,value integer)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
  SELECT r.result_code,r.version_id,r.integer_value FROM admin_actions_api.record_business_setting_version(
    'customer_share_bps',NULL,p_value,p_expected_version_id,p_actor_subject,p_actor_email,p_actor_role,p_request_id,p_idempotency_key,p_reason) r
$$;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text) OWNER TO admin_action_executor;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text) OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text) FROM PUBLIC,admin_readonly,bot_replacement_actions;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_actions_api.set_minimum_withdrawal_usd(numeric,integer,text,text,text,text,text,text) TO admin_actions;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_actions_api.set_customer_share_bps(integer,integer,text,text,text,text,text,text) TO admin_actions;

--> statement-breakpoint
ALTER FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  RENAME TO reconcile_parent_order_legacy_share;
--> statement-breakpoint
REVOKE ALL ON FUNCTION order_reconciliation_api.reconcile_parent_order_legacy_share(text,timestamptz,text,text,integer,text,jsonb)
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION order_reconciliation_api.reconcile_parent_order_legacy_share(text,timestamptz,text,text,integer,text,jsonb)
  TO admin_action_executor;
--> statement-breakpoint
CREATE FUNCTION order_reconciliation_api.reconcile_parent_order(
  p_parent_order_id text,p_observed_at timestamptz,p_expected_tracking_id text,p_expected_ship_to_country text,
  p_customer_share_bps integer,p_source text,p_orders jsonb
) RETURNS TABLE(result_code text,claim_before text,claim_after text,changed_order_count integer,items_created integer,
  items_settled integer,items_cancelled integer,items_reversed integer,settlement_issues integer,warnings jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,order_reconciliation_api AS $$
DECLARE v_current_bps integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business-setting:customer_share_bps',0));
  SELECT integer_value INTO v_current_bps FROM admin_actions_api.business_setting_versions
   WHERE setting_code='customer_share_bps' AND effective_to IS NULL;
  IF v_current_bps IS NULL THEN RAISE EXCEPTION 'customer share setting unavailable'; END IF;
  RETURN QUERY SELECT * FROM order_reconciliation_api.reconcile_parent_order_legacy_share(
    p_parent_order_id,p_observed_at,p_expected_tracking_id,p_expected_ship_to_country,v_current_bps,p_source,p_orders);
END; $$;
--> statement-breakpoint
ALTER FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb) OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION order_reconciliation_api.reconcile_parent_order(text,timestamptz,text,text,integer,text,jsonb)
  TO neondb_owner;
--> statement-breakpoint
GRANT USAGE ON SCHEMA admin_actions_api TO admin_readonly,neondb_owner;
