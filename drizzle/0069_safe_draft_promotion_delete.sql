CREATE FUNCTION admin_actions_api.delete_draft_home_promotion_campaign(
  p_id bigint, p_expected_version integer, p_confirmation_name text, p_actor text
) RETURNS TABLE(deleted boolean, reason text, campaign_name text, products integer, categories integer, tiles integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE current_row public.home_promotion_campaigns%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1
    OR p_confirmation_name IS NULL OR char_length(p_confirmation_name) NOT BETWEEN 1 AND 120
    OR p_actor IS NULL OR char_length(p_actor) NOT BETWEEN 1 AND 256
  THEN RAISE EXCEPTION 'invalid campaign delete request'; END IF;

  SELECT c.* INTO current_row FROM public.home_promotion_campaigns AS c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT false, 'not_found'::text, NULL::text, NULL::integer, NULL::integer, NULL::integer; RETURN; END IF;
  IF current_row.version <> p_expected_version THEN RETURN QUERY SELECT false, 'stale_version'::text, current_row.campaign_name, NULL::integer, NULL::integer, NULL::integer; RETURN; END IF;
  IF current_row.published THEN RETURN QUERY SELECT false, 'live_campaign'::text, current_row.campaign_name, NULL::integer, NULL::integer, NULL::integer; RETURN; END IF;
  IF current_row.campaign_name <> p_confirmation_name THEN RETURN QUERY SELECT false, 'name_mismatch'::text, current_row.campaign_name, NULL::integer, NULL::integer, NULL::integer; RETURN; END IF;

  RETURN QUERY DELETE FROM public.home_promotion_campaigns AS c WHERE c.id = p_id AND c.version = p_expected_version AND NOT c.published
    RETURNING true, NULL::text, c.campaign_name,
      CASE WHEN jsonb_typeof(c.content->'products') = 'array' THEN jsonb_array_length(c.content->'products') ELSE 0 END,
      CASE WHEN jsonb_typeof(c.content->'categories') = 'array' THEN jsonb_array_length(c.content->'categories') ELSE 0 END,
      CASE WHEN jsonb_typeof(c.content->'tiles') = 'array' THEN jsonb_array_length(c.content->'tiles') ELSE 0 END;
  IF NOT FOUND THEN RETURN QUERY SELECT false, 'stale_version'::text, current_row.campaign_name, NULL::integer, NULL::integer, NULL::integer; END IF;
END;
$$;

SELECT set_config(
  'cashly_migration.promotion_delete_had_create',
  has_schema_privilege('admin_action_executor', 'admin_actions_api', 'CREATE')::text,
  true
);
DO $$
BEGIN
  IF current_setting('cashly_migration.promotion_delete_had_create') = 'false' THEN
    GRANT CREATE ON SCHEMA admin_actions_api TO admin_action_executor;
  END IF;
  ALTER FUNCTION admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text) OWNER TO admin_action_executor;
  IF current_setting('cashly_migration.promotion_delete_had_create') = 'false' THEN
    REVOKE CREATE ON SCHEMA admin_actions_api FROM admin_action_executor;
  END IF;
END $$;

REVOKE ALL ON FUNCTION admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text)
  FROM PUBLIC, admin_readonly, cashly_runtime, bot_replacement_actions, neondb_owner;
GRANT EXECUTE ON FUNCTION admin_actions_api.delete_draft_home_promotion_campaign(bigint,integer,text,text) TO admin_actions;
