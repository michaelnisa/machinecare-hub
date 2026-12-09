-- =============================================================================
-- Logistixware Production Audit Hardening (100% Additive & Non-Destructive)
-- Zero DELETEs, zero TRUNCATEs, zero destructive UPDATEs on existing data.
--
-- 1. Additive WHT columns on finance_daily_budget_entries
-- 2. Additive multiplier column on staff_overtime_logs
-- 3. Strengthened Fuel Requisition approval guard (blocks draft/returned -> approved bypass)
-- 4. DB-level Daily Budget Management approval guard (blocks non-management self-approval)
-- 5. Auto-unlink Fuel Requisitions & Fuel Logs when a Fuel AP Bill is rejected
-- 6. Role-scoped Finance/Payroll/Budget write RLS (prevents viewer/technician tampering)
-- 7. Secure Driver Portal RPCs (phone lookup + driver-only context) for mobile /driver
-- =============================================================================

-- 1. Additive WHT columns on finance_daily_budget_entries
ALTER TABLE public.finance_daily_budget_entries
  ADD COLUMN IF NOT EXISTS wht_applicable BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS wht_rate_pct NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wht_amount_tzs NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gross_amount_tzs NUMERIC;

-- 2. Additive overtime multiplier column on staff_overtime_logs
ALTER TABLE public.staff_overtime_logs
  ADD COLUMN IF NOT EXISTS multiplier NUMERIC NOT NULL DEFAULT 1.5;

-- 3. Strengthen Fuel Requisition Approval Guard (INSERT + ANY status -> approved/rejected/returned)
CREATE OR REPLACE FUNCTION public.enforce_fuel_requisition_approval_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status IN ('approved', 'rejected', 'returned')
         AND NOT public.can_approve_fuel_requisitions(NEW.organisation_id)
      THEN
        RAISE EXCEPTION 'Only Management (Owner, GM, Fleet Manager, or Operations Manager) can create an already-approved or decided fuel requisition.';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF OLD.status IS DISTINCT FROM NEW.status
         AND NEW.status IN ('approved', 'rejected', 'returned')
         AND NOT public.can_approve_fuel_requisitions(NEW.organisation_id)
      THEN
        RAISE EXCEPTION 'Only Management (Owner, GM, Fleet Manager, or Operations Manager) can approve, return, or reject fuel requisitions.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_fuel_req_approval_guard ON public.fuel_requisitions;
CREATE TRIGGER trg_enforce_fuel_req_approval_guard
  BEFORE INSERT OR UPDATE ON public.fuel_requisitions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fuel_requisition_approval_guard();

-- 4. Daily Budget Management Approval Guard (blocks non-management self-approval)
CREATE OR REPLACE FUNCTION public.can_approve_daily_budget(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NULL
    OR public.can_manage(_org_id)
    OR public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.organisation_id = _org_id
        AND lower(COALESCE(p.department, '') || ' ' || COALESCE(p.position, ''))
            ~ '\m(general manager|managing director|ceo|chief executive|director|fleet manager|operations manager)\M'
    );
$$;

REVOKE ALL ON FUNCTION public.can_approve_daily_budget(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_approve_daily_budget(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_daily_budget_approval_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from_approved_fuel BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Allow automated posting from an already Management-approved Fuel Requisition
  IF NEW.fuel_requisition_id IS NOT NULL AND NEW.approval_status = 'approved' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.fuel_requisitions fr
      WHERE fr.id = NEW.fuel_requisition_id
        AND fr.organisation_id = NEW.organisation_id
        AND fr.status IN ('approved', 'pending_allocation', 'allocated', 'closed')
    ) INTO v_from_approved_fuel;
    IF v_from_approved_fuel THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_status IN ('approved', 'rejected')
       AND NOT public.can_approve_daily_budget(NEW.organisation_id)
    THEN
      RAISE EXCEPTION 'Only Management (Owner, GM, Director, or Manager) can approve or reject Daily Budget items.';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.approval_status IS DISTINCT FROM NEW.approval_status
       AND NEW.approval_status IN ('approved', 'rejected')
       AND NOT public.can_approve_daily_budget(NEW.organisation_id)
    THEN
      RAISE EXCEPTION 'Only Management (Owner, GM, Director, or Manager) can approve or reject Daily Budget items.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_daily_budget_approval_guard ON public.finance_daily_budget_entries;
CREATE TRIGGER trg_enforce_daily_budget_approval_guard
  BEFORE INSERT OR UPDATE ON public.finance_daily_budget_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_daily_budget_approval_guard();

-- 5. Auto-unlink Fuel Requisitions & Fuel Logs when a Fuel Station AP Bill is rejected
CREATE OR REPLACE FUNCTION public.unlink_fuel_on_rejected_ap_bill()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
    UPDATE public.fuel_requisitions
       SET supplier_bill_id = NULL
     WHERE supplier_bill_id = NEW.id;
    UPDATE public.fuel_logs
       SET supplier_bill_id = NULL
     WHERE supplier_bill_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_unlink_fuel_on_rejected_ap_bill ON public.finance_supplier_bills;
CREATE TRIGGER trg_unlink_fuel_on_rejected_ap_bill
  AFTER UPDATE OF status ON public.finance_supplier_bills
  FOR EACH ROW
  EXECUTE FUNCTION public.unlink_fuel_on_rejected_ap_bill();

-- 6. Finance & Payroll Write Authorization Helper + Scoped RLS
--    Grants write access to Owner, Manager, Accountant, Platform Admin, HR (for payroll/loans),
--    and Fuel Department officers (who auto-post confirmed fuel to Daily Budget),
--    while blocking read-only viewers, drivers, and workshop technicians from tampering with finance tables.
CREATE OR REPLACE FUNCTION public.can_write_finance(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_platform_admin()
    OR public.can_manage(_org_id)
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.organisation_id = _org_id
        AND ur.role::text IN ('owner', 'manager', 'accountant', 'hr')
    )
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.organisation_id = _org_id
        AND (
          lower(COALESCE(p.department, '')) ~ '(finance|account|fuel|hr|human resource|executive|management)'
          OR lower(COALESCE(p.position, '')) ~ '(accountant|finance|controller|payroll|treasury|cfo|manager|director)'
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_write_finance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_write_finance(uuid) TO authenticated, service_role;

-- finance_invoices
DROP POLICY IF EXISTS "finance_invoices_tenant_isolation" ON public.finance_invoices;
DROP POLICY IF EXISTS "Users can view their organisation invoices" ON public.finance_invoices;
DROP POLICY IF EXISTS "Users can insert their organisation invoices" ON public.finance_invoices;
DROP POLICY IF EXISTS "Users can update their organisation invoices" ON public.finance_invoices;
DROP POLICY IF EXISTS "Users can delete their organisation invoices" ON public.finance_invoices;
DROP POLICY IF EXISTS "finance_invoices_org_select" ON public.finance_invoices;
DROP POLICY IF EXISTS "finance_invoices_org_write" ON public.finance_invoices;

CREATE POLICY "finance_invoices_org_select"
  ON public.finance_invoices FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "finance_invoices_org_write"
  ON public.finance_invoices FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- finance_invoice_items
DROP POLICY IF EXISTS "finance_invoice_items_tenant_isolation" ON public.finance_invoice_items;
DROP POLICY IF EXISTS "Users can manage their organisation invoice items" ON public.finance_invoice_items;
DROP POLICY IF EXISTS "finance_invoice_items_org_select" ON public.finance_invoice_items;
DROP POLICY IF EXISTS "finance_invoice_items_org_write" ON public.finance_invoice_items;

CREATE POLICY "finance_invoice_items_org_select"
  ON public.finance_invoice_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.finance_invoices fi
      WHERE fi.id = invoice_id
        AND (fi.organisation_id = public.current_org_id() OR public.is_platform_admin())
    )
  );

CREATE POLICY "finance_invoice_items_org_write"
  ON public.finance_invoice_items FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.finance_invoices fi
      WHERE fi.id = invoice_id
        AND (fi.organisation_id = public.current_org_id() OR public.is_platform_admin())
        AND public.can_write_finance(fi.organisation_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.finance_invoices fi
      WHERE fi.id = invoice_id
        AND (fi.organisation_id = public.current_org_id() OR public.is_platform_admin())
        AND public.can_write_finance(fi.organisation_id)
    )
  );

-- finance_supplier_bills
DROP POLICY IF EXISTS "finance_supplier_bills_tenant_isolation" ON public.finance_supplier_bills;
DROP POLICY IF EXISTS "Users can manage their organisation supplier bills" ON public.finance_supplier_bills;
DROP POLICY IF EXISTS "finance_supplier_bills_org_select" ON public.finance_supplier_bills;
DROP POLICY IF EXISTS "finance_supplier_bills_org_write" ON public.finance_supplier_bills;

CREATE POLICY "finance_supplier_bills_org_select"
  ON public.finance_supplier_bills FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "finance_supplier_bills_org_write"
  ON public.finance_supplier_bills FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- finance_budgets
DROP POLICY IF EXISTS "finance_budgets_org_read" ON public.finance_budgets;
DROP POLICY IF EXISTS "finance_budgets_org_all" ON public.finance_budgets;
DROP POLICY IF EXISTS "finance_budgets_org_select" ON public.finance_budgets;
DROP POLICY IF EXISTS "finance_budgets_org_write" ON public.finance_budgets;

CREATE POLICY "finance_budgets_org_select"
  ON public.finance_budgets FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "finance_budgets_org_write"
  ON public.finance_budgets FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- finance_daily_budget_entries
DROP POLICY IF EXISTS "daily_budget_entries_org_read" ON public.finance_daily_budget_entries;
DROP POLICY IF EXISTS "daily_budget_entries_org_all" ON public.finance_daily_budget_entries;
DROP POLICY IF EXISTS "daily_budget_entries_org_select" ON public.finance_daily_budget_entries;
DROP POLICY IF EXISTS "daily_budget_entries_org_write" ON public.finance_daily_budget_entries;

CREATE POLICY "daily_budget_entries_org_select"
  ON public.finance_daily_budget_entries FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "daily_budget_entries_org_write"
  ON public.finance_daily_budget_entries FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- staff_workers
DROP POLICY IF EXISTS "staff_workers_org_all" ON public.staff_workers;
DROP POLICY IF EXISTS "staff_workers_org_select" ON public.staff_workers;
DROP POLICY IF EXISTS "staff_workers_org_write" ON public.staff_workers;

CREATE POLICY "staff_workers_org_select"
  ON public.staff_workers FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "staff_workers_org_write"
  ON public.staff_workers FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- staff_overtime_logs
DROP POLICY IF EXISTS "staff_overtime_org_all" ON public.staff_overtime_logs;
DROP POLICY IF EXISTS "staff_overtime_org_select" ON public.staff_overtime_logs;
DROP POLICY IF EXISTS "staff_overtime_org_write" ON public.staff_overtime_logs;

CREATE POLICY "staff_overtime_org_select"
  ON public.staff_overtime_logs FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "staff_overtime_org_write"
  ON public.staff_overtime_logs FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- staff_payroll_records
DROP POLICY IF EXISTS "staff_payroll_org_all" ON public.staff_payroll_records;
DROP POLICY IF EXISTS "staff_payroll_org_select" ON public.staff_payroll_records;
DROP POLICY IF EXISTS "staff_payroll_org_write" ON public.staff_payroll_records;

CREATE POLICY "staff_payroll_org_select"
  ON public.staff_payroll_records FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

CREATE POLICY "staff_payroll_org_write"
  ON public.staff_payroll_records FOR ALL TO authenticated
  USING ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id))
  WITH CHECK ((organisation_id = public.current_org_id() OR public.is_platform_admin()) AND public.can_write_finance(organisation_id));

-- 7. Secure Driver Portal RPCs for Mobile /driver Self-Service Check-In
--    Returns ONLY the driver matching the provided phone number (never enumerates all drivers).
CREATE OR REPLACE FUNCTION public.lookup_driver_for_portal_by_phone(_phone text)
RETURNS TABLE (
  id uuid,
  organisation_id uuid,
  full_name text,
  phone text,
  licence_number text,
  licence_expiry date,
  medical_expiry date,
  status text,
  notes text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_digits text;
  v_tail text;
BEGIN
  v_digits := regexp_replace(COALESCE(_phone, ''), '\D', '', 'g');
  IF length(v_digits) < 6 THEN
    RETURN;
  END IF;
  v_tail := right(v_digits, 9);

  RETURN QUERY
  SELECT
    d.id,
    d.organisation_id,
    d.full_name,
    d.phone,
    d.licence_number,
    d.licence_expiry,
    d.medical_expiry,
    d.status,
    d.notes
  FROM public.drivers d
  WHERE d.status = 'active'
    AND (
      regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g') = v_digits
      OR right(regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g'), 9) = v_tail
    )
  LIMIT 3;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_driver_for_portal_by_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_driver_for_portal_by_phone(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_driver_portal_context(_driver_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver record;
  v_trip record;
  v_vehicle record;
  v_expenses jsonb := '[]'::jsonb;
  v_assigned_plate text;
BEGIN
  IF _driver_id IS NULL THEN
    RETURN jsonb_build_object('vehicle', NULL, 'trip', NULL, 'expenses', '[]'::jsonb);
  END IF;

  SELECT id, organisation_id, full_name, notes
    INTO v_driver
    FROM public.drivers
   WHERE id = _driver_id AND status = 'active'
   LIMIT 1;

  IF v_driver.id IS NULL THEN
    RETURN jsonb_build_object('vehicle', NULL, 'trip', NULL, 'expenses', '[]'::jsonb);
  END IF;

  SELECT
    t.id, t.machine_id, t.driver_id, t.status, t.start_at, t.end_at,
    t.start_odo, t.origin, t.destination, t.purpose, t.cargo_description
    INTO v_trip
    FROM public.trips t
   WHERE t.driver_id = v_driver.id
     AND t.organisation_id = v_driver.organisation_id
     AND t.status IN ('active', 'in_progress', 'pending')
   ORDER BY t.start_at DESC
   LIMIT 1;

  IF v_trip.machine_id IS NOT NULL THEN
    SELECT
      m.id, m.name, m.plate_number, m.make, m.model, m.category,
      m.current_odometer_km, m.current_hours, m.status, m.notes
      INTO v_vehicle
      FROM public.machines m
     WHERE m.id = v_trip.machine_id
       AND m.organisation_id = v_driver.organisation_id
     LIMIT 1;
  END IF;

  IF v_vehicle.id IS NULL AND v_driver.notes IS NOT NULL AND left(trim(v_driver.notes), 1) = '{' THEN
    BEGIN
      v_assigned_plate := NULLIF(trim((v_driver.notes::jsonb)->>'assigned_vehicle'), '');
    EXCEPTION WHEN OTHERS THEN
      v_assigned_plate := NULL;
    END;
    IF v_assigned_plate IS NOT NULL THEN
      SELECT
        m.id, m.name, m.plate_number, m.make, m.model, m.category,
        m.current_odometer_km, m.current_hours, m.status, m.notes
        INTO v_vehicle
        FROM public.machines m
       WHERE m.organisation_id = v_driver.organisation_id
         AND m.plate_number ILIKE '%' || v_assigned_plate || '%'
       LIMIT 1;
    END IF;
  END IF;

  IF v_trip.id IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(e ORDER BY e.occurred_at DESC), '[]'::jsonb)
      INTO v_expenses
      FROM (
        SELECT id, trip_id, expense_type, title, amount, currency, occurred_at, notes
          FROM public.trip_expenses
         WHERE trip_id = v_trip.id
           AND organisation_id = v_driver.organisation_id
         ORDER BY occurred_at DESC
         LIMIT 6
      ) e;
  END IF;

  RETURN jsonb_build_object(
    'vehicle', CASE WHEN v_vehicle.id IS NOT NULL THEN to_jsonb(v_vehicle) ELSE NULL END,
    'trip', CASE WHEN v_trip.id IS NOT NULL THEN to_jsonb(v_trip) ELSE NULL END,
    'expenses', v_expenses
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_driver_portal_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_driver_portal_context(uuid) TO anon, authenticated, service_role;
