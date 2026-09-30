-- Keep the SECURITY DEFINER executor from inheriting table-owner privileges.
CREATE ROLE order_reconciliation_data_owner
  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- Drizzle connects as the managed Neon owner. Temporarily grant membership so
-- it can transfer these objects, then remove that membership immediately.
GRANT order_reconciliation_data_owner TO neondb_owner;
GRANT USAGE ON SCHEMA order_reconciliation_api TO order_reconciliation_data_owner;
GRANT CREATE ON SCHEMA order_reconciliation_api TO order_reconciliation_data_owner;

ALTER TABLE order_reconciliation_api.order_financial_reconciliation_conflicts
  OWNER TO order_reconciliation_data_owner;
ALTER TABLE order_reconciliation_api.order_financial_reconciliation_reviews
  OWNER TO order_reconciliation_data_owner;
ALTER SEQUENCE order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq
  OWNER TO order_reconciliation_data_owner;
ALTER SEQUENCE order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  OWNER TO order_reconciliation_data_owner;
REVOKE CREATE ON SCHEMA order_reconciliation_api FROM order_reconciliation_data_owner;
REVOKE order_reconciliation_data_owner FROM neondb_owner;

REVOKE ALL ON TABLE
  order_reconciliation_api.order_financial_reconciliation_conflicts,
  order_reconciliation_api.order_financial_reconciliation_reviews
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE
  order_reconciliation_api.order_financial_reconciliation_conflicts_id_seq,
  order_reconciliation_api.order_financial_reconciliation_reviews_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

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
