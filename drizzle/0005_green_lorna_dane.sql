CREATE TABLE "funding_batch_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"funding_batch_id" integer NOT NULL,
	"cashback_item_id" integer NOT NULL,
	"cashback_amount" numeric NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "funding_batch_items_cashback_item_id_unique" UNIQUE("cashback_item_id")
);
--> statement-breakpoint
CREATE TABLE "funding_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'aliexpress' NOT NULL,
	"currency" text NOT NULL,
	"gross_withdrawal_amount" numeric,
	"withdrawal_fee" numeric,
	"net_received_amount" numeric,
	"received_at" timestamp with time zone,
	"eligibility_cutoff_at" timestamp with time zone NOT NULL,
	"funded_cashback_total" numeric,
	"item_count" integer DEFAULT 0 NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "funding_batch_items" ADD CONSTRAINT "funding_batch_items_funding_batch_id_funding_batches_id_fk" FOREIGN KEY ("funding_batch_id") REFERENCES "public"."funding_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding_batch_items" ADD CONSTRAINT "funding_batch_items_cashback_item_id_cashback_items_id_fk" FOREIGN KEY ("cashback_item_id") REFERENCES "public"."cashback_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "funding_batch_items_batch_id_idx" ON "funding_batch_items" USING btree ("funding_batch_id");--> statement-breakpoint
CREATE INDEX "funding_batches_status_idx" ON "funding_batches" USING btree ("status");--> statement-breakpoint
CREATE INDEX "funding_batches_eligibility_cutoff_idx" ON "funding_batches" USING btree ("eligibility_cutoff_at");