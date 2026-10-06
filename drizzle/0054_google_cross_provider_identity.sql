-- Phase 3J.1D-C4: Google OIDC and proof-of-both-identities linking.
-- Financial ownership remains exclusively on public.users(id).

ALTER TABLE public.users ALTER COLUMN telegram_user_id DROP NOT NULL;

ALTER TABLE public.customer_oidc_flows
  ADD COLUMN provider text NOT NULL DEFAULT 'telegram',
  ADD COLUMN purpose text NOT NULL DEFAULT 'login',
  ADD COLUMN target_user_id integer REFERENCES public.users(id),
  ADD COLUMN pending_identity_id bigint;
ALTER TABLE public.customer_oidc_flows
  ADD CONSTRAINT customer_oidc_flows_provider_valid CHECK (provider IN ('telegram','google')),
  ADD CONSTRAINT customer_oidc_flows_purpose_valid CHECK (purpose IN ('login','link_session','link_pending'));

CREATE TABLE public.customer_pending_identities (
  id bigserial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[A-Za-z0-9_-]{43}$'),
  csrf_hash text NOT NULL CHECK (csrf_hash ~ '^[A-Za-z0-9_-]{43}$'),
  provider text NOT NULL CHECK (provider IN ('telegram','google')),
  provider_subject text CHECK (provider_subject IS NULL OR length(provider_subject) BETWEEN 1 AND 255),
  provider_user_id text CHECK (provider_user_id IS NULL OR length(provider_user_id) BETWEEN 1 AND 255),
  provider_username text CHECK (provider_username IS NULL OR length(provider_username) <= 64),
  locale text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en','fr')),
  return_path text NOT NULL DEFAULT '/app',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  started_at timestamptz,
  consumed_at timestamptz,
  CONSTRAINT customer_pending_identities_authority_required CHECK (
    provider_subject IS NOT NULL OR provider_user_id IS NOT NULL
  ),
  CONSTRAINT customer_pending_identities_expiry_valid CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '15 minutes'
  ),
  CONSTRAINT customer_pending_identities_return_path_safe CHECK (
    left(return_path,1)='/' AND left(return_path,2)<>'//' AND position(E'\\\\' in return_path)=0
  )
);
ALTER TABLE public.customer_oidc_flows ADD CONSTRAINT customer_oidc_flows_pending_identity_fk
  FOREIGN KEY (pending_identity_id) REFERENCES public.customer_pending_identities(id);
CREATE INDEX customer_pending_identities_expiry_idx
  ON public.customer_pending_identities(expires_at) WHERE consumed_at IS NULL;

CREATE SCHEMA cashly_identity_api AUTHORIZATION admin_action_executor;
REVOKE ALL ON SCHEMA cashly_identity_api FROM PUBLIC;
GRANT USAGE ON SCHEMA cashly_identity_api TO cashly_runtime;

CREATE FUNCTION cashly_identity_api.resolve_identity(
  p_provider text, p_subject text, p_provider_user_id text DEFAULT NULL
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_subject_user integer; v_id_user integer;
BEGIN
  IF p_provider NOT IN ('telegram','google') OR (p_subject IS NOT NULL AND length(p_subject) NOT BETWEEN 1 AND 255)
     OR (p_provider='telegram' AND (p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'))
     OR (p_provider='google' AND (p_subject IS NULL OR p_provider_user_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'invalid_verified_identity' USING ERRCODE='22023';
  END IF;
  IF p_subject IS NOT NULL THEN
    SELECT user_id INTO v_subject_user FROM public.customer_identities
      WHERE provider=p_provider AND provider_subject=p_subject;
  END IF;
  IF p_provider_user_id IS NOT NULL THEN
    SELECT user_id INTO v_id_user FROM public.customer_identities
      WHERE provider=p_provider AND provider_user_id=p_provider_user_id;
  END IF;
  IF v_subject_user IS NOT NULL AND v_id_user IS NOT NULL AND v_subject_user<>v_id_user THEN
    RAISE EXCEPTION 'verified_identity_conflict' USING ERRCODE='23505';
  END IF;
  RETURN coalesce(v_subject_user,v_id_user);
END; $$;

CREATE FUNCTION cashly_identity_api.create_pending_identity(
  p_token_hash text, p_csrf_hash text, p_provider text, p_subject text,
  p_provider_user_id text, p_provider_username text, p_locale text,
  p_return_path text, p_created_at timestamptz, p_expires_at timestamptz
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_id bigint;
BEGIN
  IF p_provider NOT IN ('telegram','google') OR (p_subject IS NOT NULL AND length(p_subject) NOT BETWEEN 1 AND 255)
     OR p_locale NOT IN ('ar','en','fr') OR p_token_hash !~ '^[A-Za-z0-9_-]{43}$'
     OR p_csrf_hash !~ '^[A-Za-z0-9_-]{43}$' OR p_expires_at<=p_created_at
     OR p_expires_at>p_created_at+interval '15 minutes' OR left(p_return_path,1)<>'/'
     OR left(p_return_path,2)='//' OR position(E'\\\\' in p_return_path)>0
     OR (p_provider='telegram' AND (p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'))
     OR (p_provider='google' AND (p_subject IS NULL OR p_provider_user_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'invalid_pending_identity' USING ERRCODE='22023';
  END IF;
  DELETE FROM public.customer_pending_identities
  WHERE id IN (SELECT id FROM public.customer_pending_identities
    WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 25);
  INSERT INTO public.customer_pending_identities(token_hash,csrf_hash,provider,provider_subject,
    provider_user_id,provider_username,locale,return_path,created_at,expires_at)
  VALUES(p_token_hash,p_csrf_hash,p_provider,p_subject,p_provider_user_id,
    nullif(btrim(p_provider_username),''),p_locale,p_return_path,p_created_at,p_expires_at)
  RETURNING id INTO v_id;
  RETURN v_id;
END; $$;

CREATE FUNCTION cashly_identity_api.attach_identity(
  p_user_id integer, p_provider text, p_subject text,
  p_provider_user_id text DEFAULT NULL, p_provider_username text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_existing integer; v_telegram text;
BEGIN
  IF p_user_id IS NULL OR p_user_id<=0 OR p_provider NOT IN ('telegram','google')
     OR (p_subject IS NOT NULL AND length(p_subject) NOT BETWEEN 1 AND 255)
     OR (p_provider='telegram' AND (p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'))
     OR (p_provider='google' AND (p_subject IS NULL OR p_provider_user_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'invalid_verified_identity' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider||':'||coalesce(p_subject,p_provider_user_id),0));
  PERFORM 1 FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_not_found' USING ERRCODE='P0002'; END IF;
  SELECT user_id INTO v_existing FROM public.customer_identities
    WHERE provider=p_provider AND ((p_subject IS NOT NULL AND provider_subject=p_subject)
      OR (p_provider_user_id IS NOT NULL AND provider_user_id=p_provider_user_id));
  IF v_existing IS NOT NULL AND v_existing<>p_user_id THEN
    RAISE EXCEPTION 'identity_already_connected_elsewhere' USING ERRCODE='23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_identities WHERE user_id=p_user_id AND provider=p_provider
             AND p_subject IS NOT NULL AND provider_subject IS NOT NULL
             AND provider_subject IS DISTINCT FROM p_subject) THEN
    RAISE EXCEPTION 'provider_slot_conflict' USING ERRCODE='23505';
  END IF;
  IF p_provider='telegram' THEN
    SELECT telegram_user_id INTO v_telegram FROM public.users WHERE id=p_user_id;
    IF v_telegram IS NOT NULL AND v_telegram<>p_provider_user_id THEN
      RAISE EXCEPTION 'telegram_account_conflict' USING ERRCODE='23505';
    END IF;
    UPDATE public.users SET telegram_user_id=p_provider_user_id,
      telegram_username=coalesce(nullif(btrim(p_provider_username),''),telegram_username) WHERE id=p_user_id;
  END IF;
  INSERT INTO public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at)
    VALUES(p_user_id,p_provider,p_subject,p_provider_user_id,clock_timestamp())
    ON CONFLICT (user_id,provider) DO UPDATE SET provider_subject=coalesce(customer_identities.provider_subject,excluded.provider_subject),
      provider_user_id=coalesce(excluded.provider_user_id,customer_identities.provider_user_id),
      verified_at=excluded.verified_at;
  RETURN CASE WHEN v_existing=p_user_id THEN 'existing' ELSE 'linked' END;
END; $$;

CREATE FUNCTION cashly_identity_api.get_pending_identity(p_token_hash text)
RETURNS TABLE(id bigint, provider text, locale text, return_path text, csrf_hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.id,p.provider,p.locale,p.return_path,p.csrf_hash
  FROM public.customer_pending_identities p
  WHERE p.token_hash=p_token_hash AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp()
$$;

CREATE FUNCTION cashly_identity_api.start_pending_link(p_token_hash text, p_expected_provider text)
RETURNS TABLE(id bigint, provider text, locale text, return_path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN QUERY UPDATE public.customer_pending_identities p SET started_at=clock_timestamp()
    WHERE p.token_hash=p_token_hash AND p.provider=p_expected_provider
      AND p.started_at IS NULL AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp()
    RETURNING p.id,p.provider,p.locale,p.return_path;
END; $$;

CREATE FUNCTION cashly_identity_api.create_pending_customer(p_token_hash text, p_expected_provider text)
RETURNS TABLE(user_id integer, locale text, return_path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, cashly_identity_api AS $$
DECLARE p public.customer_pending_identities%ROWTYPE; v_user integer;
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
  INSERT INTO public.customer_identities(user_id,provider,provider_subject,provider_user_id,verified_at)
    VALUES(v_user,p.provider,p.provider_subject,p.provider_user_id,clock_timestamp());
  UPDATE public.customer_pending_identities SET consumed_at=clock_timestamp() WHERE id=p.id;
  RETURN QUERY SELECT v_user,p.locale,p.return_path;
END; $$;

CREATE FUNCTION cashly_identity_api.link_pending_to_verified(
  p_pending_id bigint, p_verified_provider text, p_verified_subject text,
  p_verified_user_id text DEFAULT NULL, p_verified_username text DEFAULT NULL
) RETURNS TABLE(user_id integer, locale text, return_path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, cashly_identity_api AS $$
DECLARE p public.customer_pending_identities%ROWTYPE; v_target integer; v_other integer;
BEGIN
  SELECT * INTO p FROM public.customer_pending_identities WHERE id=p_pending_id
    AND consumed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR p.provider=p_verified_provider THEN
    RAISE EXCEPTION 'pending_identity_unavailable' USING ERRCODE='P0002';
  END IF;
  v_target:=cashly_identity_api.resolve_identity(p_verified_provider,p_verified_subject,p_verified_user_id);
  IF v_target IS NULL THEN RAISE EXCEPTION 'existing_account_not_found' USING ERRCODE='P0002'; END IF;
  v_other:=cashly_identity_api.resolve_identity(p.provider,p.provider_subject,p.provider_user_id);
  IF v_other IS NOT NULL AND v_other<>v_target THEN
    RAISE EXCEPTION 'identities_belong_to_different_accounts' USING ERRCODE='23505';
  END IF;
  PERFORM cashly_identity_api.attach_identity(v_target,p.provider,p.provider_subject,p.provider_user_id,p.provider_username);
  PERFORM cashly_identity_api.attach_identity(v_target,p_verified_provider,p_verified_subject,p_verified_user_id,p_verified_username);
  UPDATE public.customer_pending_identities SET consumed_at=clock_timestamp() WHERE id=p.id;
  RETURN QUERY SELECT u.id,u.locale,p.return_path FROM public.users u WHERE u.id=v_target;
END; $$;

REVOKE ALL ON public.customer_pending_identities FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.customer_pending_identities_id_seq FROM PUBLIC, cashly_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cashly_identity_api FROM PUBLIC;

-- The definer owns only the identity transaction surface. The public runtime
-- role cannot write these relations directly and cannot use their sequences.
GRANT SELECT ON public.users, public.customer_identities, public.customer_pending_identities
  TO admin_action_executor;
GRANT INSERT (telegram_user_id,telegram_username,locale) ON public.users
  TO admin_action_executor;
GRANT UPDATE (telegram_user_id,telegram_username) ON public.users
  TO admin_action_executor;
GRANT INSERT (user_id,provider,provider_subject,provider_user_id,verified_at)
  ON public.customer_identities TO admin_action_executor;
GRANT UPDATE (provider_subject,provider_user_id,verified_at)
  ON public.customer_identities TO admin_action_executor;
GRANT INSERT (token_hash,csrf_hash,provider,provider_subject,provider_user_id,
  provider_username,locale,return_path,created_at,expires_at)
  ON public.customer_pending_identities TO admin_action_executor;
GRANT UPDATE (started_at,consumed_at) ON public.customer_pending_identities
  TO admin_action_executor;
GRANT DELETE ON public.customer_pending_identities TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.users_id_seq,public.customer_identities_id_seq,
  public.customer_pending_identities_id_seq TO admin_action_executor;

GRANT EXECUTE ON FUNCTION cashly_identity_api.resolve_identity(text,text,text),
  cashly_identity_api.create_pending_identity(text,text,text,text,text,text,text,text,timestamptz,timestamptz),
  cashly_identity_api.attach_identity(integer,text,text,text,text),
  cashly_identity_api.get_pending_identity(text),
  cashly_identity_api.start_pending_link(text,text),
  cashly_identity_api.create_pending_customer(text,text),
  cashly_identity_api.link_pending_to_verified(bigint,text,text,text,text) TO cashly_runtime;
GRANT INSERT (provider,purpose,target_user_id,pending_identity_id) ON public.customer_oidc_flows TO cashly_runtime;

REVOKE INSERT,UPDATE,DELETE ON public.customer_identities,public.customer_pending_identities,
  public.cashback_items,public.withdrawal_requests,public.withdrawal_payout_allocations,
  public.funding_batches,public.funding_batch_items FROM cashly_runtime;
