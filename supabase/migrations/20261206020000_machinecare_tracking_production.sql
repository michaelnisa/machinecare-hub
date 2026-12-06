-- ============================================================================
-- MachineCare Tracking — Production Telematics, Traccar 2-Way Commands,
-- Satellite Fallback Telemetry, Secure Public Share Links & Installation Sign-offs
-- ============================================================================

-- 1. Satellite, Dual-Mode & Sensor Columns on GPS Devices & Position Tables
ALTER TABLE public.gps_devices
  ADD COLUMN IF NOT EXISTS connectivity_mode TEXT NOT NULL DEFAULT 'cellular'
    CHECK (connectivity_mode IN ('cellular', 'satellite', 'dual')),
  ADD COLUMN IF NOT EXISTS satellite_provider TEXT,
  ADD COLUMN IF NOT EXISTS satellite_modem_id TEXT,
  ADD COLUMN IF NOT EXISTS engine_cut_relay_installed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fuel_sensor_installed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS temp_sensor_installed BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.latest_vehicle_positions
  ADD COLUMN IF NOT EXISTS connection_mode TEXT NOT NULL DEFAULT 'cellular'
    CHECK (connection_mode IN ('cellular', 'satellite', 'dual')),
  ADD COLUMN IF NOT EXISTS satellite_provider TEXT,
  ADD COLUMN IF NOT EXISTS fuel_level_litres NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS temperature_c NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS driver_rfid TEXT;

ALTER TABLE public.vehicle_positions
  ADD COLUMN IF NOT EXISTS connection_mode TEXT NOT NULL DEFAULT 'cellular'
    CHECK (connection_mode IN ('cellular', 'satellite', 'dual')),
  ADD COLUMN IF NOT EXISTS satellite_provider TEXT,
  ADD COLUMN IF NOT EXISTS fuel_level_litres NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS temperature_c NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS driver_rfid TEXT;

-- Also add satellite & calibration columns to gps_installations
ALTER TABLE public.gps_installations
  ADD COLUMN IF NOT EXISTS satellite_module_installed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS satellite_provider TEXT,
  ADD COLUMN IF NOT EXISTS fuel_sensor_calibrated BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS odometer_at_install NUMERIC DEFAULT 0;

-- 2. Expand gps_events.event_type constraint to support geofence speed, fuel theft, commands & satellite failover
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.gps_events'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%event_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.gps_events DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.gps_events
    ADD CONSTRAINT gps_events_event_type_check CHECK (
      event_type IN (
        'ignition_on', 'ignition_off', 'overspeed', 'geofence_overspeed',
        'device_offline', 'device_online', 'power_cut', 'low_battery',
        'geofence_enter', 'geofence_exit', 'harsh_braking', 'harsh_acceleration',
        'sos_panic', 'tamper', 'fuel_theft_drop', 'engine_immobilized',
        'engine_restored', 'satellite_failover'
      )
    );
END $$;

-- 3. 2-Way Hardware Command Queue (Traccar / Satellite / SMS)
CREATE TABLE IF NOT EXISTS public.gps_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.gps_devices(id) ON DELETE SET NULL,
  traccar_device_id INTEGER,
  command_type TEXT NOT NULL CHECK (
    command_type IN ('engineStop', 'engineResume', 'positionSingle', 'rebootDevice', 'custom')
  ),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  channel TEXT NOT NULL DEFAULT 'traccar' CHECK (channel IN ('traccar', 'satellite', 'sms')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sent', 'acknowledged', 'deferred_speed_guard', 'failed', 'cancelled')
  ),
  speed_at_request_kmh NUMERIC(6, 2),
  safety_override BOOLEAN NOT NULL DEFAULT false,
  traccar_command_id TEXT,
  response_message TEXT,
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  sent_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_commands_org_time ON public.gps_commands(organisation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gps_commands_status ON public.gps_commands(status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_gps_commands_vehicle ON public.gps_commands(vehicle_id, created_at DESC);

-- 4. Secure Expiring Public Live Tracking Share Links
CREATE TABLE IF NOT EXISTS public.gps_share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  label TEXT,
  recipient_name TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_share_links_token ON public.gps_share_links(token);
CREATE INDEX IF NOT EXISTS idx_gps_share_links_org_veh ON public.gps_share_links(organisation_id, vehicle_id, created_at DESC);

-- 5. Enable RLS & Grants
ALTER TABLE public.gps_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gps_share_links ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.gps_commands TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gps_share_links TO authenticated;
GRANT ALL ON public.gps_commands TO service_role;
GRANT ALL ON public.gps_share_links TO service_role;

-- 6. RLS Policies for gps_commands
DROP POLICY IF EXISTS "org members can view gps commands" ON public.gps_commands;
CREATE POLICY "org members can view gps commands"
  ON public.gps_commands FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org writers can insert gps commands" ON public.gps_commands;
CREATE POLICY "org writers can insert gps commands"
  ON public.gps_commands FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

DROP POLICY IF EXISTS "org writers can update gps commands" ON public.gps_commands;
CREATE POLICY "org writers can update gps commands"
  ON public.gps_commands FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

-- 7. RLS Policies for gps_share_links
DROP POLICY IF EXISTS "org members can view gps share links" ON public.gps_share_links;
CREATE POLICY "org members can view gps share links"
  ON public.gps_share_links FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org writers can insert gps share links" ON public.gps_share_links;
CREATE POLICY "org writers can insert gps share links"
  ON public.gps_share_links FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

DROP POLICY IF EXISTS "org writers can update gps share links" ON public.gps_share_links;
CREATE POLICY "org writers can update gps share links"
  ON public.gps_share_links FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

DROP POLICY IF EXISTS "org writers can delete gps share links" ON public.gps_share_links;
CREATE POLICY "org writers can delete gps share links"
  ON public.gps_share_links FOR DELETE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

-- 8. Fix Missing RLS Policies on gps_installations (RLS was enabled previously with 0 policies)
DROP POLICY IF EXISTS "org members can view gps installations" ON public.gps_installations;
CREATE POLICY "org members can view gps installations"
  ON public.gps_installations FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org writers can insert gps installations" ON public.gps_installations;
CREATE POLICY "org writers can insert gps installations"
  ON public.gps_installations FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

DROP POLICY IF EXISTS "org writers can update gps installations" ON public.gps_installations;
CREATE POLICY "org writers can update gps installations"
  ON public.gps_installations FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

DROP POLICY IF EXISTS "org managers can delete gps installations" ON public.gps_installations;
CREATE POLICY "org managers can delete gps installations"
  ON public.gps_installations FOR DELETE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_manage(organisation_id));

-- Ensure authenticated org writers can also insert gps_alerts (e.g. command audit / panic)
DROP POLICY IF EXISTS "org writers can insert gps alerts" ON public.gps_alerts;
CREATE POLICY "org writers can insert gps alerts"
  ON public.gps_alerts FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_write(organisation_id));

-- 9. Enable Realtime for gps_commands and gps_events
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_commands'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gps_commands;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_events'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gps_events;
  END IF;
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;
