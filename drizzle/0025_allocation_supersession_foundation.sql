CREATE TABLE admin_actions_api.withdrawal_allocation_supersessions (
  id serial PRIMARY KEY,
  original_allocation_id integer NOT NULL REFERENCES public.withdrawal_payout_allocations(id),
  replacement_allocation_id integer NOT NULL REFERENCES public.withdrawal_payout_allocations(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT allocation_supersession_not_self CHECK (original_allocation_id <> replacement_allocation_id),
  CONSTRAINT allocation_supersession_original_unique UNIQUE (original_allocation_id),
  CONSTRAINT allocation_supersession_replacement_unique UNIQUE (replacement_allocation_id)
);
CREATE INDEX withdrawal_allocation_supersessions_replacement_idx
  ON admin_actions_api.withdrawal_allocation_supersessions(replacement_allocation_id);
ALTER TABLE admin_actions_api.withdrawal_allocation_supersessions OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.withdrawal_allocation_supersessions_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_supersessions FROM PUBLIC, admin_actions, admin_readonly;
REVOKE ALL ON SEQUENCE admin_actions_api.withdrawal_allocation_supersessions_id_seq FROM PUBLIC, admin_actions, admin_readonly;

CREATE VIEW admin_actions_api.withdrawal_allocation_supersession_safe AS
SELECT id, original_allocation_id, replacement_allocation_id, created_at
FROM admin_actions_api.withdrawal_allocation_supersessions;
ALTER VIEW admin_actions_api.withdrawal_allocation_supersession_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.withdrawal_allocation_supersession_safe FROM PUBLIC, admin_actions;
GRANT SELECT ON admin_actions_api.withdrawal_allocation_supersession_safe TO admin_readonly;
