-- Persist deleted/excluded Trakzee telematics driver names per organisation
-- so inactive drivers removed from MachineCare are not re-imported on sync.

ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS trakzee_excluded_drivers jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.organisations.trakzee_excluded_drivers IS
  'Normalized (lowercase trimmed) Trakzee driver keys manually deleted/excluded in MachineCare Driver Manager.';
