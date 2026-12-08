-- ============================================================================
-- Fuel Requisition <-> Finance & Accounts Full Integration Upgrade (P0/P1/P2)
--
-- 1. Payment mode & Finance cross-links on fuel_requisitions, fuel_logs,
--    finance_daily_budget_entries, and finance_supplier_bills
-- 2. Atomic DB counters & RPC for FR-YYYY-XXXX and FTX-YYYY-XXXX (zero race)
-- 3. DB-level approval governance trigger mirroring canApproveFuelRequisitions
-- 4. DB-level guard preventing accidental deletion of requisition-backed fuel_logs
-- 5. Realtime publication for live Finance & Fuel cross-module sync
-- ============================================================================

-- 1. Extend public.fuel_requisitions with payment mode, Finance links & GPS odometer
ALTER TABLE public.fuel_requisitions
  ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'station_credit',
  ADD COLUMN IF NOT EXISTS supplier_bill_id uuid REFERENCES public.finance_supplier_bills(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS daily_budget_entry_id uuid REFERENCES public.finance_daily_budget_entries(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS exchange_rate_to_tzs numeric(14,4),
  ADD COLUMN IF NOT EXISTS gps_odometer_km numeric(12,1);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_fuel_requisitions_payment_mode'
      AND conrelid = 'public.fuel_requisitions'::regclass
  ) THEN
    ALTER TABLE public.fuel_requisitions
      ADD CONSTRAINT chk_fuel_requisitions_payment_mode
      CHECK (payment_mode IN ('station_credit', 'cash', 'fuel_card', 'mobile_money', 'bank_transfer'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_supplier_bill
  ON public.fuel_requisitions (supplier_bill_id)
  WHERE supplier_bill_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_daily_budget
  ON public.fuel_requisitions (daily_budget_entry_id)
  WHERE daily_budget_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_payment_mode
  ON public.fuel_requisitions (organisation_id, payment_mode);

-- 2. Extend public.fuel_logs with payment_mode & supplier_bill_id (non-breaking)
ALTER TABLE public.fuel_logs
  ADD COLUMN IF NOT EXISTS payment_mode text DEFAULT 'station_credit',
  ADD COLUMN IF NOT EXISTS supplier_bill_id uuid REFERENCES public.finance_supplier_bills(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_fuel_logs_supplier_bill
  ON public.fuel_logs (supplier_bill_id)
  WHERE supplier_bill_id IS NOT NULL;

-- 3. Extend public.finance_daily_budget_entries with canonical Fuel links (UNIQUE prevents double-posting)
ALTER TABLE public.finance_daily_budget_entries
  ADD COLUMN IF NOT EXISTS fuel_requisition_id uuid REFERENCES public.fuel_requisitions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fuel_log_id uuid REFERENCES public.fuel_logs(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_budget_fuel_req_unique
  ON public.finance_daily_budget_entries (fuel_requisition_id)
  WHERE fuel_requisition_id IS NOT NULL;

-- 4. Extend public.finance_supplier_bills with linked fuel log & requisition IDs (eliminates OpEx/CashFlow double counting)
ALTER TABLE public.finance_supplier_bills
  ADD COLUMN IF NOT EXISTS source_fuel_log_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS source_requisition_ids uuid[] NOT NULL DEFAULT '{}';

-- 5. Atomic per-organisation sequence counters for FR-YYYY-XXXX & FTX-YYYY-XXXX
CREATE TABLE IF NOT EXISTS public.org_fuel_requisition_counters (
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  counter_type text NOT NULL CHECK (counter_type IN ('FR', 'FTX')),
  year int NOT NULL,
  last_number int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, counter_type, year)
);

GRANT SELECT, INSERT, UPDATE ON public.org_fuel_requisition_counters TO authenticated;
GRANT ALL ON public.org_fuel_requisition_counters TO service_role;

ALTER TABLE public.org_fuel_requisition_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_fuel_req_counters_select" ON public.org_fuel_requisition_counters;
CREATE POLICY "org_fuel_req_counters_select"
  ON public.org_fuel_requisition_counters FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org_fuel_req_counters_write" ON public.org_fuel_requisition_counters;
CREATE POLICY "org_fuel_req_counters_write"
  ON public.org_fuel_requisition_counters FOR ALL TO authenticated
  USING (organisation_id = public.current_org_id() AND (public.can_write(organisation_id) OR public.is_org_member(auth.uid(), organisation_id)))
  WITH CHECK (organisation_id = public.current_org_id() AND (public.can_write(organisation_id) OR public.is_org_member(auth.uid(), organisation_id)));

CREATE OR REPLACE FUNCTION public.next_fuel_requisition_code(
  _org_id uuid,
  _prefix text,
  _year int DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::int
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix text := upper(trim(_prefix));
  v_year int := COALESCE(_year, EXTRACT(YEAR FROM CURRENT_DATE)::int);
  v_existing_max int := 0;
  v_next int := 1;
BEGIN
  IF v_prefix NOT IN ('FR', 'FTX') THEN
    RAISE EXCEPTION 'Invalid fuel counter prefix: %', v_prefix;
  END IF;

  IF auth.uid() IS NOT NULL AND NOT (public.is_org_member(auth.uid(), _org_id) OR public.current_org_id() = _org_id) THEN
    RAISE EXCEPTION 'Permission denied for organisation %', _org_id;
  END IF;

  -- Ensure counter seed never falls behind pre-existing rows created before this migration
  IF v_prefix = 'FR' THEN
    SELECT COALESCE(MAX((regexp_match(requisition_number, '^FR-' || v_year::text || '-(\d+)$', 'i'))[1]::int), 0)
      INTO v_existing_max
    FROM public.fuel_requisitions
    WHERE organisation_id = _org_id;
  ELSE
    SELECT COALESCE(MAX((regexp_match(transaction_id, '^FTX-' || v_year::text || '-(\d+)$', 'i'))[1]::int), 0)
      INTO v_existing_max
    FROM public.fuel_requisitions
    WHERE organisation_id = _org_id
      AND transaction_id IS NOT NULL;
  END IF;

  INSERT INTO public.org_fuel_requisition_counters (organisation_id, counter_type, year, last_number, updated_at)
  VALUES (_org_id, v_prefix, v_year, v_existing_max + 1, now())
  ON CONFLICT (organisation_id, counter_type, year)
  DO UPDATE SET
    last_number = GREATEST(public.org_fuel_requisition_counters.last_number, v_existing_max) + 1,
    updated_at = now()
  RETURNING last_number INTO v_next;

  RETURN v_prefix || '-' || v_year::text || '-' || lpad(v_next::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_fuel_requisition_code(uuid, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_fuel_requisition_code(uuid, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_fuel_requisition_code(uuid, text, int) TO service_role;

-- 6. DB-level Approval Governance Guard (mirrors canApproveFuelRequisitions in usePermissions.ts)
CREATE OR REPLACE FUNCTION public.can_approve_fuel_requisitions(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NULL
    OR public.can_manage(_org_id)
    OR EXISTS (
      SELECT 1 FROM public.platform_admins pa
      WHERE pa.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.organisation_id = _org_id
        AND lower(COALESCE(p.department, '') || ' ' || COALESCE(p.position, ''))
            ~ '\m(general manager|fleet manager|operations manager|transport manager|managing director)\M'
    );
$$;

CREATE OR REPLACE FUNCTION public.enforce_fuel_requisition_approval_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND OLD.status IS DISTINCT FROM NEW.status
     AND OLD.status = 'pending_approval'
     AND NEW.status IN ('approved', 'rejected', 'returned')
  THEN
    IF NOT public.can_approve_fuel_requisitions(NEW.organisation_id) THEN
      RAISE EXCEPTION 'Only Management (Owner, GM, Fleet Manager, or Operations Manager) can approve, return, or reject fuel requisitions.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_fuel_req_approval_guard ON public.fuel_requisitions;
CREATE TRIGGER trg_enforce_fuel_req_approval_guard
  BEFORE UPDATE ON public.fuel_requisitions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_fuel_requisition_approval_guard();

-- 7. DB-level Protection: Prevent deleting a fuel_logs row that backs an active fuel requisition
CREATE OR REPLACE FUNCTION public.guard_requisition_fuel_log_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND OLD.requisition_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.fuel_requisitions fr
      WHERE fr.id = OLD.requisition_id
        AND fr.fuel_log_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'Cannot directly delete a fuel log created from a Fuel Requisition (%). Use the audited Adjust Actuals or Reallocate Trip workflow in Fuel Requisition.', COALESCE(OLD.transaction_id, OLD.id::text);
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_requisition_fuel_log_delete ON public.fuel_logs;
CREATE TRIGGER trg_guard_requisition_fuel_log_delete
  BEFORE DELETE ON public.fuel_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_requisition_fuel_log_delete();

-- 8. Ensure Finance tables publish Realtime updates alongside fuel_logs & fuel_requisitions
DO $$
DECLARE
  v_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY ARRAY[
      'fuel_logs',
      'finance_supplier_bills',
      'finance_invoices',
      'accountant_receipts',
      'finance_daily_budget_entries'
    ]
    LOOP
      IF to_regclass('public.' || v_tbl) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = v_tbl
         )
      THEN
        BEGIN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
        EXCEPTION WHEN duplicate_object OR undefined_object THEN
          NULL;
        END;
      END IF;
    END LOOP;
  END IF;
END $$;
