-- ============================================================================
-- Fleet Operations Vehicle Management & Finance Trip Editing RLS Enhancement
-- ============================================================================
-- 1. Helper: public.can_manage_fleet(_org_id)
--    Allows Owners, Managers, Workshop Engineers, and Fleet Operations /
--    Dispatch / Logistics staff within the same organisation to register,
--    bulk-import trailers, update, and delete registered vehicles/trailers.
-- 2. Helper: public.can_write(_org_id)
--    Ensure Finance / Accounting department members (even if provisioned with
--    a legacy viewer role) can edit trips, update billing, and add expenses.
-- 3. Update public.machines INSERT/UPDATE/DELETE policies to use
--    can_manage_fleet(organisation_id) while preserving strict tenant isolation.
-- 4. Allow Finance / Accountant and Fleet Operations to delete erroneous
--    trip_expenses & fuel_logs within their own organisation.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_write(_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
            AND lower(COALESCE(p.department, '')) ~ '(dispatch|fleet|operation|logistics|stores|inventory|procurement|safety|finance|account)'
        )
      );
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_fleet(_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.can_manage(_org_id)
      OR public.has_role(auth.uid(), _org_id, 'engineer')
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.organisation_id = _org_id
          AND lower(COALESCE(p.department, '')) ~ '(dispatch|fleet|operation|logistics|workshop)'
      );
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_finance_trips(_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.can_manage(_org_id)
      OR public.has_role(auth.uid(), _org_id, 'accountant')
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.organisation_id = _org_id
          AND lower(COALESCE(p.department, '')) ~ '(finance|account|dispatch|fleet|operation|logistics)'
      );
$function$;

-- 1. Machines (Vehicles, Trailers & Plant Assets)
DROP POLICY IF EXISTS "machines insert" ON public.machines;
CREATE POLICY "machines insert"
  ON public.machines
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_manage_fleet(organisation_id)
  );

DROP POLICY IF EXISTS "machines update" ON public.machines;
CREATE POLICY "machines update"
  ON public.machines
  FOR UPDATE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage_fleet(organisation_id)
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_manage_fleet(organisation_id)
  );

DROP POLICY IF EXISTS "machines delete" ON public.machines;
CREATE POLICY "machines delete"
  ON public.machines
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage_fleet(organisation_id)
  );

-- 2. Trips DELETE (Managers & Fleet Operations)
DROP POLICY IF EXISTS "org managers can delete trips" ON public.trips;
CREATE POLICY "org managers can delete trips"
  ON public.trips
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage_fleet(organisation_id)
  );

-- 3. Trip Expenses DELETE (Managers, Finance/Accountant, & Fleet Operations)
DROP POLICY IF EXISTS "org managers can delete trip expenses" ON public.trip_expenses;
CREATE POLICY "org managers can delete trip expenses"
  ON public.trip_expenses
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage_finance_trips(organisation_id)
  );

-- 4. Fuel Logs DELETE (Managers, Finance/Accountant, & Fleet Operations)
DROP POLICY IF EXISTS "fuel delete" ON public.fuel_logs;
CREATE POLICY "fuel delete"
  ON public.fuel_logs
  FOR DELETE
  TO authenticated
  USING (
    public.machine_in_org(machine_id)
    AND public.can_manage_finance_trips(public.current_org_id())
  );
