-- Phase 22: privacy-conscious first-party customer acquisition foundation.
-- Marketing attribution is informational and is deliberately isolated from
-- provider attribution and every financial state machine.

DO $$
BEGIN
  IF has_schema_privilege('admin_action_executor','public','CREATE') THEN
    RAISE EXCEPTION 'unexpected admin action executor schema create privilege' USING ERRCODE='42501';
  END IF;
END $$;
GRANT CREATE ON SCHEMA public TO admin_action_executor;

CREATE TABLE public.customer_acquisition_visitors (
  id bigserial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  user_id integer REFERENCES public.users(id),
  first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  bound_at timestamptz,
  CONSTRAINT customer_acquisition_visitors_token_hash_valid
    CHECK (token_hash ~ '^[A-Za-z0-9_-]{43}$'),
  CONSTRAINT customer_acquisition_visitors_time_valid
    CHECK (last_seen_at >= first_seen_at AND expires_at > first_seen_at),
  CONSTRAINT customer_acquisition_visitors_binding_valid
    CHECK ((user_id IS NULL AND bound_at IS NULL) OR (user_id IS NOT NULL AND bound_at IS NOT NULL))
);
CREATE INDEX customer_acquisition_visitors_user_idx
  ON public.customer_acquisition_visitors(user_id,last_seen_at DESC,id)
  WHERE user_id IS NOT NULL;
CREATE INDEX customer_acquisition_visitors_unlinked_expiry_idx
  ON public.customer_acquisition_visitors(expires_at,id)
  WHERE user_id IS NULL;

CREATE TABLE public.customer_acquisition_touches (
  id bigserial PRIMARY KEY,
  user_id integer REFERENCES public.users(id),
  visitor_id bigint REFERENCES public.customer_acquisition_visitors(id) ON DELETE CASCADE,
  entry_channel text NOT NULL,
  source text NOT NULL,
  medium text NOT NULL,
  campaign text,
  content text,
  term text,
  landing_path text,
  referrer_hostname text,
  fingerprint text NOT NULL,
  first_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT customer_acquisition_touches_actor_valid CHECK (num_nonnulls(user_id,visitor_id)=1),
  CONSTRAINT customer_acquisition_touches_channel_valid CHECK (entry_channel IN ('web','telegram')),
  CONSTRAINT customer_acquisition_touches_source_valid CHECK (source IN ('google','tiktok','facebook','instagram','telegram','direct','other')),
  CONSTRAINT customer_acquisition_touches_medium_valid CHECK (medium IN ('organic','social','paid_social','cpc','telegram','referral','direct','other')),
  CONSTRAINT customer_acquisition_touches_campaign_valid CHECK (campaign IS NULL OR length(campaign) BETWEEN 1 AND 64 AND campaign ~ '^[a-z0-9]$|^[a-z0-9][a-z0-9._-]*[a-z0-9]$'),
  CONSTRAINT customer_acquisition_touches_content_valid CHECK (content IS NULL OR length(content) BETWEEN 1 AND 64 AND content ~ '^[a-z0-9]$|^[a-z0-9][a-z0-9._-]*[a-z0-9]$'),
  CONSTRAINT customer_acquisition_touches_term_valid CHECK (term IS NULL OR length(term) BETWEEN 1 AND 64 AND term ~ '^[a-z0-9]$|^[a-z0-9][a-z0-9._-]*[a-z0-9]$'),
  CONSTRAINT customer_acquisition_touches_landing_valid CHECK (landing_path IS NULL OR length(landing_path) BETWEEN 1 AND 160 AND landing_path ~ '^/[^?#\\]*$'),
  CONSTRAINT customer_acquisition_touches_referrer_valid CHECK (referrer_hostname IS NULL OR length(referrer_hostname) BETWEEN 1 AND 253 AND referrer_hostname ~ '^[a-z0-9.-]+$'),
  CONSTRAINT customer_acquisition_touches_fingerprint_valid CHECK (fingerprint ~ '^[0-9a-f]{32}$'),
  CONSTRAINT customer_acquisition_touches_time_valid CHECK (last_observed_at >= first_observed_at)
);
CREATE UNIQUE INDEX customer_acquisition_touches_user_fingerprint_unique
  ON public.customer_acquisition_touches(user_id,fingerprint) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX customer_acquisition_touches_visitor_fingerprint_unique
  ON public.customer_acquisition_touches(visitor_id,fingerprint) WHERE visitor_id IS NOT NULL;
CREATE INDEX customer_acquisition_touches_user_first_idx
  ON public.customer_acquisition_touches(user_id,first_observed_at,id) WHERE user_id IS NOT NULL;
CREATE INDEX customer_acquisition_touches_user_latest_idx
  ON public.customer_acquisition_touches(user_id,last_observed_at DESC,id DESC) WHERE user_id IS NOT NULL;

CREATE TABLE public.customer_acquisition_pending_telegram (
  id bigserial PRIMARY KEY,
  telegram_user_id text NOT NULL,
  pending_identity_id bigint REFERENCES public.customer_pending_identities(id) ON DELETE SET NULL,
  source text NOT NULL,
  medium text NOT NULL,
  campaign text NOT NULL,
  fingerprint text NOT NULL,
  first_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT customer_acquisition_pending_telegram_user_valid CHECK (telegram_user_id ~ '^[0-9]{1,20}$'),
  CONSTRAINT customer_acquisition_pending_telegram_source_valid CHECK (source IN ('google','tiktok','facebook','instagram','telegram','direct')),
  CONSTRAINT customer_acquisition_pending_telegram_medium_valid CHECK (medium IN ('organic','social','paid_social','cpc','telegram','referral','direct')),
  CONSTRAINT customer_acquisition_pending_telegram_campaign_valid CHECK (length(campaign) BETWEEN 1 AND 32 AND campaign ~ '^[a-z0-9]$|^[a-z0-9][a-z0-9_-]*[a-z0-9]$'),
  CONSTRAINT customer_acquisition_pending_telegram_fingerprint_valid CHECK (fingerprint ~ '^[0-9a-f]{32}$'),
  CONSTRAINT customer_acquisition_pending_telegram_time_valid CHECK (last_observed_at >= first_observed_at AND expires_at > first_observed_at)
);
CREATE UNIQUE INDEX customer_acquisition_pending_telegram_dedupe
  ON public.customer_acquisition_pending_telegram(telegram_user_id,fingerprint);
CREATE INDEX customer_acquisition_pending_telegram_expiry_idx
  ON public.customer_acquisition_pending_telegram(expires_at,id);
CREATE INDEX customer_acquisition_pending_identity_idx
  ON public.customer_acquisition_pending_telegram(pending_identity_id,id)
  WHERE pending_identity_id IS NOT NULL;

CREATE TABLE public.customer_shopping_activity (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  event_type text NOT NULL DEFAULT 'shopping_offer_generated',
  entry_channel text NOT NULL,
  offer_count integer NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT customer_shopping_activity_event_valid CHECK (event_type='shopping_offer_generated'),
  CONSTRAINT customer_shopping_activity_channel_valid CHECK (entry_channel IN ('web','telegram')),
  CONSTRAINT customer_shopping_activity_offer_count_valid CHECK (offer_count BETWEEN 1 AND 20)
);
CREATE INDEX customer_shopping_activity_user_occurred_idx
  ON public.customer_shopping_activity(user_id,occurred_at,id);
CREATE INDEX customer_shopping_activity_occurred_idx
  ON public.customer_shopping_activity(occurred_at,id);

ALTER TABLE public.customer_acquisition_visitors OWNER TO admin_action_executor;
ALTER TABLE public.customer_acquisition_touches OWNER TO admin_action_executor;
ALTER TABLE public.customer_acquisition_pending_telegram OWNER TO admin_action_executor;
ALTER TABLE public.customer_shopping_activity OWNER TO admin_action_executor;
REVOKE ALL ON public.customer_acquisition_visitors,
  public.customer_acquisition_touches,
  public.customer_acquisition_pending_telegram,
  public.customer_shopping_activity FROM PUBLIC,cashly_runtime,admin_actions,admin_readonly;
REVOKE ALL ON SEQUENCE public.customer_acquisition_visitors_id_seq,
  public.customer_acquisition_touches_id_seq,
  public.customer_acquisition_pending_telegram_id_seq,
  public.customer_shopping_activity_id_seq FROM PUBLIC,cashly_runtime,admin_actions,admin_readonly;

CREATE FUNCTION cashly_runtime_api.capture_web_acquisition(
  p_token_hash text,p_user_id integer,p_source text,p_medium text,p_campaign text,
  p_content text,p_term text,p_landing_path text,p_referrer_hostname text
) RETURNS TABLE(result_code text,visitor_record_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_visitor public.customer_acquisition_visitors%ROWTYPE;v_fingerprint text;v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_token_hash !~ '^[A-Za-z0-9_-]{43}$' OR (p_user_id IS NOT NULL AND p_user_id<1)
    OR p_source NOT IN ('google','tiktok','facebook','instagram','telegram','direct','other')
    OR p_medium NOT IN ('organic','social','paid_social','cpc','telegram','referral','direct','other') THEN
    RAISE EXCEPTION 'invalid acquisition capture' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_token_hash,0));
  DELETE FROM public.customer_acquisition_visitors WHERE id IN (
    SELECT id FROM public.customer_acquisition_visitors WHERE user_id IS NULL AND expires_at<=v_now ORDER BY id LIMIT 100
  );
  SELECT * INTO v_visitor FROM public.customer_acquisition_visitors WHERE token_hash=p_token_hash FOR UPDATE;
  IF FOUND AND p_user_id IS NOT NULL AND v_visitor.user_id IS NOT NULL AND v_visitor.user_id<>p_user_id THEN
    RETURN QUERY SELECT 'rotate_required',v_visitor.id;RETURN;
  END IF;
  IF NOT FOUND THEN
    INSERT INTO public.customer_acquisition_visitors(token_hash,user_id,expires_at,bound_at)
    VALUES(p_token_hash,p_user_id,v_now+interval '90 days',CASE WHEN p_user_id IS NULL THEN NULL ELSE v_now END)
    RETURNING * INTO v_visitor;
  ELSE
    IF v_visitor.user_id IS NULL AND p_user_id IS NOT NULL THEN
      INSERT INTO public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint,first_observed_at,last_observed_at)
      SELECT p_user_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint,first_observed_at,last_observed_at
      FROM public.customer_acquisition_touches WHERE visitor_id=v_visitor.id
      ON CONFLICT(user_id,fingerprint) WHERE user_id IS NOT NULL DO UPDATE
        SET first_observed_at=least(customer_acquisition_touches.first_observed_at,excluded.first_observed_at),
            last_observed_at=greatest(customer_acquisition_touches.last_observed_at,excluded.last_observed_at);
      DELETE FROM public.customer_acquisition_touches WHERE visitor_id=v_visitor.id;
    END IF;
    UPDATE public.customer_acquisition_visitors SET last_seen_at=v_now,expires_at=v_now+interval '90 days',
      user_id=coalesce(user_id,p_user_id),bound_at=CASE WHEN coalesce(user_id,p_user_id) IS NULL THEN NULL ELSE coalesce(bound_at,v_now) END
    WHERE id=v_visitor.id RETURNING * INTO v_visitor;
  END IF;
  v_fingerprint:=md5(concat_ws(E'\\x1f','web',p_source,p_medium,coalesce(p_campaign,''),coalesce(p_content,''),
    coalesce(p_term,''),coalesce(p_landing_path,''),coalesce(p_referrer_hostname,'')));
  IF v_visitor.user_id IS NULL THEN
    INSERT INTO public.customer_acquisition_touches(visitor_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint)
    VALUES(v_visitor.id,'web',p_source,p_medium,p_campaign,p_content,p_term,p_landing_path,p_referrer_hostname,v_fingerprint)
    ON CONFLICT(visitor_id,fingerprint) WHERE customer_acquisition_touches.visitor_id IS NOT NULL DO UPDATE SET last_observed_at=v_now;
  ELSE
    INSERT INTO public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint)
    VALUES(v_visitor.user_id,'web',p_source,p_medium,p_campaign,p_content,p_term,p_landing_path,p_referrer_hostname,v_fingerprint)
    ON CONFLICT(user_id,fingerprint) WHERE user_id IS NOT NULL DO UPDATE SET last_observed_at=v_now;
  END IF;
  RETURN QUERY SELECT 'captured',v_visitor.id;
END $$;

CREATE FUNCTION cashly_runtime_api.bind_web_acquisition(p_token_hash text,p_user_id integer)
RETURNS TABLE(result_code text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_visitor public.customer_acquisition_visitors%ROWTYPE;v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_token_hash !~ '^[A-Za-z0-9_-]{43}$' OR p_user_id<1 THEN RAISE EXCEPTION 'invalid acquisition binding' USING ERRCODE='22023';END IF;
  SELECT * INTO v_visitor FROM public.customer_acquisition_visitors WHERE token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text;RETURN;END IF;
  IF v_visitor.user_id IS NOT NULL AND v_visitor.user_id<>p_user_id THEN RETURN QUERY SELECT 'rotate_required'::text;RETURN;END IF;
  INSERT INTO public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint,first_observed_at,last_observed_at)
  SELECT p_user_id,entry_channel,source,medium,campaign,content,term,landing_path,referrer_hostname,fingerprint,first_observed_at,last_observed_at
  FROM public.customer_acquisition_touches WHERE visitor_id=v_visitor.id
  ON CONFLICT(user_id,fingerprint) WHERE user_id IS NOT NULL DO UPDATE
    SET first_observed_at=least(customer_acquisition_touches.first_observed_at,excluded.first_observed_at),
        last_observed_at=greatest(customer_acquisition_touches.last_observed_at,excluded.last_observed_at);
  DELETE FROM public.customer_acquisition_touches WHERE visitor_id=v_visitor.id;
  UPDATE public.customer_acquisition_visitors SET user_id=p_user_id,bound_at=coalesce(bound_at,v_now),last_seen_at=v_now,expires_at=v_now+interval '90 days' WHERE id=v_visitor.id;
  RETURN QUERY SELECT 'bound'::text;
END $$;

CREATE FUNCTION cashly_runtime_api.capture_telegram_acquisition(
  p_telegram_user_id text,p_user_id integer,p_source text,p_medium text,p_campaign text
) RETURNS TABLE(result_code text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_fingerprint text;v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_telegram_user_id !~ '^[0-9]{1,20}$' OR (p_user_id IS NOT NULL AND p_user_id<1)
    OR p_source NOT IN ('google','tiktok','facebook','instagram','telegram','direct')
    OR p_medium NOT IN ('organic','social','paid_social','cpc','telegram','referral','direct')
    OR p_campaign !~ '^[a-z0-9][a-z0-9_-]{0,31}$' THEN RAISE EXCEPTION 'invalid telegram acquisition' USING ERRCODE='22023';END IF;
  v_fingerprint:=md5(concat_ws(E'\\x1f','telegram',p_source,p_medium,p_campaign));
  DELETE FROM public.customer_acquisition_pending_telegram WHERE id IN (
    SELECT id FROM public.customer_acquisition_pending_telegram WHERE expires_at<=v_now ORDER BY id LIMIT 100
  );
  IF p_user_id IS NULL THEN
    INSERT INTO public.customer_acquisition_pending_telegram(telegram_user_id,source,medium,campaign,fingerprint,expires_at)
    VALUES(p_telegram_user_id,p_source,p_medium,p_campaign,v_fingerprint,v_now+interval '24 hours')
    ON CONFLICT(telegram_user_id,fingerprint) DO UPDATE SET last_observed_at=v_now,expires_at=v_now+interval '24 hours';
    RETURN QUERY SELECT 'pending'::text;
    RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id AND (u.telegram_user_id=p_telegram_user_id OR EXISTS(
    SELECT 1 FROM public.customer_identities i WHERE i.user_id=u.id AND i.provider='telegram' AND i.provider_user_id=p_telegram_user_id))) THEN
    RAISE EXCEPTION 'telegram identity mismatch' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,fingerprint)
  VALUES(p_user_id,'telegram',p_source,p_medium,p_campaign,v_fingerprint)
  ON CONFLICT(user_id,fingerprint) WHERE user_id IS NOT NULL DO UPDATE SET last_observed_at=v_now;
  DELETE FROM public.customer_acquisition_pending_telegram WHERE telegram_user_id=p_telegram_user_id;
  RETURN QUERY SELECT 'attached'::text;
END $$;

CREATE FUNCTION cashly_runtime_api.link_pending_telegram_acquisition(p_telegram_user_id text,p_pending_identity_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.customer_pending_identities p WHERE p.id=p_pending_identity_id AND p.provider='telegram' AND p.provider_user_id=p_telegram_user_id) THEN
    RAISE EXCEPTION 'pending identity mismatch' USING ERRCODE='42501';
  END IF;
  UPDATE public.customer_acquisition_pending_telegram SET pending_identity_id=p_pending_identity_id
  WHERE telegram_user_id=p_telegram_user_id AND expires_at>clock_timestamp();
END $$;

CREATE FUNCTION cashly_runtime_api.bind_pending_telegram_acquisition(p_user_id integer,p_telegram_user_id text,p_pending_identity_id bigint DEFAULT NULL)
RETURNS TABLE(attached_count integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_count integer;v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_user_id<1 OR p_telegram_user_id !~ '^[0-9]{1,20}$' OR NOT EXISTS(
    SELECT 1 FROM public.users u WHERE u.id=p_user_id AND (u.telegram_user_id=p_telegram_user_id OR EXISTS(
      SELECT 1 FROM public.customer_identities i WHERE i.user_id=u.id AND i.provider='telegram' AND i.provider_user_id=p_telegram_user_id))
  ) THEN RAISE EXCEPTION 'telegram identity mismatch' USING ERRCODE='42501';END IF;
  INSERT INTO public.customer_acquisition_touches(user_id,entry_channel,source,medium,campaign,fingerprint,first_observed_at,last_observed_at)
  SELECT p_user_id,'telegram',source,medium,campaign,fingerprint,first_observed_at,last_observed_at
  FROM public.customer_acquisition_pending_telegram
  WHERE telegram_user_id=p_telegram_user_id AND expires_at>v_now AND (p_pending_identity_id IS NULL OR pending_identity_id=p_pending_identity_id)
  ON CONFLICT(user_id,fingerprint) WHERE user_id IS NOT NULL DO UPDATE
    SET first_observed_at=least(customer_acquisition_touches.first_observed_at,excluded.first_observed_at),
        last_observed_at=greatest(customer_acquisition_touches.last_observed_at,excluded.last_observed_at);
  GET DIAGNOSTICS v_count=ROW_COUNT;
  DELETE FROM public.customer_acquisition_pending_telegram
  WHERE telegram_user_id=p_telegram_user_id AND (p_pending_identity_id IS NULL OR pending_identity_id=p_pending_identity_id);
  RETURN QUERY SELECT v_count;
END $$;

CREATE FUNCTION cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(p_user_id integer,p_pending_identity_id bigint)
RETURNS TABLE(attached_count integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_telegram_user_id text;
BEGIN
  SELECT p.provider_user_id INTO v_telegram_user_id FROM public.customer_pending_identities p
  WHERE p.id=p_pending_identity_id AND p.provider='telegram';
  IF v_telegram_user_id IS NULL THEN RAISE EXCEPTION 'pending telegram identity missing' USING ERRCODE='42501';END IF;
  RETURN QUERY SELECT * FROM cashly_runtime_api.bind_pending_telegram_acquisition(p_user_id,v_telegram_user_id,p_pending_identity_id);
END $$;

CREATE FUNCTION cashly_runtime_api.record_shopping_offer_generated(p_user_id integer,p_entry_channel text,p_offer_count integer)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_id bigint;
BEGIN
  IF p_user_id<1 OR p_entry_channel NOT IN ('web','telegram') OR p_offer_count NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'invalid shopping activity' USING ERRCODE='22023';END IF;
  INSERT INTO public.customer_shopping_activity(user_id,entry_channel,offer_count)
  VALUES(p_user_id,p_entry_channel,p_offer_count) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE VIEW public.customer_acquisition_attribution AS
SELECT u.id AS user_id,
  first_touch.id AS first_touch_id,first_touch.entry_channel AS first_entry_channel,
  first_touch.source AS first_source,first_touch.medium AS first_medium,first_touch.campaign AS first_campaign,
  first_touch.first_observed_at AS first_observed_at,
  latest_touch.id AS latest_meaningful_touch_id,latest_touch.entry_channel AS latest_meaningful_entry_channel,
  latest_touch.source AS latest_meaningful_source,latest_touch.medium AS latest_meaningful_medium,
  latest_touch.campaign AS latest_meaningful_campaign,latest_touch.last_observed_at AS latest_meaningful_observed_at
FROM public.users u
LEFT JOIN LATERAL (
  SELECT t.* FROM public.customer_acquisition_touches t WHERE t.user_id=u.id
  ORDER BY t.first_observed_at,t.id LIMIT 1
) first_touch ON true
LEFT JOIN LATERAL (
  SELECT t.* FROM public.customer_acquisition_touches t WHERE t.user_id=u.id
    AND (t.campaign IS NOT NULL OR t.referrer_hostname IS NOT NULL OR t.source NOT IN ('direct','other'))
  ORDER BY t.last_observed_at DESC,t.id DESC LIMIT 1
) latest_touch ON true;
ALTER VIEW public.customer_acquisition_attribution OWNER TO admin_action_executor;
REVOKE ALL ON public.customer_acquisition_attribution FROM PUBLIC,cashly_runtime,admin_actions;
GRANT SELECT ON public.customer_acquisition_attribution TO admin_readonly;

CREATE FUNCTION public.customer_acquisition_attribution_at(p_user_id integer,p_conversion_at timestamptz)
RETURNS TABLE(
  first_touch_id bigint,first_entry_channel text,first_source text,first_medium text,first_campaign text,first_observed_at timestamptz,
  latest_meaningful_touch_id bigint,latest_meaningful_entry_channel text,latest_meaningful_source text,
  latest_meaningful_medium text,latest_meaningful_campaign text,latest_meaningful_observed_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT first_touch.id,first_touch.entry_channel,first_touch.source,first_touch.medium,first_touch.campaign,first_touch.first_observed_at,
    latest_touch.id,latest_touch.entry_channel,latest_touch.source,latest_touch.medium,latest_touch.campaign,
    CASE WHEN latest_touch.last_observed_at<=p_conversion_at THEN latest_touch.last_observed_at ELSE latest_touch.first_observed_at END
  FROM (SELECT 1) anchor
  LEFT JOIN LATERAL (
    SELECT t.* FROM public.customer_acquisition_touches t
    WHERE t.user_id=p_user_id AND t.first_observed_at<=p_conversion_at
    ORDER BY t.first_observed_at,t.id LIMIT 1
  ) first_touch ON true
  LEFT JOIN LATERAL (
    SELECT t.* FROM public.customer_acquisition_touches t
    WHERE t.user_id=p_user_id AND t.first_observed_at<=p_conversion_at
      AND (t.campaign IS NOT NULL OR t.referrer_hostname IS NOT NULL OR t.source NOT IN ('direct','other'))
    ORDER BY (CASE WHEN t.last_observed_at<=p_conversion_at THEN t.last_observed_at ELSE t.first_observed_at END) DESC,t.id DESC LIMIT 1
  ) latest_touch ON true
$$;
ALTER FUNCTION public.customer_acquisition_attribution_at(integer,timestamptz) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION public.customer_acquisition_attribution_at(integer,timestamptz) FROM PUBLIC,cashly_runtime,admin_actions;
GRANT EXECUTE ON FUNCTION public.customer_acquisition_attribution_at(integer,timestamptz) TO admin_readonly;

ALTER FUNCTION cashly_runtime_api.capture_web_acquisition(text,integer,text,text,text,text,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.bind_web_acquisition(text,integer) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.capture_telegram_acquisition(text,integer,text,text,text) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.link_pending_telegram_acquisition(text,bigint) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.bind_pending_telegram_acquisition(integer,text,bigint) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(integer,bigint) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_runtime_api.record_shopping_offer_generated(integer,text,integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_runtime_api.capture_web_acquisition(text,integer,text,text,text,text,text,text,text),
  cashly_runtime_api.bind_web_acquisition(text,integer),
  cashly_runtime_api.capture_telegram_acquisition(text,integer,text,text,text),
  cashly_runtime_api.link_pending_telegram_acquisition(text,bigint),
  cashly_runtime_api.bind_pending_telegram_acquisition(integer,text,bigint),
  cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(integer,bigint),
  cashly_runtime_api.record_shopping_offer_generated(integer,text,integer)
FROM PUBLIC,admin_actions,admin_readonly;
GRANT EXECUTE ON FUNCTION cashly_runtime_api.capture_web_acquisition(text,integer,text,text,text,text,text,text,text),
  cashly_runtime_api.bind_web_acquisition(text,integer),
  cashly_runtime_api.capture_telegram_acquisition(text,integer,text,text,text),
  cashly_runtime_api.link_pending_telegram_acquisition(text,bigint),
  cashly_runtime_api.bind_pending_telegram_acquisition(integer,text,bigint),
  cashly_runtime_api.bind_pending_telegram_acquisition_by_identity(integer,bigint),
  cashly_runtime_api.record_shopping_offer_generated(integer,text,integer)
TO cashly_runtime;

REVOKE CREATE ON SCHEMA public FROM admin_action_executor;
