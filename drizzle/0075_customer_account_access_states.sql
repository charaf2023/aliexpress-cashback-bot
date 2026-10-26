-- Forward-only split of reversible access blocking from account deletion.
-- Existing closed rows remain blocked tombstones; no historical rows are removed.
ALTER TABLE public.users ADD COLUMN account_state text NOT NULL DEFAULT 'active'
  CHECK (account_state IN ('active','blocked','deleted'));
DROP TRIGGER users_closed_immutable ON public.users;
UPDATE public.users SET account_state='blocked' WHERE account_closed_at IS NOT NULL;
ALTER TABLE public.users ADD CONSTRAINT users_account_state_closed_consistent
  CHECK ((account_state='active') = (account_closed_at IS NULL));

ALTER TABLE public.customer_identities ADD COLUMN released_at timestamptz;
ALTER TABLE public.customer_identities ADD COLUMN historical_provider_subject text;
ALTER TABLE public.customer_identities ADD COLUMN historical_provider_user_id text;
ALTER TABLE public.customer_identities DROP CONSTRAINT customer_identities_identifier_required;
ALTER TABLE public.customer_identities ADD CONSTRAINT customer_identities_identifier_required
  CHECK ((released_at IS NULL AND (provider_subject IS NOT NULL OR provider_user_id IS NOT NULL))
    OR (released_at IS NOT NULL AND provider_subject IS NULL AND provider_user_id IS NULL));

-- A blocked row can only be reopened by the narrowly granted Admin function.
-- Deleted rows remain immutable. Runtime writes to a blocked row still fail.
CREATE OR REPLACE FUNCTION public.prevent_closed_customer_update() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.account_closed_at IS NOT NULL AND NOT (
    OLD.account_state='blocked' AND NEW.account_state='active'
    AND NEW.account_closed_at IS NULL
    AND (to_jsonb(NEW)-'account_state'-'account_closed_at')
      =(to_jsonb(OLD)-'account_state'-'account_closed_at')) THEN
    RAISE EXCEPTION 'customer_account_closed' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_closed_immutable BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_customer_update();

CREATE OR REPLACE FUNCTION public.prevent_closed_customer_identity_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF EXISTS(SELECT 1 FROM public.users WHERE id=NEW.user_id AND account_closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'customer_account_closed' USING ERRCODE='P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.users WHERE id=OLD.user_id AND account_closed_at IS NOT NULL)
    OR EXISTS(SELECT 1 FROM public.users WHERE id=NEW.user_id AND account_closed_at IS NOT NULL) THEN
    IF NOT (NEW.released_at IS NOT NULL AND NEW.provider_subject IS NULL
      AND NEW.provider_user_id IS NULL AND NEW.verified_email IS NULL
      AND OLD.released_at IS NULL AND OLD.user_id=NEW.user_id AND OLD.provider=NEW.provider
      AND NEW.historical_provider_subject IS NOT DISTINCT FROM OLD.provider_subject
      AND NEW.historical_provider_user_id IS NOT DISTINCT FROM OLD.provider_user_id
      AND (to_jsonb(NEW)-'released_at'-'provider_subject'-'provider_user_id'-'verified_email'
        -'historical_provider_subject'-'historical_provider_user_id')
        =(to_jsonb(OLD)-'released_at'-'provider_subject'-'provider_user_id'-'verified_email'
        -'historical_provider_subject'-'historical_provider_user_id')) THEN
      RAISE EXCEPTION 'customer_account_closed' USING ERRCODE='P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Retire the old ambiguous action. All future mutations use explicit actions.
REVOKE EXECUTE ON FUNCTION admin_actions_api.close_customer_account(integer,text,text,text,text,text,text,boolean)
  FROM admin_actions;

CREATE FUNCTION admin_actions_api.block_customer_account(
  p_user_id integer,p_reason text,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_confirmation text,p_acknowledged boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
DECLARE v public.users%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
  IF p_actor_role IS DISTINCT FROM 'owner' OR p_confirmation IS DISTINCT FROM 'BLOCK'
    OR p_acknowledged IS DISTINCT FROM true
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
    OR p_actor_subject IS NULL OR length(p_actor_subject) NOT BETWEEN 1 AND 256
    OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid_customer_block' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.account_state='deleted' THEN RETURN 'deleted'; END IF;
  IF v.account_state='blocked' THEN RETURN 'already_blocked'; END IF;
  UPDATE public.users SET account_state='blocked',account_closed_at=t WHERE id=p_user_id;
  UPDATE public.customer_web_sessions SET revoked_at=t WHERE user_id=p_user_id AND revoked_at IS NULL;
  UPDATE public.customer_web_handoffs SET consumed_at=t WHERE user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_oidc_flows SET consumed_at=t WHERE target_user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_pending_identities p SET consumed_at=t,
    verified_email=NULL,provider_username=NULL WHERE p.consumed_at IS NULL AND EXISTS(
      SELECT 1 FROM public.customer_identities i WHERE i.user_id=p_user_id AND i.provider=p.provider
        AND ((i.provider_subject IS NOT NULL AND i.provider_subject=p.provider_subject)
          OR (i.provider_user_id IS NOT NULL AND i.provider_user_id=p.provider_user_id)));
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'customer_account_blocked','customer',p_user_id::text,p_request_id,btrim(p_reason),'completed','active','blocked');
  RETURN 'blocked';
END $$;

CREATE FUNCTION admin_actions_api.unblock_customer_account(
  p_user_id integer,p_reason text,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_confirmation text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
DECLARE v public.users%ROWTYPE;
BEGIN
  IF p_actor_role IS DISTINCT FROM 'owner' OR p_confirmation IS DISTINCT FROM 'UNBLOCK'
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
    OR p_actor_subject IS NULL OR length(p_actor_subject) NOT BETWEEN 1 AND 256
    OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid_customer_unblock' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.account_state='deleted' THEN RETURN 'deleted'; END IF;
  IF v.account_state='active' THEN RETURN 'already_active'; END IF;
  UPDATE public.users SET account_state='active',account_closed_at=NULL WHERE id=p_user_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'customer_account_unblocked','customer',p_user_id::text,p_request_id,btrim(p_reason),'completed','blocked','active');
  RETURN 'active';
END $$;

CREATE FUNCTION admin_actions_api.delete_customer_account_releasing_identity(
  p_user_id integer,p_reason text,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_confirmation text,p_acknowledged boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
DECLARE v public.users%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
  IF p_actor_role IS DISTINCT FROM 'owner' OR p_confirmation IS DISTINCT FROM 'DELETE'
    OR p_acknowledged IS DISTINCT FROM true
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
    OR p_actor_subject IS NULL OR length(p_actor_subject) NOT BETWEEN 1 AND 256
    OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid_customer_deletion' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-withdrawal:'||p_user_id::text,0));
  SELECT * INTO v FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.account_state='deleted' THEN RETURN 'already_deleted'; END IF;
  IF EXISTS(SELECT 1 FROM public.withdrawal_requests WHERE user_id=p_user_id AND status IN ('requested','processing')) THEN
    RETURN 'pending_withdrawal';
  END IF;
  IF EXISTS(SELECT 1 FROM public.cashback_items ci JOIN public.cashback_claims c ON c.id=ci.claim_id
    WHERE c.user_id=p_user_id AND ci.state IN ('pending','settled_waiting_withdrawal','available','reserved_for_withdrawal')) THEN
    RETURN 'unsettled_cashback';
  END IF;
  IF EXISTS(SELECT 1 FROM public.cashback_claims WHERE user_id=p_user_id AND status IN ('awaiting_order','pending')) THEN
    RETURN 'unsettled_claim';
  END IF;
  IF EXISTS(SELECT 1 FROM order_reconciliation_api.order_financial_reconciliation_conflicts_safe
    WHERE customer_id=p_user_id AND review_status IN ('open','acknowledged')) THEN
    RETURN 'unresolved_reconciliation';
  END IF;
  -- Keep old identity provenance on the historical row while freeing live unique keys.
  UPDATE public.customer_identities SET historical_provider_subject=provider_subject,
    historical_provider_user_id=provider_user_id,provider_subject=NULL,provider_user_id=NULL,
    verified_email=NULL,released_at=t WHERE user_id=p_user_id AND released_at IS NULL;
  -- The pre-existing blocked-row trigger permits a narrow blocked -> active
  -- transition. Both transitions stay inside this locked transaction.
  IF v.account_state='blocked' THEN
    UPDATE public.users SET account_state='active',account_closed_at=NULL WHERE id=p_user_id;
  END IF;
  UPDATE public.users SET account_state='deleted',account_closed_at=coalesce(account_closed_at,t),
    telegram_user_id=NULL,telegram_username=NULL WHERE id=p_user_id;
  UPDATE public.customer_web_sessions SET revoked_at=t WHERE user_id=p_user_id AND revoked_at IS NULL;
  UPDATE public.customer_web_handoffs SET consumed_at=t WHERE user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_oidc_flows SET consumed_at=t WHERE target_user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_pending_identities p SET consumed_at=t,
    verified_email=NULL,provider_username=NULL WHERE p.consumed_at IS NULL AND EXISTS(
      SELECT 1 FROM public.customer_identities i WHERE i.user_id=p_user_id AND i.provider=p.provider
        AND ((i.historical_provider_subject IS NOT NULL AND i.historical_provider_subject=p.provider_subject)
          OR (i.historical_provider_user_id IS NOT NULL AND i.historical_provider_user_id=p.provider_user_id)));
  DELETE FROM public.withdrawal_drafts WHERE user_id=p_user_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'customer_account_deleted_identity_released','customer',p_user_id::text,p_request_id,btrim(p_reason),'completed',v.account_state,'deleted');
  RETURN 'deleted';
END $$;

ALTER FUNCTION admin_actions_api.block_customer_account(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.unblock_customer_account(integer,text,text,text,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.delete_customer_account_releasing_identity(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.block_customer_account(integer,text,text,text,text,text,text,boolean),
  admin_actions_api.unblock_customer_account(integer,text,text,text,text,text,text),
  admin_actions_api.delete_customer_account_releasing_identity(integer,text,text,text,text,text,text,boolean)
  FROM PUBLIC,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.block_customer_account(integer,text,text,text,text,text,text,boolean),
  admin_actions_api.unblock_customer_account(integer,text,text,text,text,text,text),
  admin_actions_api.delete_customer_account_releasing_identity(integer,text,text,text,text,text,text,boolean)
  TO admin_actions;
GRANT UPDATE(account_state,telegram_user_id,telegram_username,account_closed_at) ON public.users TO admin_action_executor;
GRANT UPDATE(provider_subject,provider_user_id,historical_provider_subject,historical_provider_user_id,released_at,verified_email)
  ON public.customer_identities TO admin_action_executor;
