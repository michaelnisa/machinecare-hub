-- Migration: Standardize fleet vehicle PM service interval to 4,500 km
-- Updates existing 10,000 km or 2,500 km road-vehicle service schedules (Service A / routine service)
-- and vehicle auto_pm_km_interval metadata while preserving workshop hours schedules
-- and higher-tier intermediate/major schedules (25,000 km / 50,000 km).

-- 1. Update existing road-vehicle service_schedules set to 10,000 km or 2,500 km -> 4,500 km
UPDATE public.service_schedules AS ss
SET
  interval_hours = 4500,
  interval_days = CASE
    WHEN ss.interval_days IN (45, 90) THEN 60
    ELSE ss.interval_days
  END,
  next_due_hours = CASE
    WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 4500
    WHEN COALESCE(m.current_odometer_km, 0) > 0 THEN CEIL((m.current_odometer_km + 1)::numeric / 4500.0) * 4500
    ELSE 4500
  END,
  name = REPLACE(
    REPLACE(
      REPLACE(
        REPLACE(ss.name, '10,000 km', '4,500 km'),
        '10000 km', '4,500 km'
      ),
      '2,500 km', '4,500 km'
    ),
    '2500 km', '4,500 km'
  ),
  instructions = CASE
    WHEN ss.instructions IS NOT NULL THEN REPLACE(
      REPLACE(
        REPLACE(
          REPLACE(ss.instructions, '10,000 km', '4,500 km'),
          '10000 km', '4,500 km'
        ),
        '2,500 km', '4,500 km'
      ),
      '2500 km', '4,500 km'
    )
    ELSE ss.instructions
  END,
  status = CASE
    WHEN COALESCE(m.current_odometer_km, 0) <= 0 THEN COALESCE(ss.status, 'ok')
    WHEN (
      CASE
        WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 4500
        ELSE CEIL((m.current_odometer_km + 1)::numeric / 4500.0) * 4500
      END
    ) - m.current_odometer_km <= 0 THEN 'overdue'
    WHEN (
      CASE
        WHEN COALESCE(ss.last_service_hours, 0) > 0 THEN ss.last_service_hours + 4500
        ELSE CEIL((m.current_odometer_km + 1)::numeric / 4500.0) * 4500
      END
    ) - m.current_odometer_km <= 500 THEN 'due_soon'
    ELSE 'ok'
  END
FROM public.machines AS m
WHERE ss.machine_id = m.id
  AND m.category IN ('Vehicle', 'Trailer')
  AND ss.interval_hours IN (10000, 2500);

-- 2. Safely update structured notes JSON auto_pm_km_interval from 10000 or 2500 -> 4500 on fleet vehicles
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
      IF (parsed ->> 'auto_pm_km_interval') IN ('10000', '2500') THEN
        UPDATE public.machines
        SET notes = jsonb_set(parsed, '{auto_pm_km_interval}', '4500'::jsonb)::text
        WHERE id = rec.id;
      END IF;
    EXCEPTION WHEN others THEN
      NULL;
    END;
  END LOOP;
END $$;
