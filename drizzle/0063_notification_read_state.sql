-- Phase 19.1: persisted customer and per-admin notification read state.
ALTER TABLE public.customer_notification_outbox
  ADD COLUMN read_at timestamptz;

CREATE INDEX customer_notification_outbox_unread_user_idx
  ON public.customer_notification_outbox(user_id,id DESC)
  WHERE read_at IS NULL;

CREATE TABLE admin_actions_api.admin_notification_reads (
  admin_principal_id bigint NOT NULL REFERENCES admin_actions_api.admin_principals(id) ON DELETE CASCADE,
  notification_id integer NOT NULL REFERENCES public.customer_notification_outbox(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(admin_principal_id,notification_id)
);

CREATE INDEX admin_notification_reads_notification_idx
  ON admin_actions_api.admin_notification_reads(notification_id,admin_principal_id);

CREATE TABLE admin_actions_api.admin_support_ticket_views (
  admin_principal_id bigint NOT NULL REFERENCES admin_actions_api.admin_principals(id) ON DELETE CASCADE,
  ticket_id integer NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  last_seen_customer_message_id integer NOT NULL REFERENCES public.support_ticket_messages(id),
  viewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(admin_principal_id,ticket_id)
);

CREATE INDEX admin_support_ticket_views_ticket_idx
  ON admin_actions_api.admin_support_ticket_views(ticket_id,admin_principal_id);

ALTER TABLE admin_actions_api.admin_notification_reads OWNER TO admin_action_executor;
ALTER TABLE admin_actions_api.admin_support_ticket_views OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.admin_notification_reads,
  admin_actions_api.admin_support_ticket_views
FROM PUBLIC,admin_readonly,admin_actions,cashly_runtime;
GRANT UPDATE(read_at) ON public.customer_notification_outbox TO admin_action_executor;

CREATE FUNCTION admin_actions_api.is_admin_notification_unread(p_notification_id integer,p_actor_subject text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT EXISTS(SELECT 1 FROM public.customer_notification_outbox n WHERE n.id=p_notification_id)
 AND NOT EXISTS(SELECT 1 FROM admin_actions_api.admin_principals p JOIN admin_actions_api.admin_notification_reads r ON r.admin_principal_id=p.id WHERE p.access_subject=p_actor_subject AND p.state='active' AND r.notification_id=p_notification_id)
$$;
CREATE FUNCTION admin_actions_api.is_admin_support_ticket_unread(p_reference uuid,p_actor_subject text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.support_tickets t JOIN admin_actions_api.admin_principals p ON p.access_subject=p_actor_subject AND p.state='active'
  LEFT JOIN admin_actions_api.admin_support_ticket_views v ON v.admin_principal_id=p.id AND v.ticket_id=t.id
  WHERE t.web_reference=p_reference AND EXISTS(SELECT 1 FROM public.support_ticket_messages m WHERE m.ticket_id=t.id AND m.direction='customer_to_staff' AND m.id>coalesce(v.last_seen_customer_message_id,0))
 )
$$;
CREATE FUNCTION admin_actions_api.get_admin_unread_counts(p_actor_subject text)
RETURNS TABLE(notifications integer,support integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT
  (SELECT count(*)::int FROM public.customer_notification_outbox n WHERE admin_actions_api.is_admin_notification_unread(n.id,p_actor_subject)),
  (SELECT count(*)::int FROM public.support_tickets t WHERE admin_actions_api.is_admin_support_ticket_unread(t.web_reference,p_actor_subject))
$$;
CREATE FUNCTION admin_actions_api.latest_support_customer_message_id(p_reference uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
 SELECT max(m.id)::int FROM public.support_ticket_messages m JOIN public.support_tickets t ON t.id=m.ticket_id WHERE t.web_reference=p_reference AND m.direction='customer_to_staff'
$$;
ALTER FUNCTION admin_actions_api.is_admin_notification_unread(integer,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.is_admin_support_ticket_unread(uuid,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.get_admin_unread_counts(text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.latest_support_customer_message_id(uuid) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.is_admin_notification_unread(integer,text),admin_actions_api.is_admin_support_ticket_unread(uuid,text),admin_actions_api.get_admin_unread_counts(text),admin_actions_api.latest_support_customer_message_id(uuid) FROM PUBLIC,admin_actions,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.is_admin_notification_unread(integer,text),admin_actions_api.is_admin_support_ticket_unread(uuid,text),admin_actions_api.get_admin_unread_counts(text),admin_actions_api.latest_support_customer_message_id(uuid) TO admin_readonly;

CREATE FUNCTION cashly_runtime_api.mark_customer_notification_read(
  p_user_id integer,p_notification_id integer
) RETURNS TABLE(result_code text,read_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cashly_runtime_api AS $$
DECLARE v_read_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_user_id<1 OR p_notification_id IS NULL OR p_notification_id<1 THEN
    RAISE EXCEPTION 'invalid notification read request' USING ERRCODE='22023';
  END IF;
  UPDATE public.customer_notification_outbox
  SET read_at=coalesce(customer_notification_outbox.read_at,clock_timestamp())
  WHERE id=p_notification_id AND user_id=p_user_id
  RETURNING customer_notification_outbox.read_at INTO v_read_at;
  IF v_read_at IS NULL THEN RETURN QUERY SELECT 'not_found',NULL::timestamptz;RETURN;END IF;
  RETURN QUERY SELECT 'read',v_read_at;
END $$;
ALTER FUNCTION cashly_runtime_api.mark_customer_notification_read(integer,integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION cashly_runtime_api.mark_customer_notification_read(integer,integer)
  FROM PUBLIC,admin_readonly,admin_actions;
GRANT EXECUTE ON FUNCTION cashly_runtime_api.mark_customer_notification_read(integer,integer)
  TO cashly_runtime;

CREATE FUNCTION admin_actions_api.mark_admin_notification_read(
  p_notification_id integer,p_actor_subject text
) RETURNS TABLE(result_code text,read_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_principal_id bigint;v_read_at timestamptz;
BEGIN
  SELECT id INTO v_principal_id FROM admin_actions_api.admin_principals
  WHERE access_subject=p_actor_subject AND state='active';
  IF v_principal_id IS NULL OR p_notification_id IS NULL OR p_notification_id<1 THEN
    RETURN QUERY SELECT 'not_found',NULL::timestamptz;RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.customer_notification_outbox WHERE id=p_notification_id) THEN
    RETURN QUERY SELECT 'not_found',NULL::timestamptz;RETURN;
  END IF;
  INSERT INTO admin_actions_api.admin_notification_reads(admin_principal_id,notification_id)
  VALUES(v_principal_id,p_notification_id)
  ON CONFLICT(admin_principal_id,notification_id) DO NOTHING;
  SELECT r.read_at INTO v_read_at FROM admin_actions_api.admin_notification_reads r
  WHERE r.admin_principal_id=v_principal_id AND r.notification_id=p_notification_id;
  RETURN QUERY SELECT 'read',v_read_at;
END $$;

CREATE FUNCTION admin_actions_api.mark_admin_support_ticket_viewed(
  p_reference uuid,p_actor_subject text,p_through_customer_message_id integer
) RETURNS TABLE(result_code text,last_seen_customer_message_id integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_principal_id bigint;v_ticket_id integer;v_boundary integer;
BEGIN
  SELECT id INTO v_principal_id FROM admin_actions_api.admin_principals
  WHERE access_subject=p_actor_subject AND state='active';
  SELECT id INTO v_ticket_id FROM public.support_tickets WHERE web_reference=p_reference;
  IF v_principal_id IS NULL OR v_ticket_id IS NULL OR p_through_customer_message_id IS NULL THEN
    RETURN QUERY SELECT 'not_found',NULL::integer;RETURN;
  END IF;
  SELECT id INTO v_boundary FROM public.support_ticket_messages
  WHERE id=p_through_customer_message_id AND ticket_id=v_ticket_id AND direction='customer_to_staff';
  IF v_boundary IS NULL THEN RETURN QUERY SELECT 'invalid_boundary',NULL::integer;RETURN;END IF;
  INSERT INTO admin_actions_api.admin_support_ticket_views(admin_principal_id,ticket_id,last_seen_customer_message_id)
  VALUES(v_principal_id,v_ticket_id,v_boundary)
  ON CONFLICT(admin_principal_id,ticket_id) DO UPDATE
  SET last_seen_customer_message_id=greatest(admin_support_ticket_views.last_seen_customer_message_id,excluded.last_seen_customer_message_id),
      viewed_at=clock_timestamp();
  SELECT v.last_seen_customer_message_id INTO v_boundary
  FROM admin_actions_api.admin_support_ticket_views v
  WHERE v.admin_principal_id=v_principal_id AND v.ticket_id=v_ticket_id;
  RETURN QUERY SELECT 'read',v_boundary;
END $$;

ALTER FUNCTION admin_actions_api.mark_admin_notification_read(integer,text) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.mark_admin_support_ticket_viewed(uuid,text,integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.mark_admin_notification_read(integer,text),
  admin_actions_api.mark_admin_support_ticket_viewed(uuid,text,integer)
FROM PUBLIC,admin_readonly,cashly_runtime;
GRANT EXECUTE ON FUNCTION admin_actions_api.mark_admin_notification_read(integer,text),
  admin_actions_api.mark_admin_support_ticket_viewed(uuid,text,integer)
TO admin_actions;
