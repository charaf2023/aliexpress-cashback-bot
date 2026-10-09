CREATE TABLE admin_actions_api.feature_control_versions (
  id serial PRIMARY KEY,
  feature_id text NOT NULL CHECK (feature_id IN (
    'CUSTOMER_MUTATIONS','SHOP_LINK_GENERATION','ORDER_CLAIM_SUBMISSION',
    'SUPPORT_TICKET_CREATION','SUPPORT_REPLIES','WITHDRAWAL_SUBMISSION',
    'PAYOUT_DESTINATION_REPLACEMENT'
  )),
  enabled boolean NOT NULL,
  effective_at timestamptz NOT NULL,
  effective_to timestamptz,
  disabled_until timestamptz,
  actor_subject text NOT NULL,
  actor_email text,
  actor_role text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  incident_reference text CHECK (incident_reference IS NULL OR length(incident_reference) BETWEEN 1 AND 128),
  idempotency_key text NOT NULL,
  transition_source text NOT NULL CHECK (transition_source IN ('manual','automatic','system')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT feature_control_versions_period_check CHECK (effective_to IS NULL OR effective_to > effective_at),
  CONSTRAINT feature_control_disabled_until_check CHECK (disabled_until IS NULL OR disabled_until > effective_at)
);
--> statement-breakpoint
ALTER TABLE admin_actions_api.feature_control_versions OWNER TO admin_action_executor;
--> statement-breakpoint
ALTER SEQUENCE admin_actions_api.feature_control_versions_id_seq OWNER TO admin_action_executor;
--> statement-breakpoint
CREATE UNIQUE INDEX feature_control_one_current_version_idx
  ON admin_actions_api.feature_control_versions(feature_id) WHERE effective_to IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX feature_control_idempotency_idx
  ON admin_actions_api.feature_control_versions(actor_subject,feature_id,idempotency_key);
--> statement-breakpoint
CREATE INDEX feature_control_history_idx
  ON admin_actions_api.feature_control_versions(feature_id,effective_at DESC,id DESC);
--> statement-breakpoint
REVOKE ALL ON admin_actions_api.feature_control_versions
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,cashly_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT ON admin_actions_api.feature_control_versions TO admin_action_executor;
--> statement-breakpoint
GRANT UPDATE(effective_to) ON admin_actions_api.feature_control_versions TO admin_action_executor;
--> statement-breakpoint
GRANT USAGE,SELECT ON SEQUENCE admin_actions_api.feature_control_versions_id_seq TO admin_action_executor;

--> statement-breakpoint
INSERT INTO admin_actions_api.feature_control_versions
  (feature_id,enabled,effective_at,actor_subject,actor_role,reason,idempotency_key,transition_source)
VALUES
  ('CUSTOMER_MUTATIONS',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-customer-mutations','system'),
  ('SHOP_LINK_GENERATION',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-shop','system'),
  ('ORDER_CLAIM_SUBMISSION',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-order-claim','system'),
  ('SUPPORT_TICKET_CREATION',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-support-create','system'),
  ('SUPPORT_REPLIES',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-support-reply','system'),
  ('WITHDRAWAL_SUBMISSION',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-withdrawal','system'),
  ('PAYOUT_DESTINATION_REPLACEMENT',true,clock_timestamp(),'system:migration-0057','system','Seeded enabled to preserve existing customer behavior.','migration-0057-replacement','system');

--> statement-breakpoint
CREATE FUNCTION cashly_runtime_api.read_feature_controls()
RETURNS TABLE(feature_id text,enabled boolean,version integer,effective_at timestamptz,disabled_until timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
  SELECT v.feature_id,v.enabled,v.id,v.effective_at,v.disabled_until
  FROM admin_actions_api.feature_control_versions AS v
  WHERE v.effective_to IS NULL
  ORDER BY v.feature_id
$$;
--> statement-breakpoint
ALTER FUNCTION cashly_runtime_api.read_feature_controls() OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION cashly_runtime_api.read_feature_controls()
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION cashly_runtime_api.read_feature_controls() TO cashly_runtime;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.read_feature_controls()
RETURNS TABLE(feature_id text,enabled boolean,version integer,effective_at timestamptz,disabled_until timestamptz,
  actor_subject text,actor_email text,actor_role text,reason text,incident_reference text,transition_source text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
  SELECT v.feature_id,v.enabled,v.id,v.effective_at,v.disabled_until,v.actor_subject,v.actor_email,v.actor_role,
    v.reason,v.incident_reference,v.transition_source
  FROM admin_actions_api.feature_control_versions AS v
  WHERE v.effective_to IS NULL
  ORDER BY v.feature_id
$$;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.read_feature_controls() OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.read_feature_controls()
  FROM PUBLIC,admin_actions,bot_replacement_actions,cashly_runtime,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_actions_api.read_feature_controls() TO admin_readonly;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.set_feature_control(
  p_feature_id text,p_enabled boolean,p_expected_version integer,
  p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,
  p_idempotency_key text,p_reason text,p_confirmed boolean
) RETURNS TABLE(result_code text,feature_id text,enabled boolean,version integer,effective_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_current admin_actions_api.feature_control_versions%ROWTYPE;
  v_existing admin_actions_api.feature_control_versions%ROWTYPE;
  v_idem integer;
  v_now timestamptz := clock_timestamp();
  v_new_id integer;
  v_action text := 'feature_control.change';
BEGIN
  IF p_feature_id NOT IN (
      'CUSTOMER_MUTATIONS','SHOP_LINK_GENERATION','ORDER_CLAIM_SUBMISSION',
      'SUPPORT_TICKET_CREATION','SUPPORT_REPLIES','WITHDRAWAL_SUBMISSION',
      'PAYOUT_DESTINATION_REPLACEMENT'
    )
    OR p_enabled IS NULL OR p_expected_version IS NULL OR p_expected_version < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 1 AND 256
    OR p_actor_role NOT IN ('operations','finance')
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR p_confirmed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid feature control action' USING ERRCODE='22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('feature-control:'||p_feature_id,0));

  SELECT v.* INTO v_existing
  FROM admin_actions_api.feature_control_versions AS v
  WHERE v.actor_subject=p_actor_subject AND v.feature_id=p_feature_id AND v.idempotency_key=p_idempotency_key;
  IF FOUND THEN
    RETURN QUERY SELECT 'duplicate'::text,v_existing.feature_id,v_existing.enabled,v_existing.id,v_existing.effective_at;
    RETURN;
  END IF;

  SELECT v.* INTO v_current
  FROM admin_actions_api.feature_control_versions AS v
  WHERE v.feature_id=p_feature_id AND v.effective_to IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'feature control is not seeded'; END IF;

  IF v_current.id<>p_expected_version THEN
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,
       idempotency_key,reason,outcome,before_state,after_state,error_category)
    VALUES
      (p_actor_subject,p_actor_email,p_actor_role,v_action,'feature_control',p_feature_id,p_request_id,
       p_idempotency_key,btrim(p_reason),'rejected','version='||v_current.id||';enabled='||v_current.enabled,
       'version='||v_current.id||';enabled='||v_current.enabled,'stale_version');
    RETURN QUERY SELECT 'stale'::text,v_current.feature_id,v_current.enabled,v_current.id,v_current.effective_at;
    RETURN;
  END IF;

  IF v_current.enabled=p_enabled THEN
    RETURN QUERY SELECT 'unchanged'::text,v_current.feature_id,v_current.enabled,v_current.id,v_current.effective_at;
    RETURN;
  END IF;

  UPDATE admin_actions_api.feature_control_versions SET effective_to=v_now WHERE id=v_current.id;
  INSERT INTO admin_actions_api.feature_control_versions
    (feature_id,enabled,effective_at,actor_subject,actor_email,actor_role,reason,idempotency_key,transition_source)
  VALUES
    (p_feature_id,p_enabled,v_now,p_actor_subject,p_actor_email,p_actor_role,btrim(p_reason),p_idempotency_key,'manual')
  RETURNING id INTO v_new_id;

  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,
     idempotency_key,reason,outcome,before_state,after_state)
  VALUES
    (p_actor_subject,p_actor_email,p_actor_role,v_action,'feature_control',p_feature_id,p_request_id,
     p_idempotency_key,btrim(p_reason),'completed','version='||v_current.id||';enabled='||v_current.enabled,
     'version='||v_new_id||';enabled='||p_enabled);

  RETURN QUERY SELECT 'updated'::text,p_feature_id,p_enabled,v_new_id,v_now;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean)
  OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean)
  FROM PUBLIC,admin_readonly,bot_replacement_actions,cashly_runtime,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean)
  TO admin_actions;
