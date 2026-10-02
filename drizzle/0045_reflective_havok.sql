CREATE TABLE "admin_actions_api"."business_expenses" (
	"id" serial PRIMARY KEY NOT NULL,
	"expense_name" text NOT NULL,
	"category_id" integer NOT NULL,
	"amount" numeric(24, 6) NOT NULL,
	"currency" text NOT NULL,
	"reporting_amount_usd" numeric(24, 6) NOT NULL,
	"exchange_rate_to_usd" numeric(30, 12),
	"conversion_date" date,
	"conversion_source_note" text,
	"incurred_at" timestamp with time zone NOT NULL,
	"service_period_start" date,
	"service_period_end" date,
	"expense_type" text NOT NULL,
	"recurrence_type" text DEFAULT 'none' NOT NULL,
	"vendor" text,
	"campaign_name" text,
	"marketing_channel" text,
	"related_withdrawal_id" integer,
	"related_allocation_id" integer,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_subject" text NOT NULL,
	"created_by_email" text,
	"creation_reason" text NOT NULL,
	"request_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by_subject" text,
	"voided_by_email" text,
	"void_reason" text,
	"supersedes_expense_id" integer,
	CONSTRAINT "business_expenses_amount_valid" CHECK ("admin_actions_api"."business_expenses"."amount" > 0),
	CONSTRAINT "business_expenses_reporting_amount_valid" CHECK ("admin_actions_api"."business_expenses"."reporting_amount_usd" > 0),
	CONSTRAINT "business_expenses_currency_valid" CHECK ("admin_actions_api"."business_expenses"."currency" ~ '^[A-Z]{3,12}$'),
	CONSTRAINT "business_expenses_type_valid" CHECK ("admin_actions_api"."business_expenses"."expense_type" in ('fixed','variable','one_time')),
	CONSTRAINT "business_expenses_recurrence_valid" CHECK ("admin_actions_api"."business_expenses"."recurrence_type" in ('none','monthly','yearly','variable')),
	CONSTRAINT "business_expenses_status_valid" CHECK ("admin_actions_api"."business_expenses"."status" in ('active','voided','superseded')),
	CONSTRAINT "business_expenses_service_period_valid" CHECK ("admin_actions_api"."business_expenses"."service_period_end" is null or "admin_actions_api"."business_expenses"."service_period_start" is not null and "admin_actions_api"."business_expenses"."service_period_end" >= "admin_actions_api"."business_expenses"."service_period_start"),
	CONSTRAINT "business_expenses_exchange_rate_valid" CHECK (("admin_actions_api"."business_expenses"."currency" = 'USD' and "admin_actions_api"."business_expenses"."exchange_rate_to_usd" is null) or ("admin_actions_api"."business_expenses"."currency" <> 'USD' and "admin_actions_api"."business_expenses"."exchange_rate_to_usd" > 0 and "admin_actions_api"."business_expenses"."conversion_date" is not null and length(btrim("admin_actions_api"."business_expenses"."conversion_source_note")) between 3 and 500))
);
--> statement-breakpoint
CREATE TABLE "admin_actions_api"."expense_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"display_name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_subject" text NOT NULL,
	"created_by_email" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_subject" text NOT NULL,
	"updated_by_email" text,
	CONSTRAINT "expense_categories_code_unique" UNIQUE("code"),
	CONSTRAINT "expense_categories_code_valid" CHECK ("admin_actions_api"."expense_categories"."code" ~ '^[a-z][a-z0-9_]{1,49}$'),
	CONSTRAINT "expense_categories_display_name_valid" CHECK (length(btrim("admin_actions_api"."expense_categories"."display_name")) between 2 and 80)
);
--> statement-breakpoint
ALTER TABLE "admin_actions_api"."business_expenses" ADD CONSTRAINT "business_expenses_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "admin_actions_api"."expense_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_actions_api"."business_expenses" ADD CONSTRAINT "business_expenses_related_withdrawal_id_withdrawal_requests_id_fk" FOREIGN KEY ("related_withdrawal_id") REFERENCES "public"."withdrawal_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_actions_api"."business_expenses" ADD CONSTRAINT "business_expenses_related_allocation_id_withdrawal_payout_allocations_id_fk" FOREIGN KEY ("related_allocation_id") REFERENCES "public"."withdrawal_payout_allocations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_actions_api"."business_expenses" ADD CONSTRAINT "business_expenses_supersedes_expense_id_business_expenses_id_fk" FOREIGN KEY ("supersedes_expense_id") REFERENCES "admin_actions_api"."business_expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_expenses_actor_idempotency_unique" ON "admin_actions_api"."business_expenses" USING btree ("created_by_subject","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "business_expenses_supersedes_unique" ON "admin_actions_api"."business_expenses" USING btree ("supersedes_expense_id") WHERE "admin_actions_api"."business_expenses"."supersedes_expense_id" is not null;--> statement-breakpoint
CREATE INDEX "business_expenses_incurred_active_idx" ON "admin_actions_api"."business_expenses" USING btree ("incurred_at","id") WHERE "admin_actions_api"."business_expenses"."status" = 'active';--> statement-breakpoint
CREATE INDEX "business_expenses_category_incurred_idx" ON "admin_actions_api"."business_expenses" USING btree ("category_id","incurred_at","id");--> statement-breakpoint
CREATE INDEX "business_expenses_withdrawal_idx" ON "admin_actions_api"."business_expenses" USING btree ("related_withdrawal_id") WHERE "admin_actions_api"."business_expenses"."related_withdrawal_id" is not null;--> statement-breakpoint
CREATE INDEX "business_expenses_allocation_idx" ON "admin_actions_api"."business_expenses" USING btree ("related_allocation_id") WHERE "admin_actions_api"."business_expenses"."related_allocation_id" is not null;--> statement-breakpoint
CREATE INDEX "expense_categories_enabled_name_idx" ON "admin_actions_api"."expense_categories" USING btree ("enabled","display_name","id");
--> statement-breakpoint
INSERT INTO admin_actions_api.expense_categories
  (code, display_name, created_by_subject, updated_by_subject)
VALUES
  ('infrastructure', 'Infrastructure', 'system:migration-0045', 'system:migration-0045'),
  ('marketing', 'Marketing', 'system:migration-0045', 'system:migration-0045'),
  ('payout_fees', 'Payout fees', 'system:migration-0045', 'system:migration-0045'),
  ('software_apis', 'Software / APIs', 'system:migration-0045', 'system:migration-0045'),
  ('domain', 'Domain', 'system:migration-0045', 'system:migration-0045'),
  ('contractors', 'Contractors', 'system:migration-0045', 'system:migration-0045'),
  ('legal_admin', 'Legal / Admin', 'system:migration-0045', 'system:migration-0045'),
  ('other', 'Other', 'system:migration-0045', 'system:migration-0045');
--> statement-breakpoint
ALTER TABLE admin_actions_api.expense_categories OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.expense_categories_id_seq OWNER TO admin_action_executor;
ALTER TABLE admin_actions_api.business_expenses OWNER TO admin_action_executor;
ALTER SEQUENCE admin_actions_api.business_expenses_id_seq OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.expense_categories, admin_actions_api.business_expenses
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;
REVOKE ALL ON SEQUENCE admin_actions_api.expense_categories_id_seq,
  admin_actions_api.business_expenses_id_seq
  FROM PUBLIC, admin_actions, admin_readonly, bot_replacement_actions;

--> statement-breakpoint
CREATE VIEW admin_actions_api.expense_categories_safe AS
SELECT id, code, display_name, enabled, created_at, updated_at
FROM admin_actions_api.expense_categories;
--> statement-breakpoint
CREATE VIEW admin_actions_api.business_expenses_safe AS
SELECT e.id, e.expense_name, e.category_id, c.code AS category_code,
  c.display_name AS category_name, e.amount, e.currency, e.reporting_amount_usd,
  e.exchange_rate_to_usd, e.conversion_date, e.conversion_source_note,
  e.incurred_at, e.service_period_start, e.service_period_end,
  e.expense_type, e.recurrence_type, e.vendor, e.campaign_name,
  e.marketing_channel, e.related_withdrawal_id, e.related_allocation_id,
  e.notes, e.status, e.created_at, e.created_by_email, e.creation_reason,
  e.request_id, e.voided_at, e.voided_by_email, e.void_reason,
  e.supersedes_expense_id
FROM admin_actions_api.business_expenses e
JOIN admin_actions_api.expense_categories c ON c.id = e.category_id;
--> statement-breakpoint
ALTER VIEW admin_actions_api.expense_categories_safe OWNER TO admin_action_executor;
ALTER VIEW admin_actions_api.business_expenses_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.expense_categories_safe,
  admin_actions_api.business_expenses_safe FROM PUBLIC, admin_actions, bot_replacement_actions;
GRANT SELECT ON admin_actions_api.expense_categories_safe,
  admin_actions_api.business_expenses_safe TO admin_readonly, neondb_owner;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.record_business_expense(
  p_supersedes_expense_id integer, p_action_type text,
  p_expense_name text, p_category_id integer, p_amount numeric,
  p_currency text, p_reporting_amount_usd numeric, p_exchange_rate_to_usd numeric,
  p_conversion_date date, p_conversion_source_note text, p_incurred_at timestamptz,
  p_service_period_start date, p_service_period_end date,
  p_expense_type text, p_recurrence_type text, p_vendor text,
  p_campaign_name text, p_marketing_channel text,
  p_related_withdrawal_id integer, p_related_allocation_id integer, p_notes text,
  p_actor_subject text, p_actor_email text, p_actor_role text,
  p_request_id text, p_idempotency_key text, p_reason text, p_confirm boolean
) RETURNS TABLE(result_code text, expense_id integer, resulting_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE
  v_original admin_actions_api.business_expenses%ROWTYPE;
  v_existing_id integer;
  v_idem_id integer;
  v_idem_status text;
  v_expense_id integer;
  v_now timestamptz := clock_timestamp();
  v_target_reference text := CASE WHEN p_supersedes_expense_id IS NULL THEN NULL ELSE p_supersedes_expense_id::text END;
BEGIN
  IF p_action_type NOT IN ('expense.create','expense.correct')
    OR (p_action_type='expense.create' AND p_supersedes_expense_id IS NOT NULL)
    OR (p_action_type='expense.correct' AND (p_supersedes_expense_id IS NULL OR p_supersedes_expense_id<1))
    OR p_confirm IS DISTINCT FROM true
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role <> 'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
    OR p_expense_name IS NULL OR length(btrim(p_expense_name)) NOT BETWEEN 2 AND 120 OR p_expense_name ~ '[[:cntrl:]]'
    OR p_category_id IS NULL OR p_category_id < 1
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999999999::numeric OR p_amount <> round(p_amount,6)
    OR p_reporting_amount_usd IS NULL OR p_reporting_amount_usd <= 0 OR p_reporting_amount_usd > 999999999999999999::numeric OR p_reporting_amount_usd <> round(p_reporting_amount_usd,6)
    OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3,12}$'
    OR p_incurred_at IS NULL
    OR p_expense_type NOT IN ('fixed','variable','one_time')
    OR p_recurrence_type NOT IN ('none','monthly','yearly','variable')
    OR (p_service_period_end IS NOT NULL AND (p_service_period_start IS NULL OR p_service_period_end < p_service_period_start))
    OR (p_currency='USD' AND (p_amount<>p_reporting_amount_usd OR p_exchange_rate_to_usd IS NOT NULL OR p_conversion_date IS NOT NULL OR p_conversion_source_note IS NOT NULL))
    OR (p_currency<>'USD' AND (p_exchange_rate_to_usd IS NULL OR p_exchange_rate_to_usd<=0
      OR p_exchange_rate_to_usd>999999999999999999::numeric OR p_exchange_rate_to_usd<>round(p_exchange_rate_to_usd,12)
      OR p_conversion_date IS NULL OR length(btrim(coalesce(p_conversion_source_note,''))) NOT BETWEEN 3 AND 500
      OR p_conversion_source_note ~ '[[:cntrl:]]'))
    OR length(coalesce(p_vendor,'')) > 120 OR coalesce(p_vendor,'') ~ '[[:cntrl:]]'
    OR length(coalesce(p_campaign_name,'')) > 120 OR coalesce(p_campaign_name,'') ~ '[[:cntrl:]]'
    OR length(coalesce(p_marketing_channel,'')) > 80 OR coalesce(p_marketing_channel,'') ~ '[[:cntrl:]]'
    OR length(coalesce(p_notes,'')) > 2000 OR coalesce(p_notes,'') ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'invalid expense action' USING ERRCODE='22023'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws(':','business-expense',p_actor_subject,p_action_type,p_idempotency_key),0));
  SELECT id,status INTO v_idem_id,v_idem_status
  FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject=p_actor_subject AND action_type=p_action_type
    AND target_type='business_expense'
    AND coalesce(target_reference,'')=coalesce(v_target_reference,'')
    AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF v_idem_id IS NOT NULL THEN
    SELECT id INTO v_existing_id FROM admin_actions_api.business_expenses
    WHERE created_by_subject=p_actor_subject AND idempotency_key=p_idempotency_key;
    RETURN QUERY SELECT 'duplicate'::text,v_existing_id,
      CASE WHEN v_existing_id IS NULL THEN NULL ELSE 'active' END::text;
    RETURN;
  END IF;

  IF p_action_type='expense.correct' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business-expense:'||p_supersedes_expense_id::text,0));
    SELECT * INTO v_original FROM admin_actions_api.business_expenses
    WHERE id=p_supersedes_expense_id FOR UPDATE;
    IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::text; RETURN; END IF;
    IF v_original.status<>'active' THEN RETURN QUERY SELECT 'conflict'::text,NULL::integer,v_original.status; RETURN; END IF;
  END IF;

  PERFORM 1 FROM admin_actions_api.expense_categories WHERE id=p_category_id AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'category_unavailable'::text,NULL::integer,NULL::text; RETURN; END IF;
  IF p_related_withdrawal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.withdrawal_requests WHERE id=p_related_withdrawal_id
  ) THEN RETURN QUERY SELECT 'linked_entity_not_found'::text,NULL::integer,NULL::text; RETURN; END IF;
  IF p_related_allocation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.withdrawal_payout_allocations a
    WHERE a.id=p_related_allocation_id
      AND (p_related_withdrawal_id IS NULL OR a.withdrawal_request_id=p_related_withdrawal_id)
  ) THEN RETURN QUERY SELECT 'linked_entity_not_found'::text,NULL::integer,NULL::text; RETURN; END IF;

  INSERT INTO admin_actions_api.admin_action_idempotency
    (actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES (p_actor_subject,p_action_type,'business_expense',v_target_reference,
    p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem_id;

  INSERT INTO admin_actions_api.business_expenses(
    expense_name,category_id,amount,currency,reporting_amount_usd,exchange_rate_to_usd,
    conversion_date,conversion_source_note,incurred_at,service_period_start,service_period_end,
    expense_type,recurrence_type,vendor,campaign_name,marketing_channel,
    related_withdrawal_id,related_allocation_id,notes,created_at,created_by_subject,
    created_by_email,creation_reason,request_id,idempotency_key,supersedes_expense_id
  ) VALUES (
    btrim(p_expense_name),p_category_id,p_amount,p_currency,p_reporting_amount_usd,p_exchange_rate_to_usd,
    p_conversion_date,nullif(btrim(p_conversion_source_note),''),p_incurred_at,p_service_period_start,p_service_period_end,
    p_expense_type,p_recurrence_type,nullif(btrim(p_vendor),''),nullif(btrim(p_campaign_name),''),
    nullif(btrim(p_marketing_channel),''),p_related_withdrawal_id,p_related_allocation_id,nullif(btrim(p_notes),''),
    v_now,p_actor_subject,p_actor_email,btrim(p_reason),p_request_id,p_idempotency_key,p_supersedes_expense_id
  ) RETURNING id INTO v_expense_id;

  IF p_action_type='expense.correct' THEN
    UPDATE admin_actions_api.business_expenses SET status='superseded',voided_at=v_now,
      voided_by_subject=p_actor_subject,voided_by_email=p_actor_email,
      void_reason=btrim(p_reason)
    WHERE id=p_supersedes_expense_id AND status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'expense correction state changed' USING ERRCODE='40001'; END IF;
  END IF;

  INSERT INTO admin_actions_api.admin_action_audit(
    actor_subject,actor_email,actor_role,action_type,target_type,target_reference,
    request_id,idempotency_key,reason,outcome,before_state,after_state
  ) VALUES (
    p_actor_subject,p_actor_email,'finance',p_action_type,'business_expense',
    coalesce(v_target_reference,v_expense_id::text),p_request_id,p_idempotency_key,btrim(p_reason),'completed',
    CASE WHEN p_supersedes_expense_id IS NULL THEN NULL ELSE 'expense='||p_supersedes_expense_id::text||';status=active' END,
    'expense='||v_expense_id::text||';status=active;amount='||p_amount::text||';currency='||p_currency||';reporting_usd='||p_reporting_amount_usd::text
  );
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now
  WHERE id=v_idem_id;
  RETURN QUERY SELECT CASE WHEN p_action_type='expense.create' THEN 'created' ELSE 'corrected' END,
    v_expense_id,'active'::text;
END; $$;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.create_business_expense(
  p_expense_name text, p_category_id integer, p_amount numeric,
  p_currency text, p_reporting_amount_usd numeric, p_exchange_rate_to_usd numeric,
  p_conversion_date date, p_conversion_source_note text, p_incurred_at timestamptz,
  p_service_period_start date, p_service_period_end date,
  p_expense_type text, p_recurrence_type text, p_vendor text,
  p_campaign_name text, p_marketing_channel text,
  p_related_withdrawal_id integer, p_related_allocation_id integer, p_notes text,
  p_actor_subject text, p_actor_email text, p_actor_role text,
  p_request_id text, p_idempotency_key text, p_reason text, p_confirm boolean
) RETURNS TABLE(result_code text, expense_id integer, resulting_status text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
  SELECT * FROM admin_actions_api.record_business_expense(
    NULL,'expense.create',p_expense_name,p_category_id,p_amount,p_currency,
    p_reporting_amount_usd,p_exchange_rate_to_usd,p_conversion_date,p_conversion_source_note,
    p_incurred_at,p_service_period_start,p_service_period_end,p_expense_type,p_recurrence_type,
    p_vendor,p_campaign_name,p_marketing_channel,p_related_withdrawal_id,p_related_allocation_id,
    p_notes,p_actor_subject,p_actor_email,p_actor_role,p_request_id,p_idempotency_key,p_reason,p_confirm)
$$;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.correct_business_expense(
  p_original_expense_id integer, p_expense_name text, p_category_id integer, p_amount numeric,
  p_currency text, p_reporting_amount_usd numeric, p_exchange_rate_to_usd numeric,
  p_conversion_date date, p_conversion_source_note text, p_incurred_at timestamptz,
  p_service_period_start date, p_service_period_end date,
  p_expense_type text, p_recurrence_type text, p_vendor text,
  p_campaign_name text, p_marketing_channel text,
  p_related_withdrawal_id integer, p_related_allocation_id integer, p_notes text,
  p_actor_subject text, p_actor_email text, p_actor_role text,
  p_request_id text, p_idempotency_key text, p_reason text, p_confirm boolean
) RETURNS TABLE(result_code text, expense_id integer, resulting_status text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
  SELECT * FROM admin_actions_api.record_business_expense(
    p_original_expense_id,'expense.correct',p_expense_name,p_category_id,p_amount,p_currency,
    p_reporting_amount_usd,p_exchange_rate_to_usd,p_conversion_date,p_conversion_source_note,
    p_incurred_at,p_service_period_start,p_service_period_end,p_expense_type,p_recurrence_type,
    p_vendor,p_campaign_name,p_marketing_channel,p_related_withdrawal_id,p_related_allocation_id,
    p_notes,p_actor_subject,p_actor_email,p_actor_role,p_request_id,p_idempotency_key,p_reason,p_confirm)
$$;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.void_business_expense(
  p_expense_id integer,p_actor_subject text,p_actor_email text,p_actor_role text,
  p_request_id text,p_idempotency_key text,p_reason text,p_confirm boolean
) RETURNS TABLE(result_code text,expense_id integer,resulting_status text,voided_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_expense admin_actions_api.business_expenses%ROWTYPE; v_idem integer; v_status text; v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_expense_id IS NULL OR p_expense_id<1 OR p_confirm IS DISTINCT FROM true
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role<>'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'invalid expense void request' USING ERRCODE='22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business-expense:'||p_expense_id::text,0));
  SELECT id,status INTO v_idem,v_status FROM admin_actions_api.admin_action_idempotency
  WHERE actor_subject=p_actor_subject AND action_type='expense.void' AND target_type='business_expense'
    AND target_reference=p_expense_id::text AND idempotency_key=p_idempotency_key FOR UPDATE;
  SELECT * INTO v_expense FROM admin_actions_api.business_expenses WHERE id=p_expense_id FOR UPDATE;
  IF v_idem IS NOT NULL THEN RETURN QUERY SELECT 'duplicate'::text,v_expense.id,v_expense.status,v_expense.voided_at; RETURN; END IF;
  IF v_expense.id IS NULL THEN RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::text,NULL::timestamptz; RETURN; END IF;
  IF v_expense.status<>'active' THEN RETURN QUERY SELECT 'conflict'::text,v_expense.id,v_expense.status,v_expense.voided_at; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES(p_actor_subject,'expense.void','business_expense',p_expense_id::text,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  UPDATE admin_actions_api.business_expenses SET status='voided',voided_at=v_now,
    voided_by_subject=p_actor_subject,voided_by_email=p_actor_email,void_reason=btrim(p_reason)
  WHERE id=p_expense_id AND status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'expense void state changed' USING ERRCODE='40001'; END IF;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES(p_actor_subject,p_actor_email,'finance','expense.void','business_expense',p_expense_id::text,p_request_id,p_idempotency_key,btrim(p_reason),'completed','status=active','status=voided');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'voided'::text,p_expense_id,'voided'::text,v_now;
END; $$;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.create_expense_category(
  p_code text,p_display_name text,p_actor_subject text,p_actor_email text,p_actor_role text,
  p_request_id text,p_idempotency_key text,p_reason text,p_confirm boolean
) RETURNS TABLE(result_code text,category_id integer,enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_id integer; v_idem integer; v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_code !~ '^[a-z][a-z0-9_]{1,49}$' OR length(btrim(coalesce(p_display_name,''))) NOT BETWEEN 2 AND 80
    OR p_display_name ~ '[[:cntrl:]]' OR p_confirm IS DISTINCT FROM true
    OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256 OR p_actor_role<>'finance'
    OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'invalid expense category request' USING ERRCODE='22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('expense-category:'||p_code,0));
  SELECT id INTO v_idem FROM admin_actions_api.admin_action_idempotency
   WHERE actor_subject=p_actor_subject AND action_type='expense_category.create' AND target_type='expense_category'
    AND target_reference=p_code AND idempotency_key=p_idempotency_key FOR UPDATE;
  SELECT id INTO v_id FROM admin_actions_api.expense_categories WHERE code=p_code;
  IF v_idem IS NOT NULL THEN RETURN QUERY SELECT 'duplicate'::text,v_id,true; RETURN; END IF;
  IF v_id IS NOT NULL THEN RETURN QUERY SELECT 'conflict'::text,v_id,true; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES(p_actor_subject,'expense_category.create','expense_category',p_code,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  INSERT INTO admin_actions_api.expense_categories(code,display_name,created_at,created_by_subject,created_by_email,updated_at,updated_by_subject,updated_by_email)
  VALUES(p_code,btrim(p_display_name),v_now,p_actor_subject,p_actor_email,v_now,p_actor_subject,p_actor_email) RETURNING id INTO v_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,after_state)
  VALUES(p_actor_subject,p_actor_email,'finance','expense_category.create','expense_category',p_code,p_request_id,p_idempotency_key,btrim(p_reason),'completed','category='||v_id::text||';enabled=true');
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'created'::text,v_id,true;
END; $$;

--> statement-breakpoint
CREATE FUNCTION admin_actions_api.update_expense_category(
  p_category_id integer,p_display_name text,p_enabled boolean,p_expected_updated_at timestamptz,
  p_actor_subject text,p_actor_email text,p_actor_role text,p_request_id text,
  p_idempotency_key text,p_reason text,p_confirm boolean
) RETURNS TABLE(result_code text,category_id integer,enabled boolean,updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,admin_actions_api AS $$
DECLARE v_category admin_actions_api.expense_categories%ROWTYPE; v_idem integer; v_now timestamptz:=clock_timestamp();
BEGIN
  IF p_category_id IS NULL OR p_category_id<1 OR p_enabled IS NULL OR p_expected_updated_at IS NULL
    OR length(btrim(coalesce(p_display_name,''))) NOT BETWEEN 2 AND 80 OR p_display_name ~ '[[:cntrl:]]'
    OR p_confirm IS DISTINCT FROM true OR p_actor_subject IS NULL OR length(btrim(p_actor_subject)) NOT BETWEEN 8 AND 256
    OR p_actor_role<>'finance' OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$'
    OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 OR p_reason ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'invalid expense category update' USING ERRCODE='22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('expense-category:'||p_category_id::text,0));
  SELECT id INTO v_idem FROM admin_actions_api.admin_action_idempotency
   WHERE actor_subject=p_actor_subject AND action_type='expense_category.update' AND target_type='expense_category'
    AND target_reference=p_category_id::text AND idempotency_key=p_idempotency_key FOR UPDATE;
  SELECT * INTO v_category FROM admin_actions_api.expense_categories WHERE id=p_category_id FOR UPDATE;
  IF v_idem IS NOT NULL THEN RETURN QUERY SELECT 'duplicate'::text,v_category.id,v_category.enabled,v_category.updated_at; RETURN; END IF;
  IF v_category.id IS NULL THEN RETURN QUERY SELECT 'not_found'::text,NULL::integer,NULL::boolean,NULL::timestamptz; RETURN; END IF;
  IF v_category.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN QUERY SELECT 'stale'::text,v_category.id,v_category.enabled,v_category.updated_at; RETURN; END IF;
  INSERT INTO admin_actions_api.admin_action_idempotency(actor_subject,action_type,target_type,target_reference,idempotency_key,status,request_id)
  VALUES(p_actor_subject,'expense_category.update','expense_category',p_category_id::text,p_idempotency_key,'in_progress',p_request_id) RETURNING id INTO v_idem;
  UPDATE admin_actions_api.expense_categories SET display_name=btrim(p_display_name),enabled=p_enabled,
    updated_at=v_now,updated_by_subject=p_actor_subject,updated_by_email=p_actor_email WHERE id=p_category_id;
  INSERT INTO admin_actions_api.admin_action_audit(actor_subject,actor_email,actor_role,action_type,target_type,target_reference,request_id,idempotency_key,reason,outcome,before_state,after_state)
  VALUES(p_actor_subject,p_actor_email,'finance','expense_category.update','expense_category',p_category_id::text,p_request_id,p_idempotency_key,btrim(p_reason),'completed',
    'label='||v_category.display_name||';enabled='||v_category.enabled::text,'label='||btrim(p_display_name)||';enabled='||p_enabled::text);
  UPDATE admin_actions_api.admin_action_idempotency SET status='completed',response_code=200,completed_at=v_now WHERE id=v_idem;
  RETURN QUERY SELECT 'updated'::text,p_category_id,p_enabled,v_now;
END; $$;

--> statement-breakpoint
ALTER FUNCTION admin_actions_api.record_business_expense(integer,text,text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.create_business_expense(text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.correct_business_expense(integer,text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.create_expense_category(text,text,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
ALTER FUNCTION admin_actions_api.update_expense_category(integer,text,boolean,timestamptz,text,text,text,text,text,text,boolean) OWNER TO admin_action_executor;
REVOKE ALL ON FUNCTION admin_actions_api.record_business_expense(integer,text,text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_actions,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.create_business_expense(text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.correct_business_expense(integer,text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.create_expense_category(text,text,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,bot_replacement_actions;
REVOKE ALL ON FUNCTION admin_actions_api.update_expense_category(integer,text,boolean,timestamptz,text,text,text,text,text,text,boolean) FROM PUBLIC,admin_readonly,bot_replacement_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.create_business_expense(text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.correct_business_expense(integer,text,integer,numeric,text,numeric,numeric,date,text,timestamptz,date,date,text,text,text,text,text,integer,integer,text,text,text,text,text,text,text,boolean) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.void_business_expense(integer,text,text,text,text,text,text,boolean) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.create_expense_category(text,text,text,text,text,text,text,text,boolean) TO admin_actions;
GRANT EXECUTE ON FUNCTION admin_actions_api.update_expense_category(integer,text,boolean,timestamptz,text,text,text,text,text,text,boolean) TO admin_actions;

--> statement-breakpoint
CREATE VIEW admin_actions_api.expense_action_audit_safe AS
SELECT id,occurred_at,actor_email,actor_role,action_type,target_reference,
  request_id,reason,outcome,before_state,after_state,error_category
FROM admin_actions_api.admin_action_audit
WHERE action_type IN ('expense.create','expense.correct','expense.void','expense_category.create','expense_category.update')
  AND target_type IN ('business_expense','expense_category');
--> statement-breakpoint
ALTER VIEW admin_actions_api.expense_action_audit_safe OWNER TO admin_action_executor;
REVOKE ALL ON admin_actions_api.expense_action_audit_safe FROM PUBLIC,admin_actions,bot_replacement_actions;
GRANT SELECT ON admin_actions_api.expense_action_audit_safe TO admin_readonly,neondb_owner;
