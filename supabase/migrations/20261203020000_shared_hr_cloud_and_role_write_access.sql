-- ============================================================================
-- 1. Create cloud-synced public.hr_records table so GM, HR Manager, and all
--    organisation members see the exact same HR Employees, Leave Balances,
--    Leave Applications, Probation Evaluations, and Staff Loans across devices.
-- 2. Upgrade public.can_write(_org_id) so HR, Accountant, and Fleet Operations
--    members can also write operational/HR/finance records in their organisation
--    (while keeping destructive deletes & admin settings restricted to can_manage).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_write(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(auth.uid(), _org_id, 'owner')
      OR public.has_role(auth.uid(), _org_id, 'manager')
      OR public.has_role(auth.uid(), _org_id, 'engineer')
      OR public.has_role(auth.uid(), _org_id, 'technician')
      OR public.has_role(auth.uid(), _org_id, 'hr')
      OR public.has_role(auth.uid(), _org_id, 'accountant')
      OR (
        public.has_role(auth.uid(), _org_id, 'viewer')
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.organisation_id = _org_id
            AND lower(COALESCE(p.department, '')) ~ '(dispatch|fleet|operation|logistics|stores|inventory|procurement|safety)'
        )
      );
$$;

CREATE TABLE IF NOT EXISTS public.hr_records (
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  entity_type     TEXT NOT NULL CHECK (entity_type IN ('employee', 'leave_balance', 'leave_application', 'probation', 'staff_loan')),
  record_id       TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, entity_type, record_id)
);

CREATE INDEX IF NOT EXISTS idx_hr_records_org_type
  ON public.hr_records (organisation_id, entity_type);

ALTER TABLE public.hr_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hr_records org select" ON public.hr_records;
CREATE POLICY "hr_records org select"
  ON public.hr_records
  FOR SELECT
  TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "hr_records org insert" ON public.hr_records;
CREATE POLICY "hr_records org insert"
  ON public.hr_records
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  );

DROP POLICY IF EXISTS "hr_records org update" ON public.hr_records;
CREATE POLICY "hr_records org update"
  ON public.hr_records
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

DROP POLICY IF EXISTS "hr_records org delete" ON public.hr_records;
CREATE POLICY "hr_records org delete"
  ON public.hr_records
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND (
      public.can_manage(organisation_id)
      OR public.has_role(auth.uid(), organisation_id, 'hr')
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.hr_records;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;
