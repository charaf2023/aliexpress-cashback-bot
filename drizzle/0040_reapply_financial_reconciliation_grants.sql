-- PostgreSQL requires grants to be issued by the object owner. Drizzle's
-- managed Neon login is not the NOINHERIT owner role, so assume it briefly.
GRANT order_reconciliation_data_owner TO neondb_owner;
SET ROLE order_reconciliation_data_owner;

REVOKE ALL ON TABLE
  order_reconciliation_api.order_financial_reconciliation_conflicts,
  order_reconciliation_api.order_financial_reconciliation_reviews
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions, admin_action_executor;
REVOKE ALL ON SEQUENCE
  order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq,
  order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions, admin_action_executor;

GRANT SELECT, INSERT, UPDATE
  ON order_reconciliation_api.order_financial_reconciliation_conflicts
  TO admin_action_executor;
GRANT SELECT, INSERT
  ON order_reconciliation_api.order_financial_reconciliation_reviews
  TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE
  order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq,
  order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  TO admin_action_executor;

REVOKE DELETE, TRUNCATE
  ON order_reconciliation_api.order_financial_reconciliation_conflicts
  FROM admin_action_executor;
REVOKE UPDATE, DELETE, TRUNCATE
  ON order_reconciliation_api.order_financial_reconciliation_reviews
  FROM admin_action_executor;

RESET ROLE;
REVOKE order_reconciliation_data_owner FROM neondb_owner;
