-- Independent Enterprise Department: FUEL REQUISITION & TRIP ALLOCATION
-- Implements full workflow controls:
--   1. Operations requisition creation & management approval / return / rejection
--   2. Approved-only Fuel Order PDF authorization & driver/station distribution tracking
--   3. Fuel issued confirmation with single-posting guarantee to public.fuel_logs (UNIQUE fuel_log_id)
--   4. Immediate or deferred ("Pending Trip Allocation") linking to trips without duplicate expenses
--   5. Full immutable JSONB audit trail & real-time org sync

-- 1. Create public.fuel_requisitions table
CREATE TABLE IF NOT EXISTS public.fuel_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,

  -- Unique sequential numbers & transaction ID control
  requisition_number text NOT NULL,
  transaction_id text,

  -- Exact workflow lifecycle
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'pending_approval',
      'returned',
      'rejected',
      'approved',
      'pending_allocation',
      'allocated',
      'closed'
    )
  ),

  -- Vehicle & Driver details
  machine_id uuid NOT NULL REFERENCES public.machines(id) ON DELETE RESTRICT,
  truck_registration text NOT NULL,
  driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  driver_code text,
  driver_name text NOT NULL,
  driver_phone text,

  -- Requested fuel & pricing (Total = litres * pump_price)
  fuel_type text NOT NULL DEFAULT 'Diesel',
  filling_station text NOT NULL,
  requested_litres numeric(12,2) NOT NULL CHECK (requested_litres > 0),
  pump_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (pump_price >= 0),
  currency text NOT NULL DEFAULT 'TZS',
  requested_amount numeric(16,2) NOT NULL DEFAULT 0,
  odometer_km numeric(12,1),
  remarks text,

  -- Optional Trip Reference supplied at creation
  requested_trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  requested_trip_ref text,

  -- Operations submission tracking
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  submitted_at timestamptz,

  -- Management approval / rejection / return tracking
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_by_name text,
  reviewed_at timestamptz,
  approval_code text,
  rejection_reason text,

  -- Authorized Fuel Order PDF issuance tracking (Driver & Filling Station)
  pdf_generated_at timestamptz,
  driver_pdf_sent_at timestamptz,
  station_pdf_sent_at timestamptz,

  -- Confirmed fuel issue actuals
  issued_at timestamptz,
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_by_name text,
  actual_litres numeric(12,2),
  actual_pump_price numeric(14,2),
  actual_amount numeric(16,2),
  actual_amount_tzs numeric(16,2),
  receipt_number text,
  actual_odometer_km numeric(12,1),

  -- Single canonical transaction link to public.fuel_logs (UNIQUE prevents duplicate truck postings)
  fuel_log_id uuid UNIQUE REFERENCES public.fuel_logs(id) ON DELETE SET NULL,
  truck_account_posted_at timestamptz,

  -- Trip allocation (direct or from pending_allocation queue)
  allocated_trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  allocated_at timestamptz,
  allocated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  allocated_by_name text,
  trip_account_updated_at timestamptz,

  -- Closure metadata
  closed_at timestamptz,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_by_name text,

  -- Immutable Audit Trail
  audit_trail jsonb NOT NULL DEFAULT '[]'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_fuel_req_org_number UNIQUE (organisation_id, requisition_number),
  CONSTRAINT uq_fuel_req_org_tx_id UNIQUE (organisation_id, transaction_id)
);

-- 2. Extend public.fuel_logs with non-breaking cross-reference columns
--    Allows Truck views, Trip views, Fuel Logs, and Finance Reconciliation to reference
--    the exact same single fuel_logs row (never two expenses).
ALTER TABLE public.fuel_logs
  ADD COLUMN IF NOT EXISTS trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS requisition_id uuid REFERENCES public.fuel_requisitions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transaction_id text,
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS fuel_type text,
  ADD COLUMN IF NOT EXISTS driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL;

-- 3. Indexes for fast filtering & zero-duplicate lookups
CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_org_status
  ON public.fuel_requisitions (organisation_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_machine
  ON public.fuel_requisitions (organisation_id, machine_id);

CREATE INDEX IF NOT EXISTS idx_fuel_requisitions_allocated_trip
  ON public.fuel_requisitions (organisation_id, allocated_trip_id)
  WHERE allocated_trip_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fuel_logs_trip_id
  ON public.fuel_logs (trip_id)
  WHERE trip_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_fuel_logs_requisition_unique
  ON public.fuel_logs (requisition_id)
  WHERE requisition_id IS NOT NULL;

-- 4. Auto-update updated_at trigger
CREATE OR REPLACE FUNCTION public.touch_fuel_requisitions_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fuel_requisitions_updated_at ON public.fuel_requisitions;
CREATE TRIGGER trg_fuel_requisitions_updated_at
  BEFORE UPDATE ON public.fuel_requisitions
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_fuel_requisitions_updated_at();

-- 5. Row-Level Security (Org-scoped shared access matching platform standards)
ALTER TABLE public.fuel_requisitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fuel_requisitions_select_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_select_org"
  ON public.fuel_requisitions
  FOR SELECT
  TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "fuel_requisitions_insert_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_insert_org"
  ON public.fuel_requisitions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.is_org_member(auth.uid(), organisation_id)
    )
  );

DROP POLICY IF EXISTS "fuel_requisitions_update_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_update_org"
  ON public.fuel_requisitions
  FOR UPDATE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.is_org_member(auth.uid(), organisation_id)
    )
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.is_org_member(auth.uid(), organisation_id)
    )
  );

DROP POLICY IF EXISTS "fuel_requisitions_delete_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_delete_org"
  ON public.fuel_requisitions
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
  );

-- 6. Enable Realtime replication so Operations, Management & Finance see live status changes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'fuel_requisitions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.fuel_requisitions;
  END IF;
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;
