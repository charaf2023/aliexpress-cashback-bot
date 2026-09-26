-- Finalization locks mapped cashback rows with SELECT ... FOR UPDATE across
-- the withdrawal_request_items join. PostgreSQL requires UPDATE privilege on
-- every relation locked by an unqualified FOR UPDATE clause. The executor
-- already owns the narrowly scoped finalization procedure; this grant only
-- enables its row lock and does not grant the admin_actions login any DML.
GRANT UPDATE ON public.withdrawal_request_items TO admin_action_executor;
