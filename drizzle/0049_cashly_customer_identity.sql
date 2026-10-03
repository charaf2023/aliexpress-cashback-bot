-- Phase 3J.1C: canonical customer identities and request-driven web authentication.
-- Existing financial ownership remains anchored to public.users(id).

CREATE TABLE public.customer_identities (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,31}$'),
  provider_subject text,
  provider_user_id text,
  verified_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_identities_identifier_required
    CHECK (provider_subject IS NOT NULL OR provider_user_id IS NOT NULL),
  CONSTRAINT customer_identities_subject_valid
    CHECK (provider_subject IS NULL OR length(provider_subject) BETWEEN 1 AND 255),
  CONSTRAINT customer_identities_user_id_valid
    CHECK (provider_user_id IS NULL OR length(provider_user_id) BETWEEN 1 AND 255),
  UNIQUE (user_id, provider)
);
CREATE UNIQUE INDEX customer_identities_provider_subject_unique
  ON public.customer_identities(provider, provider_subject)
  WHERE provider_subject IS NOT NULL;
CREATE UNIQUE INDEX customer_identities_provider_user_id_unique
  ON public.customer_identities(provider, provider_user_id)
  WHERE provider_user_id IS NOT NULL;
CREATE INDEX customer_identities_user_id_idx
  ON public.customer_identities(user_id, id);

-- Bot-authenticated Telegram IDs are already authoritative. OIDC subjects are
-- deliberately left NULL until Telegram signs one for that customer.
INSERT INTO public.customer_identities(
  user_id, provider, provider_subject, provider_user_id, verified_at, created_at
)
SELECT id, 'telegram', NULL, telegram_user_id, created_at, created_at
FROM public.users
ON CONFLICT (user_id, provider) DO NOTHING;

CREATE TABLE public.customer_oidc_flows (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[A-Za-z0-9_-]{43}$'),
  verifier_hash text NOT NULL CHECK (verifier_hash ~ '^[A-Za-z0-9_-]{43}$'),
  nonce_hash text NOT NULL CHECK (nonce_hash ~ '^[A-Za-z0-9_-]{43}$'),
  return_path text NOT NULL DEFAULT '/',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT customer_oidc_flows_return_path_safe CHECK (
    left(return_path, 1) = '/'
    AND left(return_path, 2) <> '//'
    AND position(E'\\\\' in return_path) = 0
  ),
  CONSTRAINT customer_oidc_flows_expiry_valid CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '15 minutes'
  )
);
CREATE INDEX customer_oidc_flows_expiry_idx
  ON public.customer_oidc_flows(expires_at);

CREATE TABLE public.customer_web_sessions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[A-Za-z0-9_-]{43}$'),
  csrf_hash text NOT NULL CHECK (csrf_hash ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT customer_web_sessions_expiry_valid CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '31 days'
  )
);
CREATE INDEX customer_web_sessions_user_idx
  ON public.customer_web_sessions(user_id, expires_at DESC, id DESC);
CREATE INDEX customer_web_sessions_expiry_idx
  ON public.customer_web_sessions(expires_at)
  WHERE revoked_at IS NULL;

-- One transaction and one advisory lock resolve signed Telegram identity claims
-- against the legacy Bot API locator. Any disagreement fails closed.
CREATE FUNCTION public.resolve_verified_telegram_identity(
  p_provider_subject text,
  p_provider_user_id text,
  p_username text DEFAULT NULL
)
RETURNS TABLE(user_id integer, resolution text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_subject_user integer;
  v_provider_user integer;
  v_legacy_user integer;
  v_user integer;
  v_identity_id integer;
  v_existing_subject text;
BEGIN
  IF p_provider_subject IS NULL OR length(p_provider_subject) NOT BETWEEN 1 AND 255
     OR p_provider_user_id IS NULL OR p_provider_user_id !~ '^[0-9]{1,32}$'
     OR (p_username IS NOT NULL AND length(p_username) > 64) THEN
    RAISE EXCEPTION 'invalid_verified_identity' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('telegram-identity:' || p_provider_user_id, 0)
  );

  SELECT ci.user_id INTO v_subject_user
  FROM public.customer_identities ci
  WHERE ci.provider = 'telegram' AND ci.provider_subject = p_provider_subject;

  SELECT ci.id, ci.user_id, ci.provider_subject
  INTO v_identity_id, v_provider_user, v_existing_subject
  FROM public.customer_identities ci
  WHERE ci.provider = 'telegram' AND ci.provider_user_id = p_provider_user_id;

  SELECT u.id INTO v_legacy_user
  FROM public.users u
  WHERE u.telegram_user_id = p_provider_user_id;

  IF (v_subject_user IS NOT NULL AND v_provider_user IS NOT NULL AND v_subject_user <> v_provider_user)
     OR (v_subject_user IS NOT NULL AND v_legacy_user IS NOT NULL AND v_subject_user <> v_legacy_user)
     OR (v_provider_user IS NOT NULL AND v_legacy_user IS NOT NULL AND v_provider_user <> v_legacy_user) THEN
    RAISE EXCEPTION 'verified_identity_conflict' USING ERRCODE = '23505';
  END IF;

  IF v_existing_subject IS NOT NULL AND v_existing_subject <> p_provider_subject THEN
    RAISE EXCEPTION 'verified_identity_conflict' USING ERRCODE = '23505';
  END IF;

  v_user := coalesce(v_subject_user, v_provider_user, v_legacy_user);
  IF v_user IS NULL THEN
    INSERT INTO public.users(telegram_user_id, telegram_username, locale)
    VALUES (p_provider_user_id, nullif(pg_catalog.btrim(p_username), ''), 'ar')
    RETURNING id INTO v_user;

    INSERT INTO public.customer_identities(
      user_id, provider, provider_subject, provider_user_id, verified_at
    ) VALUES (
      v_user, 'telegram', p_provider_subject, p_provider_user_id, clock_timestamp()
    );
    RETURN QUERY SELECT v_user, 'created'::text;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user
      AND u.telegram_user_id IS DISTINCT FROM p_provider_user_id
  ) THEN
    RAISE EXCEPTION 'verified_identity_conflict' USING ERRCODE = '23505';
  END IF;

  UPDATE public.users
  SET telegram_username = coalesce(nullif(pg_catalog.btrim(p_username), ''), telegram_username)
  WHERE id = v_user;

  IF v_identity_id IS NOT NULL THEN
    UPDATE public.customer_identities
    SET provider_subject = coalesce(provider_subject, p_provider_subject),
        verified_at = clock_timestamp()
    WHERE id = v_identity_id;
  ELSE
    INSERT INTO public.customer_identities(
      user_id, provider, provider_subject, provider_user_id, verified_at
    ) VALUES (
      v_user, 'telegram', p_provider_subject, p_provider_user_id, clock_timestamp()
    );
  END IF;

  RETURN QUERY SELECT v_user,
    CASE WHEN v_legacy_user IS NOT NULL AND v_provider_user IS NULL THEN 'linked'::text
         ELSE 'existing'::text END;
END;
$$;

REVOKE ALL ON public.customer_identities, public.customer_oidc_flows,
  public.customer_web_sessions FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.customer_identities_id_seq,
  public.customer_web_sessions_id_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_verified_telegram_identity(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_verified_telegram_identity(text, text, text) TO neondb_owner;
