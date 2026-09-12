CREATE OR REPLACE VIEW admin_actions_api.notification_retry_audit_safe AS
SELECT
  id,
  occurred_at,
  actor_email,
  actor_role,
  action_type,
  target_reference,
  request_id,
  reason,
  outcome,
  before_state,
  after_state,
  error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type = 'notification.retry'
  AND target_type = 'notification';

ALTER VIEW admin_actions_api.notification_retry_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.notification_retry_audit_safe FROM PUBLIC;
GRANT USAGE ON SCHEMA admin_actions_api TO admin_readonly;
GRANT SELECT ON admin_actions_api.notification_retry_audit_safe TO admin_readonly;
