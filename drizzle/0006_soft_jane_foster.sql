CREATE TABLE "withdrawal_request_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"withdrawal_request_id" integer NOT NULL,
	"cashback_item_id" integer NOT NULL,
	"cashback_amount_usd" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "withdrawal_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_amount_usd" numeric NOT NULL,
	"payout_method" text NOT NULL,
	"wallet_address" text,
	"wallet_network" text,
	"phone_number" text,
	"mobile_operator" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processing_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"admin_note" text
);
--> statement-breakpoint
ALTER TABLE "withdrawal_request_items" ADD CONSTRAINT "withdrawal_request_items_withdrawal_request_id_withdrawal_requests_id_fk" FOREIGN KEY ("withdrawal_request_id") REFERENCES "public"."withdrawal_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withdrawal_request_items" ADD CONSTRAINT "withdrawal_request_items_cashback_item_id_cashback_items_id_fk" FOREIGN KEY ("cashback_item_id") REFERENCES "public"."cashback_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "withdrawal_requests" ADD CONSTRAINT "withdrawal_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "withdrawal_request_items_request_item_unique" ON "withdrawal_request_items" USING btree ("withdrawal_request_id","cashback_item_id");--> statement-breakpoint
CREATE INDEX "withdrawal_request_items_request_id_idx" ON "withdrawal_request_items" USING btree ("withdrawal_request_id");--> statement-breakpoint
CREATE INDEX "withdrawal_request_items_cashback_item_id_idx" ON "withdrawal_request_items" USING btree ("cashback_item_id");--> statement-breakpoint
CREATE INDEX "withdrawal_requests_user_id_idx" ON "withdrawal_requests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "withdrawal_requests_status_idx" ON "withdrawal_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "withdrawal_requests_requested_at_idx" ON "withdrawal_requests" USING btree ("requested_at");