-- Repair the C4 identity SECURITY DEFINER ownership boundary without changing
-- function bodies, grants, identity semantics, or financial state.

ALTER FUNCTION cashly_identity_api.resolve_identity(text, text, text)
  OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.create_pending_identity(
  text, text, text, text, text, text, text, text, timestamptz, timestamptz
) OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.attach_identity(integer, text, text, text, text)
  OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.get_pending_identity(text)
  OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.start_pending_link(text, text)
  OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.create_pending_customer(text, text)
  OWNER TO admin_action_executor;
ALTER FUNCTION cashly_identity_api.link_pending_to_verified(bigint, text, text, text, text)
  OWNER TO admin_action_executor;
