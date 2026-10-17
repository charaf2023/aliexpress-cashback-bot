-- Enforce a single live campaign even when concurrent Owners publish at once.
CREATE UNIQUE INDEX home_promotion_single_live_idx
  ON public.home_promotion_campaigns (published)
  WHERE published;

CREATE FUNCTION admin_actions_api.set_home_promotion_publication(
  p_id bigint, p_expected_version integer, p_published boolean, p_actor text
) RETURNS TABLE(id bigint, version integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE current_row public.home_promotion_campaigns%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1
    OR p_published IS NULL OR p_actor IS NULL OR char_length(p_actor) NOT BETWEEN 1 AND 256
  THEN RAISE EXCEPTION 'invalid promotion publication'; END IF;

  PERFORM pg_advisory_xact_lock(24024, 1);
  SELECT c.* INTO current_row
    FROM public.home_promotion_campaigns AS c
    WHERE c.id = p_id
    FOR UPDATE;
  IF NOT FOUND OR current_row.version <> p_expected_version THEN RETURN; END IF;

  IF p_published THEN
    UPDATE public.home_promotion_campaigns AS c SET
      published = false, updated_by = p_actor,
      updated_at = clock_timestamp(), version = c.version + 1
    WHERE c.published AND c.id <> p_id;
  END IF;

  RETURN QUERY UPDATE public.home_promotion_campaigns AS c SET
    published = p_published, enabled = CASE WHEN p_published THEN true ELSE c.enabled END,
    updated_by = p_actor, updated_at = clock_timestamp(), version = c.version + 1
  WHERE c.id = p_id AND c.version = p_expected_version
  RETURNING c.id, c.version;
END;
$$;

-- PostgreSQL requires the new owner to have CREATE on the containing schema.
-- Preserve the executor's original privilege state around the ownership change.
DO $$
DECLARE executor_had_create boolean := has_schema_privilege('admin_action_executor', 'admin_actions_api', 'CREATE');
BEGIN
  IF NOT executor_had_create THEN GRANT CREATE ON SCHEMA admin_actions_api TO admin_action_executor; END IF;
  ALTER FUNCTION admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text) OWNER TO admin_action_executor;
  IF NOT executor_had_create THEN REVOKE CREATE ON SCHEMA admin_actions_api FROM admin_action_executor; END IF;
END $$;

REVOKE ALL ON FUNCTION admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text)
  FROM PUBLIC, admin_readonly, cashly_runtime, bot_replacement_actions, neondb_owner;
GRANT EXECUTE ON FUNCTION admin_actions_api.set_home_promotion_publication(bigint,integer,boolean,text) TO admin_actions;
