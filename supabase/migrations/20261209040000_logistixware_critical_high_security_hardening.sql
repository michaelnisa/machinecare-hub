-- =============================================================================
-- Logistixware Critical & High Security Hardening Migration
-- 100% NON-DESTRUCTIVE: Zero DELETE / TRUNCATE on existing operational data.
-- Fixes:
--   CRIT-2: GPS tenant ownership + remote engineStop safety_override guard
--   CRIT-3: Server-side bcrypt Driver Portal auth + signed sessions + strip KYC/billing leaks
--   CRIT-4: Strict financial approval state-machine & post-approval immutability guards
--   CRIT-5: Invite position/department injection lock + manager-to-owner takeover block
--   HIGH-1: Lock increment_vehicle_gps_odometer RPC to service_role only
--   HIGH-2: Key-scoped org_shared_store guard + HR-scoped hr_records RLS
--   HIGH-3: Tighten customer_order_requests RLS (no viewer writes/deletes)
--   HIGH-4: Drop direct anon INSERT on trip_expenses; enforce in_progress + qr_enabled;
--           track registered driver phone verification on driver_money_requests
--   HIGH-5: Tighten storage.objects (machine-docs / org-logos) + lock organisations.plan/modules
--   HIGH-6: Scope payroll/finance SELECT & accountant_receipts writes to Finance/HR/Management
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- Shared Ownership & Role Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vehicle_in_org(_vehicle_id uuid, _org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.machines m
    WHERE m.id = _vehicle_id
      AND m.organisation_id = _org_id
  );
$$;

REVOKE ALL ON FUNCTION public.vehicle_in_org(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_in_org(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gps_device_in_org(_device_id uuid, _org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.gps_devices d
    WHERE d.id = _device_id
      AND d.organisation_id = _org_id
  );
$$;

REVOKE ALL ON FUNCTION public.gps_device_in_org(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gps_device_in_org(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_access_hr(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_platform_admin()
    OR public.can_manage(_org_id)
    OR public.has_role(auth.uid(), _org_id, 'hr'::public.app_role)
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.organisation_id = _org_id
        AND lower(COALESCE(p.department, '')) ~ '(hr|human resource|people|executive|management)'
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_hr(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_hr(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. CRIT-2: GPS Cross-Tenant Isolation & Remote Engine Cut-Off Guard
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_gps_command_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_service boolean := (auth.role() = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role'));
BEGIN
  -- Always verify target vehicle belongs strictly to NEW.organisation_id
  IF NEW.vehicle_id IS NULL OR NOT public.vehicle_in_org(NEW.vehicle_id, NEW.organisation_id) THEN
    RAISE EXCEPTION 'Forbidden: Target vehicle does not belong to this organisation';
  END IF;

  -- Verify device_id belongs to NEW.organisation_id if provided
  IF NEW.device_id IS NOT NULL AND NOT public.gps_device_in_org(NEW.device_id, NEW.organisation_id) THEN
    RAISE EXCEPTION 'Forbidden: Target GPS device does not belong to this organisation';
  END IF;

  -- Verify traccar_device_id matches an org-owned GPS device if provided
  IF NEW.traccar_device_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.gps_devices d
    WHERE d.organisation_id = NEW.organisation_id
      AND d.traccar_device_id = NEW.traccar_device_id
  ) THEN
    RAISE EXCEPTION 'Forbidden: Traccar device ID is not owned by this organisation';
  END IF;

  IF NOT v_is_service AND NOT public.is_platform_admin() THEN
    -- Only managers/owners may insert or modify GPS hardware commands
    IF NOT public.can_manage(NEW.organisation_id) THEN
      RAISE EXCEPTION 'Forbidden: Only Fleet Managers or Owners may dispatch GPS hardware commands';
    END IF;

    -- Highway safety override is restricted strictly to Organisation Owners
    IF COALESCE(NEW.safety_override, false) = true
       AND NOT public.has_role(auth.uid(), NEW.organisation_id, 'owner'::public.app_role) THEN
      RAISE EXCEPTION 'Forbidden: Only the Organisation Owner may set safety_override on remote engine cut-off';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_gps_command_security ON public.gps_commands;
CREATE TRIGGER trg_enforce_gps_command_security
  BEFORE INSERT OR UPDATE ON public.gps_commands
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_gps_command_security();

DROP POLICY IF EXISTS "org writers can insert gps commands" ON public.gps_commands;
CREATE POLICY "org writers can insert gps commands"
  ON public.gps_commands FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can update gps commands" ON public.gps_commands;
CREATE POLICY "org writers can update gps commands"
  ON public.gps_commands FOR UPDATE TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can insert gps share links" ON public.gps_share_links;
CREATE POLICY "org writers can insert gps share links"
  ON public.gps_share_links FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can update gps share links" ON public.gps_share_links;
CREATE POLICY "org writers can update gps share links"
  ON public.gps_share_links FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id))
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can manage gps assignments" ON public.vehicle_gps_assignments;
CREATE POLICY "org writers can manage gps assignments"
  ON public.vehicle_gps_assignments FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
    AND public.gps_device_in_org(device_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can update gps assignments" ON public.vehicle_gps_assignments;
CREATE POLICY "org writers can update gps assignments"
  ON public.vehicle_gps_assignments FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id))
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
    AND public.gps_device_in_org(device_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can update latest positions" ON public.latest_vehicle_positions;
CREATE POLICY "org writers can update latest positions"
  ON public.latest_vehicle_positions FOR ALL TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id))
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can insert vehicle positions" ON public.vehicle_positions;
CREATE POLICY "org writers can insert vehicle positions"
  ON public.vehicle_positions FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

DROP POLICY IF EXISTS "org writers can insert gps installations" ON public.gps_installations;
CREATE POLICY "org writers can insert gps installations"
  ON public.gps_installations FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND (vehicle_id IS NULL OR public.vehicle_in_org(vehicle_id, organisation_id))
    AND (device_id IS NULL OR public.gps_device_in_org(device_id, organisation_id))
  );

DROP POLICY IF EXISTS "org writers can insert gps events" ON public.gps_events;
CREATE POLICY "org writers can insert gps events"
  ON public.gps_events FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND (vehicle_id IS NULL OR public.vehicle_in_org(vehicle_id, organisation_id))
  );

-- -----------------------------------------------------------------------------
-- 2. CRIT-3: Server-Side Driver Portal Auth (bcrypt PIN + Signed Sessions)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driver_portal_credentials (
  driver_id uuid PRIMARY KEY REFERENCES public.drivers(id) ON DELETE CASCADE,
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.driver_portal_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_portal_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.driver_portal_credentials TO service_role;

CREATE TABLE IF NOT EXISTS public.driver_portal_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_portal_sessions_driver
  ON public.driver_portal_sessions (driver_id, expires_at DESC);

ALTER TABLE public.driver_portal_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_portal_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.driver_portal_sessions TO service_role;

-- Harden lookup_driver_for_portal_by_phone: rate-limited + ZERO KYC/notes/licence/PIN leaks
DROP FUNCTION IF EXISTS public.lookup_driver_for_portal_by_phone(text);
CREATE FUNCTION public.lookup_driver_for_portal_by_phone(_phone text)
RETURNS TABLE (
  id uuid,
  organisation_id uuid,
  full_name text,
  status text,
  has_pin boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean text;
  v_digits text;
  v_tail text;
  v_upper text;
BEGIN
  v_clean := btrim(COALESCE(_phone, ''));
  v_digits := regexp_replace(v_clean, '\D', '', 'g');
  v_upper := upper(v_clean);

  IF length(v_digits) < 6 AND length(v_upper) < 4 THEN
    RETURN;
  END IF;

  v_tail := CASE WHEN length(v_digits) >= 6 THEN right(v_digits, 9) ELSE v_upper END;
  PERFORM public.enforce_rate_limit('driver_lookup:' || v_tail, 15, 15);

  RETURN QUERY
  SELECT
    d.id,
    d.organisation_id,
    d.full_name,
    d.status,
    (
      EXISTS (SELECT 1 FROM public.driver_portal_credentials c WHERE c.driver_id = d.id)
      OR (
        d.notes IS NOT NULL
        AND left(btrim(d.notes), 1) = '{'
        AND NULLIF(btrim(COALESCE((d.notes::jsonb)->>'login_pin', '')), '') IS NOT NULL
      )
    ) AS has_pin
  FROM public.drivers d
  WHERE d.status = 'active'
    AND (
      (length(v_digits) >= 6 AND (
        regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g') = v_digits
        OR right(regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
      ))
      OR (
        d.notes IS NOT NULL
        AND left(btrim(d.notes), 1) = '{'
        AND upper(btrim(COALESCE((d.notes::jsonb)->>'driver_code', ''))) = v_upper
      )
    )
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_driver_for_portal_by_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_driver_for_portal_by_phone(text) TO anon, authenticated, service_role;

-- Server-side PIN verification + transparent migration to bcrypt + signed 24h session token
CREATE OR REPLACE FUNCTION public.verify_driver_pin_public(
  _identifier text,
  _pin text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_id text;
  v_digits text;
  v_upper text;
  v_pin text;
  v_driver record;
  v_cred_hash text;
  v_notes_json jsonb := '{}'::jsonb;
  v_legacy_pin text;
  v_legacy_sha text;
  v_valid boolean := false;
  v_token text;
  v_token_hash text;
BEGIN
  v_clean_id := btrim(COALESCE(_identifier, ''));
  v_digits := regexp_replace(v_clean_id, '\D', '', 'g');
  v_upper := upper(v_clean_id);
  v_pin := btrim(COALESCE(_pin, ''));

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Phone number or Driver ID is required.');
  END IF;

  PERFORM public.enforce_rate_limit(
    'driver_login:' || COALESCE(NULLIF(right(v_digits, 9), ''), v_upper),
    20,
    15
  );

  SELECT d.id, d.organisation_id, d.full_name, d.phone, d.status, d.photo_url, d.notes
    INTO v_driver
    FROM public.drivers d
   WHERE (
      (length(v_digits) >= 6 AND (
        regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g') = v_digits
        OR right(regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
      ))
      OR (
        d.notes IS NOT NULL
        AND left(btrim(d.notes), 1) = '{'
        AND upper(btrim(COALESCE((d.notes::jsonb)->>'driver_code', ''))) = v_upper
      )
    )
   ORDER BY (d.status = 'active') DESC, d.created_at DESC
   LIMIT 1;

  IF v_driver.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Driver not found for this phone or Driver ID.');
  END IF;

  IF v_driver.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Driver account is inactive or suspended. Contact fleet management.');
  END IF;

  IF v_driver.notes IS NOT NULL AND left(btrim(v_driver.notes), 1) = '{' THEN
    BEGIN
      v_notes_json := v_driver.notes::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_notes_json := '{}'::jsonb;
    END;
  END IF;

  SELECT c.pin_hash INTO v_cred_hash
  FROM public.driver_portal_credentials c
  WHERE c.driver_id = v_driver.id;

  v_legacy_pin := NULLIF(btrim(COALESCE(v_notes_json->>'login_pin', '')), '');

  -- Driver has not created a PIN yet -> trigger secure identity verification + setup
  IF v_cred_hash IS NULL AND v_legacy_pin IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'needs_setup', true,
      'driver', jsonb_build_object(
        'id', v_driver.id,
        'organisation_id', v_driver.organisation_id,
        'full_name', v_driver.full_name,
        'status', v_driver.status
      )
    );
  END IF;

  IF v_pin = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter your PIN.');
  END IF;

  IF v_cred_hash IS NOT NULL THEN
    v_valid := (extensions.crypt(v_pin, v_cred_hash) = v_cred_hash);
  ELSIF v_legacy_pin IS NOT NULL THEN
    IF left(v_legacy_pin, 10) = 'sha256:v1:' THEN
      v_legacy_sha := 'sha256:v1:' || encode(
        extensions.digest('mc-driver-pin-v1:' || v_driver.id::text || ':' || v_pin, 'sha256'),
        'hex'
      );
      v_valid := (v_legacy_pin = v_legacy_sha);
    ELSE
      v_valid := (v_legacy_pin = v_pin);
    END IF;
  END IF;

  IF NOT v_valid THEN
    -- Server-side lockout: 5 failed PIN attempts per driver per 5 minutes
    BEGIN
      PERFORM public.enforce_rate_limit('driver_pin_fail:' || v_driver.id::text, 5, 5);
    EXCEPTION WHEN SQLSTATE '55006' THEN
      RETURN jsonb_build_object(
        'success', false,
        'is_locked', true,
        'error', 'Too many failed PIN attempts. Account locked for 5 minutes. Use Forgot PIN to reset.'
      );
    END;
    RETURN jsonb_build_object('success', false, 'error', 'Incorrect PIN. Please try again or use Forgot PIN.');
  END IF;

  -- Transparently migrate legacy PIN out of drivers.notes into bcrypt driver_portal_credentials
  IF v_cred_hash IS NULL THEN
    INSERT INTO public.driver_portal_credentials (driver_id, organisation_id, pin_hash, updated_at)
    VALUES (v_driver.id, v_driver.organisation_id, extensions.crypt(v_pin, extensions.gen_salt('bf', 10)), now())
    ON CONFLICT (driver_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, updated_at = now();

    IF v_notes_json ? 'login_pin' OR v_notes_json ? 'pin' THEN
      UPDATE public.drivers
      SET notes = ((v_notes_json - 'login_pin') - 'pin')::text
      WHERE id = v_driver.id;
    END IF;
  END IF;

  -- Issue signed 24-hour driver session token
  DELETE FROM public.driver_portal_sessions
  WHERE driver_id = v_driver.id AND expires_at < now();

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');

  INSERT INTO public.driver_portal_sessions (driver_id, organisation_id, token_hash, expires_at)
  VALUES (v_driver.id, v_driver.organisation_id, v_token_hash, now() + interval '24 hours');

  RETURN jsonb_build_object(
    'success', true,
    'session_token', v_token,
    'driver', jsonb_build_object(
      'id', v_driver.id,
      'organisation_id', v_driver.organisation_id,
      'full_name', v_driver.full_name,
      'phone', v_driver.phone,
      'driver_code', NULLIF(btrim(COALESCE(v_notes_json->>'driver_code', '')), ''),
      'photo_url', v_driver.photo_url,
      'assigned_vehicle', NULLIF(btrim(COALESCE(v_notes_json->>'assigned_vehicle', '')), ''),
      'status', v_driver.status
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_driver_pin_public(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_driver_pin_public(text, text) TO anon, authenticated, service_role;

-- Server-side identity verification + bcrypt PIN setup/reset
CREATE OR REPLACE FUNCTION public.setup_or_reset_driver_pin_public(
  _identifier text,
  _identity_secret text,
  _new_pin text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_id text;
  v_digits text;
  v_upper text;
  v_secret text;
  v_new_pin text;
  v_driver record;
  v_notes_json jsonb := '{}'::jsonb;
  v_norm_code text;
  v_norm_lic text;
  v_token text;
  v_token_hash text;
BEGIN
  v_clean_id := btrim(COALESCE(_identifier, ''));
  v_digits := regexp_replace(v_clean_id, '\D', '', 'g');
  v_upper := upper(v_clean_id);
  v_secret := upper(regexp_replace(COALESCE(_identity_secret, ''), '[\s-]', '', 'g'));
  v_new_pin := btrim(COALESCE(_new_pin, ''));

  IF length(v_new_pin) < 4 OR length(v_new_pin) > 12 THEN
    RETURN jsonb_build_object('success', false, 'error', 'PIN must be between 4 and 12 characters.');
  END IF;

  IF length(v_secret) < 4 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter your Driver ID or Driving Licence number.');
  END IF;

  PERFORM public.enforce_rate_limit(
    'driver_pin_reset:' || COALESCE(NULLIF(right(v_digits, 9), ''), v_upper),
    5,
    15
  );

  SELECT d.id, d.organisation_id, d.full_name, d.phone, d.licence_number, d.status, d.photo_url, d.notes
    INTO v_driver
    FROM public.drivers d
   WHERE d.status = 'active'
     AND (
       (length(v_digits) >= 6 AND (
         regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g') = v_digits
         OR right(regexp_replace(COALESCE(d.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
       ))
       OR (
         d.notes IS NOT NULL
         AND left(btrim(d.notes), 1) = '{'
         AND upper(btrim(COALESCE((d.notes::jsonb)->>'driver_code', ''))) = v_upper
       )
     )
   LIMIT 1;

  IF v_driver.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Driver not found or inactive.');
  END IF;

  IF v_driver.notes IS NOT NULL AND left(btrim(v_driver.notes), 1) = '{' THEN
    BEGIN
      v_notes_json := v_driver.notes::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_notes_json := '{}'::jsonb;
    END;
  END IF;

  v_norm_code := upper(regexp_replace(COALESCE(v_notes_json->>'driver_code', ''), '[\s-]', '', 'g'));
  v_norm_lic := upper(regexp_replace(
    COALESCE(NULLIF(btrim(v_driver.licence_number), ''), v_notes_json->>'license_number', ''),
    '[\s-]',
    '',
    'g'
  ));

  IF NOT ((v_norm_code <> '' AND v_secret = v_norm_code) OR (v_norm_lic <> '' AND v_secret = v_norm_lic)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Identity verification failed. Check your Driver ID or Driving Licence number.');
  END IF;

  INSERT INTO public.driver_portal_credentials (driver_id, organisation_id, pin_hash, updated_at)
  VALUES (v_driver.id, v_driver.organisation_id, extensions.crypt(v_new_pin, extensions.gen_salt('bf', 10)), now())
  ON CONFLICT (driver_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, updated_at = now();

  -- Strip legacy login_pin key from drivers.notes without touching any other fields
  IF v_notes_json ? 'login_pin' OR v_notes_json ? 'pin' THEN
    UPDATE public.drivers
    SET notes = ((v_notes_json - 'login_pin') - 'pin')::text
    WHERE id = v_driver.id;
  END IF;

  -- Revoke previous sessions and issue fresh 24h session token
  DELETE FROM public.driver_portal_sessions WHERE driver_id = v_driver.id;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
  INSERT INTO public.driver_portal_sessions (driver_id, organisation_id, token_hash, expires_at)
  VALUES (v_driver.id, v_driver.organisation_id, v_token_hash, now() + interval '24 hours');

  RETURN jsonb_build_object(
    'success', true,
    'session_token', v_token,
    'driver', jsonb_build_object(
      'id', v_driver.id,
      'organisation_id', v_driver.organisation_id,
      'full_name', v_driver.full_name,
      'phone', v_driver.phone,
      'driver_code', NULLIF(btrim(COALESCE(v_notes_json->>'driver_code', '')), ''),
      'photo_url', v_driver.photo_url,
      'assigned_vehicle', NULLIF(btrim(COALESCE(v_notes_json->>'assigned_vehicle', '')), ''),
      'status', v_driver.status
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.setup_or_reset_driver_pin_public(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.setup_or_reset_driver_pin_public(text, text, text) TO anon, authenticated, service_role;

-- Server-side PIN change for active driver session
CREATE OR REPLACE FUNCTION public.change_driver_pin_public(
  _session_token text,
  _current_pin text,
  _new_pin text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text;
  v_sess record;
  v_cred_hash text;
BEGIN
  IF btrim(COALESCE(_session_token, '')) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Active driver session required.');
  END IF;
  IF length(btrim(COALESCE(_new_pin, ''))) < 4 THEN
    RETURN jsonb_build_object('success', false, 'error', 'New PIN must be at least 4 digits.');
  END IF;

  v_token_hash := encode(extensions.digest(btrim(_session_token), 'sha256'), 'hex');
  SELECT s.driver_id, s.organisation_id
    INTO v_sess
    FROM public.driver_portal_sessions s
   WHERE s.token_hash = v_token_hash
     AND s.expires_at > now()
   LIMIT 1;

  IF v_sess.driver_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Driver session expired. Please sign in again.');
  END IF;

  SELECT c.pin_hash INTO v_cred_hash
  FROM public.driver_portal_credentials c
  WHERE c.driver_id = v_sess.driver_id;

  IF v_cred_hash IS NULL OR extensions.crypt(btrim(COALESCE(_current_pin, '')), v_cred_hash) <> v_cred_hash THEN
    PERFORM public.enforce_rate_limit('driver_pin_change_fail:' || v_sess.driver_id::text, 5, 10);
    RETURN jsonb_build_object('success', false, 'error', 'Current PIN is incorrect.');
  END IF;

  UPDATE public.driver_portal_credentials
  SET pin_hash = extensions.crypt(btrim(_new_pin), extensions.gen_salt('bf', 10)),
      updated_at = now()
  WHERE driver_id = v_sess.driver_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.change_driver_pin_public(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.change_driver_pin_public(text, text, text) TO anon, authenticated, service_role;

-- Harden get_driver_portal_context: requires signed session token OR authenticated org member,
-- and strips machines.notes (Trakzee internals) & trips.cargo_description (client billing/prices)
DROP FUNCTION IF EXISTS public.get_driver_portal_context(uuid);
CREATE OR REPLACE FUNCTION public.get_driver_portal_context(
  _driver_id uuid,
  _session_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_driver record;
  v_trip record;
  v_vehicle record;
  v_expenses jsonb := '[]'::jsonb;
  v_assigned_plate text;
  v_authorized boolean := false;
  v_token_hash text;
  v_cargo_json jsonb := '{}'::jsonb;
  v_client_name text;
  v_clean_cargo text;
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

  -- Authorization: authenticated org member OR valid non-expired driver session token
  IF auth.uid() IS NOT NULL AND (
    v_driver.organisation_id = public.current_org_id()
    OR public.is_platform_admin()
  ) THEN
    v_authorized := true;
  ELSIF btrim(COALESCE(_session_token, '')) <> '' THEN
    v_token_hash := encode(extensions.digest(btrim(_session_token), 'sha256'), 'hex');
    SELECT EXISTS (
      SELECT 1
      FROM public.driver_portal_sessions s
      WHERE s.driver_id = v_driver.id
        AND s.organisation_id = v_driver.organisation_id
        AND s.token_hash = v_token_hash
        AND s.expires_at > now()
    ) INTO v_authorized;
  END IF;

  IF NOT v_authorized THEN
    RETURN jsonb_build_object('vehicle', NULL, 'trip', NULL, 'expenses', '[]'::jsonb, 'unauthorized', true);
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
      m.current_odometer_km, m.current_hours, m.status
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
        m.current_odometer_km, m.current_hours, m.status
        INTO v_vehicle
        FROM public.machines m
       WHERE m.organisation_id = v_driver.organisation_id
         AND m.plate_number ILIKE '%' || v_assigned_plate || '%'
       LIMIT 1;
    END IF;
  END IF;

  IF v_trip.id IS NOT NULL THEN
    IF v_trip.cargo_description IS NOT NULL AND left(btrim(v_trip.cargo_description), 1) = '{' THEN
      BEGIN
        v_cargo_json := v_trip.cargo_description::jsonb;
      EXCEPTION WHEN OTHERS THEN
        v_cargo_json := '{}'::jsonb;
      END;
      v_client_name := NULLIF(btrim(COALESCE(v_cargo_json->>'client', '')), '');
      v_clean_cargo := NULLIF(btrim(COALESCE(v_cargo_json->>'cargo', '')), '');
    ELSE
      v_clean_cargo := NULLIF(btrim(COALESCE(v_trip.cargo_description, '')), '');
    END IF;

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
    'trip', CASE WHEN v_trip.id IS NOT NULL THEN jsonb_build_object(
      'id', v_trip.id,
      'machine_id', v_trip.machine_id,
      'driver_id', v_trip.driver_id,
      'status', v_trip.status,
      'start_at', v_trip.start_at,
      'end_at', v_trip.end_at,
      'start_odo', v_trip.start_odo,
      'origin', v_trip.origin,
      'destination', v_trip.destination,
      'purpose', v_trip.purpose,
      'client_name', v_client_name,
      'clean_cargo', COALESCE(v_clean_cargo, v_trip.purpose)
    ) ELSE NULL END,
    'expenses', v_expenses
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_driver_portal_context(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_driver_portal_context(uuid, text) TO anon, authenticated, service_role;

-- Enforce qr_enabled = true on public vehicle QR helpers
CREATE OR REPLACE FUNCTION public.get_org_active_drivers_public(_machine_id uuid)
RETURNS TABLE (id uuid, full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT d.id, d.full_name
  FROM public.drivers d
  JOIN public.machines m ON m.organisation_id = d.organisation_id
  WHERE m.id = _machine_id
    AND m.qr_enabled = true
    AND d.status = 'active'
  ORDER BY d.full_name
$$;

CREATE OR REPLACE FUNCTION public.get_active_trip_for_machine_public(_machine_id uuid)
RETURNS TABLE (
  trip_id uuid,
  organisation_id uuid,
  machine_id uuid,
  driver_id uuid,
  driver_name text,
  purpose text,
  origin text,
  destination text,
  start_odo numeric,
  start_at timestamptz,
  fuel_used_l numeric,
  fuel_cost numeric,
  status text,
  total_expenses_cost numeric,
  total_fines_cost numeric,
  total_receipts_cost numeric,
  expenses_count bigint
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    t.id AS trip_id,
    t.organisation_id,
    t.machine_id,
    t.driver_id,
    d.full_name AS driver_name,
    t.purpose,
    t.origin,
    t.destination,
    t.start_odo,
    t.start_at,
    t.fuel_used_l,
    t.cost AS fuel_cost,
    t.status,
    COALESCE((SELECT SUM(e.amount) FROM public.trip_expenses e WHERE e.trip_id = t.id), 0) AS total_expenses_cost,
    COALESCE((SELECT SUM(e.amount) FROM public.trip_expenses e WHERE e.trip_id = t.id AND e.expense_type = 'fine'), 0) AS total_fines_cost,
    COALESCE((SELECT SUM(e.amount) FROM public.trip_expenses e WHERE e.trip_id = t.id AND e.expense_type <> 'fine'), 0) AS total_receipts_cost,
    (SELECT COUNT(*) FROM public.trip_expenses e WHERE e.trip_id = t.id) AS expenses_count
  FROM public.trips t
  JOIN public.machines m ON m.id = t.machine_id AND m.qr_enabled = true
  LEFT JOIN public.drivers d ON d.id = t.driver_id
  WHERE t.machine_id = _machine_id AND t.status = 'in_progress'
  ORDER BY t.start_at DESC
  LIMIT 1;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. CRIT-4: Financial Approval State-Machine & Immutability Guards
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "fuel_requisitions_insert_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_insert_org"
  ON public.fuel_requisitions FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.can_write_finance(organisation_id)
      OR public.can_manage(organisation_id)
    )
  );

DROP POLICY IF EXISTS "fuel_requisitions_update_org" ON public.fuel_requisitions;
CREATE POLICY "fuel_requisitions_update_org"
  ON public.fuel_requisitions FOR UPDATE TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.can_write_finance(organisation_id)
      OR public.can_manage(organisation_id)
    )
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (
      public.can_write(organisation_id)
      OR public.can_write_finance(organisation_id)
      OR public.can_manage(organisation_id)
    )
  );

CREATE OR REPLACE FUNCTION public.enforce_fuel_requisition_approval_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_approver boolean;
BEGIN
  IF auth.role() = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  v_is_approver := public.can_approve_fuel_requisitions(NEW.organisation_id);

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_approver THEN
      IF NEW.status NOT IN ('draft', 'pending_approval') THEN
        RAISE EXCEPTION 'Only Management can approve or bypass draft/pending fuel requisition status.';
      END IF;
      NEW.reviewed_by := NULL;
      NEW.reviewed_at := NULL;
      NEW.reviewed_by_name := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NOT v_is_approver THEN
    -- Block non-approvers from setting approval decisions directly
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status IN ('approved', 'rejected', 'returned') THEN
        RAISE EXCEPTION 'Only Management (General Manager / Director / Owner / Manager) can approve, reject, or return fuel requisitions.';
      END IF;
      IF NEW.status IN ('pending_allocation', 'allocated', 'closed') THEN
        IF OLD.status NOT IN ('approved', 'pending_allocation', 'allocated') OR OLD.reviewed_by IS NULL THEN
          RAISE EXCEPTION 'Cannot advance fuel requisition to % without prior Management approval.', NEW.status;
        END IF;
      END IF;
    END IF;

    -- Prevent tampering with approval audit fields
    IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
      RAISE EXCEPTION 'Only Management can modify fuel requisition review fields.';
    END IF;

    -- Lock approved core request parameters against post-approval tampering
    IF OLD.status IN ('approved', 'pending_allocation', 'allocated', 'closed')
       AND OLD.reviewed_by IS NOT NULL THEN
      IF NEW.requested_litres IS DISTINCT FROM OLD.requested_litres
         OR NEW.requested_amount IS DISTINCT FROM OLD.requested_amount
         OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
         OR NEW.currency IS DISTINCT FROM OLD.currency
         OR NEW.fuel_station_id IS DISTINCT FROM OLD.fuel_station_id
         OR NEW.station_name IS DISTINCT FROM OLD.station_name
         OR NEW.machine_id IS DISTINCT FROM OLD.machine_id THEN
        RAISE EXCEPTION 'Approved fuel requisition terms cannot be altered by non-approvers.';
      END IF;
      IF OLD.status = 'closed' AND (
        NEW.actual_litres IS DISTINCT FROM OLD.actual_litres
        OR NEW.actual_amount IS DISTINCT FROM OLD.actual_amount
        OR NEW.actual_amount_tzs IS DISTINCT FROM OLD.actual_amount_tzs
      ) THEN
        RAISE EXCEPTION 'Closed fuel requisitions cannot be modified by non-approvers.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_daily_budget_approval_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_status text := lower(COALESCE(NEW.approval_status, 'draft'));
  v_old_status text := CASE WHEN TG_OP = 'UPDATE' THEN lower(COALESCE(OLD.approval_status, 'draft')) ELSE 'draft' END;
  v_is_approver boolean;
  v_fr record;
  v_ref_amt numeric;
BEGIN
  IF auth.role() = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  v_is_approver := public.can_approve_daily_budget(NEW.organisation_id);

  -- Allow automated Fuel Requisition confirmation posting ONLY if the referenced
  -- requisition was genuinely Management-approved AND the TZS amount matches within 5% / 1,000 TZS
  IF NEW.fuel_requisition_id IS NOT NULL AND v_new_status = 'approved' THEN
    SELECT fr.status, fr.reviewed_by, fr.actual_amount_tzs, fr.requested_amount
      INTO v_fr
      FROM public.fuel_requisitions fr
     WHERE fr.id = NEW.fuel_requisition_id
       AND fr.organisation_id = NEW.organisation_id;

    v_ref_amt := COALESCE(v_fr.actual_amount_tzs, v_fr.requested_amount, 0);
    IF v_fr.status IN ('approved', 'pending_allocation', 'allocated', 'closed')
       AND v_fr.reviewed_by IS NOT NULL
       AND ABS(COALESCE(NEW.amount_tzs, 0) - v_ref_amt) <= GREATEST(1000, v_ref_amt * 0.05) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NOT v_is_approver THEN
    IF TG_OP = 'INSERT' AND v_new_status IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'Only Management (Owner / GM / Manager) can approve or reject Daily Budget payment items.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
      IF v_new_status IS DISTINCT FROM v_old_status AND v_new_status IN ('approved', 'rejected') THEN
        RAISE EXCEPTION 'Only Management (Owner / GM / Manager) can approve or reject Daily Budget payment items.';
      END IF;

      -- Lock approved line amount/description/payee against non-approver mutation (still allows Accountant payment tracking)
      IF v_old_status = 'approved' AND (
        NEW.amount_tzs IS DISTINCT FROM OLD.amount_tzs
        OR NEW.amount_usd IS DISTINCT FROM OLD.amount_usd
        OR NEW.gross_amount_tzs IS DISTINCT FROM OLD.gross_amount_tzs
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.expenses_for IS DISTINCT FROM OLD.expenses_for
        OR NEW.expenses_code IS DISTINCT FROM OLD.expenses_code
        OR NEW.truck_no IS DISTINCT FROM OLD.truck_no
        OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
        OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
      ) THEN
        RAISE EXCEPTION 'Approved Daily Budget amounts and payees cannot be modified by non-approvers.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Add phone_verified column + approval state-machine trigger on driver_money_requests (CRIT-4 & HIGH-4)
ALTER TABLE public.driver_money_requests
  ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.enforce_driver_money_request_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_service boolean := (auth.role() = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role'));
  v_is_approver boolean;
  v_is_finance boolean;
BEGIN
  IF v_is_service OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  v_is_approver := public.can_approve_daily_budget(NEW.organisation_id) OR public.can_manage(NEW.organisation_id);
  v_is_finance := public.can_write_finance(NEW.organisation_id) OR public.can_manage(NEW.organisation_id);

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_approver THEN
      NEW.status := 'pending';
      NEW.reviewed_by := NULL;
      NEW.reviewer_name := NULL;
      NEW.reviewed_at := NULL;
      NEW.disbursed_by := NULL;
      NEW.disburser_name := NULL;
      NEW.disbursed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status IN ('approved', 'rejected') AND NOT v_is_approver THEN
        RAISE EXCEPTION 'Only Management can approve or reject driver money requests.';
      END IF;
      IF NEW.status = 'disbursed' THEN
        IF OLD.status <> 'approved' OR OLD.reviewed_by IS NULL THEN
          RAISE EXCEPTION 'Driver money request must be approved by Management before disbursement.';
        END IF;
        IF NOT v_is_finance THEN
          RAISE EXCEPTION 'Only Finance or Management can disburse approved driver money requests.';
        END IF;
      END IF;
    END IF;

    -- Lock financial & payout fields once approved or disbursed
    IF OLD.status IN ('approved', 'disbursed') AND NOT v_is_approver THEN
      IF NEW.amount IS DISTINCT FROM OLD.amount
         OR NEW.currency IS DISTINCT FROM OLD.currency
         OR NEW.payment_phone IS DISTINCT FROM OLD.payment_phone
         OR NEW.driver_phone IS DISTINCT FROM OLD.driver_phone
         OR NEW.driver_name IS DISTINCT FROM OLD.driver_name
         OR NEW.machine_id IS DISTINCT FROM OLD.machine_id
         OR NEW.reason IS DISTINCT FROM OLD.reason THEN
        RAISE EXCEPTION 'Approved or disbursed driver money request details cannot be altered.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_driver_money_request_guard ON public.driver_money_requests;
CREATE TRIGGER trg_enforce_driver_money_request_guard
  BEFORE INSERT OR UPDATE ON public.driver_money_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_driver_money_request_guard();

-- Update submit_driver_money_request_public to verify payout phone against registered drivers.phone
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
  v_driver_reg_phone text;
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
  v_pay_tail text;
  v_reg_tail text;
  v_phone_verified boolean := false;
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
  PERFORM public.enforce_rate_limit('driver_money_req:' || _machine_id::text, 5, 30);

  v_clean_name := left(btrim(COALESCE(_driver_name, '')), 120);
  v_clean_phone := left(btrim(COALESCE(_driver_phone, '')), 40);
  v_clean_reason := left(btrim(COALESCE(_reason, '')), 1000);
  v_clean_currency := upper(btrim(COALESCE(_currency, 'TZS')));
  v_clean_category := lower(btrim(COALESCE(_category, 'trip_float')));
  v_clean_priority := lower(btrim(COALESCE(_priority, 'standard')));
  v_clean_method := lower(btrim(COALESCE(_payment_method, 'mobile_money')));
  v_clean_pay_phone := COALESCE(NULLIF(left(btrim(COALESCE(_payment_phone, '')), 40), ''), v_clean_phone);
  v_clean_gps := NULLIF(left(btrim(COALESCE(_gps_location, '')), 180), '');

  IF v_clean_name = '' OR v_clean_phone = '' OR v_clean_reason = '' THEN
    RAISE EXCEPTION 'Driver name, phone number, and reason are required';
  END IF;

  IF v_clean_currency NOT IN ('TZS', 'USD') THEN v_clean_currency := 'TZS'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Requested amount must be greater than zero'; END IF;
  IF (v_clean_currency = 'TZS' AND _amount > 50000000)
     OR (v_clean_currency = 'USD' AND _amount > 25000) THEN
    RAISE EXCEPTION 'Requested amount exceeds the QR cash request limit';
  END IF;

  IF v_clean_category NOT IN ('trip_float', 'emergency_breakdown', 'fuel_cash', 'border_toll', 'tyre_repair', 'allowance', 'other') THEN
    v_clean_category := 'other';
  END IF;
  IF v_clean_priority NOT IN ('low', 'standard', 'urgent', 'emergency') THEN v_clean_priority := 'standard'; END IF;
  IF v_clean_method NOT IN ('mobile_money', 'cash', 'bank_transfer') THEN v_clean_method := 'mobile_money'; END IF;

  IF _trip_id IS NOT NULL THEN
    SELECT t.id INTO v_trip_id
    FROM public.trips t
    WHERE t.id = _trip_id AND t.organisation_id = v_org_id AND t.machine_id = _machine_id
    LIMIT 1;
  END IF;
  IF v_trip_id IS NULL THEN
    SELECT t.id INTO v_trip_id
    FROM public.trips t
    WHERE t.organisation_id = v_org_id AND t.machine_id = _machine_id AND t.status = 'in_progress'
    ORDER BY t.start_at DESC NULLS LAST, t.created_at DESC
    LIMIT 1;
  END IF;

  IF _driver_id IS NOT NULL THEN
    SELECT d.id, d.phone INTO v_driver_id, v_driver_reg_phone
    FROM public.drivers d
    WHERE d.id = _driver_id AND d.organisation_id = v_org_id AND d.status = 'active'
    LIMIT 1;
  END IF;

  IF v_driver_id IS NULL THEN
    v_phone_tail := right(regexp_replace(v_clean_phone, '[^0-9]', '', 'g'), 9);
    IF length(v_phone_tail) >= 8 THEN
      SELECT d.id, d.phone INTO v_driver_id, v_driver_reg_phone
      FROM public.drivers d
      WHERE d.organisation_id = v_org_id
        AND d.status = 'active'
        AND right(regexp_replace(COALESCE(d.phone, ''), '[^0-9]', '', 'g'), 9) = v_phone_tail
      LIMIT 1;
    END IF;
  END IF;

  -- Verify payout phone matches registered active driver phone (last 9 digits)
  v_pay_tail := right(regexp_replace(COALESCE(v_clean_pay_phone, ''), '[^0-9]', '', 'g'), 9);
  v_reg_tail := right(regexp_replace(COALESCE(v_driver_reg_phone, ''), '[^0-9]', '', 'g'), 9);
  IF v_driver_id IS NOT NULL AND length(v_reg_tail) >= 8 AND v_pay_tail = v_reg_tail THEN
    v_phone_verified := true;
  END IF;

  v_req_number := 'DMR-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));

  INSERT INTO public.driver_money_requests (
    organisation_id, machine_id, trip_id, driver_id, request_number,
    vehicle_name, vehicle_plate, driver_name, driver_phone,
    category, priority, amount, currency, payment_method, payment_phone,
    phone_verified, reason, gps_location, status
  ) VALUES (
    v_org_id, _machine_id, v_trip_id, v_driver_id, v_req_number,
    v_machine.name, v_machine.plate_number, v_clean_name, v_clean_phone,
    v_clean_category, v_clean_priority, _amount, v_clean_currency, v_clean_method, v_clean_pay_phone,
    v_phone_verified, v_clean_reason, v_clean_gps, 'pending'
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

-- -----------------------------------------------------------------------------
-- 4. CRIT-5: Invite Position/Department Lock + Manager-to-Owner Takeover Block
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  invite_token      TEXT;
  invite_row        public.org_invites%ROWTYPE;
  new_org_id        UUID;
  org_name          TEXT;
  full_name         TEXT;
  member_position   TEXT;
  assigned_role     app_role;
  _industry_profile public.industry_profile;
  _modules          TEXT[];
BEGIN
  full_name       := COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1));
  invite_token    := NULLIF(trim(NEW.raw_user_meta_data->>'invite_token'), '');
  member_position := NULLIF(trim(NEW.raw_user_meta_data->>'position'), '');

  _industry_profile := CASE COALESCE(NEW.raw_user_meta_data->>'industry_profile', '')
    WHEN 'fleet_logistics' THEN 'fleet_logistics'::public.industry_profile
    WHEN 'garage'          THEN 'garage'::public.industry_profile
    WHEN 'mixed'           THEN 'mixed'::public.industry_profile
    WHEN 'gps_tracking'    THEN 'gps_tracking'::public.industry_profile
    ELSE                        'manufacturing'::public.industry_profile
  END;

  IF invite_token IS NOT NULL THEN
    SELECT * INTO invite_row FROM public.org_invites
      WHERE token      = invite_token
        AND status     = 'pending'
        AND expires_at > now()
        AND lower(email) = lower(NEW.email)
      LIMIT 1;
  END IF;

  IF invite_row.id IS NULL THEN
    SELECT * INTO invite_row FROM public.org_invites
      WHERE status     = 'pending'
        AND expires_at > now()
        AND lower(email) = lower(NEW.email)
      ORDER BY created_at DESC
      LIMIT 1;
  END IF;

  IF invite_row.id IS NOT NULL THEN
    -- SECURITY: Strictly take position and department from server-side invite row (never client metadata)
    member_position := NULLIF(trim(invite_row.position), '');

    BEGIN
      assigned_role := COALESCE(invite_row.role, 'technician'::app_role);
    EXCEPTION WHEN OTHERS THEN
      assigned_role := 'technician'::app_role;
    END;

    INSERT INTO public.profiles (id, organisation_id, full_name, department, position, role)
      VALUES (
        NEW.id,
        invite_row.organisation_id,
        full_name,
        invite_row.department,
        member_position,
        assigned_role::text
      )
      ON CONFLICT (id) DO UPDATE SET
        organisation_id = EXCLUDED.organisation_id,
        full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
        department      = EXCLUDED.department,
        position        = EXCLUDED.position,
        role            = EXCLUDED.role;

    INSERT INTO public.user_roles (user_id, organisation_id, role)
      VALUES (NEW.id, invite_row.organisation_id, assigned_role)
      ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

    UPDATE public.org_invites
      SET status           = 'accepted',
          accepted_at      = now(),
          accepted_by      = NEW.id,
          accepted_by_name = full_name
      WHERE id = invite_row.id;

    BEGIN
      UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    RETURN NEW;
  END IF;

  -- Default self-signup path: always start on 'standard' plan with industry-safe base modules
  org_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'organisation_name'), ''),
    'My Company'
  );

  _modules := CASE _industry_profile
    WHEN 'fleet_logistics' THEN ARRAY['fleet', 'maintenance', 'inventory']
    WHEN 'garage'          THEN ARRAY['workshop', 'inventory']
    WHEN 'gps_tracking'    THEN ARRAY['gps_tracking']
    ELSE                        ARRAY['maintenance', 'inventory', 'work_orders']
  END;

  INSERT INTO public.organisations (name, industry_profile, plan, enabled_modules)
    VALUES (org_name, _industry_profile, 'standard', _modules)
    RETURNING id INTO new_org_id;

  INSERT INTO public.profiles (id, organisation_id, full_name, position, role)
    VALUES (NEW.id, new_org_id, full_name, member_position, 'owner')
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = EXCLUDED.organisation_id,
      full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
      position        = EXCLUDED.position,
      role            = 'owner';

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (NEW.id, new_org_id, 'owner'::app_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  RETURN NEW;
END;
$$;

-- Harden accept_org_invite: never preserve previous org's self-assigned position/department
CREATE OR REPLACE FUNCTION public.accept_org_invite(_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_email text;
  v_invite public.org_invites%ROWTYPE;
  v_org_name text;
  v_role app_role;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to accept an invite';
  END IF;

  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_invite FROM public.org_invites
  WHERE token = _token
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF v_invite.id IS NULL THEN
    RAISE EXCEPTION 'This invite link is invalid or has expired';
  END IF;

  IF lower(v_invite.email) <> v_user_email THEN
    RAISE EXCEPTION 'This invite is for %, but you are signed in as %', v_invite.email, v_user_email;
  END IF;

  SELECT name INTO v_org_name FROM public.organisations WHERE id = v_invite.organisation_id;
  v_role := v_invite.role;

  INSERT INTO public.profiles (id, organisation_id, department, position, full_name, role)
  VALUES (
    v_user_id,
    v_invite.organisation_id,
    v_invite.department,
    v_invite.position,
    split_part(v_user_email, '@', 1),
    v_role::text
  )
  ON CONFLICT (id) DO UPDATE SET
    organisation_id = v_invite.organisation_id,
    department      = v_invite.department,
    position        = v_invite.position,
    role            = v_role::text;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
  VALUES (v_user_id, v_invite.organisation_id, v_role)
  ON CONFLICT (user_id, organisation_id)
  DO UPDATE SET role = EXCLUDED.role;

  UPDATE public.org_invites
  SET status = 'accepted',
      accepted_at = now(),
      accepted_by = v_user_id,
      accepted_by_name = (SELECT full_name FROM public.profiles WHERE id = v_user_id)
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'success', true,
    'organisation_id', v_invite.organisation_id,
    'organisation_name', COALESCE(v_org_name, 'the organisation'),
    'role', v_role::text,
    'department', v_invite.department,
    'position', v_invite.position
  );
END;
$$;

-- Harden set_user_role & user_roles RLS against manager-to-owner takeover
CREATE OR REPLACE FUNCTION public.set_user_role(
  _user_id      UUID,
  _org_id       UUID,
  _role         public.app_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_is_owner boolean;
  v_target_is_owner boolean;
BEGIN
  IF NOT (public.can_manage(_org_id) OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'permission denied: only owners and managers can change roles';
  END IF;

  -- Verify target user actually belongs to _org_id
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = _user_id AND p.organisation_id = _org_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _user_id AND ur.organisation_id = _org_id
  ) THEN
    RAISE EXCEPTION 'permission denied: target user does not belong to this organisation';
  END IF;

  -- Never allow non-platform-admins to alter a platform admin
  IF NOT public.is_platform_admin() AND EXISTS (
    SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = _user_id
  ) THEN
    RAISE EXCEPTION 'permission denied: cannot modify a platform administrator';
  END IF;

  v_caller_is_owner := public.is_platform_admin() OR public.has_role(auth.uid(), _org_id, 'owner'::public.app_role);
  v_target_is_owner := public.has_role(_user_id, _org_id, 'owner'::public.app_role);

  IF (_role = 'owner'::public.app_role OR v_target_is_owner) AND NOT v_caller_is_owner THEN
    RAISE EXCEPTION 'permission denied: only an organisation owner can assign or modify the owner role';
  END IF;

  IF _role <> 'owner'::public.app_role AND v_target_is_owner THEN
    IF (
      SELECT COUNT(*) FROM public.user_roles
      WHERE organisation_id = _org_id
        AND role = 'owner'::public.app_role
        AND user_id <> _user_id
    ) = 0 THEN
      RAISE EXCEPTION 'cannot demote the only owner of this organisation';
    END IF;
  END IF;

  DELETE FROM public.user_roles
  WHERE user_id = _user_id
    AND organisation_id = _org_id;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
  VALUES (_user_id, _org_id, _role);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_user_role(UUID, UUID, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_role(UUID, UUID, public.app_role) TO authenticated;

DROP POLICY IF EXISTS "Owners/managers manage roles" ON public.user_roles;
CREATE POLICY "Owners/managers manage roles"
  ON public.user_roles FOR ALL TO authenticated
  USING (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND public.can_manage(organisation_id)
      AND (role <> 'owner'::public.app_role OR public.has_role(auth.uid(), organisation_id, 'owner'::public.app_role))
      AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = user_roles.user_id)
    )
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND public.can_manage(organisation_id)
      AND (role <> 'owner'::public.app_role OR public.has_role(auth.uid(), organisation_id, 'owner'::public.app_role))
      AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = user_roles.user_id)
    )
  );

-- -----------------------------------------------------------------------------
-- 5. HIGH-1: Lock Down increment_vehicle_gps_odometer RPC to service_role only
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.increment_vehicle_gps_odometer(uuid, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_vehicle_gps_odometer(uuid, numeric, numeric) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. HIGH-2: Key-Scoped org_shared_store Guard & HR-Scoped hr_records RLS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_org_shared_store_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
  v_org uuid;
BEGIN
  IF auth.role() = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') OR public.is_platform_admin() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.can_manage(OLD.organisation_id) THEN
      RAISE EXCEPTION 'Forbidden: Only organisation managers or owners may delete shared store records.';
    END IF;
    RETURN OLD;
  END IF;

  v_key := lower(COALESCE(NEW.store_key, ''));
  v_org := NEW.organisation_id;

  IF v_key = 'finance_module_reset_epoch' THEN
    IF NOT public.can_manage(v_org) THEN
      RAISE EXCEPTION 'Forbidden: Only organisation owners or managers may update reset markers.';
    END IF;
  ELSIF v_key IN ('bank_settings', 'receipt_payment_settings') THEN
    IF NOT (public.can_manage(v_org) OR public.can_write_finance(v_org)) THEN
      RAISE EXCEPTION 'Forbidden: Only Management or Finance may modify company bank or payment settings.';
    END IF;
  ELSIF v_key IN ('company_budgets', 'staff_workers_cache', 'staff_overtime_cache')
        OR v_key LIKE 'daily_budget:%'
        OR v_key LIKE 'payroll_deductions:%' THEN
    IF NOT public.can_write_finance(v_org) THEN
      RAISE EXCEPTION 'Forbidden: Only Finance or Management may modify finance shared store records.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_org_shared_store_guard ON public.org_shared_store;
CREATE TRIGGER trg_enforce_org_shared_store_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.org_shared_store
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_org_shared_store_guard();

DROP POLICY IF EXISTS "org_shared_store org delete" ON public.org_shared_store;
CREATE POLICY "org_shared_store org delete"
  ON public.org_shared_store FOR DELETE TO authenticated
  USING (
    (organisation_id = public.current_org_id() AND public.can_manage(organisation_id))
    OR public.is_platform_admin()
  );

-- Scope hr_records strictly to HR, Management, and Finance (read-only for Finance payroll sync)
DROP POLICY IF EXISTS "hr_records org select" ON public.hr_records;
CREATE POLICY "hr_records org select"
  ON public.hr_records FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND (public.can_access_hr(organisation_id) OR public.can_write_finance(organisation_id))
    )
  );

DROP POLICY IF EXISTS "hr_records org insert" ON public.hr_records;
CREATE POLICY "hr_records org insert"
  ON public.hr_records FOR INSERT TO authenticated
  WITH CHECK (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_access_hr(organisation_id))
  );

DROP POLICY IF EXISTS "hr_records org update" ON public.hr_records;
CREATE POLICY "hr_records org update"
  ON public.hr_records FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_access_hr(organisation_id))
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_access_hr(organisation_id))
  );

DROP POLICY IF EXISTS "hr_records org delete" ON public.hr_records;
CREATE POLICY "hr_records org delete"
  ON public.hr_records FOR DELETE TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_access_hr(organisation_id))
  );

-- -----------------------------------------------------------------------------
-- 7. HIGH-3: Tighten customer_order_requests RLS
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "cor_insert" ON public.customer_order_requests;
CREATE POLICY "cor_insert"
  ON public.customer_order_requests FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (public.can_write(organisation_id) OR public.can_manage(organisation_id))
  );

DROP POLICY IF EXISTS "cor_update" ON public.customer_order_requests;
CREATE POLICY "cor_update"
  ON public.customer_order_requests FOR UPDATE TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND (public.can_write(organisation_id) OR public.can_manage(organisation_id))
  )
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND (public.can_write(organisation_id) OR public.can_manage(organisation_id))
  );

DROP POLICY IF EXISTS "cor_delete" ON public.customer_order_requests;
CREATE POLICY "cor_delete"
  ON public.customer_order_requests FOR DELETE TO authenticated
  USING (
    organisation_id = public.current_org_id()
    AND public.can_manage(organisation_id)
  );

-- -----------------------------------------------------------------------------
-- 8. HIGH-4: Drop Direct Anon INSERT on trip_expenses & Enforce Active Trip + QR Enabled
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "anon can insert trip expenses" ON public.trip_expenses;
REVOKE INSERT ON public.trip_expenses FROM anon;

CREATE OR REPLACE FUNCTION public.add_trip_expense_public(
  _trip_id uuid,
  _expense_type text,
  _title text,
  _amount numeric,
  _reference_number text DEFAULT NULL::text,
  _receipt_url text DEFAULT NULL::text,
  _notes text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_qr_enabled boolean;
  v_id uuid;
BEGIN
  IF _amount IS NULL OR _amount <= 0 OR _amount > 1000000000 THEN
    RAISE EXCEPTION 'Invalid expense amount';
  END IF;

  PERFORM public.enforce_rate_limit('trip_expense_public:' || _trip_id::text, 25, 60);

  SELECT * INTO v_trip FROM public.trips WHERE id = _trip_id;
  IF v_trip.id IS NULL THEN
    RAISE EXCEPTION 'Trip not found';
  END IF;

  IF v_trip.status NOT IN ('in_progress', 'active') THEN
    RAISE EXCEPTION 'Expenses can only be submitted via QR for an active in-progress trip';
  END IF;

  SELECT m.qr_enabled INTO v_qr_enabled FROM public.machines m WHERE m.id = v_trip.machine_id;
  IF COALESCE(v_qr_enabled, false) = false THEN
    RAISE EXCEPTION 'Vehicle QR code is disabled';
  END IF;

  INSERT INTO public.trip_expenses (
    organisation_id,
    trip_id,
    machine_id,
    driver_id,
    expense_type,
    title,
    amount,
    reference_number,
    receipt_url,
    notes
  ) VALUES (
    v_trip.organisation_id,
    v_trip.id,
    v_trip.machine_id,
    v_trip.driver_id,
    _expense_type,
    COALESCE(_title, initcap(_expense_type)),
    _amount,
    _reference_number,
    _receipt_url,
    _notes
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. HIGH-5: Tighten Storage Policies & Lock organisations.plan / enabled_modules
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Org upload machine-docs" ON storage.objects;
CREATE POLICY "Org upload machine-docs"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'machine-docs'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_write(public.current_org_id())
  );

DROP POLICY IF EXISTS "Org update machine-docs" ON storage.objects;
CREATE POLICY "Org update machine-docs"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'machine-docs'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_write(public.current_org_id())
  )
  WITH CHECK (
    bucket_id = 'machine-docs'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_write(public.current_org_id())
  );

DROP POLICY IF EXISTS "Org delete machine-docs" ON storage.objects;
CREATE POLICY "Org delete machine-docs"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'machine-docs'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_manage(public.current_org_id())
  );

DROP POLICY IF EXISTS "Org upload org-logos" ON storage.objects;
CREATE POLICY "Org upload org-logos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'org-logos'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_manage(public.current_org_id())
  );

DROP POLICY IF EXISTS "Org update org-logos" ON storage.objects;
CREATE POLICY "Org update org-logos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'org-logos'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_manage(public.current_org_id())
  )
  WITH CHECK (
    bucket_id = 'org-logos'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_manage(public.current_org_id())
  );

DROP POLICY IF EXISTS "Org delete org-logos" ON storage.objects;
CREATE POLICY "Org delete org-logos"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'org-logos'::text
    AND (storage.foldername(name))[1] = (public.current_org_id())::text
    AND public.can_manage(public.current_org_id())
  );

-- Lock organisations.plan and organisations.enabled_modules against client-side self-upgrade
CREATE OR REPLACE FUNCTION public.protect_organisation_subscription_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.plan IS DISTINCT FROM OLD.plan
     OR NEW.enabled_modules IS DISTINCT FROM OLD.enabled_modules THEN
    RAISE EXCEPTION 'Forbidden: Organisation plan and enabled modules can only be modified by platform administration';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_organisation_subscription_columns ON public.organisations;
CREATE TRIGGER trg_protect_organisation_subscription_columns
  BEFORE UPDATE ON public.organisations
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_organisation_subscription_columns();

-- -----------------------------------------------------------------------------
-- 10. HIGH-6: Scope Payroll & Finance SELECT + accountant_receipts Write RLS
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "finance_invoices_org_select" ON public.finance_invoices;
CREATE POLICY "finance_invoices_org_select"
  ON public.finance_invoices FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "finance_invoice_items_org_select" ON public.finance_invoice_items;
CREATE POLICY "finance_invoice_items_org_select"
  ON public.finance_invoice_items FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.finance_invoices fi
      WHERE fi.id = invoice_id
        AND fi.organisation_id = public.current_org_id()
        AND public.can_write_finance(fi.organisation_id)
    )
  );

DROP POLICY IF EXISTS "finance_supplier_bills_org_select" ON public.finance_supplier_bills;
CREATE POLICY "finance_supplier_bills_org_select"
  ON public.finance_supplier_bills FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "finance_budgets_org_select" ON public.finance_budgets;
CREATE POLICY "finance_budgets_org_select"
  ON public.finance_budgets FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "daily_budget_entries_org_select" ON public.finance_daily_budget_entries;
CREATE POLICY "daily_budget_entries_org_select"
  ON public.finance_daily_budget_entries FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "staff_workers_org_select" ON public.staff_workers;
CREATE POLICY "staff_workers_org_select"
  ON public.staff_workers FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND (public.can_write_finance(organisation_id) OR public.can_access_hr(organisation_id))
    )
  );

DROP POLICY IF EXISTS "staff_overtime_org_select" ON public.staff_overtime_logs;
CREATE POLICY "staff_overtime_org_select"
  ON public.staff_overtime_logs FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND (public.can_write_finance(organisation_id) OR public.can_access_hr(organisation_id))
    )
  );

DROP POLICY IF EXISTS "staff_payroll_org_select" ON public.staff_payroll_records;
CREATE POLICY "staff_payroll_org_select"
  ON public.staff_payroll_records FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (
      organisation_id = public.current_org_id()
      AND (public.can_write_finance(organisation_id) OR public.can_access_hr(organisation_id))
    )
  );

DROP POLICY IF EXISTS "org members can view accountant receipts" ON public.accountant_receipts;
CREATE POLICY "org members can view accountant receipts"
  ON public.accountant_receipts FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "org writers can insert accountant receipts" ON public.accountant_receipts;
CREATE POLICY "org writers can insert accountant receipts"
  ON public.accountant_receipts FOR INSERT TO authenticated
  WITH CHECK (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );

DROP POLICY IF EXISTS "org writers can update accountant receipts" ON public.accountant_receipts;
CREATE POLICY "org writers can update accountant receipts"
  ON public.accountant_receipts FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write_finance(organisation_id))
  );
