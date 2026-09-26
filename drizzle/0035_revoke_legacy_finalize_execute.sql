-- Migration 0034 renamed the original finalizer to an internal helper.
-- PostgreSQL preserves function privileges across a rename, so remove the
-- inherited application-role grant and leave only the reviewed wrapper
-- callable by admin_actions. The wrapper owner can still invoke its helper.
REVOKE ALL ON FUNCTION admin_actions_api.finalize_withdrawal_paid_legacy(
  integer,text,text,text,text,text,text,boolean
) FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
