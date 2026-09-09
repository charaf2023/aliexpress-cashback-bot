CREATE TABLE "affiliate_orders" (
	"sub_order_id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"tracking_id" text,
	"order_platform" text,
	"ship_to_country" text,
	"order_status" text NOT NULL,
	"product_id" text,
	"product_title" text,
	"product_count" integer,
	"settled_currency" text,
	"paid_amount" numeric,
	"commission_rate" text,
	"estimated_paid_commission" numeric,
	"estimated_finished_commission" numeric,
	"paid_time" text,
	"finished_time" text,
	"completed_settlement_time" text,
	"created_time" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "affiliate_orders_order_id_idx" ON "affiliate_orders" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "affiliate_orders_tracking_id_idx" ON "affiliate_orders" USING btree ("tracking_id");--> statement-breakpoint
CREATE INDEX "affiliate_orders_order_status_idx" ON "affiliate_orders" USING btree ("order_status");