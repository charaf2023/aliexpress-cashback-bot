-- Preserve financial ownership and identity tombstones; only direct display PII
-- is cleared on closure. Existing Google emails cannot be backfilled from DB.
ALTER TABLE public.users ADD COLUMN account_closed_at timestamptz;
ALTER TABLE public.customer_identities ADD COLUMN verified_email text
  CHECK (verified_email IS NULL OR (length(verified_email) BETWEEN 3 AND 320 AND verified_email = lower(btrim(verified_email)) AND verified_email LIKE '%@%' AND verified_email !~ '[[:space:][:cntrl:]]'));
ALTER TABLE public.customer_pending_identities ADD COLUMN verified_email text
  CHECK (verified_email IS NULL OR (length(verified_email) BETWEEN 3 AND 320 AND verified_email = lower(btrim(verified_email)) AND verified_email LIKE '%@%' AND verified_email !~ '[[:space:][:cntrl:]]'));

-- Only the already verified Google OIDC callback calls this limited write API.
CREATE FUNCTION cashly_identity_api.record_verified_google_email(p_subject text,p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e text:=lower(btrim(coalesce(p_email,'')));
BEGIN
  IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 255 OR length(e) NOT BETWEEN 3 AND 320
    OR e NOT LIKE '%@%' OR e ~ '[[:space:][:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_verified_email' USING ERRCODE='22023';
  END IF;
  UPDATE public.customer_pending_identities SET verified_email=e
    WHERE provider='google' AND provider_subject=p_subject AND consumed_at IS NULL AND expires_at>clock_timestamp();
  UPDATE public.customer_identities ci SET verified_email=e
    FROM public.users u WHERE ci.provider='google' AND ci.provider_subject=p_subject
      AND ci.user_id=u.id AND u.account_closed_at IS NULL;
END $$;
ALTER FUNCTION cashly_identity_api.record_verified_google_email(text,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_identity_api.record_verified_google_email(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cashly_identity_api.record_verified_google_email(text,text) TO cashly_runtime;
GRANT UPDATE(verified_email) ON public.customer_identities,public.customer_pending_identities TO admin_action_executor;

-- Copy the verified email from a pending Google identity into its new account.
CREATE OR REPLACE FUNCTION cashly_identity_api.create_pending_customer(p_token_hash text,p_expected_provider text)
RETURNS TABLE(user_id integer,locale text,return_path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,cashly_identity_api AS $$
DECLARE p public.customer_pending_identities%ROWTYPE;v_user integer;
BEGIN
  SELECT * INTO p FROM public.customer_pending_identities WHERE token_hash=p_token_hash
    AND provider=p_expected_provider AND consumed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'pending_identity_unavailable' USING ERRCODE='P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p.provider||':'||coalesce(p.provider_subject,p.provider_user_id),0));
  IF cashly_identity_api.resolve_identity(p.provider,p.provider_subject,p.provider_user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'identity_already_connected' USING ERRCODE='23505';
  END IF;
  INSERT INTO public.users(telegram_user_id,telegram_username,locale)
    VALUES(CASE WHEN p.provider='telegram' THEN p.provider_user_id ELSE NULL END,
      CASE WHEN p.provider='telegram' THEN p.provider_username ELSE NULL END,p.locale)
    RETURNING id INTO v_user;
  INSERT INTO public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at,verified_email)
    VALUES(v_user,p.provider,p.provider_subject,p.provider_user_id,clock_timestamp(),
      CASE WHEN p.provider='google' THEN p.verified_email ELSE NULL END);
  UPDATE public.customer_pending_identities SET consumed_at=clock_timestamp() WHERE id=p.id;
  RETURN QUERY SELECT v_user,p.locale,p.return_path;
END $$;
GRANT INSERT(verified_email) ON public.customer_identities TO admin_action_executor;

-- A closed row is an immutable identity tombstone. It must not be relinked or
-- repopulated by legacy Telegram sign-in paths.
CREATE FUNCTION public.prevent_closed_customer_update() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.account_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'customer_account_closed' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_closed_immutable BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_customer_update();
CREATE FUNCTION public.prevent_closed_customer_identity_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.users WHERE id=NEW.user_id AND account_closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_account_closed' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_identities_closed_immutable BEFORE INSERT OR UPDATE ON public.customer_identities
  FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_customer_identity_change();

-- One atomic, Owner-only closure transaction. Financial and historical rows
-- are never deleted. DB role isolation denies direct table mutation by Admin.
CREATE FUNCTION admin_actions_api.close_customer_account(
  p_user_id integer,p_reason text,p_actor_subject text,p_actor_email text,
  p_actor_role text,p_request_id text,p_confirmation text,p_acknowledged boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,admin_actions_api AS $$
DECLARE v public.users%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
  IF p_actor_role<>'owner' OR p_confirmation<>'DELETE' OR p_acknowledged IS DISTINCT FROM true
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
    OR p_actor_subject IS NULL OR length(p_actor_subject) NOT BETWEEN 1 AND 256
    OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'invalid_customer_closure' USING ERRCODE='22023';
  END IF;
  -- Serialize with the existing withdrawal-request lock before checking for
  -- active requests; closure never changes reservation/accounting state.
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-withdrawal:'||p_user_id::text,0));
  SELECT * INTO v FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.account_closed_at IS NOT NULL THEN RETURN 'already_closed'; END IF;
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
  UPDATE public.customer_identities SET verified_email=NULL WHERE user_id=p_user_id;
  UPDATE public.users SET account_closed_at=t,telegram_username=NULL WHERE id=p_user_id;
  UPDATE public.customer_web_sessions SET revoked_at=t WHERE user_id=p_user_id AND revoked_at IS NULL;
  UPDATE public.customer_web_handoffs SET consumed_at=t WHERE user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_oidc_flows SET consumed_at=t WHERE target_user_id=p_user_id AND consumed_at IS NULL;
  UPDATE public.customer_pending_identities p
    SET consumed_at=coalesce(p.consumed_at,t),verified_email=NULL,provider_username=NULL WHERE EXISTS(
    SELECT 1 FROM public.customer_identities i WHERE i.user_id=p_user_id AND i.provider=p.provider
      AND (i.provider_subject IS NOT DISTINCT FROM p.provider_subject OR i.provider_user_id IS NOT DISTINCT FROM p.provider_user_id));
  DELETE FROM public.withdrawal_drafts WHERE user_id=p_user_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,reason,outcome,before_state,after_state)
    VALUES(p_actor_subject,p_actor_email,p_actor_role,'customer_account_closed','customer',p_user_id::text,p_request_id,btrim(p_reason),'completed','active','closed');
  RETURN 'closed';
END $$;
ALTER FUNCTION admin_actions_api.close_customer_account(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.close_customer_account(integer,text,text,text,text,text,text,boolean)
  FROM PUBLIC,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.close_customer_account(integer,text,text,text,text,text,text,boolean)
  TO admin_actions;
GRANT SELECT ON public.customer_web_sessions,public.customer_web_handoffs,public.customer_oidc_flows,
  public.customer_pending_identities,public.cashback_claims,public.cashback_items,public.withdrawal_requests
  TO admin_action_executor;
GRANT UPDATE(telegram_username,account_closed_at) ON public.users TO admin_action_executor;
GRANT UPDATE(revoked_at) ON public.customer_web_sessions TO admin_action_executor;
GRANT UPDATE(consumed_at) ON public.customer_web_handoffs,public.customer_oidc_flows,
  public.customer_pending_identities TO admin_action_executor;
GRANT UPDATE(provider_username) ON public.customer_pending_identities TO admin_action_executor;
GRANT SELECT(user_id) ON public.withdrawal_drafts TO admin_action_executor;
GRANT DELETE ON public.withdrawal_drafts TO admin_action_executor;

-- Narrow Admin read surface: no Google subject or Telegram identifier in this view.
CREATE VIEW admin_actions_api.customer_email_safe AS
  SELECT user_id,verified_email FROM public.customer_identities WHERE provider='google';
ALTER VIEW admin_actions_api.customer_email_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.customer_email_safe FROM PUBLIC,cashly_runtime;
GRANT SELECT ON admin_actions_api.customer_email_safe TO admin_readonly;
