-- Enable Supabase Realtime on core shared HR, Payroll, Fleet, and Finance tables
-- so live updates (inserts, edits, and deletions) immediately sync across GM and
-- every invited member account (HR, Finance, Dispatch, Workshop, Stores, Safety).

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'drivers',
    'staff_workers',
    'staff_overtime_logs',
    'trips',
    'finance_invoices',
    'trip_expenses'
  ]
  LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) AND NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- Give HR Manager full parity with GM for driver management (including removal)
DROP POLICY IF EXISTS "org managers can delete drivers" ON public.drivers;
CREATE POLICY "org managers can delete drivers"
  ON public.drivers
  FOR DELETE
  USING (
    public.can_manage(organisation_id)
    OR public.has_role(auth.uid(), organisation_id, 'hr'::public.app_role)
  );

-- Allow org writers (GM, HR, Finance, Operations) to clean up shared store keys
DROP POLICY IF EXISTS "org_shared_store org delete" ON public.org_shared_store;
CREATE POLICY "org_shared_store org delete"
  ON public.org_shared_store
  FOR DELETE
  USING (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  );
