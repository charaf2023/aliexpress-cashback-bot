CREATE FUNCTION operations_api.active_replacement_request_count()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, operations_api
AS $$
  SELECT count(*)::integer
  FROM admin_actions_api.withdrawal_allocation_replacement_requests AS replacement_request
  WHERE replacement_request.status = 'pending_customer'
    AND replacement_request.expires_at > statement_timestamp();
$$;
--> statement-breakpoint
ALTER FUNCTION operations_api.active_replacement_request_count()
  OWNER TO admin_action_executor;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operations_api.active_replacement_request_count()
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operations_api.active_replacement_request_count()
  TO admin_readonly;
