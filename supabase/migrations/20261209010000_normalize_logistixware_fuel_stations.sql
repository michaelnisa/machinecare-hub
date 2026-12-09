-- ============================================================================
-- Migration: Normalize Logistixware Filling Station Names (ASAS & OLYMPIC)
-- Updates legacy "ASAS FUEL" -> "ASAS" and "OLYMPIC FUEL" / "OLYIMPIC FUEL" -> "OLYMPIC"
-- (preserving specific branch suffixes like "ASAS Kibaha" or "ASAS Iringa")
-- strictly inside the Logistixware organisation (df6b0c4b-e56b-4694-838a-0381eb480043).
-- ============================================================================

DO $$
DECLARE
  v_org_id UUID := 'df6b0c4b-e56b-4694-838a-0381eb480043';
BEGIN
  -- 1. Normalize fuel_requisitions.filling_station for Logistixware
  IF to_regclass('public.fuel_requisitions') IS NOT NULL THEN
    UPDATE public.fuel_requisitions
    SET filling_station = CASE
      WHEN filling_station ~* '^asas\s+fuel$' THEN 'ASAS'
      WHEN filling_station ~* '^asas\s+fuel[\s\-–/:]+.+$'
        THEN regexp_replace(filling_station, '^asas\s+fuel[\s\-–/:]+', 'ASAS ', 'i')
      WHEN filling_station ~* '^olyi?mpic\s+fuel$' OR filling_station ~* '^olyimpic$' THEN 'OLYMPIC'
      WHEN filling_station ~* '^olyi?mpic\s+fuel[\s\-–/:]+.+$'
        THEN regexp_replace(filling_station, '^olyi?mpic\s+fuel[\s\-–/:]+', 'OLYMPIC ', 'i')
      WHEN filling_station ~* '^olyimpic[\s\-–/:]+.+$'
        THEN regexp_replace(filling_station, '^olyimpic[\s\-–/:]+', 'OLYMPIC ', 'i')
      ELSE filling_station
    END
    WHERE organisation_id = v_org_id
      AND (
        filling_station ~* '^asas\s+fuel'
        OR filling_station ~* '^olyi?mpic\s+fuel'
        OR filling_station ~* '^olyimpic'
      );
  END IF;

  -- 2. Normalize fuel_logs.station for Logistixware (scoped via machines.organisation_id)
  IF to_regclass('public.fuel_logs') IS NOT NULL AND to_regclass('public.machines') IS NOT NULL THEN
    UPDATE public.fuel_logs
    SET station = CASE
      WHEN station ~* '^asas\s+fuel$' THEN 'ASAS'
      WHEN station ~* '^asas\s+fuel[\s\-–/:]+.+$'
        THEN regexp_replace(station, '^asas\s+fuel[\s\-–/:]+', 'ASAS ', 'i')
      WHEN station ~* '^olyi?mpic\s+fuel$' OR station ~* '^olyimpic$' THEN 'OLYMPIC'
      WHEN station ~* '^olyi?mpic\s+fuel[\s\-–/:]+.+$'
        THEN regexp_replace(station, '^olyi?mpic\s+fuel[\s\-–/:]+', 'OLYMPIC ', 'i')
      WHEN station ~* '^olyimpic[\s\-–/:]+.+$'
        THEN regexp_replace(station, '^olyimpic[\s\-–/:]+', 'OLYMPIC ', 'i')
      ELSE station
    END
    WHERE machine_id IN (
        SELECT id FROM public.machines WHERE organisation_id = v_org_id
      )
      AND station IS NOT NULL
      AND (
        station ~* '^asas\s+fuel'
        OR station ~* '^olyi?mpic\s+fuel'
        OR station ~* '^olyimpic'
      );
  END IF;
END $$;
