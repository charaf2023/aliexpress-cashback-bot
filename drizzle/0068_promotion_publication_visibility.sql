-- Publication is the sole campaign visibility state. The unique invariant from
-- 0067 guarantees at most one published campaign; schedule/enabled remain
-- editable metadata and do not silently hide a published campaign.
-- Replacing a function requires CREATE on its schema even for its owner. Keep
-- this narrow grant only for the duration of the transaction when absent.
SELECT set_config(
  'cashly_migration.home_promotion_reader_had_create',
  has_schema_privilege('admin_action_executor', 'cashly_runtime_api', 'CREATE')::text,
  true
);
DO $$
BEGIN
  IF current_setting('cashly_migration.home_promotion_reader_had_create') = 'false' THEN
    GRANT CREATE ON SCHEMA cashly_runtime_api TO admin_action_executor;
  END IF;
END $$;

SET ROLE admin_action_executor;

CREATE OR REPLACE FUNCTION cashly_runtime_api.read_active_home_promotion(p_at timestamptz)
RETURNS TABLE(campaign_id bigint, content jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.id, c.content
  FROM public.home_promotion_campaigns AS c
  WHERE p_at IS NOT NULL AND c.published
  ORDER BY c.priority DESC, c.id DESC
  LIMIT 1;
$$;

RESET ROLE;

DO $$
BEGIN
  IF current_setting('cashly_migration.home_promotion_reader_had_create') = 'false' THEN
    REVOKE CREATE ON SCHEMA cashly_runtime_api FROM admin_action_executor;
  END IF;
END $$;
