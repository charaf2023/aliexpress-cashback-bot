ALTER TABLE "cashback_claims" ALTER COLUMN "status" SET DEFAULT 'awaiting_order';--> statement-breakpoint
ALTER TABLE "cashback_claims" ADD COLUMN "verification_expires_at" timestamp with time zone DEFAULT now() + interval '72 hours' NOT NULL;--> statement-breakpoint
ALTER TABLE "cashback_claims" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cashback_claims" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "cashback_claims_status_expiry_idx" ON "cashback_claims" USING btree ("status","verification_expires_at");