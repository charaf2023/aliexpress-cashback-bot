CREATE TABLE "cashback_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"claim_id" integer NOT NULL,
	"sub_order_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"customer_share_bps" integer NOT NULL,
	"source_currency" text,
	"source_commission" numeric,
	"commission_basis_field" text,
	"cashback_amount" numeric,
	"settled_at" timestamp with time zone,
	"funded_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cashback_items_sub_order_id_unique" UNIQUE("sub_order_id")
);
--> statement-breakpoint
ALTER TABLE "cashback_items" ADD CONSTRAINT "cashback_items_claim_id_cashback_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."cashback_claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashback_items" ADD CONSTRAINT "cashback_items_sub_order_id_affiliate_orders_sub_order_id_fk" FOREIGN KEY ("sub_order_id") REFERENCES "public"."affiliate_orders"("sub_order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cashback_items_claim_id_idx" ON "cashback_items" USING btree ("claim_id");--> statement-breakpoint
CREATE INDEX "cashback_items_state_idx" ON "cashback_items" USING btree ("state");