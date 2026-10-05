-- Phase 3J.1D-C2: customer-safe web references, mutation idempotency, and
-- short-lived bot-to-web handoff credentials. Financial ownership remains on
-- the existing public.users and hardened withdrawal tables.

ALTER TABLE public.cashback_claims
  ADD COLUMN web_reference uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX cashback_claims_web_reference_unique
  ON public.cashback_claims(web_reference);

ALTER TABLE public.withdrawal_requests
  ADD COLUMN customer_idempotency_key text;
ALTER TABLE public.withdrawal_requests
  ADD CONSTRAINT withdrawal_requests_customer_idempotency_valid
  CHECK (
    customer_idempotency_key IS NULL
    OR customer_idempotency_key ~ '^[A-Za-z0-9_-]{16,128}$'
  );
CREATE UNIQUE INDEX withdrawal_requests_customer_idempotency_unique
  ON public.withdrawal_requests(user_id, customer_idempotency_key)
  WHERE customer_idempotency_key IS NOT NULL;

ALTER TABLE public.support_tickets
  ADD COLUMN web_reference uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX support_tickets_web_reference_unique
  ON public.support_tickets(web_reference);

ALTER TABLE public.support_ticket_messages
  ALTER COLUMN source_message_id DROP NOT NULL,
  ADD COLUMN source_reference text;
ALTER TABLE public.support_ticket_messages
  ADD CONSTRAINT support_ticket_messages_source_required
  CHECK (source_message_id IS NOT NULL OR source_reference IS NOT NULL),
  ADD CONSTRAINT support_ticket_messages_source_reference_valid
  CHECK (
    source_reference IS NULL
    OR source_reference ~ '^web:[A-Za-z0-9_-]{16,128}$'
  );
CREATE UNIQUE INDEX support_ticket_messages_web_source_unique
  ON public.support_ticket_messages(ticket_id, direction, source_reference)
  WHERE source_reference IS NOT NULL;

CREATE TABLE public.customer_web_handoffs (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[A-Za-z0-9_-]{43}$'),
  return_path text NOT NULL DEFAULT '/app',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT customer_web_handoffs_return_path_safe CHECK (
    left(return_path, 1) = '/'
    AND left(return_path, 2) <> '//'
    AND position(E'\\\\' in return_path) = 0
  ),
  CONSTRAINT customer_web_handoffs_expiry_valid CHECK (
    expires_at > created_at
    AND expires_at <= created_at + interval '5 minutes'
  )
);
CREATE INDEX customer_web_handoffs_expiry_idx
  ON public.customer_web_handoffs(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON public.customer_web_handoffs FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.customer_web_handoffs_id_seq FROM PUBLIC;

-- A customer-safe reference exposes an eligible replacement request without
-- leaking its internal request/allocation/withdrawal identifiers.
ALTER TABLE admin_actions_api.withdrawal_allocation_replacement_requests
  ADD COLUMN web_reference uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX withdrawal_allocation_replacement_requests_web_reference_unique
  ON admin_actions_api.withdrawal_allocation_replacement_requests(web_reference);

-- The existing SECURITY DEFINER replacement function inserts a successor
-- allocation. Its owner needs the sequence while the callable bot role does not.
GRANT USAGE, SELECT ON SEQUENCE public.withdrawal_payout_allocations_id_seq
  TO admin_action_executor;

CREATE OR REPLACE FUNCTION bot_actions_api.list_replacement_requests_for_customer_id(
  p_customer_id integer
)
RETURNS TABLE(web_reference uuid, amount_usd numeric, status text, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
  SELECT r.web_reference,r.exact_amount_usd,r.status,r.expires_at
  FROM admin_actions_api.withdrawal_allocation_replacement_requests r
  WHERE r.customer_id=$1
    AND r.status='pending_customer'
    AND r.expires_at>now()
  ORDER BY r.created_at,r.id;
$$;
ALTER FUNCTION bot_actions_api.list_replacement_requests_for_customer_id(integer) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.list_replacement_requests_for_customer_id(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.list_replacement_requests_for_customer_id(integer) TO bot_replacement_actions;

CREATE OR REPLACE FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(
  p_customer_id integer,
  p_web_reference uuid,
  p_payment_method_id integer,
  p_destination_data jsonb,
  p_confirmation_reference text
)
RETURNS TABLE(result_code text, resulting_state text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bot_actions_api AS $$
DECLARE
  request_id_value integer;
  customer_reference text;
BEGIN
  IF p_customer_id IS NULL OR p_customer_id < 1 OR p_web_reference IS NULL THEN
    RAISE EXCEPTION 'invalid replacement confirmation' USING ERRCODE='22023';
  END IF;

  SELECT r.id,u.telegram_user_id
  INTO request_id_value,customer_reference
  FROM admin_actions_api.withdrawal_allocation_replacement_requests r
  JOIN public.users u ON u.id=r.customer_id
  WHERE r.web_reference=p_web_reference AND r.customer_id=p_customer_id;

  IF request_id_value IS NULL OR customer_reference IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT result.result_code,result.resulting_state
  FROM bot_actions_api.confirm_allocation_replacement(
    request_id_value,
    customer_reference,
    p_payment_method_id,
    p_destination_data,
    p_confirmation_reference
  ) result;
END;
$$;
ALTER FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bot_actions_api.confirm_allocation_replacement_for_customer_id(integer,uuid,integer,jsonb,text) TO bot_replacement_actions;
