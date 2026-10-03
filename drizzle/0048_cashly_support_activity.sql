-- Phase 3J.1B: durable support-topic relay and privacy-safe public activity delivery.
-- Delivery remains event-driven through existing webhook and scheduled Worker invocations.

CREATE TABLE public.public_activity_outbox (
  id serial PRIMARY KEY,
  event_type text NOT NULL CHECK (event_type IN ('cashback','withdrawal')),
  source_reference text NOT NULL UNIQUE,
  amount_usd numeric(24,6) NOT NULL CHECK (amount_usd > 0),
  country_code text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sending','sent','failed','manual_review')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error_category text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX public_activity_outbox_delivery_idx
  ON public.public_activity_outbox(status, available_at, id);

CREATE TABLE public.support_tickets (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  category text NOT NULL CHECK (category IN ('order','cashback','withdrawal','other')),
  status text NOT NULL DEFAULT 'waiting_staff'
    CHECK (status IN ('open','waiting_customer','waiting_staff','closed')),
  locale text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en','fr')),
  topic_thread_id integer UNIQUE,
  topic_state text NOT NULL DEFAULT 'pending'
    CHECK (topic_state IN ('pending','provisioning','ready','failed','manual_review')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE UNIQUE INDEX support_tickets_one_active_per_user
  ON public.support_tickets(user_id) WHERE status <> 'closed';
CREATE INDEX support_tickets_topic_lookup_idx
  ON public.support_tickets(topic_thread_id) WHERE topic_thread_id IS NOT NULL;

CREATE TABLE public.support_drafts (
  user_id integer PRIMARY KEY REFERENCES public.users(id),
  category text NOT NULL CHECK (category IN ('order','cashback','withdrawal','other')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_drafts_expiry_idx ON public.support_drafts(expires_at);

CREATE TABLE public.support_ticket_messages (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES public.support_tickets(id),
  direction text NOT NULL CHECK (direction IN ('customer_to_staff','staff_to_customer')),
  source_message_id integer NOT NULL CHECK (source_message_id > 0),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(ticket_id, direction, source_message_id)
);
CREATE INDEX support_ticket_messages_ticket_idx
  ON public.support_ticket_messages(ticket_id, id);

CREATE TABLE public.support_delivery_outbox (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES public.support_tickets(id),
  message_id integer REFERENCES public.support_ticket_messages(id),
  delivery_type text NOT NULL
    CHECK (delivery_type IN ('create_topic','customer_to_staff','staff_to_customer','closed_to_customer')),
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sending','sent','failed','manual_review')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  sent_at timestamptz,
  destination_message_id integer,
  last_error_category text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_delivery_outbox_delivery_idx
  ON public.support_delivery_outbox(status, available_at, id);
CREATE INDEX support_delivery_outbox_ticket_idx
  ON public.support_delivery_outbox(ticket_id, id);

-- A new public cashback event is authoritative only when a provider-backed item
-- first reaches settled_waiting_withdrawal with its immutable amount snapshot.
CREATE FUNCTION public.enqueue_cashback_public_activity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_country text;
BEGIN
  IF NEW.state = 'settled_waiting_withdrawal'
     AND OLD.state IS DISTINCT FROM NEW.state
     AND NEW.cashback_amount IS NOT NULL
     AND NEW.cashback_amount > 0
     AND EXISTS (
       SELECT 1 FROM public.affiliate_orders ao
       WHERE ao.sub_order_id = NEW.sub_order_id
         AND ao.order_status = 'Completed Settlement'
         AND ao.tracking_id IS NOT NULL
     ) THEN
    SELECT upper(ao.ship_to_country) INTO v_country
    FROM public.affiliate_orders ao
    WHERE ao.sub_order_id = NEW.sub_order_id;

    INSERT INTO public.public_activity_outbox(
      event_type, source_reference, amount_usd, country_code
    ) VALUES (
      'cashback', 'cashback_item:' || NEW.id::text, NEW.cashback_amount,
      CASE WHEN v_country ~ '^[A-Z]{2}$' THEN v_country ELSE NULL END
    ) ON CONFLICT (source_reference) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER cashback_public_activity_after_settlement
AFTER UPDATE OF state, cashback_amount ON public.cashback_items
FOR EACH ROW EXECUTE FUNCTION public.enqueue_cashback_public_activity();

-- A withdrawal becomes public activity only after the authoritative request
-- reaches paid. Country is included only when all linked provider orders agree.
CREATE FUNCTION public.enqueue_withdrawal_public_activity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_country text;
BEGIN
  IF NEW.status = 'paid'
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NEW.requested_amount_usd > 0 THEN
    SELECT CASE
      WHEN count(*) > 0
       AND count(*) FILTER (WHERE ao.ship_to_country ~ '^[A-Za-z]{2}$') = count(*)
       AND count(DISTINCT upper(ao.ship_to_country)) = 1
      THEN min(upper(ao.ship_to_country))
      ELSE NULL
    END
      INTO v_country
    FROM public.withdrawal_request_items wri
    JOIN public.cashback_items ci ON ci.id = wri.cashback_item_id
    JOIN public.affiliate_orders ao ON ao.sub_order_id = ci.sub_order_id
    WHERE wri.withdrawal_request_id = NEW.id;

    INSERT INTO public.public_activity_outbox(
      event_type, source_reference, amount_usd, country_code
    ) VALUES (
      'withdrawal', 'withdrawal:' || NEW.id::text, NEW.requested_amount_usd,
      v_country
    ) ON CONFLICT (source_reference) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER withdrawal_public_activity_after_paid
AFTER UPDATE OF status ON public.withdrawal_requests
FOR EACH ROW EXECUTE FUNCTION public.enqueue_withdrawal_public_activity();

-- Existing narrow Admin financial executors may fire the withdrawal trigger,
-- but receive no read or update access to the delivery queue.
GRANT INSERT ON public.public_activity_outbox TO admin_action_executor;
GRANT SELECT (source_reference) ON public.public_activity_outbox TO admin_action_executor;
GRANT USAGE, SELECT ON SEQUENCE public.public_activity_outbox_id_seq TO admin_action_executor;

REVOKE ALL ON public.public_activity_outbox, public.support_tickets,
  public.support_drafts, public.support_ticket_messages,
  public.support_delivery_outbox FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.public_activity_outbox_id_seq,
  public.support_tickets_id_seq, public.support_ticket_messages_id_seq,
  public.support_delivery_outbox_id_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_cashback_public_activity() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_withdrawal_public_activity() FROM PUBLIC;
