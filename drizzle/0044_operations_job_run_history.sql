CREATE SCHEMA operations_api;
--> statement-breakpoint
ALTER SCHEMA operations_api OWNER TO admin_action_executor;
--> statement-breakpoint

CREATE TABLE operations_api.scheduled_job_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL UNIQUE,
  job_type text NOT NULL CHECK (job_type IN ('payment_discovery','lifecycle','invalid')),
  status text NOT NULL CHECK (status IN ('succeeded','failed')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  orders_fetched integer NOT NULL DEFAULT 0 CHECK (orders_fetched >= 0),
  orders_upserted integer NOT NULL DEFAULT 0 CHECK (orders_upserted >= 0),
  cashback_items_created integer NOT NULL DEFAULT 0 CHECK (cashback_items_created >= 0),
  cashback_items_settled integer NOT NULL DEFAULT 0 CHECK (cashback_items_settled >= 0),
  cashback_items_cancelled integer NOT NULL DEFAULT 0 CHECK (cashback_items_cancelled >= 0),
  cashback_items_reversed integer NOT NULL DEFAULT 0 CHECK (cashback_items_reversed >= 0),
  error_category text CHECK (error_category IS NULL OR error_category IN (
    'order_sync_failed','claim_resolution_failed','claim_reconciliation_failed',
    'cashback_reconciliation_failed','runtime_failure'
  )),
  CHECK ((status = 'succeeded' AND error_category IS NULL) OR status = 'failed')
);
--> statement-breakpoint

CREATE INDEX scheduled_job_runs_type_completed_idx
  ON operations_api.scheduled_job_runs(job_type, completed_at DESC);
--> statement-breakpoint
CREATE INDEX scheduled_job_runs_failures_idx
  ON operations_api.scheduled_job_runs(completed_at DESC) WHERE status = 'failed';
--> statement-breakpoint

ALTER TABLE operations_api.scheduled_job_runs OWNER TO admin_action_executor;
--> statement-breakpoint
ALTER SEQUENCE operations_api.scheduled_job_runs_id_seq OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON SCHEMA operations_api FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON TABLE operations_api.scheduled_job_runs FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
--> statement-breakpoint
REVOKE ALL ON SEQUENCE operations_api.scheduled_job_runs_id_seq FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
--> statement-breakpoint
GRANT USAGE ON SCHEMA operations_api TO admin_action_executor, admin_readonly, neondb_owner;
--> statement-breakpoint
GRANT INSERT, DELETE ON operations_api.scheduled_job_runs TO admin_action_executor;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE operations_api.scheduled_job_runs_id_seq TO admin_action_executor;
--> statement-breakpoint
GRANT SELECT ON operations_api.scheduled_job_runs TO admin_readonly, neondb_owner;
--> statement-breakpoint
GRANT SELECT ON admin_actions_api.order_resync_action_safe TO neondb_owner;
--> statement-breakpoint

CREATE FUNCTION operations_api.record_scheduled_job_run(
  p_run_id uuid,
  p_job_type text,
  p_status text,
  p_started_at timestamptz,
  p_duration_ms integer,
  p_orders_fetched integer,
  p_orders_upserted integer,
  p_cashback_items_created integer,
  p_cashback_items_settled integer,
  p_cashback_items_cancelled integer,
  p_cashback_items_reversed integer,
  p_error_category text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, operations_api
AS $$
BEGIN
  IF p_run_id IS NULL OR p_started_at IS NULL OR p_duration_ms < 0
    OR p_orders_fetched < 0 OR p_orders_upserted < 0
    OR p_cashback_items_created < 0 OR p_cashback_items_settled < 0
    OR p_cashback_items_cancelled < 0 OR p_cashback_items_reversed < 0 THEN
    RAISE EXCEPTION 'invalid scheduled job run';
  END IF;
  INSERT INTO operations_api.scheduled_job_runs(
    run_id,job_type,status,started_at,duration_ms,orders_fetched,orders_upserted,
    cashback_items_created,cashback_items_settled,cashback_items_cancelled,
    cashback_items_reversed,error_category
  ) VALUES (
    p_run_id,p_job_type,p_status,p_started_at,p_duration_ms,p_orders_fetched,p_orders_upserted,
    p_cashback_items_created,p_cashback_items_settled,p_cashback_items_cancelled,
    p_cashback_items_reversed,p_error_category
  ) ON CONFLICT (run_id) DO NOTHING;

  DELETE FROM operations_api.scheduled_job_runs
  WHERE completed_at < clock_timestamp() - interval '90 days';
END;
$$;
--> statement-breakpoint
ALTER FUNCTION operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)
  OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operations_api.record_scheduled_job_run(uuid,text,text,timestamptz,integer,integer,integer,integer,integer,integer,integer,text)
  TO neondb_owner;
