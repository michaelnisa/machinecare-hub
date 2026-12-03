-- ============================================================================
-- Full-Account Data Sharing & Unified RLS Fix:
-- 1. Fix public.has_department_access() and public.can_review_safety() so
--    authenticated members of the same organisation (HR, Finance, Safety,
--    Workshop, Stores, Procurement, Fleet Dispatch, Managers) are never
--    blocked by exact lowercase department-string mismatches.
-- 2. Create public.org_shared_store so ALL org-scoped operational datasets
--    (budgets, payroll caches/deductions, approvals, custom customers,
--    smart spares, complaints, custom corridors, bank/receipt settings)
--    sync automatically across GM and every invited member on every device.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.has_department_access(_department text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.has_role(auth.uid(), public.current_org_id(), 'owner')
    OR public.has_role(auth.uid(), public.current_org_id(), 'manager')
    OR public.is_org_member(auth.uid(), public.current_org_id());
$$;

CREATE OR REPLACE FUNCTION public.can_review_safety(_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.can_manage(_org)
    OR public.has_role(auth.uid(), _org, 'hr')
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND organisation_id = _org
        AND lower(COALESCE(department, '')) ~ '(safety|ehs|hse|journey)'
    );
$$;

CREATE TABLE IF NOT EXISTS public.org_shared_store (
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  store_key       TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT 'null'::jsonb,
  updated_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, store_key)
);

CREATE INDEX IF NOT EXISTS idx_org_shared_store_org
  ON public.org_shared_store (organisation_id);

ALTER TABLE public.org_shared_store ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_shared_store org select" ON public.org_shared_store;
CREATE POLICY "org_shared_store org select"
  ON public.org_shared_store
  FOR SELECT
  TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org_shared_store org insert" ON public.org_shared_store;
CREATE POLICY "org_shared_store org insert"
  ON public.org_shared_store
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  );

DROP POLICY IF EXISTS "org_shared_store org update" ON public.org_shared_store;
CREATE POLICY "org_shared_store org update"
  ON public.org_shared_store
  FOR UPDATE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  );

DROP POLICY IF EXISTS "org_shared_store org delete" ON public.org_shared_store;
CREATE POLICY "org_shared_store org delete"
  ON public.org_shared_store
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.org_shared_store;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;
