-- Phase 3J.1D-C3: canonical AliExpress shopping/delivery destination.
-- Existing customers retain the historical Algeria behavior and are marked as
-- already confirmed. New customers receive DZ as the preselected value but
-- must explicitly confirm it before tracked shopping.

ALTER TABLE public.users
  ADD COLUMN destination_country_code text NOT NULL DEFAULT 'DZ',
  ADD COLUMN destination_country_confirmed_at timestamptz;

ALTER TABLE public.users
  ADD CONSTRAINT users_destination_country_code_valid
  CHECK (destination_country_code ~ '^[A-Z]{2}$');

UPDATE public.users
SET destination_country_confirmed_at = coalesce(created_at, clock_timestamp())
WHERE destination_country_confirmed_at IS NULL;

COMMENT ON COLUMN public.users.destination_country_code IS
  'Canonical AliExpress shopping/delivery destination; not nationality, residence, locale, payout country, or legal domicile.';
COMMENT ON COLUMN public.users.destination_country_confirmed_at IS
  'Null for genuinely new customers until they explicitly confirm their preselected destination.';
