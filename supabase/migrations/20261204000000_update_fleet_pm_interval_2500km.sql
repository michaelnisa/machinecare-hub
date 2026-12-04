-- Migration: Standardize fleet vehicle PM service interval from 10,000 km to 2,500 km
-- Updates existing 10,000 km road-vehicle service schedules (Service A / routine service)
-- and vehicle auto_pm_km_interval metadata while preserving workshop hours schedules
-- and higher-tier intermediate/major schedules (25,000 km / 50,000 km).

-- 1. Update existing road-vehicle service_schedules set to 10,000 km -> 2,500 km
UPDATE public.service_schedules AS ss
SET
  interval_hours = 2500,
  interval_days = CASE
    WHEN ss.interval_days = 90 THEN 45
    ELSE ss.interval_days
  END,
  next_due_hours = CASE
    WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 2500
    WHEN COALESCE(m.current_odometer_km, 0) > 0 THEN CEIL((m.current_odometer_km + 1)::numeric / 2500.0) * 2500
    ELSE 2500
  END,
  name = REPLACE(REPLACE(ss.name, '10,000 km', '2,500 km'), '10000 km', '2,500 km'),
  instructions = CASE
    WHEN ss.instructions IS NOT NULL
      THEN REPLACE(REPLACE(ss.instructions, '10,000 km', '2,500 km'), '10000 km', '2,500 km')
    ELSE ss.instructions
  END,
  status = CASE
    WHEN COALESCE(m.current_odometer_km, 0) <= 0 THEN COALESCE(ss.status, 'ok')
    WHEN (
      CASE
        WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 2500
        ELSE CEIL((m.current_odometer_km + 1)::numeric / 2500.0) * 2500
      END
    ) - m.current_odometer_km <= 0 THEN 'overdue'
    WHEN (
      CASE
        WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 2500
        ELSE CEIL((m.current_odometer_km + 1)::numeric / 2500.0) * 2500
      END
    ) - m.current_odometer_km <= 500 THEN 'due_soon'
    ELSE 'ok'
  END
FROM public.machines AS m
WHERE ss.machine_id = m.id
  AND m.category IN ('Vehicle', 'Trailer')
  AND ss.interval_hours = 10000;

-- 2. Safely update structured notes JSON auto_pm_km_interval from 10000 -> 2500 on fleet vehicles
DO $$
DECLARE
  rec RECORD;
  parsed jsonb;
BEGIN
  FOR rec IN
    SELECT id, notes
    FROM public.machines
    WHERE category IN ('Vehicle', 'Trailer')
      AND notes IS NOT NULL
      AND notes LIKE '{%}'
  LOOP
    BEGIN
      parsed := rec.notes::jsonb;
      IF parsed ->> 'auto_pm_km_interval' = '10000' THEN
        UPDATE public.machines
        SET notes = jsonb_set(parsed, '{auto_pm_km_interval}', '2500'::jsonb)::text
        WHERE id = rec.id;
      END IF;
    EXCEPTION WHEN others THEN
      -- Skip non-JSON notes rows safely
      NULL;
    END;
  END LOOP;
END $$;
