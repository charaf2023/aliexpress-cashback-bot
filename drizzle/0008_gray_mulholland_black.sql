CREATE TABLE "withdrawal_payouts" (
	"id" serial PRIMARY KEY NOT NULL,
	"withdrawal_request_id" integer NOT NULL,
	"payout_method" text NOT NULL,
	"accounting_amount_usd" numeric NOT NULL,
	"actual_payout_currency" text NOT NULL,
	"actual_payout_amount" numeric NOT NULL,
	"exchange_rate_usd_to_payout_currency" numeric,
	"external_reference" text,
	"admin_note" text,
	"processed_by_admin_telegram_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	CONSTRAINT "withdrawal_payouts_withdrawal_request_id_unique" UNIQUE("withdrawal_request_id")
);
--> statement-breakpoint
ALTER TABLE "withdrawal_payouts" ADD CONSTRAINT "withdrawal_payouts_withdrawal_request_id_withdrawal_requests_id_fk" FOREIGN KEY ("withdrawal_request_id") REFERENCES "public"."withdrawal_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "withdrawal_payouts_paid_at_idx" ON "withdrawal_payouts" USING btree ("paid_at");--> statement-breakpoint
CREATE INDEX "withdrawal_payouts_processed_by_admin_idx" ON "withdrawal_payouts" USING btree ("processed_by_admin_telegram_user_id");