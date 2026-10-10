-- Cloudflare Access authenticates; this schema authorizes inside Cashly Admin.
CREATE TABLE admin_actions_api.admin_principals (
 id bigserial PRIMARY KEY,
 normalized_email text NOT NULL CHECK(normalized_email=lower(btrim(normalized_email)) AND length(normalized_email) BETWEEN 3 AND 320 AND normalized_email LIKE '%@%'),
 access_subject text UNIQUE CHECK(access_subject IS NULL OR (length(access_subject) BETWEEN 1 AND 256 AND access_subject!~'[[:space:][:cntrl:]]')),
 role text NOT NULL CHECK(role IN('owner','finance','operations','support','read_only')),
 state text NOT NULL CHECK(state IN('pending','active','disabled')),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),created_by_subject text NOT NULL,created_by_email text,created_by_role text NOT NULL,
 bound_at timestamptz,disabled_at timestamptz,last_activity_at timestamptz,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX admin_principals_normalized_email_unique ON admin_actions_api.admin_principals(normalized_email);
CREATE TABLE admin_actions_api.admin_principal_history (
 id bigserial PRIMARY KEY,principal_id bigint NOT NULL REFERENCES admin_actions_api.admin_principals(id),action_type text NOT NULL,
 old_role text,new_role text,old_state text,new_state text,version bigint NOT NULL,actor_subject text NOT NULL,actor_email text,actor_role text NOT NULL,
 reason text NOT NULL,idempotency_key text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(actor_subject,action_type,principal_id,idempotency_key)
);
ALTER TABLE admin_actions_api.admin_principals OWNER TO admin_action_executor;
ALTER TABLE admin_actions_api.admin_principal_history OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.admin_principals_id_seq OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.admin_principal_history_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.admin_principals,admin_actions_api.admin_principal_history FROM PUBLIC,admin_actions,admin_readonly,cashly_runtime;

CREATE FUNCTION admin_actions_api.resolve_admin_principal(p_subject text,p_email text,p_allow_legacy_owner_bootstrap boolean DEFAULT false)
RETURNS TABLE(principal_id bigint,normalized_email text,role text,state text,version bigint,activated boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v admin_actions_api.admin_principals%ROWTYPE;e text:=lower(btrim(coalesce(p_email,'')));n timestamptz:=clock_timestamp();
BEGIN
 IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 256 OR p_subject~'[[:space:][:cntrl:]]' OR length(e) NOT BETWEEN 3 AND 320 OR e NOT LIKE '%@%' THEN RETURN;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-principal-resolution:'||p_subject,0));
 SELECT * INTO v FROM admin_actions_api.admin_principals p WHERE p.access_subject=p_subject FOR UPDATE;
 IF FOUND THEN IF v.normalized_email<>e THEN RETURN;END IF;UPDATE admin_actions_api.admin_principals SET last_activity_at=n WHERE id=v.id;RETURN QUERY SELECT v.id,v.normalized_email,v.role,v.state,v.version,false;RETURN;END IF;
 SELECT * INTO v FROM admin_actions_api.admin_principals p WHERE p.normalized_email=e FOR UPDATE;
 IF FOUND THEN
  IF v.state<>'pending' OR v.access_subject IS NOT NULL THEN RETURN;END IF;
  UPDATE admin_actions_api.admin_principals p SET access_subject=p_subject,state='active',bound_at=n,last_activity_at=n,updated_at=n,version=p.version+1 WHERE p.id=v.id RETURNING * INTO v;
  INSERT INTO admin_actions_api.admin_principal_history(principal_id,action_type,old_role,new_role,old_state,new_state,version,actor_subject,actor_email,actor_role,reason,idempotency_key)VALUES(v.id,'admin_member_activated',v.role,v.role,'pending','active',v.version,p_subject,e,v.role,'First verified Cloudflare Access sign-in','activation:'||p_subject);
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)VALUES(p_subject,e,v.role,'admin_member_activated','admin_principal',v.id::text,'activation:'||p_subject,'activation:'||p_subject,'Verified Access identity binding','completed','pending','active');
  RETURN QUERY SELECT v.id,v.normalized_email,v.role,v.state,v.version,true;RETURN;
 END IF;
 IF p_allow_legacy_owner_bootstrap THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('admin-owner-invariant',0));
  IF NOT EXISTS(SELECT 1 FROM admin_actions_api.admin_principals) THEN
   INSERT INTO admin_actions_api.admin_principals(normalized_email,access_subject,role,state,created_by_subject,created_by_email,created_by_role,bound_at,last_activity_at)VALUES(e,p_subject,'owner','active',p_subject,e,'owner',n,n)RETURNING * INTO v;
   INSERT INTO admin_actions_api.admin_principal_history(principal_id,action_type,new_role,new_state,version,actor_subject,actor_email,actor_role,reason,idempotency_key)VALUES(v.id,'admin_member_activated','owner','active',v.version,p_subject,e,'owner','Legacy trusted Finance principal bootstrap','bootstrap:'||p_subject);
   INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,after_state)VALUES(p_subject,e,'owner','admin_member_activated','admin_principal',v.id::text,'bootstrap:'||p_subject,'bootstrap:'||p_subject,'Legacy trusted Finance principal bootstrap','completed','active:owner');
   RETURN QUERY SELECT v.id,v.normalized_email,v.role,v.state,v.version,true;
  END IF;
 END IF;
END $$;

CREATE FUNCTION admin_actions_api.list_admin_team_members(p_page integer DEFAULT 1,p_limit integer DEFAULT 25)
RETURNS TABLE(principal_id bigint,email text,role text,state text,version bigint,created_at timestamptz,created_by_email text,bound_at timestamptz,disabled_at timestamptz,last_activity_at timestamptz,updated_at timestamptz,total_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$ SELECT id,normalized_email,role,state,version,created_at,created_by_email,bound_at,disabled_at,last_activity_at,updated_at,count(*)over() FROM admin_actions_api.admin_principals ORDER BY created_at,id LIMIT least(greatest(coalesce(p_limit,25),1),50) OFFSET(greatest(coalesce(p_page,1),1)-1)*least(greatest(coalesce(p_limit,25),1),50) $$;
CREATE FUNCTION admin_actions_api.list_admin_principal_history(p_principal_id bigint,p_limit integer DEFAULT 100)
RETURNS TABLE(action_type text,old_role text,new_role text,old_state text,new_state text,version bigint,actor_email text,actor_role text,reason text,occurred_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$ SELECT h.action_type,h.old_role,h.new_role,h.old_state,h.new_state,h.version,h.actor_email,h.actor_role,h.reason,h.occurred_at FROM admin_actions_api.admin_principal_history h WHERE h.principal_id=p_principal_id ORDER BY h.id DESC LIMIT least(greatest(coalesce(p_limit,100),1),100) $$;

CREATE FUNCTION admin_actions_api.create_admin_team_member(p_email text,p_role text,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text,p_confirmed boolean)
RETURNS TABLE(result_code text,principal_id bigint,version bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE e text:=lower(btrim(coalesce(p_email,'')));v admin_actions_api.admin_principals%ROWTYPE;
BEGIN
 IF p_actor_role<>'owner' OR p_confirmed IS DISTINCT FROM true OR p_role NOT IN('owner','finance','operations','support','read_only') OR length(e) NOT BETWEEN 3 AND 320 OR e NOT LIKE '%@%' OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 OR p_idempotency_key!~'^[A-Za-z0-9._:-]{16,128}$' THEN RAISE EXCEPTION 'invalid admin member create' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-team:'||e,0));SELECT * INTO v FROM admin_actions_api.admin_principals WHERE normalized_email=e FOR UPDATE;IF FOUND THEN RETURN QUERY SELECT 'duplicate',v.id,v.version;RETURN;END IF;
 INSERT INTO admin_actions_api.admin_principals(normalized_email,role,state,created_by_subject,created_by_email,created_by_role)VALUES(e,p_role,'pending',p_actor_subject,p_actor_email,p_actor_role)RETURNING * INTO v;
 INSERT INTO admin_actions_api.admin_principal_history(principal_id,action_type,new_role,new_state,version,actor_subject,actor_email,actor_role,reason,idempotency_key)VALUES(v.id,'admin_member_added',p_role,'pending',v.version,p_actor_subject,p_actor_email,p_actor_role,btrim(p_reason),p_idempotency_key);
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,after_state)VALUES(p_actor_subject,p_actor_email,p_actor_role,'admin_member_added','admin_principal',v.id::text,p_request_id,p_idempotency_key,btrim(p_reason),'completed','pending:'||p_role);
 RETURN QUERY SELECT 'created',v.id,v.version;
END $$;

CREATE FUNCTION admin_actions_api.change_admin_team_member(p_principal_id bigint,p_action text,p_new_role text,p_expected_version bigint,p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,p_idempotency_key text,p_reason text,p_confirmed boolean)
RETURNS TABLE(result_code text,resulting_role text,resulting_state text,version bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v admin_actions_api.admin_principals%ROWTYPE;old_role text;old_state text;next_role text;next_state text;action_name text;owners integer;
BEGIN
 IF p_actor_role<>'owner' OR p_confirmed IS DISTINCT FROM true OR p_action NOT IN('change_role','disable','restore','cancel_pending') OR p_expected_version<1 OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 OR p_idempotency_key!~'^[A-Za-z0-9._:-]{16,128}$' THEN RAISE EXCEPTION 'invalid admin member change' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-owner-invariant',0));SELECT * INTO v FROM admin_actions_api.admin_principals WHERE id=p_principal_id FOR UPDATE;IF NOT FOUND THEN RETURN QUERY SELECT 'not_found',NULL::text,NULL::text,NULL::bigint;RETURN;END IF;
 IF EXISTS(SELECT 1 FROM admin_actions_api.admin_principal_history h WHERE h.principal_id=v.id AND h.actor_subject=p_actor_subject AND h.idempotency_key=p_idempotency_key)THEN RETURN QUERY SELECT 'duplicate',v.role,v.state,v.version;RETURN;END IF;
 IF v.version<>p_expected_version THEN RETURN QUERY SELECT 'stale',v.role,v.state,v.version;RETURN;END IF;old_role:=v.role;old_state:=v.state;
 next_role:=CASE WHEN p_action='change_role' THEN p_new_role ELSE v.role END;next_state:=CASE p_action WHEN 'disable' THEN 'disabled' WHEN 'restore' THEN CASE WHEN v.access_subject IS NULL THEN 'pending' ELSE 'active' END WHEN 'cancel_pending' THEN 'disabled' ELSE v.state END;
 IF next_role NOT IN('owner','finance','operations','support','read_only') OR(p_action='cancel_pending' AND v.state<>'pending')OR(p_action='disable' AND v.state='disabled')OR(p_action='restore' AND v.state<>'disabled')THEN RETURN QUERY SELECT 'invalid_state',v.role,v.state,v.version;RETURN;END IF;
 IF v.role='owner' AND v.state='active' AND(next_role<>'owner' OR next_state<>'active')THEN SELECT count(*) INTO owners FROM admin_actions_api.admin_principals WHERE role='owner' AND state='active';IF owners<=1 THEN RETURN QUERY SELECT 'last_owner',v.role,v.state,v.version;RETURN;END IF;END IF;
 action_name:=CASE p_action WHEN 'change_role' THEN 'admin_role_changed' WHEN 'disable' THEN 'admin_member_disabled' WHEN 'restore' THEN 'admin_member_restored' ELSE 'admin_pending_member_cancelled' END;
 UPDATE admin_actions_api.admin_principals SET role=next_role,state=next_state,version=v.version+1,updated_at=clock_timestamp(),disabled_at=CASE WHEN next_state='disabled' THEN clock_timestamp() ELSE NULL END WHERE id=v.id RETURNING * INTO v;
 INSERT INTO admin_actions_api.admin_principal_history(principal_id,action_type,old_role,new_role,old_state,new_state,version,actor_subject,actor_email,actor_role,reason,idempotency_key)VALUES(v.id,action_name,old_role,v.role,old_state,v.state,v.version,p_actor_subject,p_actor_email,p_actor_role,btrim(p_reason),p_idempotency_key);
 INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)VALUES(p_actor_subject,p_actor_email,p_actor_role,action_name,'admin_principal',v.id::text,p_request_id,p_idempotency_key,btrim(p_reason),'completed','role='||old_role||';state='||old_state||';version='||p_expected_version,'role='||v.role||';state='||v.state||';version='||v.version);
 RETURN QUERY SELECT 'changed',v.role,v.state,v.version;
END $$;

ALTER FUNCTION admin_actions_api.resolve_admin_principal(text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.list_admin_team_members(integer,integer) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.list_admin_principal_history(bigint,integer) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.create_admin_team_member(text,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.change_admin_team_member(bigint,text,text,bigint,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.resolve_admin_principal(text,text,boolean),admin_actions_api.list_admin_team_members(integer,integer),admin_actions_api.list_admin_principal_history(bigint,integer),admin_actions_api.create_admin_team_member(text,text,text,text,text,text,text,text,boolean),admin_actions_api.change_admin_team_member(bigint,text,text,bigint,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_actions,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.resolve_admin_principal(text,text,boolean),admin_actions_api.create_admin_team_member(text,text,text,text,text,text,text,text,boolean),admin_actions_api.change_admin_team_member(bigint,text,text,bigint,text,text,text,text,text,text,boolean) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.list_admin_team_members(integer,integer),admin_actions_api.list_admin_principal_history(bigint,integer) TO admin_readonly;
