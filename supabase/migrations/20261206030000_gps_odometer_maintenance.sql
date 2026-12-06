-- ============================================================================
-- MachineCare Tracking: GPS Odometer Distance & Maintenance Integration
-- Adds baseline calibration, GPS distance accumulation, audit log, atomic RPC,
-- and automatic service_schedules PM status refresh when odometer advances.
-- ============================================================================

-- 1. Odometer baseline & GPS accumulation columns on machines
ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS gps_odometer_base_km NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gps_distance_accumulated_km NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS odometer_calibrated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS odometer_source TEXT DEFAULT 'gps_auto';

-- Backfill existing machines so current dashboard odometer becomes their baseline
UPDATE public.machines
SET gps_odometer_base_km = COALESCE(current_odometer_km, 0)
WHERE COALESCE(gps_odometer_base_km, 0) = 0
  AND COALESCE(current_odometer_km, 0) > 0;

-- 2. Odometer Calibration & Adjustment Audit Table
CREATE TABLE IF NOT EXISTS public.gps_odometer_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  previous_odometer_km NUMERIC NOT NULL DEFAULT 0,
  new_odometer_km NUMERIC NOT NULL,
  gps_accumulated_before_km NUMERIC DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'Dashboard odometer calibration',
  adjusted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_odometer_adj_org_vehicle
  ON public.gps_odometer_adjustments(organisation_id, vehicle_id, created_at DESC);

ALTER TABLE public.gps_odometer_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gps_odo_adj_select" ON public.gps_odometer_adjustments;
CREATE POLICY "gps_odo_adj_select" ON public.gps_odometer_adjustments
  FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "gps_odo_adj_insert" ON public.gps_odometer_adjustments;
CREATE POLICY "gps_odo_adj_insert" ON public.gps_odometer_adjustments
  FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id());

GRANT SELECT, INSERT ON public.gps_odometer_adjustments TO authenticated;
GRANT ALL ON public.gps_odometer_adjustments TO service_role;

-- 3. Atomic RPC called by Traccar bridge & telemetry-ingest to accumulate GPS distance
--    Preserves calibrated dashboard baseline so a fresh 0 km tracker never resets a vehicle's odometer.
CREATE OR REPLACE FUNCTION public.increment_vehicle_gps_odometer(
  p_vehicle_id UUID,
  p_delta_km NUMERIC,
  p_hardware_odometer_km NUMERIC DEFAULT NULL
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_safe_delta NUMERIC := 0;
  v_new_odo NUMERIC;
BEGIN
  IF p_delta_km IS NOT NULL AND p_delta_km >= 0.01 AND p_delta_km < 150 THEN
    v_safe_delta := ROUND(p_delta_km::numeric, 3);
  END IF;

  UPDATE public.machines
  SET
    gps_odometer_base_km = CASE
      WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) > 0
      THEN current_odometer_km
      ELSE COALESCE(gps_odometer_base_km, 0)
    END,
    gps_distance_accumulated_km = ROUND((COALESCE(gps_distance_accumulated_km, 0) + v_safe_delta)::numeric, 2),
    current_odometer_km = ROUND(
      GREATEST(
        COALESCE(current_odometer_km, 0),
        (
          CASE
            WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) > 0
            THEN current_odometer_km
            ELSE COALESCE(gps_odometer_base_km, 0)
          END
        ) + COALESCE(gps_distance_accumulated_km, 0) + v_safe_delta,
        CASE
          WHEN p_hardware_odometer_km IS NOT NULL AND p_hardware_odometer_km > COALESCE(current_odometer_km, 0)
          THEN p_hardware_odometer_km
          ELSE 0
        END
      )::numeric,
      1
    )
  WHERE id = p_vehicle_id
  RETURNING current_odometer_km INTO v_new_odo;

  RETURN COALESCE(v_new_odo, 0);
END;
$$;

GRANT EXECUTE ON FUNCTION public.increment_vehicle_gps_odometer(UUID, NUMERIC, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_vehicle_gps_odometer(UUID, NUMERIC, NUMERIC) TO authenticated;

-- 4. Trigger: Automatically refresh vehicle PM service_schedules statuses whenever current_odometer_km advances
CREATE OR REPLACE FUNCTION public.sync_vehicle_pm_status_from_odometer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.current_odometer_km IS NOT NULL
     AND NEW.current_odometer_km > 0
     AND (OLD.current_odometer_km IS NULL OR NEW.current_odometer_km IS DISTINCT FROM OLD.current_odometer_km) THEN

    UPDATE public.service_schedules
    SET status = CASE
      WHEN (next_due_hours - NEW.current_odometer_km) <= 0 THEN 'overdue'
      WHEN (next_due_hours - NEW.current_odometer_km) <= LEAST(1000, GREATEST(500, ROUND(COALESCE(interval_hours, 4500) * 0.1))) THEN 'due_soon'
      ELSE 'ok'
    END
    WHERE machine_id = NEW.id
      AND next_due_hours IS NOT NULL
      AND next_due_hours > 0;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_pm_status_on_odometer ON public.machines;
CREATE TRIGGER trg_sync_pm_status_on_odometer
  AFTER UPDATE OF current_odometer_km ON public.machines
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_vehicle_pm_status_from_odometer();

NOTIFY pgrst, 'reload schema';
