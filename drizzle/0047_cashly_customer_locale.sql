ALTER TABLE public.users
  ADD COLUMN locale text DEFAULT 'ar' NOT NULL;
--> statement-breakpoint
ALTER TABLE public.users
  ADD CONSTRAINT users_locale_valid
  CHECK (locale IN ('ar', 'en', 'fr'));
