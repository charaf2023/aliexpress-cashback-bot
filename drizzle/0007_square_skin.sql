CREATE TABLE "withdrawal_drafts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"stage" text NOT NULL,
	"payout_method" text,
	"wallet_network" text,
	"wallet_address" text,
	"phone_number" text,
	"mobile_operator" text,
	"expected_amount_usd" numeric,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "withdrawal_drafts_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "withdrawal_drafts" ADD CONSTRAINT "withdrawal_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "withdrawal_drafts_expires_at_idx" ON "withdrawal_drafts" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "withdrawal_requests_active_user_unique" ON "withdrawal_requests" USING btree ("user_id") WHERE "withdrawal_requests"."status" in ('requested', 'processing');