-- =============================================================================
-- Driver QR Money Requests & Enriched Public Vehicle Card
-- Strictly additive & non-destructive (zero DELETE/TRUNCATE on existing data).
-- =============================================================================

-- 1. Enrich get_machine_public so scanning a QR code immediately shows the
--    car/truck odometer, depot, fuel type, company logo, and fleet profile.
DROP FUNCTION IF EXISTS public.get_machine_public(uuid);
CREATE FUNCTION public.get_machine_public(_machine_id uuid)
RETURNS TABLE (
  id uuid,
  organisation_id uuid,
  name text,
  category text,
  make text,
  model text,
  year int,
  registration_number text,
  serial_number text,
  status text,
  cover_image_url text,
  current_hours numeric,
  organisation_name text,
  plate_number text,
  last_service_date timestamptz,
  current_odometer_km numeric,
  fuel_type text,
  home_depot text,
  org_logo_url text,
  industry_profile text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT m.id,
         m.organisation_id,
         m.name,
         m.category,
         m.make,
         m.model,
         m.year,
         m.registration_number,
         m.serial_number,
         m.status,
         m.cover_image_url,
         COALESCE(m.current_odometer_km, m.current_hours) AS current_hours,
         o.name AS organisation_name,
         m.plate_number,
         (SELECT MAX(sl.performed_at) FROM public.service_logs sl WHERE sl.machine_id = m.id) AS last_service_date,
         m.current_odometer_km,
         m.fuel_type,
         m.home_depot,
         o.logo_url AS org_logo_url,
         o.industry_profile::text AS industry_profile
  FROM public.machines m
  JOIN public.organisations o ON o.id = m.organisation_id
  WHERE m.id = _machine_id
    AND m.qr_enabled = true
$$;

REVOKE EXECUTE ON FUNCTION public.get_machine_public(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_machine_public(uuid) TO anon, authenticated;

-- 2. Driver Money Requests table (QR & Driver Portal cash requests)
CREATE TABLE IF NOT EXISTS public.driver_money_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  machine_id uuid NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  trip_id uuid NULL REFERENCES public.trips(id) ON DELETE SET NULL,
  driver_id uuid NULL REFERENCES public.drivers(id) ON DELETE SET NULL,
  request_number text NOT NULL,
  vehicle_name text NULL,
  vehicle_plate text NULL,
  driver_name text NOT NULL,
  driver_phone text NOT NULL,
  category text NOT NULL DEFAULT 'trip_float',
  priority text NOT NULL DEFAULT 'standard',
  amount numeric NOT NULL CHECK (amount > 0 AND amount <= 50000000),
  currency text NOT NULL DEFAULT 'TZS' CHECK (currency IN ('TZS', 'USD')),
  payment_method text NOT NULL DEFAULT 'mobile_money',
  payment_phone text NULL,
  reason text NOT NULL,
  gps_location text NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'disbursed')),
  reviewed_by uuid NULL,
  reviewer_name text NULL,
  reviewed_at timestamptz NULL,
  review_note text NULL,
  disbursed_by uuid NULL,
  disburser_name text NULL,
  disbursed_at timestamptz NULL,
  disbursement_method text NULL,
  disbursement_reference text NULL,
  disbursement_note text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_money_requests_org_status
  ON public.driver_money_requests (organisation_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_driver_money_requests_machine
  ON public.driver_money_requests (machine_id, created_at DESC);

ALTER TABLE public.driver_money_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "driver_money_requests org select" ON public.driver_money_requests;
CREATE POLICY "driver_money_requests org select"
  ON public.driver_money_requests
  FOR SELECT
  TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "driver_money_requests org insert" ON public.driver_money_requests;
CREATE POLICY "driver_money_requests org insert"
  ON public.driver_money_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
  );

DROP POLICY IF EXISTS "driver_money_requests manager finance update" ON public.driver_money_requests;
CREATE POLICY "driver_money_requests manager finance update"
  ON public.driver_money_requests
  FOR UPDATE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND (public.can_manage(organisation_id) OR public.can_write_finance(organisation_id))
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (public.can_manage(organisation_id) OR public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "driver_money_requests manager delete" ON public.driver_money_requests;
CREATE POLICY "driver_money_requests manager delete"
  ON public.driver_money_requests
  FOR DELETE
  TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
  );

-- 3. Rate-limited Public QR Money Request submission RPC
CREATE OR REPLACE FUNCTION public.submit_driver_money_request_public(
  _machine_id uuid,
  _driver_name text,
  _driver_phone text,
  _amount numeric,
  _currency text DEFAULT 'TZS',
  _category text DEFAULT 'trip_float',
  _priority text DEFAULT 'standard',
  _payment_method text DEFAULT 'mobile_money',
  _payment_phone text DEFAULT NULL,
  _reason text DEFAULT '',
  _gps_location text DEFAULT NULL,
  _driver_id uuid DEFAULT NULL,
  _trip_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  request_number text,
  status text,
  created_at timestamptz,
  vehicle_name text,
  vehicle_plate text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_machine RECORD;
  v_org_id uuid;
  v_trip_id uuid;
  v_driver_id uuid;
  v_clean_name text;
  v_clean_phone text;
  v_clean_reason text;
  v_clean_currency text;
  v_clean_category text;
  v_clean_priority text;
  v_clean_method text;
  v_clean_pay_phone text;
  v_clean_gps text;
  v_req_number text;
  v_phone_tail text;
  v_inserted RECORD;
BEGIN
  IF _machine_id IS NULL THEN
    RAISE EXCEPTION 'Vehicle is required';
  END IF;

  SELECT m.id, m.organisation_id, m.name, m.plate_number, m.qr_enabled
  INTO v_machine
  FROM public.machines m
  WHERE m.id = _machine_id;

  IF NOT FOUND OR COALESCE(v_machine.qr_enabled, false) = false THEN
    RAISE EXCEPTION 'Vehicle QR code is invalid or disabled';
  END IF;

  v_org_id := v_machine.organisation_id;

  -- Rate limit: max 5 money requests per vehicle every 30 minutes
  PERFORM public.enforce_rate_limit('driver_money_req:' || _machine_id::text, 5, 30);

  v_clean_name := left(btrim(COALESCE(_driver_name, '')), 120);
  v_clean_phone := left(btrim(COALESCE(_driver_phone, '')), 40);
  v_clean_reason := left(btrim(COALESCE(_reason, '')), 1000);
  v_clean_currency := upper(btrim(COALESCE(_currency, 'TZS')));
  v_clean_category := lower(btrim(COALESCE(_category, 'trip_float')));
  v_clean_priority := lower(btrim(COALESCE(_priority, 'standard')));
  v_clean_method := lower(btrim(COALESCE(_payment_method, 'mobile_money')));
  v_clean_pay_phone := NULLIF(left(btrim(COALESCE(_payment_phone, '')), 40), '');
  v_clean_gps := NULLIF(left(btrim(COALESCE(_gps_location, '')), 180), '');

  IF v_clean_name = '' OR v_clean_phone = '' OR v_clean_reason = '' THEN
    RAISE EXCEPTION 'Driver name, phone number, and reason are required';
  END IF;

  IF v_clean_currency NOT IN ('TZS', 'USD') THEN
    v_clean_currency := 'TZS';
  END IF;

  IF _amount IS NULL OR _amount <= 0 THEN
    RAISE EXCEPTION 'Requested amount must be greater than zero';
  END IF;

  IF (v_clean_currency = 'TZS' AND _amount > 50000000)
     OR (v_clean_currency = 'USD' AND _amount > 25000) THEN
    RAISE EXCEPTION 'Requested amount exceeds the QR cash request limit';
  END IF;

  IF v_clean_category NOT IN (
    'trip_float', 'emergency_breakdown', 'fuel_cash', 'border_toll', 'tyre_repair', 'allowance', 'other'
  ) THEN
    v_clean_category := 'other';
  END IF;

  IF v_clean_priority NOT IN ('low', 'standard', 'urgent', 'emergency') THEN
    v_clean_priority := 'standard';
  END IF;

  IF v_clean_method NOT IN ('mobile_money', 'cash', 'bank_transfer') THEN
    v_clean_method := 'mobile_money';
  END IF;

  -- Verify trip belongs to this org & machine, or auto-attach active trip
  IF _trip_id IS NOT NULL THEN
    SELECT t.id INTO v_trip_id
    FROM public.trips t
    WHERE t.id = _trip_id
      AND t.organisation_id = v_org_id
      AND t.machine_id = _machine_id
    LIMIT 1;
  END IF;

  IF v_trip_id IS NULL THEN
    SELECT t.id INTO v_trip_id
    FROM public.trips t
    WHERE t.organisation_id = v_org_id
      AND t.machine_id = _machine_id
      AND t.status = 'in_progress'
    ORDER BY t.start_at DESC NULLS LAST, t.created_at DESC
    LIMIT 1;
  END IF;

  -- Verify driver belongs to this org, or auto-match by phone last 9 digits
  IF _driver_id IS NOT NULL THEN
    SELECT d.id INTO v_driver_id
    FROM public.drivers d
    WHERE d.id = _driver_id
      AND d.organisation_id = v_org_id
    LIMIT 1;
  END IF;

  IF v_driver_id IS NULL THEN
    v_phone_tail := right(regexp_replace(v_clean_phone, '[^0-9]', '', 'g'), 9);
    IF length(v_phone_tail) >= 8 THEN
      SELECT d.id INTO v_driver_id
      FROM public.drivers d
      WHERE d.organisation_id = v_org_id
        AND right(regexp_replace(COALESCE(d.phone, ''), '[^0-9]', '', 'g'), 9) = v_phone_tail
      LIMIT 1;
    END IF;
  END IF;

  v_req_number := 'DMR-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));

  INSERT INTO public.driver_money_requests (
    organisation_id,
    machine_id,
    trip_id,
    driver_id,
    request_number,
    vehicle_name,
    vehicle_plate,
    driver_name,
    driver_phone,
    category,
    priority,
    amount,
    currency,
    payment_method,
    payment_phone,
    reason,
    gps_location,
    status
  ) VALUES (
    v_org_id,
    _machine_id,
    v_trip_id,
    v_driver_id,
    v_req_number,
    v_machine.name,
    v_machine.plate_number,
    v_clean_name,
    v_clean_phone,
    v_clean_category,
    v_clean_priority,
    _amount,
    v_clean_currency,
    v_clean_method,
    COALESCE(v_clean_pay_phone, v_clean_phone),
    v_clean_reason,
    v_clean_gps,
    'pending'
  )
  RETURNING
    driver_money_requests.id,
    driver_money_requests.request_number,
    driver_money_requests.status,
    driver_money_requests.created_at,
    driver_money_requests.vehicle_name,
    driver_money_requests.vehicle_plate
  INTO v_inserted;

  RETURN QUERY SELECT
    v_inserted.id,
    v_inserted.request_number,
    v_inserted.status,
    v_inserted.created_at,
    v_inserted.vehicle_name,
    v_inserted.vehicle_plate;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_driver_money_request_public(
  uuid, text, text, numeric, text, text, text, text, text, text, text, uuid, uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_driver_money_request_public(
  uuid, text, text, numeric, text, text, text, text, text, text, text, uuid, uuid
) TO anon, authenticated;

-- 4. Privacy-safe status lookup for the submitting driver's own request
--    Requires exact (request_id, machine_id) pair and returns ZERO PII.
CREATE OR REPLACE FUNCTION public.get_driver_money_request_status_public(
  _request_id uuid,
  _machine_id uuid
)
RETURNS TABLE (
  id uuid,
  request_number text,
  amount numeric,
  currency text,
  category text,
  priority text,
  status text,
  review_note text,
  reviewed_at timestamptz,
  disbursement_method text,
  disbursement_reference text,
  disbursed_at timestamptz,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id,
         r.request_number,
         r.amount,
         r.currency,
         r.category,
         r.priority,
         r.status,
         r.review_note,
         r.reviewed_at,
         r.disbursement_method,
         r.disbursement_reference,
         r.disbursed_at,
         r.created_at
  FROM public.driver_money_requests r
  JOIN public.machines m ON m.id = r.machine_id
  WHERE r.id = _request_id
    AND r.machine_id = _machine_id
    AND m.qr_enabled = true
  LIMIT 1
$$;

REVOKE EXECUTE ON FUNCTION public.get_driver_money_request_status_public(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_driver_money_request_status_public(uuid, uuid) TO anon, authenticated;

-- 5. Enable Realtime for Approvals Hub & Sidebar badge instant updates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'driver_money_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.driver_money_requests;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;
