CREATE TABLE public.withdrawal_payment_methods (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  display_name text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  payout_currency text NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  minimum_allocation_usd numeric NOT NULL,
  maximum_allocation_usd numeric,
  destination_type text NOT NULL,
  customer_instructions text NOT NULL,
  admin_instructions text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT withdrawal_payment_methods_code_check
    CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  CONSTRAINT withdrawal_payment_methods_display_name_check
    CHECK (
      length(btrim(display_name)) BETWEEN 1 AND 80
      AND display_name !~ '[[:cntrl:]]'
    ),
  CONSTRAINT withdrawal_payment_methods_currency_check
    CHECK (payout_currency ~ '^[A-Z0-9]{3,12}$'),
  CONSTRAINT withdrawal_payment_methods_display_order_check
    CHECK (display_order BETWEEN 0 AND 10000),
  CONSTRAINT withdrawal_payment_methods_minimum_check
    CHECK (
      minimum_allocation_usd > 0
      AND minimum_allocation_usd < 'Infinity'::numeric
      AND minimum_allocation_usd <> 'NaN'::numeric
    ),
  CONSTRAINT withdrawal_payment_methods_maximum_check
    CHECK (
      maximum_allocation_usd IS NULL
      OR (
        maximum_allocation_usd >= minimum_allocation_usd
        AND maximum_allocation_usd < 'Infinity'::numeric
        AND maximum_allocation_usd <> 'NaN'::numeric
      )
    ),
  CONSTRAINT withdrawal_payment_methods_destination_type_check
    CHECK (destination_type IN (
      'usdt_wallet',
      'mobile_topup',
      'account_identifier'
    )),
  CONSTRAINT withdrawal_payment_methods_customer_instructions_check
    CHECK (
      length(btrim(customer_instructions)) BETWEEN 1 AND 500
      AND customer_instructions !~ '[[:cntrl:]]'
    ),
  CONSTRAINT withdrawal_payment_methods_admin_instructions_check
    CHECK (
      admin_instructions IS NULL
      OR (
        length(btrim(admin_instructions)) BETWEEN 1 AND 1000
        AND admin_instructions !~ '[[:cntrl:]]'
      )
    )
);

CREATE INDEX withdrawal_payment_methods_enabled_order_idx
  ON public.withdrawal_payment_methods(enabled, display_order, id);

INSERT INTO public.withdrawal_payment_methods (
  code,
  display_name,
  enabled,
  payout_currency,
  display_order,
  minimum_allocation_usd,
  maximum_allocation_usd,
  destination_type,
  customer_instructions,
  admin_instructions
) VALUES
  (
    'usdt_wallet',
    'USDT',
    true,
    'USDT',
    10,
    0.01,
    NULL,
    'usdt_wallet',
    'Provide the wallet network and wallet address.',
    'Verify the network and wallet address before any future payout.'
  ),
  (
    'mobile_topup',
    'Mobile Top-up',
    true,
    'DZD',
    20,
    0.01,
    NULL,
    'mobile_topup',
    'Provide the mobile number and operator.',
    'Verify the mobile number and operator before any future top-up.'
  )
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.withdrawal_requests
  ADD COLUMN allocation_model text NOT NULL DEFAULT 'legacy_single';

ALTER TABLE public.withdrawal_requests
  ADD CONSTRAINT withdrawal_requests_allocation_model_check
  CHECK (allocation_model IN ('legacy_single', 'split'));

ALTER TABLE public.withdrawal_drafts
  ADD COLUMN current_payment_method_id integer
    REFERENCES public.withdrawal_payment_methods(id) ON DELETE SET NULL,
  ADD COLUMN pending_allocation_amount_usd numeric,
  ADD COLUMN allocation_plan jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.withdrawal_drafts
  ADD CONSTRAINT withdrawal_drafts_pending_amount_check
  CHECK (
    pending_allocation_amount_usd IS NULL
    OR (
      pending_allocation_amount_usd > 0
      AND pending_allocation_amount_usd < 'Infinity'::numeric
      AND pending_allocation_amount_usd <> 'NaN'::numeric
    )
  ),
  ADD CONSTRAINT withdrawal_drafts_allocation_plan_check
  CHECK (jsonb_typeof(allocation_plan) = 'array');

CREATE TABLE public.withdrawal_payout_allocations (
  id serial PRIMARY KEY,
  withdrawal_request_id integer NOT NULL
    REFERENCES public.withdrawal_requests(id),
  payment_method_id integer NOT NULL
    REFERENCES public.withdrawal_payment_methods(id),
  method_code_snapshot text NOT NULL,
  method_display_name_snapshot text NOT NULL,
  payout_currency_snapshot text NOT NULL,
  destination_type_snapshot text NOT NULL,
  destination_data jsonb NOT NULL,
  amount_usd numeric NOT NULL,
  state text NOT NULL DEFAULT 'pending',
  processing_at timestamp with time zone,
  paid_at timestamp with time zone,
  failed_at timestamp with time zone,
  cancelled_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT withdrawal_payout_allocations_request_method_unique
    UNIQUE (withdrawal_request_id, payment_method_id),
  CONSTRAINT withdrawal_payout_allocations_amount_check
    CHECK (
      amount_usd > 0
      AND amount_usd < 'Infinity'::numeric
      AND amount_usd <> 'NaN'::numeric
    ),
  CONSTRAINT withdrawal_payout_allocations_state_check
    CHECK (state IN ('pending', 'processing', 'paid', 'failed', 'cancelled')),
  CONSTRAINT withdrawal_payout_allocations_code_snapshot_check
    CHECK (
      method_code_snapshot ~ '^[a-z][a-z0-9_]{1,31}$'
    ),
  CONSTRAINT withdrawal_payout_allocations_display_snapshot_check
    CHECK (
      length(btrim(method_display_name_snapshot)) BETWEEN 1 AND 80
      AND method_display_name_snapshot !~ '[[:cntrl:]]'
    ),
  CONSTRAINT withdrawal_payout_allocations_currency_snapshot_check
    CHECK (payout_currency_snapshot ~ '^[A-Z0-9]{3,12}$'),
  CONSTRAINT withdrawal_payout_allocations_destination_type_check
    CHECK (destination_type_snapshot IN (
      'usdt_wallet',
      'mobile_topup',
      'account_identifier'
    )),
  CONSTRAINT withdrawal_payout_allocations_destination_data_check
    CHECK (jsonb_typeof(destination_data) = 'object')
);

CREATE INDEX withdrawal_payout_allocations_request_id_idx
  ON public.withdrawal_payout_allocations(withdrawal_request_id);
CREATE INDEX withdrawal_payout_allocations_state_idx
  ON public.withdrawal_payout_allocations(state);

CREATE OR REPLACE FUNCTION public.validate_withdrawal_allocation_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_withdrawal_id integer;
  target_model text;
  target_amount numeric;
  allocation_count integer;
  allocation_total numeric;
BEGIN
  IF TG_TABLE_NAME = 'withdrawal_requests' THEN
    IF TG_OP = 'DELETE' THEN target_withdrawal_id := OLD.id;
    ELSE target_withdrawal_id := NEW.id;
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN target_withdrawal_id := OLD.withdrawal_request_id;
    ELSE target_withdrawal_id := NEW.withdrawal_request_id;
    END IF;
  END IF;

  SELECT request.allocation_model, request.requested_amount_usd
  INTO target_model, target_amount
  FROM public.withdrawal_requests request
  WHERE request.id = target_withdrawal_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT count(*)::integer, coalesce(sum(amount_usd), 0)
  INTO allocation_count, allocation_total
  FROM public.withdrawal_payout_allocations
  WHERE withdrawal_request_id = target_withdrawal_id;

  IF target_model = 'split' THEN
    IF allocation_count < 1 OR allocation_count > 5 THEN
      RAISE EXCEPTION 'split withdrawal must contain between one and five allocations'
        USING ERRCODE = '23514';
    END IF;
    IF allocation_total IS DISTINCT FROM target_amount THEN
      RAISE EXCEPTION 'withdrawal allocation total must equal requested amount'
        USING ERRCODE = '23514';
    END IF;
  ELSIF allocation_count <> 0 THEN
    RAISE EXCEPTION 'legacy withdrawal cannot contain payout allocations'
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_withdrawal_allocation_total()
  FROM PUBLIC;

CREATE CONSTRAINT TRIGGER withdrawal_allocation_total_from_request_insert
AFTER INSERT ON public.withdrawal_requests
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_withdrawal_allocation_total();

CREATE CONSTRAINT TRIGGER withdrawal_allocation_total_from_request_update
AFTER UPDATE OF requested_amount_usd, allocation_model
ON public.withdrawal_requests
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_withdrawal_allocation_total();

CREATE CONSTRAINT TRIGGER withdrawal_allocation_total_from_allocation
AFTER INSERT OR UPDATE OR DELETE
ON public.withdrawal_payout_allocations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_withdrawal_allocation_total();

CREATE OR REPLACE FUNCTION public.cancel_withdrawal_payout_allocations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IN ('rejected', 'cancelled')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.withdrawal_payout_allocations
    SET state = 'cancelled',
      cancelled_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
    WHERE withdrawal_request_id = NEW.id
      AND state = 'pending';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_withdrawal_payout_allocations()
  FROM PUBLIC;

CREATE TRIGGER withdrawal_cancel_allocations_after_parent
AFTER UPDATE OF status ON public.withdrawal_requests
FOR EACH ROW
EXECUTE FUNCTION public.cancel_withdrawal_payout_allocations();

GRANT SELECT ON public.withdrawal_payment_methods,
  public.withdrawal_payout_allocations TO admin_readonly;

GRANT SELECT ON public.withdrawal_payment_methods,
  public.withdrawal_payout_allocations TO admin_action_executor;

-- SELECT ... FOR UPDATE requires a narrow UPDATE privilege. Existing action
-- functions never expose direct table access to the admin_actions login role.
GRANT UPDATE (updated_at) ON public.withdrawal_payout_allocations
  TO admin_action_executor;
