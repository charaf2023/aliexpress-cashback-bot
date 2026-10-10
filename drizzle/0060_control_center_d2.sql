ALTER TABLE admin_actions_api.feature_control_versions
  DROP CONSTRAINT feature_control_versions_feature_id_check;
--> statement-breakpoint
ALTER TABLE admin_actions_api.feature_control_versions
  ADD CONSTRAINT feature_control_versions_feature_id_check CHECK (feature_id IN (
    'CUSTOMER_MUTATIONS','SHOP_LINK_GENERATION','ORDER_CLAIM_SUBMISSION',
    'SUPPORT_TICKET_CREATION','SUPPORT_REPLIES','WITHDRAWAL_SUBMISSION',
    'PAYOUT_DESTINATION_REPLACEMENT','NEW_ACCOUNT_CREATION','GOOGLE_SIGN_IN',
    'TELEGRAM_SIGN_IN','IDENTITY_LINKING','COUNTRY_CHANGES','LOCALE_CHANGES',
    'TELEGRAM_CUSTOMER_MUTATIONS','SINGLE_ORDER_RECHECK','MANUAL_FULL_SYNC',
    'SCHEDULED_PAYMENT_DISCOVERY','SCHEDULED_LIFECYCLE_SYNC',
    'SCHEDULED_INVALID_RECONCILIATION'
  ));
--> statement-breakpoint
INSERT INTO admin_actions_api.feature_control_versions
  (feature_id,enabled,effective_at,actor_subject,actor_role,reason,idempotency_key,transition_source)
VALUES
  ('NEW_ACCOUNT_CREATION',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing account creation.','migration-0060-new-account','system'),
  ('GOOGLE_SIGN_IN',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing Google sign-in.','migration-0060-google-sign-in','system'),
  ('TELEGRAM_SIGN_IN',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing Telegram sign-in.','migration-0060-telegram-sign-in','system'),
  ('IDENTITY_LINKING',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing identity linking.','migration-0060-identity-linking','system'),
  ('COUNTRY_CHANGES',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing country changes.','migration-0060-country','system'),
  ('LOCALE_CHANGES',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing locale changes.','migration-0060-locale','system'),
  ('TELEGRAM_CUSTOMER_MUTATIONS',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing Telegram customer mutations.','migration-0060-telegram-mutations','system'),
  ('SINGLE_ORDER_RECHECK',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing provider re-checks.','migration-0060-order-recheck','system'),
  ('MANUAL_FULL_SYNC',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve existing manual synchronization.','migration-0060-manual-sync','system'),
  ('SCHEDULED_PAYMENT_DISCOVERY',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve scheduled payment discovery.','migration-0060-payment-discovery','system'),
  ('SCHEDULED_LIFECYCLE_SYNC',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve scheduled lifecycle synchronization.','migration-0060-lifecycle','system'),
  ('SCHEDULED_INVALID_RECONCILIATION',true,clock_timestamp(),'system:migration-0060','system','Seeded enabled to preserve scheduled invalid-order reconciliation.','migration-0060-invalid','system');

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.set_feature_control(
  p_feature_id text,p_enabled boolean,p_expected_version integer,
  p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,
  p_idempotency_key text,p_reason text,p_confirmed boolean,p_disable_duration_seconds integer
) RETURNS TABLE(result_code text,feature_id text,enabled boolean,version integer,effective_at timestamptz,disabled_until timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_current admin_actions_api.feature_control_versions%ROWTYPE;
  v_existing admin_actions_api.feature_control_versions%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_disabled_until timestamptz;
  v_new_id integer;
  v_action text := 'feature_control.change';
BEGIN
  IF p_feature_id NOT IN (
      'CUSTOMER_MUTATIONS','SHOP_LINK_GENERATION','ORDER_CLAIM_SUBMISSION',
      'SUPPORT_TICKET_CREATION','SUPPORT_REPLIES','WITHDRAWAL_SUBMISSION',
      'PAYOUT_DESTINATION_REPLACEMENT','NEW_ACCOUNT_CREATION','GOOGLE_SIGN_IN',
      'TELEGRAM_SIGN_IN','IDENTITY_LINKING','COUNTRY_CHANGES','LOCALE_CHANGES',
      'TELEGRAM_CUSTOMER_MUTATIONS','SINGLE_ORDER_RECHECK','MANUAL_FULL_SYNC',
      'SCHEDULED_PAYMENT_DISCOVERY','SCHEDULED_LIFECYCLE_SYNC',
      'SCHEDULED_INVALID_RECONCILIATION'
    )
    OR p_enabled IS NULL OR p_expected_version IS NULL OR p_expected_version < 1
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 1 AND 256
    OR p_actor_role NOT IN ('owner','operations','finance')
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR p_confirmed IS DISTINCT FROM true
    OR (p_enabled AND p_disable_duration_seconds IS NOT NULL)
    OR (NOT p_enabled AND p_disable_duration_seconds IS NOT NULL
      AND p_disable_duration_seconds NOT IN (900,3600,21600)) THEN
    RAISE EXCEPTION 'invalid feature control action' USING ERRCODE='22023';
  END IF;

  v_disabled_until := CASE WHEN p_enabled OR p_disable_duration_seconds IS NULL THEN NULL
    ELSE v_now + make_interval(secs => p_disable_duration_seconds) END;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('feature-control:'||p_feature_id,0));

  SELECT v.* INTO v_existing FROM admin_actions_api.feature_control_versions AS v
  WHERE v.actor_subject=p_actor_subject AND v.feature_id=p_feature_id AND v.idempotency_key=p_idempotency_key;
  IF FOUND THEN
    RETURN QUERY SELECT 'duplicate'::text,v_existing.feature_id,v_existing.enabled,v_existing.id,
      v_existing.effective_at,v_existing.disabled_until;
    RETURN;
  END IF;

  SELECT v.* INTO v_current FROM admin_actions_api.feature_control_versions AS v
  WHERE v.feature_id=p_feature_id AND v.effective_to IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'feature control is not seeded'; END IF;

  IF v_current.id<>p_expected_version THEN
    INSERT INTO admin_actions_api.admin_action_audit
      (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,
       idempotency_key,reason,outcome,before_state,after_state,error_category)
    VALUES
      (p_actor_subject,p_actor_email,p_actor_role,v_action,'feature_control',p_feature_id,p_request_id,
       p_idempotency_key,btrim(p_reason),'rejected','version='||v_current.id||';enabled='||v_current.enabled,
       'version='||v_current.id||';enabled='||v_current.enabled,'stale_version');
    RETURN QUERY SELECT 'stale'::text,v_current.feature_id,v_current.enabled,v_current.id,
      v_current.effective_at,v_current.disabled_until;
    RETURN;
  END IF;

  IF v_current.enabled=p_enabled AND (p_enabled OR
      (p_disable_duration_seconds IS NULL AND v_current.disabled_until IS NULL)) THEN
    RETURN QUERY SELECT 'unchanged'::text,v_current.feature_id,v_current.enabled,v_current.id,
      v_current.effective_at,v_current.disabled_until;
    RETURN;
  END IF;

  UPDATE admin_actions_api.feature_control_versions SET effective_to=v_now WHERE id=v_current.id;
  INSERT INTO admin_actions_api.feature_control_versions
    (feature_id,enabled,effective_at,disabled_until,actor_subject,actor_email,actor_role,reason,idempotency_key,transition_source)
  VALUES
    (p_feature_id,p_enabled,v_now,v_disabled_until,p_actor_subject,p_actor_email,p_actor_role,
     btrim(p_reason),p_idempotency_key,'manual') RETURNING id INTO v_new_id;

  INSERT INTO admin_actions_api.admin_action_audit
    (actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,
     idempotency_key,reason,outcome,before_state,after_state)
  VALUES
    (p_actor_subject,p_actor_email,p_actor_role,v_action,'feature_control',p_feature_id,p_request_id,
     p_idempotency_key,btrim(p_reason),'completed',
     'version='||v_current.id||';enabled='||v_current.enabled,
     'version='||v_new_id||';enabled='||p_enabled||';disabled_until='||coalesce(v_disabled_until::text,'manual'));

  RETURN QUERY SELECT 'updated'::text,p_feature_id,p_enabled,v_new_id,v_now,v_disabled_until;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean,integer)
  OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean,integer)
  FROM PUBLIC,admin_readonly,bot_replacement_actions,cashly_runtime,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_actions_api.set_feature_control(text,boolean,integer,text,text,text,text,text,text,boolean,integer)
  TO admin_actions;

--> statement-breakpoint
CREATE FUNCTION cashly_runtime_api.expire_feature_controls()
RETURNS TABLE(feature_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, admin_actions_api
AS $$
DECLARE
  v_candidate record;
  v_current admin_actions_api.feature_control_versions%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_new_id integer;
  v_idempotency text;
BEGIN
  FOR v_candidate IN
    SELECT v.feature_id FROM admin_actions_api.feature_control_versions AS v
    WHERE v.effective_to IS NULL AND NOT v.enabled AND v.disabled_until IS NOT NULL
      AND v.disabled_until<=v_now ORDER BY v.disabled_until,v.feature_id
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('feature-control:'||v_candidate.feature_id,0));
    SELECT v.* INTO v_current FROM admin_actions_api.feature_control_versions AS v
    WHERE v.feature_id=v_candidate.feature_id AND v.effective_to IS NULL FOR UPDATE;
    IF FOUND AND NOT v_current.enabled AND v_current.disabled_until IS NOT NULL AND v_current.disabled_until<=v_now THEN
      v_idempotency := 'auto-expiry:'||v_current.id::text;
      UPDATE admin_actions_api.feature_control_versions SET effective_to=v_now WHERE id=v_current.id;
      INSERT INTO admin_actions_api.feature_control_versions
        (feature_id,enabled,effective_at,actor_subject,actor_role,reason,idempotency_key,transition_source)
      VALUES
        (v_current.feature_id,true,v_now,'system:auto-expiry','system',
         'Automatic re-enable after timed disable expired.',v_idempotency,'automatic')
      RETURNING id INTO v_new_id;
      INSERT INTO admin_actions_api.admin_action_audit
        (actor_subject,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,
         reason,outcome,before_state,after_state)
      VALUES
        ('system:auto-expiry','system','feature_control.auto_reenabled','feature_control',v_current.feature_id,
         v_idempotency,v_idempotency,'Automatic re-enable after timed disable expired.','completed',
         'version='||v_current.id||';enabled=false;disabled_until='||v_current.disabled_until::text,
         'version='||v_new_id||';enabled=true');
      feature_id := v_current.feature_id;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION cashly_runtime_api.expire_feature_controls() OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION cashly_runtime_api.expire_feature_controls()
  FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions,neondb_owner;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION cashly_runtime_api.expire_feature_controls() TO cashly_runtime;

--> statement-breakpoint
ALTER TABLE operations_api.scheduled_job_runs DROP CONSTRAINT scheduled_job_runs_status_check;
--> statement-breakpoint
ALTER TABLE operations_api.scheduled_job_runs DROP CONSTRAINT scheduled_job_runs_check;
--> statement-breakpoint
ALTER TABLE operations_api.scheduled_job_runs
  ADD CONSTRAINT scheduled_job_runs_status_check CHECK (status IN ('succeeded','failed','skipped_disabled','lease_busy'));
--> statement-breakpoint
ALTER TABLE operations_api.scheduled_job_runs
  ADD CONSTRAINT scheduled_job_runs_check CHECK (
    (status IN ('succeeded','skipped_disabled','lease_busy') AND error_category IS NULL) OR status='failed'
  );
