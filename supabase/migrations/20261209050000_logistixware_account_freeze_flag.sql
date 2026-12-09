-- =============================================================================
-- Independent Account Freeze Flag on public.organisations
-- Non-destructive metadata marker so future Logistics & Fleet rollouts and
-- bulk platform migrations automatically exclude frozen independent accounts
-- (such as Logistixware) unless explicitly opted in by the account owner.
-- Zero operational data is altered or deleted.
-- =============================================================================

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS is_frozen boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS frozen_release_tag text NULL;

-- Mark Logistixware as an independent frozen release account
UPDATE public.organisations
SET is_frozen = true,
    frozen_release_tag = 'logistixware-release-2026-12-09'
WHERE id = 'df6b0c4b-e56b-4694-838a-0381eb480043';

-- Extend column guard so non-platform-admins cannot modify is_frozen or frozen_release_tag
CREATE OR REPLACE FUNCTION public.protect_organisation_subscription_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.plan IS DISTINCT FROM OLD.plan
     OR NEW.enabled_modules IS DISTINCT FROM OLD.enabled_modules
     OR NEW.is_frozen IS DISTINCT FROM OLD.is_frozen
     OR NEW.frozen_release_tag IS DISTINCT FROM OLD.frozen_release_tag THEN
    RAISE EXCEPTION 'Forbidden: Organisation plan, modules, and freeze settings can only be modified by platform administration';
  END IF;

  RETURN NEW;
END;
$$;
