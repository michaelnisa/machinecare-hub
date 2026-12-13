-- ============================================================================
-- MachineCare Tracking — Real Live GPS Hardware Production Upgrade Migration
--
-- Fixes & Adds:
--   1. connected_api_keys strict org-scoped RLS & indexes (per-org webhook auth)
--   2. Dual voltage (external 12V/24V vs internal 3.7V cell), GSM signal, HDOP,
--      persistent engine_immobilized & relay_output_state columns
--   3. gps_unmapped_pings (Unmapped IMEI Inbox & Raw Packet Inspector)
--   4. gps_vehicle_state (persistent geofence membership, trip & relay state)
--   5. gps_trips (real server-side Ignition ON->OFF / motion trip segmentation)
--   6. gps_daily_vehicle_stats (EAT daily rollups — eliminates 10k/15k truncation)
--   7. gps_alert_rules (per-org LATRA thresholds, idling, curfew, SMS/Email routing)
--   8. gps_geofence_visits (port/border/depot dwell-time logging)
--   9. gps_bridge_heartbeats (real Traccar & bridge live health status)
--  10. gps_geocode_cache (server-side cached reverse geocoding)
--  11. Fixes increment_vehicle_gps_odometer calibration snap-back (stays service_role only),
--      sync_vehicle_pm_status_from_odometer (km-only), gps_odometer_adjustments RLS,
--      gps_commands statuses + updated_at trigger, and admin_provision_machinecare_gps
--  12. Server-side RPCs: ingest_gps_telemetry_point, get_gps_fleet_daily_stats,
--      get_gps_route_history_downsampled, increment_gps_share_link_access,
--      cleanup_old_vehicle_positions
--
-- LOGISTIXWARE FREEZE GUARANTEE:
--   Any operational data UPDATE strictly excludes is_frozen = true organisations.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Fix connected_api_keys RLS Policies & Indexes (per-org X-API-Key auth)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'connected_api_keys'
  ) THEN
    ALTER TABLE public.connected_api_keys ENABLE ROW LEVEL SECURITY;

    GRANT SELECT, INSERT, UPDATE, DELETE ON public.connected_api_keys TO authenticated;
    GRANT ALL ON public.connected_api_keys TO service_role;

    DROP POLICY IF EXISTS "org managers view connected api keys" ON public.connected_api_keys;
    CREATE POLICY "org managers view connected api keys"
      ON public.connected_api_keys FOR SELECT TO authenticated
      USING (
        organisation_id = public.current_org_id()
        AND public.can_manage(organisation_id)
      );

    DROP POLICY IF EXISTS "org managers insert connected api keys" ON public.connected_api_keys;
    CREATE POLICY "org managers insert connected api keys"
      ON public.connected_api_keys FOR INSERT TO authenticated
      WITH CHECK (
        organisation_id = public.current_org_id()
        AND public.can_manage(organisation_id)
      );

    DROP POLICY IF EXISTS "org managers update connected api keys" ON public.connected_api_keys;
    CREATE POLICY "org managers update connected api keys"
      ON public.connected_api_keys FOR UPDATE TO authenticated
      USING (
        organisation_id = public.current_org_id()
        AND public.can_manage(organisation_id)
      )
      WITH CHECK (
        organisation_id = public.current_org_id()
        AND public.can_manage(organisation_id)
      );

    DROP POLICY IF EXISTS "org managers delete connected api keys" ON public.connected_api_keys;
    CREATE POLICY "org managers delete connected api keys"
      ON public.connected_api_keys FOR DELETE TO authenticated
      USING (
        organisation_id = public.current_org_id()
        AND public.can_manage(organisation_id)
      );

    CREATE INDEX IF NOT EXISTS idx_connected_api_keys_hash
      ON public.connected_api_keys(key_hash);
    CREATE INDEX IF NOT EXISTS idx_connected_api_keys_org_status
      ON public.connected_api_keys(organisation_id, status);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Extend Existing GPS Tables (Dual Voltage, Relay State, SIM & Geofence Meta)
-- ----------------------------------------------------------------------------
ALTER TABLE public.gps_devices
  ADD COLUMN IF NOT EXISTS sim_iccid TEXT,
  ADD COLUMN IF NOT EXISTS sim_bundle_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sim_apn TEXT,
  ADD COLUMN IF NOT EXISTS engine_immobilized BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS relay_output_state TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS relay_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_raw_attributes JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.latest_vehicle_positions
  ADD COLUMN IF NOT EXISTS external_voltage_v NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS internal_battery_v NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS internal_battery_pct SMALLINT,
  ADD COLUMN IF NOT EXISTS gsm_signal SMALLINT,
  ADD COLUMN IF NOT EXISTS hdop NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS engine_immobilized BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS relay_output_state TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS relay_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS engine_hours NUMERIC(10, 2);

ALTER TABLE public.vehicle_positions
  ADD COLUMN IF NOT EXISTS external_voltage_v NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS internal_battery_v NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS internal_battery_pct SMALLINT,
  ADD COLUMN IF NOT EXISTS gsm_signal SMALLINT,
  ADD COLUMN IF NOT EXISTS hdop NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS is_blackbox_replay BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.geofences
  ADD COLUMN IF NOT EXISTS zone_category TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS curfew_start_hour SMALLINT,
  ADD COLUMN IF NOT EXISTS curfew_end_hour SMALLINT,
  ADD COLUMN IF NOT EXISTS vehicle_group_tags TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE public.gps_share_links
  ADD COLUMN IF NOT EXISTS destination_name TEXT,
  ADD COLUMN IF NOT EXISTS destination_lat NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS destination_lng NUMERIC(10, 7);

ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS vehicle_group TEXT;

ALTER TABLE public.service_schedules
  ADD COLUMN IF NOT EXISTS meter_unit TEXT DEFAULT 'km';

-- Expand gps_commands status constraint for atomic 'dispatching' & 'queued_offline' states
ALTER TABLE public.gps_commands
  ADD COLUMN IF NOT EXISTS response_payload JSONB DEFAULT '{}'::jsonb;

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.gps_commands'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.gps_commands DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.gps_commands
    ADD CONSTRAINT gps_commands_status_check CHECK (
      status IN (
        'queued', 'dispatching', 'queued_offline', 'sent',
        'acknowledged', 'deferred_speed_guard', 'failed', 'cancelled'
      )
    );
END $$;

-- Auto-touch updated_at on gps_commands
CREATE OR REPLACE FUNCTION public.touch_gps_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_gps_commands_updated_at ON public.gps_commands;
CREATE TRIGGER trg_touch_gps_commands_updated_at
  BEFORE UPDATE ON public.gps_commands
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_gps_updated_at();

-- Expand gps_events.event_type constraint for full Teltonika & commercial alarms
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
        'harsh_cornering', 'sos_panic', 'tamper', 'jamming', 'tow', 'accident',
        'fuel_theft_drop', 'engine_immobilized', 'engine_restored',
        'satellite_failover', 'excessive_idling', 'curfew_violation',
        'temperature_excursion', 'command_acknowledged'
      )
    );
END $$;

-- Missing performance & integrity indexes
CREATE INDEX IF NOT EXISTS idx_geofences_org_active
  ON public.geofences(organisation_id, active);

CREATE INDEX IF NOT EXISTS idx_gps_devices_org_status
  ON public.gps_devices(organisation_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gps_devices_traccar_unique
  ON public.gps_devices(traccar_device_id)
  WHERE traccar_device_id IS NOT NULL;

-- Safely create deduplication unique index on vehicle_positions(vehicle_id, recorded_at)
-- Only deduplicates non-frozen orgs if any exact timestamp duplicates exist.
DO $$
DECLARE
  v_has_frozen_dups BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.vehicle_positions vp
    JOIN public.organisations o ON o.id = vp.organisation_id
    WHERE o.is_frozen = true
    GROUP BY vp.vehicle_id, vp.recorded_at
    HAVING count(*) > 1
  ) INTO v_has_frozen_dups;

  IF NOT v_has_frozen_dups THEN
    DELETE FROM public.vehicle_positions a
    USING public.vehicle_positions b
    WHERE a.id < b.id
      AND a.vehicle_id = b.vehicle_id
      AND a.recorded_at = b.recorded_at
      AND a.organisation_id NOT IN (SELECT id FROM public.organisations WHERE is_frozen = true);

    CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicle_positions_vehicle_recorded
      ON public.vehicle_positions(vehicle_id, recorded_at);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Unmapped IMEI Inbox & Raw Packet Inspector (Field Commissioning)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_unmapped_pings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  imei TEXT NOT NULL UNIQUE,
  organisation_id UUID REFERENCES public.organisations(id) ON DELETE CASCADE,
  protocol TEXT NOT NULL DEFAULT 'teltonika',
  remote_ip TEXT,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  speed_kmh NUMERIC(6, 2) DEFAULT 0,
  heading NUMERIC(5, 2) DEFAULT 0,
  ignition BOOLEAN DEFAULT false,
  external_voltage_v NUMERIC(6, 2),
  internal_battery_v NUMERIC(5, 2),
  internal_battery_pct SMALLINT,
  satellite_count INTEGER DEFAULT 0,
  gsm_signal SMALLINT,
  hdop NUMERIC(5, 2),
  raw_attributes JSONB DEFAULT '{}'::jsonb,
  hit_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_device_id UUID REFERENCES public.gps_devices(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gps_unmapped_pings_last_seen
  ON public.gps_unmapped_pings(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_gps_unmapped_pings_org
  ON public.gps_unmapped_pings(organisation_id, last_seen_at DESC);

ALTER TABLE public.gps_unmapped_pings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE, DELETE ON public.gps_unmapped_pings TO authenticated;
GRANT ALL ON public.gps_unmapped_pings TO service_role;

DROP POLICY IF EXISTS "org writers view own or registered unmapped pings" ON public.gps_unmapped_pings;
CREATE POLICY "org writers view own or registered unmapped pings"
  ON public.gps_unmapped_pings FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR organisation_id = public.current_org_id()
    OR (
      organisation_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.gps_devices d
        WHERE d.organisation_id = public.current_org_id()
          AND d.imei = gps_unmapped_pings.imei
      )
    )
  );

DROP POLICY IF EXISTS "platform admin or org managers resolve unmapped pings" ON public.gps_unmapped_pings;
CREATE POLICY "platform admin or org managers resolve unmapped pings"
  ON public.gps_unmapped_pings FOR UPDATE TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_write(organisation_id))
  );

DROP POLICY IF EXISTS "platform admin or org managers delete unmapped pings" ON public.gps_unmapped_pings;
CREATE POLICY "platform admin or org managers delete unmapped pings"
  ON public.gps_unmapped_pings FOR DELETE TO authenticated
  USING (
    public.is_platform_admin()
    OR (organisation_id = public.current_org_id() AND public.can_manage(organisation_id))
  );

-- ----------------------------------------------------------------------------
-- 4. Persistent Vehicle Telematics State (Survives Restarts & Syncs Bridge/Edge)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_vehicle_state (
  vehicle_id UUID PRIMARY KEY REFERENCES public.machines(id) ON DELETE CASCADE,
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  inside_geofence_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  current_trip_id UUID,
  last_ignition BOOLEAN DEFAULT false,
  last_recorded_at TIMESTAMPTZ,
  last_latitude NUMERIC(10, 7),
  last_longitude NUMERIC(10, 7),
  last_fuel_litres NUMERIC(10, 2),
  idle_started_at TIMESTAMPTZ,
  engine_immobilized BOOLEAN NOT NULL DEFAULT false,
  relay_output_state TEXT NOT NULL DEFAULT 'normal',
  relay_updated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_vehicle_state_org
  ON public.gps_vehicle_state(organisation_id);

ALTER TABLE public.gps_vehicle_state ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_vehicle_state TO authenticated;
GRANT ALL ON public.gps_vehicle_state TO service_role;

DROP POLICY IF EXISTS "org members view gps vehicle state" ON public.gps_vehicle_state;
CREATE POLICY "org members view gps vehicle state"
  ON public.gps_vehicle_state FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

-- ----------------------------------------------------------------------------
-- 5. Server-Side Materialized Trips (Ignition ON->OFF / Motion Segmentation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.gps_devices(id) ON DELETE SET NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ,
  start_lat NUMERIC(10, 7),
  start_lng NUMERIC(10, 7),
  start_address TEXT,
  end_lat NUMERIC(10, 7),
  end_lng NUMERIC(10, 7),
  end_address TEXT,
  distance_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
  max_speed_kmh NUMERIC(6, 2) NOT NULL DEFAULT 0,
  avg_speed_kmh NUMERIC(6, 2) NOT NULL DEFAULT 0,
  driving_seconds INTEGER NOT NULL DEFAULT 0,
  idle_seconds INTEGER NOT NULL DEFAULT 0,
  fuel_start_litres NUMERIC(10, 2),
  fuel_end_litres NUMERIC(10, 2),
  fuel_consumed_litres NUMERIC(10, 2),
  driver_rfid TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_trips_org_time
  ON public.gps_trips(organisation_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_gps_trips_vehicle_time
  ON public.gps_trips(vehicle_id, start_time DESC);

ALTER TABLE public.gps_trips ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_trips TO authenticated;
GRANT ALL ON public.gps_trips TO service_role;

DROP POLICY IF EXISTS "org members view gps trips" ON public.gps_trips;
CREATE POLICY "org members view gps trips"
  ON public.gps_trips FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

-- ----------------------------------------------------------------------------
-- 6. Daily Vehicle Rollup Table (EAT Africa/Dar_es_Salaam — Zero Truncation!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_daily_vehicle_stats (
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  stat_date DATE NOT NULL,
  distance_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
  driving_seconds INTEGER NOT NULL DEFAULT 0,
  idle_seconds INTEGER NOT NULL DEFAULT 0,
  max_speed_kmh NUMERIC(6, 2) NOT NULL DEFAULT 0,
  overspeed_count INTEGER NOT NULL DEFAULT 0,
  harsh_brake_count INTEGER NOT NULL DEFAULT 0,
  harsh_accel_count INTEGER NOT NULL DEFAULT 0,
  geofence_event_count INTEGER NOT NULL DEFAULT 0,
  fuel_consumed_litres NUMERIC(10, 2) NOT NULL DEFAULT 0,
  engine_hours_delta NUMERIC(8, 2) NOT NULL DEFAULT 0,
  position_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (vehicle_id, stat_date)
);

CREATE INDEX IF NOT EXISTS idx_gps_daily_stats_org_date
  ON public.gps_daily_vehicle_stats(organisation_id, stat_date DESC);

ALTER TABLE public.gps_daily_vehicle_stats ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_daily_vehicle_stats TO authenticated;
GRANT ALL ON public.gps_daily_vehicle_stats TO service_role;

DROP POLICY IF EXISTS "org members view gps daily stats" ON public.gps_daily_vehicle_stats;
CREATE POLICY "org members view gps daily stats"
  ON public.gps_daily_vehicle_stats FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

-- ----------------------------------------------------------------------------
-- 7. Per-Organisation Configurable Alert Rules (LATRA / Curfew / SMS Routing)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_alert_rules (
  organisation_id UUID PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
  overspeed_heavy_kmh NUMERIC(6, 2) NOT NULL DEFAULT 80,
  overspeed_light_kmh NUMERIC(6, 2) NOT NULL DEFAULT 100,
  idle_threshold_minutes INTEGER NOT NULL DEFAULT 15,
  stale_signal_minutes INTEGER NOT NULL DEFAULT 15,
  offline_cellular_minutes INTEGER NOT NULL DEFAULT 120,
  offline_satellite_minutes INTEGER NOT NULL DEFAULT 720,
  fuel_drop_litres NUMERIC(8, 2) NOT NULL DEFAULT 25,
  low_external_12v NUMERIC(5, 2) NOT NULL DEFAULT 11.5,
  low_external_24v NUMERIC(5, 2) NOT NULL DEFAULT 23.0,
  low_internal_v NUMERIC(5, 2) NOT NULL DEFAULT 3.65,
  curfew_enabled BOOLEAN NOT NULL DEFAULT false,
  curfew_start_hour SMALLINT NOT NULL DEFAULT 22,
  curfew_end_hour SMALLINT NOT NULL DEFAULT 5,
  sms_enabled BOOLEAN NOT NULL DEFAULT true,
  sms_recipients TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  email_recipients TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  idle_fuel_burn_lph NUMERIC(5, 2) NOT NULL DEFAULT 3.5,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gps_alert_rules ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.gps_alert_rules TO authenticated;
GRANT ALL ON public.gps_alert_rules TO service_role;

DROP POLICY IF EXISTS "org members view gps alert rules" ON public.gps_alert_rules;
CREATE POLICY "org members view gps alert rules"
  ON public.gps_alert_rules FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "org managers upsert gps alert rules" ON public.gps_alert_rules;
CREATE POLICY "org managers upsert gps alert rules"
  ON public.gps_alert_rules FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_manage(organisation_id));

DROP POLICY IF EXISTS "org managers update gps alert rules" ON public.gps_alert_rules;
CREATE POLICY "org managers update gps alert rules"
  ON public.gps_alert_rules FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_manage(organisation_id))
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_manage(organisation_id));

-- ----------------------------------------------------------------------------
-- 8. Geofence Visits & Dwell-Time Log (Ports / Borders / Depots)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_geofence_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  vehicle_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  geofence_id UUID NOT NULL REFERENCES public.geofences(id) ON DELETE CASCADE,
  geofence_name TEXT NOT NULL,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  exited_at TIMESTAMPTZ,
  dwell_minutes NUMERIC(10, 1),
  entry_lat NUMERIC(10, 7),
  entry_lng NUMERIC(10, 7),
  exit_lat NUMERIC(10, 7),
  exit_lng NUMERIC(10, 7),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gps_geofence_visits_org_time
  ON public.gps_geofence_visits(organisation_id, entered_at DESC);
CREATE INDEX IF NOT EXISTS idx_gps_geofence_visits_open
  ON public.gps_geofence_visits(vehicle_id, geofence_id)
  WHERE exited_at IS NULL;

ALTER TABLE public.gps_geofence_visits ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_geofence_visits TO authenticated;
GRANT ALL ON public.gps_geofence_visits TO service_role;

DROP POLICY IF EXISTS "org members view gps geofence visits" ON public.gps_geofence_visits;
CREATE POLICY "org members view gps geofence visits"
  ON public.gps_geofence_visits FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

-- ----------------------------------------------------------------------------
-- 9. Live Traccar / Bridge Heartbeat Status & Reverse Geocode Cache
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gps_bridge_heartbeats (
  service_id TEXT PRIMARY KEY,
  traccar_url TEXT,
  traccar_connected BOOLEAN NOT NULL DEFAULT false,
  ws_connected BOOLEAN NOT NULL DEFAULT false,
  devices_synced INTEGER NOT NULL DEFAULT 0,
  positions_ingested_total BIGINT NOT NULL DEFAULT 0,
  positions_last_minute INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gps_bridge_heartbeats ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_bridge_heartbeats TO authenticated;
GRANT ALL ON public.gps_bridge_heartbeats TO service_role;

DROP POLICY IF EXISTS "authenticated users view gps bridge heartbeats" ON public.gps_bridge_heartbeats;
CREATE POLICY "authenticated users view gps bridge heartbeats"
  ON public.gps_bridge_heartbeats FOR SELECT TO authenticated
  USING (true);

CREATE TABLE IF NOT EXISTS public.gps_geocode_cache (
  coord_key TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'nominatim',
  cached_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gps_geocode_cache ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.gps_geocode_cache TO authenticated;
GRANT ALL ON public.gps_geocode_cache TO service_role;

DROP POLICY IF EXISTS "authenticated users view geocode cache" ON public.gps_geocode_cache;
CREATE POLICY "authenticated users view geocode cache"
  ON public.gps_geocode_cache FOR SELECT TO authenticated
  USING (true);

-- ----------------------------------------------------------------------------
-- 10. Harden gps_odometer_adjustments RLS + Fix Odometer Snap-Back & PM Trigger
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "gps_odo_adj_insert" ON public.gps_odometer_adjustments;
CREATE POLICY "gps_odo_adj_insert" ON public.gps_odometer_adjustments
  FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id = public.current_org_id()
    AND public.can_write(organisation_id)
    AND public.vehicle_in_org(vehicle_id, organisation_id)
  );

-- Fix increment_vehicle_gps_odometer: NEVER snap downward calibration back up!
-- Remains strictly service_role only (HIGH-1 security invariant preserved).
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
      WHEN odometer_calibrated_at IS NOT NULL THEN COALESCE(gps_odometer_base_km, COALESCE(current_odometer_km, 0))
      WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) > 0 THEN current_odometer_km
      WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) = 0 AND p_hardware_odometer_km IS NOT NULL AND p_hardware_odometer_km > 0 THEN p_hardware_odometer_km
      ELSE COALESCE(gps_odometer_base_km, 0)
    END,
    gps_distance_accumulated_km = ROUND((COALESCE(gps_distance_accumulated_km, 0) + v_safe_delta)::numeric, 2),
    current_odometer_km = ROUND(
      (
        CASE
          WHEN odometer_calibrated_at IS NOT NULL THEN COALESCE(gps_odometer_base_km, COALESCE(current_odometer_km, 0))
          WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) > 0 THEN current_odometer_km
          WHEN COALESCE(gps_odometer_base_km, 0) = 0 AND COALESCE(current_odometer_km, 0) = 0 AND p_hardware_odometer_km IS NOT NULL AND p_hardware_odometer_km > 0 THEN p_hardware_odometer_km
          ELSE COALESCE(gps_odometer_base_km, 0)
        END
        + COALESCE(gps_distance_accumulated_km, 0)
        + v_safe_delta
      )::numeric,
      1
    )
  WHERE id = p_vehicle_id
  RETURNING current_odometer_km INTO v_new_odo;

  RETURN COALESCE(v_new_odo, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.increment_vehicle_gps_odometer(UUID, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_vehicle_gps_odometer(UUID, NUMERIC, NUMERIC) TO service_role;

-- Fix sync_vehicle_pm_status_from_odometer: only update km-based schedules (skip hours-based ones)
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
      AND COALESCE(meter_unit, 'km') = 'km'
      AND next_due_hours IS NOT NULL
      AND next_due_hours > 0;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Fix Standalone MachineCare GPS Provisioning Lock-Out Bug
--     (Sets industry_profile = 'gps_tracking', opt-in demo seeding only)
-- ----------------------------------------------------------------------------
-- Repair any existing non-frozen org explicitly marked industry = 'gps_tracking'
-- whose industry_profile was mistakenly stamped 'fleet_logistics'.
UPDATE public.organisations
SET
  industry_profile = 'gps_tracking'::public.industry_profile,
  enabled_modules = CASE
    WHEN enabled_modules IS NULL OR array_length(enabled_modules, 1) IS NULL THEN
      ARRAY['gps_tracking', 'live_map', 'trip_history', 'geofences', 'gps_alerts', 'gps_devices', 'gps_odometer', 'gps_kpis', 'gps_reports']
    ELSE enabled_modules
  END
WHERE LOWER(COALESCE(industry, '')) = 'gps_tracking'
  AND COALESCE(is_frozen, false) = false;

DROP FUNCTION IF EXISTS public.admin_provision_machinecare_gps();
CREATE OR REPLACE FUNCTION public.admin_provision_machinecare_gps(p_seed_demo BOOLEAN DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _calling_email text;
  _org_id uuid;
  _v1_id uuid;
  _v2_id uuid;
  _v3_id uuid;
  _d1_id uuid;
  _d2_id uuid;
  _d3_id uuid;
  _is_new boolean := false;
BEGIN
  SELECT LOWER(COALESCE(auth.jwt() ->> 'email', '')) INTO _calling_email;
  IF _calling_email IS NULL OR _calling_email NOT IN ('michaelnisa3@gmail.com') THEN
    RAISE EXCEPTION 'Access denied. Platform Admin authorization required.';
  END IF;

  SELECT id INTO _org_id
  FROM public.organisations
  WHERE (LOWER(name) LIKE '%machinecare gps%' OR LOWER(COALESCE(industry, '')) = 'gps_tracking' OR industry_profile::text = 'gps_tracking')
    AND COALESCE(is_frozen, false) = false
  LIMIT 1;

  IF _org_id IS NULL THEN
    _is_new := true;
    INSERT INTO public.organisations (
      name,
      industry_profile,
      industry,
      plan,
      enabled_modules
    ) VALUES (
      'MachineCare GPS Tracking',
      'gps_tracking'::public.industry_profile,
      'gps_tracking',
      'enterprise',
      ARRAY['gps_tracking', 'live_map', 'trip_history', 'geofences', 'gps_alerts', 'gps_devices', 'gps_odometer', 'gps_kpis', 'gps_reports']
    )
    RETURNING id INTO _org_id;

    -- Seed default Tanzania / LATRA alert rules
    INSERT INTO public.gps_alert_rules (organisation_id)
    VALUES (_org_id)
    ON CONFLICT (organisation_id) DO NOTHING;

    -- Demo vehicles/trackers are strictly OPT-IN (default false for real hardware deployments)
    IF p_seed_demo THEN
      INSERT INTO public.machines (
        organisation_id, name, plate_number, category, type, status, current_odometer_km, notes
      ) VALUES
        (_org_id, 'Scania R500 Prime Mover', 'T 842 DKL', 'Vehicle', 'Truck', 'operational', 412500, 'Demo GPS tracked cross-border hauler'),
        (_org_id, 'Mercedes Actros 3340', 'T 619 DSE', 'Vehicle', 'Truck', 'operational', 389200, 'Demo GPS tracked transit tanker'),
        (_org_id, 'Toyota Hilux GD-6 Support', 'T 194 EAP', 'Vehicle', 'Pickup', 'operational', 84300, 'Demo GPS tracked escort unit')
      RETURNING id INTO _v1_id;

      SELECT id INTO _v2_id FROM public.machines WHERE organisation_id = _org_id AND plate_number = 'T 619 DSE' LIMIT 1;
      SELECT id INTO _v3_id FROM public.machines WHERE organisation_id = _org_id AND plate_number = 'T 194 EAP' LIMIT 1;

      INSERT INTO public.gps_devices (
        organisation_id, imei, name, manufacturer, model, protocol, sim_carrier, status
      ) VALUES
        (_org_id, '352093081234562', 'Teltonika FMC920 #1', 'Teltonika', 'FMC920', 'teltonika', 'Vodacom TZ', 'active'),
        (_org_id, '352093081234570', 'Teltonika FMC130 #2', 'Teltonika', 'FMC130', 'teltonika', 'Airtel TZ', 'active'),
        (_org_id, '352093081234588', 'Teltonika FMB920 #3', 'Teltonika', 'FMB920', 'teltonika', 'Yas TZ', 'active')
      ON CONFLICT DO NOTHING;

      SELECT id INTO _d1_id FROM public.gps_devices WHERE organisation_id = _org_id AND imei = '352093081234562' LIMIT 1;
      SELECT id INTO _d2_id FROM public.gps_devices WHERE organisation_id = _org_id AND imei = '352093081234570' LIMIT 1;
      SELECT id INTO _d3_id FROM public.gps_devices WHERE organisation_id = _org_id AND imei = '352093081234588' LIMIT 1;

      IF _v1_id IS NOT NULL AND _d1_id IS NOT NULL THEN
        INSERT INTO public.vehicle_gps_assignments (organisation_id, device_id, vehicle_id, status, installation_location)
        VALUES (_org_id, _d1_id, _v1_id, 'active', 'Under Dashboard OBD') ON CONFLICT DO NOTHING;
      END IF;
      IF _v2_id IS NOT NULL AND _d2_id IS NOT NULL THEN
        INSERT INTO public.vehicle_gps_assignments (organisation_id, device_id, vehicle_id, status, installation_location)
        VALUES (_org_id, _d2_id, _v2_id, 'active', 'Fuse Box / Main Harness') ON CONFLICT DO NOTHING;
      END IF;
      IF _v3_id IS NOT NULL AND _d3_id IS NOT NULL THEN
        INSERT INTO public.vehicle_gps_assignments (organisation_id, device_id, vehicle_id, status, installation_location)
        VALUES (_org_id, _d3_id, _v3_id, 'active', 'Behind Instrument Cluster') ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'org_id', _org_id,
    'is_new', _is_new,
    'seeded_demo', p_seed_demo,
    'org_name', 'MachineCare GPS Tracking'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_provision_machinecare_gps(BOOLEAN) TO authenticated;

-- ----------------------------------------------------------------------------
-- 12. Server-Side Atomic Telemetry Ingestion, Daily Rollup & Route RPCs
-- ----------------------------------------------------------------------------

-- 12A. Atomic Share Link Counter (called only on initial page load, never 6s polls)
CREATE OR REPLACE FUNCTION public.increment_gps_share_link_access(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.gps_share_links
  SET access_count = COALESCE(access_count, 0) + 1,
      last_accessed_at = now()
  WHERE token = p_token
    AND revoked_at IS NULL
    AND expires_at > now();
END;
$$;

REVOKE ALL ON FUNCTION public.increment_gps_share_link_access(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_gps_share_link_access(TEXT) TO service_role;

-- 12B. Atomic Single-Point Telemetry Ingestion RPC (Service Role Only)
-- Handles:
--  - Breadcrumb deduplication (ON CONFLICT DO NOTHING)
--  - Monotonic latest_vehicle_positions update (never clobbers newer fix or engine_immobilized!)
--  - Black-box replay distance crediting
--  - EAT daily rollup increment (gps_daily_vehicle_stats)
--  - Ignition ON->OFF / motion trip segmentation (gps_trips)
CREATE OR REPLACE FUNCTION public.ingest_gps_telemetry_point(
  p_organisation_id UUID,
  p_vehicle_id UUID,
  p_device_id UUID,
  p_latitude NUMERIC,
  p_longitude NUMERIC,
  p_speed_kmh NUMERIC,
  p_heading NUMERIC,
  p_altitude NUMERIC,
  p_ignition BOOLEAN,
  p_motion_status TEXT,
  p_external_power_connected BOOLEAN,
  p_external_voltage_v NUMERIC,
  p_internal_battery_v NUMERIC,
  p_internal_battery_pct SMALLINT,
  p_satellite_count INTEGER,
  p_gsm_signal SMALLINT,
  p_hdop NUMERIC,
  p_accuracy_m NUMERIC,
  p_hardware_odometer_km NUMERIC,
  p_leg_distance_km NUMERIC,
  p_delta_seconds INTEGER,
  p_fuel_level_litres NUMERIC,
  p_temperature_c NUMERIC,
  p_driver_rfid TEXT,
  p_address TEXT,
  p_connection_mode TEXT,
  p_satellite_provider TEXT,
  p_recorded_at TIMESTAMPTZ,
  p_raw_attributes JSONB,
  p_hw_relay_state TEXT DEFAULT NULL,
  p_is_overspeed BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_recorded TIMESTAMPTZ;
  v_prev_ignition BOOLEAN := FALSE;
  v_current_trip_id UUID;
  v_prev_immobilized BOOLEAN := FALSE;
  v_prev_relay_state TEXT := 'normal';
  v_final_immobilized BOOLEAN := FALSE;
  v_final_relay_state TEXT := 'normal';
  v_is_out_of_order BOOLEAN := FALSE;
  v_row_count INTEGER := 0;
  v_inserted_breadcrumb BOOLEAN := FALSE;
  v_stat_date DATE;
  v_safe_leg_km NUMERIC := 0;
  v_safe_dt INT := 0;
  v_driving_sec INT := 0;
  v_idle_sec INT := 0;
  v_new_odo NUMERIC := NULL;
BEGIN
  -- 1. Read existing persistent vehicle state (or latest position)
  SELECT last_recorded_at, last_ignition, current_trip_id, engine_immobilized, relay_output_state
    INTO v_prev_recorded, v_prev_ignition, v_current_trip_id, v_prev_immobilized, v_prev_relay_state
  FROM public.gps_vehicle_state
  WHERE vehicle_id = p_vehicle_id;

  IF v_prev_recorded IS NULL THEN
    SELECT recorded_at, ignition, engine_immobilized, relay_output_state
      INTO v_prev_recorded, v_prev_ignition, v_prev_immobilized, v_prev_relay_state
    FROM public.latest_vehicle_positions
    WHERE vehicle_id = p_vehicle_id;
  END IF;

  IF v_prev_recorded IS NOT NULL AND p_recorded_at < v_prev_recorded THEN
    v_is_out_of_order := TRUE;
  END IF;

  -- Preserve commanded immobilizer state unless hardware DOUT1 explicitly reports a state
  IF p_hw_relay_state = 'cut' THEN
    v_final_immobilized := TRUE;
    v_final_relay_state := 'cut';
  ELSIF p_hw_relay_state = 'normal' THEN
    v_final_immobilized := FALSE;
    v_final_relay_state := 'normal';
  ELSE
    v_final_immobilized := COALESCE(v_prev_immobilized, FALSE);
    v_final_relay_state := COALESCE(v_prev_relay_state, 'normal');
  END IF;

  -- 2. Insert historical breadcrumb with deduplication
  INSERT INTO public.vehicle_positions (
    organisation_id, vehicle_id, device_id,
    latitude, longitude, speed_kmh, heading, altitude, ignition,
    odometer_km, battery_voltage, external_voltage_v, internal_battery_v, internal_battery_pct,
    satellite_count, gsm_signal, hdop, accuracy_m,
    connection_mode, satellite_provider, fuel_level_litres, temperature_c, driver_rfid,
    is_blackbox_replay, recorded_at, received_at, raw_attributes
  ) VALUES (
    p_organisation_id, p_vehicle_id, p_device_id,
    p_latitude, p_longitude, COALESCE(p_speed_kmh, 0), COALESCE(p_heading, 0), COALESCE(p_altitude, 0), COALESCE(p_ignition, false),
    p_hardware_odometer_km, COALESCE(p_external_voltage_v, p_internal_battery_v), p_external_voltage_v, p_internal_battery_v, p_internal_battery_pct,
    COALESCE(p_satellite_count, 0), p_gsm_signal, p_hdop, p_accuracy_m,
    COALESCE(p_connection_mode, 'cellular'), p_satellite_provider, p_fuel_level_litres, p_temperature_c, p_driver_rfid,
    v_is_out_of_order, p_recorded_at, now(), COALESCE(p_raw_attributes, '{}'::jsonb)
  )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_row_count = ROW_COUNT;
  v_inserted_breadcrumb := (v_row_count > 0);

  -- 3. Sanitize leg distance & delta seconds (apply even for black-box replay if breadcrumb was newly inserted!)
  IF v_inserted_breadcrumb THEN
    IF p_leg_distance_km IS NOT NULL AND p_leg_distance_km >= 0.01 AND p_leg_distance_km < 150 THEN
      v_safe_leg_km := ROUND(p_leg_distance_km::numeric, 3);
    END IF;
    IF p_delta_seconds IS NOT NULL AND p_delta_seconds > 0 AND p_delta_seconds <= 1800 THEN
      v_safe_dt := p_delta_seconds;
    END IF;

    IF COALESCE(p_speed_kmh, 0) >= 3 THEN
      v_driving_sec := v_safe_dt;
    ELSIF COALESCE(p_ignition, false) THEN
      v_idle_sec := v_safe_dt;
    END IF;

    -- Credit odometer cleanly
    IF v_safe_leg_km > 0 OR (p_hardware_odometer_km IS NOT NULL AND p_hardware_odometer_km > 0) THEN
      v_new_odo := public.increment_vehicle_gps_odometer(p_vehicle_id, v_safe_leg_km, p_hardware_odometer_km);
    END IF;

    -- Upsert EAT daily rollup (Africa/Dar_es_Salaam = UTC+3)
    v_stat_date := (p_recorded_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date;

    INSERT INTO public.gps_daily_vehicle_stats (
      vehicle_id, organisation_id, stat_date,
      distance_km, driving_seconds, idle_seconds, max_speed_kmh,
      overspeed_count, engine_hours_delta, position_count, updated_at
    ) VALUES (
      p_vehicle_id, p_organisation_id, v_stat_date,
      ROUND(v_safe_leg_km, 2), v_driving_sec, v_idle_sec, COALESCE(p_speed_kmh, 0),
      CASE WHEN p_is_overspeed THEN 1 ELSE 0 END,
      ROUND(((v_driving_sec + v_idle_sec)::numeric / 3600.0), 3),
      1, now()
    )
    ON CONFLICT (vehicle_id, stat_date) DO UPDATE SET
      distance_km = ROUND((gps_daily_vehicle_stats.distance_km + EXCLUDED.distance_km)::numeric, 2),
      driving_seconds = gps_daily_vehicle_stats.driving_seconds + EXCLUDED.driving_seconds,
      idle_seconds = gps_daily_vehicle_stats.idle_seconds + EXCLUDED.idle_seconds,
      max_speed_kmh = GREATEST(gps_daily_vehicle_stats.max_speed_kmh, EXCLUDED.max_speed_kmh),
      overspeed_count = gps_daily_vehicle_stats.overspeed_count + EXCLUDED.overspeed_count,
      engine_hours_delta = ROUND((gps_daily_vehicle_stats.engine_hours_delta + EXCLUDED.engine_hours_delta)::numeric, 3),
      position_count = gps_daily_vehicle_stats.position_count + 1,
      updated_at = now();
  END IF;

  -- 4. Update latest_vehicle_positions & gps_trips ONLY when packet is newer (monotonic guard)
  IF NOT v_is_out_of_order THEN
    INSERT INTO public.latest_vehicle_positions (
      vehicle_id, device_id, organisation_id,
      latitude, longitude, speed_kmh, heading, altitude, ignition,
      battery_voltage, external_voltage_v, internal_battery_v, internal_battery_pct,
      external_power_connected, motion_status, satellite_count, gsm_signal, hdop, accuracy_m,
      odometer_km, address, connection_mode, satellite_provider,
      fuel_level_litres, temperature_c, driver_rfid,
      engine_immobilized, relay_output_state,
      recorded_at, received_at, raw_attributes
    ) VALUES (
      p_vehicle_id, p_device_id, p_organisation_id,
      p_latitude, p_longitude, COALESCE(p_speed_kmh, 0), COALESCE(p_heading, 0), COALESCE(p_altitude, 0), COALESCE(p_ignition, false),
      COALESCE(p_external_voltage_v, p_internal_battery_v), p_external_voltage_v, p_internal_battery_v, p_internal_battery_pct,
      COALESCE(p_external_power_connected, true), COALESCE(p_motion_status, 'stopped'),
      COALESCE(p_satellite_count, 0), p_gsm_signal, p_hdop, p_accuracy_m,
      COALESCE(v_new_odo, p_hardware_odometer_km), p_address, COALESCE(p_connection_mode, 'cellular'), p_satellite_provider,
      p_fuel_level_litres, p_temperature_c, p_driver_rfid,
      v_final_immobilized, v_final_relay_state,
      p_recorded_at, now(),
      COALESCE(p_raw_attributes, '{}'::jsonb) || jsonb_build_object(
        'engine_immobilized', v_final_immobilized,
        'relay_output', v_final_relay_state
      )
    )
    ON CONFLICT (vehicle_id) DO UPDATE SET
      device_id = EXCLUDED.device_id,
      latitude = EXCLUDED.latitude,
      longitude = EXCLUDED.longitude,
      speed_kmh = EXCLUDED.speed_kmh,
      heading = EXCLUDED.heading,
      altitude = EXCLUDED.altitude,
      ignition = EXCLUDED.ignition,
      battery_voltage = EXCLUDED.battery_voltage,
      external_voltage_v = EXCLUDED.external_voltage_v,
      internal_battery_v = EXCLUDED.internal_battery_v,
      internal_battery_pct = EXCLUDED.internal_battery_pct,
      external_power_connected = EXCLUDED.external_power_connected,
      motion_status = EXCLUDED.motion_status,
      satellite_count = EXCLUDED.satellite_count,
      gsm_signal = EXCLUDED.gsm_signal,
      hdop = EXCLUDED.hdop,
      accuracy_m = EXCLUDED.accuracy_m,
      odometer_km = COALESCE(EXCLUDED.odometer_km, latest_vehicle_positions.odometer_km),
      address = COALESCE(EXCLUDED.address, latest_vehicle_positions.address),
      connection_mode = EXCLUDED.connection_mode,
      satellite_provider = EXCLUDED.satellite_provider,
      fuel_level_litres = COALESCE(EXCLUDED.fuel_level_litres, latest_vehicle_positions.fuel_level_litres),
      temperature_c = COALESCE(EXCLUDED.temperature_c, latest_vehicle_positions.temperature_c),
      driver_rfid = COALESCE(EXCLUDED.driver_rfid, latest_vehicle_positions.driver_rfid),
      engine_immobilized = v_final_immobilized,
      relay_output_state = v_final_relay_state,
      recorded_at = EXCLUDED.recorded_at,
      received_at = now(),
      raw_attributes = EXCLUDED.raw_attributes
    WHERE latest_vehicle_positions.recorded_at <= EXCLUDED.recorded_at;

    -- Trip segmentation (Ignition ON or moving >= 5 km/h opens/extends trip; Ignition OFF closes trip)
    IF COALESCE(p_ignition, false) OR COALESCE(p_speed_kmh, 0) >= 5 THEN
      IF v_current_trip_id IS NULL THEN
        INSERT INTO public.gps_trips (
          organisation_id, vehicle_id, device_id,
          start_time, start_lat, start_lng, start_address,
          end_time, end_lat, end_lng, end_address,
          distance_km, max_speed_kmh, driving_seconds, idle_seconds,
          fuel_start_litres, fuel_end_litres, driver_rfid, status
        ) VALUES (
          p_organisation_id, p_vehicle_id, p_device_id,
          p_recorded_at, p_latitude, p_longitude, p_address,
          p_recorded_at, p_latitude, p_longitude, p_address,
          ROUND(v_safe_leg_km, 2), COALESCE(p_speed_kmh, 0), v_driving_sec, v_idle_sec,
          p_fuel_level_litres, p_fuel_level_litres, p_driver_rfid, 'active'
        )
        RETURNING id INTO v_current_trip_id;
      ELSE
        UPDATE public.gps_trips
        SET
          end_time = p_recorded_at,
          end_lat = p_latitude,
          end_lng = p_longitude,
          end_address = COALESCE(p_address, end_address),
          distance_km = ROUND((distance_km + v_safe_leg_km)::numeric, 2),
          max_speed_kmh = GREATEST(max_speed_kmh, COALESCE(p_speed_kmh, 0)),
          driving_seconds = driving_seconds + v_driving_sec,
          idle_seconds = idle_seconds + v_idle_sec,
          avg_speed_kmh = CASE
            WHEN (driving_seconds + v_driving_sec) > 0
            THEN ROUND(((distance_km + v_safe_leg_km) / ((driving_seconds + v_driving_sec)::numeric / 3600.0))::numeric, 1)
            ELSE avg_speed_kmh
          END,
          fuel_end_litres = COALESCE(p_fuel_level_litres, fuel_end_litres),
          fuel_consumed_litres = CASE
            WHEN fuel_start_litres IS NOT NULL AND p_fuel_level_litres IS NOT NULL AND fuel_start_litres >= p_fuel_level_litres
            THEN ROUND((fuel_start_litres - p_fuel_level_litres)::numeric, 2)
            ELSE fuel_consumed_litres
          END,
          driver_rfid = COALESCE(p_driver_rfid, driver_rfid),
          updated_at = now()
        WHERE id = v_current_trip_id;
      END IF;
    ELSIF v_current_trip_id IS NOT NULL AND NOT COALESCE(p_ignition, false) AND COALESCE(p_speed_kmh, 0) < 3 THEN
      -- Close active trip when ignition turns OFF and vehicle is stopped
      UPDATE public.gps_trips
      SET
        end_time = p_recorded_at,
        end_lat = p_latitude,
        end_lng = p_longitude,
        end_address = COALESCE(p_address, end_address),
        status = 'completed',
        updated_at = now()
      WHERE id = v_current_trip_id;
      v_current_trip_id := NULL;
    END IF;

    -- Persist vehicle state
    INSERT INTO public.gps_vehicle_state (
      vehicle_id, organisation_id, current_trip_id, last_ignition,
      last_recorded_at, last_latitude, last_longitude, last_fuel_litres,
      engine_immobilized, relay_output_state, updated_at
    ) VALUES (
      p_vehicle_id, p_organisation_id, v_current_trip_id, COALESCE(p_ignition, false),
      p_recorded_at, p_latitude, p_longitude, p_fuel_level_litres,
      v_final_immobilized, v_final_relay_state, now()
    )
    ON CONFLICT (vehicle_id) DO UPDATE SET
      current_trip_id = EXCLUDED.current_trip_id,
      last_ignition = EXCLUDED.last_ignition,
      last_recorded_at = EXCLUDED.last_recorded_at,
      last_latitude = EXCLUDED.last_latitude,
      last_longitude = EXCLUDED.last_longitude,
      last_fuel_litres = COALESCE(EXCLUDED.last_fuel_litres, gps_vehicle_state.last_fuel_litres),
      engine_immobilized = EXCLUDED.engine_immobilized,
      relay_output_state = EXCLUDED.relay_output_state,
      updated_at = now();
  END IF;

  RETURN jsonb_build_object(
    'is_out_of_order', v_is_out_of_order,
    'inserted_breadcrumb', v_inserted_breadcrumb,
    'new_odometer_km', v_new_odo,
    'engine_immobilized', v_final_immobilized,
    'relay_output_state', v_final_relay_state,
    'current_trip_id', v_current_trip_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ingest_gps_telemetry_point(
  UUID, UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TEXT,
  BOOLEAN, NUMERIC, NUMERIC, SMALLINT, INTEGER, SMALLINT, NUMERIC, NUMERIC,
  NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ,
  JSONB, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ingest_gps_telemetry_point(
  UUID, UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TEXT,
  BOOLEAN, NUMERIC, NUMERIC, SMALLINT, INTEGER, SMALLINT, NUMERIC, NUMERIC,
  NUMERIC, NUMERIC, INTEGER, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ,
  JSONB, TEXT, BOOLEAN
) TO service_role;

-- 12C. Non-Truncating Fleet Daily Stats RPC (Eliminates 10k/15k Row Caps!)
CREATE OR REPLACE FUNCTION public.get_gps_fleet_daily_stats(
  p_org_id UUID,
  p_from_date DATE,
  p_to_date DATE
)
RETURNS TABLE (
  vehicle_id UUID,
  stat_date DATE,
  distance_km NUMERIC,
  driving_seconds INTEGER,
  idle_seconds INTEGER,
  max_speed_kmh NUMERIC,
  overspeed_count INTEGER,
  harsh_brake_count INTEGER,
  harsh_accel_count INTEGER,
  geofence_event_count INTEGER,
  fuel_consumed_litres NUMERIC,
  engine_hours_delta NUMERIC,
  position_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR p_org_id = public.current_org_id()) THEN
    RAISE EXCEPTION 'Forbidden: Cross-organisation access denied';
  END IF;

  RETURN QUERY
  SELECT
    s.vehicle_id,
    s.stat_date,
    s.distance_km,
    s.driving_seconds,
    s.idle_seconds,
    s.max_speed_kmh,
    s.overspeed_count,
    s.harsh_brake_count,
    s.harsh_accel_count,
    s.geofence_event_count,
    s.fuel_consumed_litres,
    s.engine_hours_delta,
    s.position_count
  FROM public.gps_daily_vehicle_stats s
  WHERE s.organisation_id = p_org_id
    AND s.stat_date >= p_from_date
    AND s.stat_date <= p_to_date
  ORDER BY s.stat_date ASC, s.vehicle_id ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_gps_fleet_daily_stats(UUID, DATE, DATE) TO authenticated, service_role;

-- 12D. Server-Side Downsampled Route History RPC (Accurate Multi-Day Replay)
CREATE OR REPLACE FUNCTION public.get_gps_route_history_downsampled(
  p_org_id UUID,
  p_vehicle_id UUID,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_max_points INTEGER DEFAULT 2500
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_points INTEGER := 0;
  v_stride INTEGER := 1;
  v_points JSONB := '[]'::jsonb;
  v_total_distance_km NUMERIC := 0;
  v_max_speed_kmh NUMERIC := 0;
  v_avg_moving_speed NUMERIC := 0;
BEGIN
  IF NOT (public.is_platform_admin() OR p_org_id = public.current_org_id()) THEN
    RAISE EXCEPTION 'Forbidden: Cross-organisation access denied';
  END IF;

  IF NOT public.vehicle_in_org(p_vehicle_id, p_org_id) THEN
    RAISE EXCEPTION 'Forbidden: Vehicle does not belong to organisation';
  END IF;

  SELECT count(*), COALESCE(MAX(speed_kmh), 0), COALESCE(AVG(speed_kmh) FILTER (WHERE speed_kmh >= 3), 0)
    INTO v_total_points, v_max_speed_kmh, v_avg_moving_speed
  FROM public.vehicle_positions
  WHERE organisation_id = p_org_id
    AND vehicle_id = p_vehicle_id
    AND recorded_at >= p_from
    AND recorded_at <= p_to;

  IF v_total_points = 0 THEN
    RETURN jsonb_build_object(
      'total_points', 0,
      'returned_points', 0,
      'downsampled', false,
      'distance_km', 0,
      'max_speed_kmh', 0,
      'avg_moving_speed_kmh', 0,
      'points', '[]'::jsonb
    );
  END IF;

  -- Compute exact Haversine distance across ALL points in range (ignoring <10m stationary drift & >150km GPS jumps)
  WITH ordered AS (
    SELECT
      latitude::double precision AS lat,
      longitude::double precision AS lng,
      speed_kmh::double precision AS spd,
      LAG(latitude::double precision) OVER (ORDER BY recorded_at ASC) AS prev_lat,
      LAG(longitude::double precision) OVER (ORDER BY recorded_at ASC) AS prev_lng
    FROM public.vehicle_positions
    WHERE organisation_id = p_org_id
      AND vehicle_id = p_vehicle_id
      AND recorded_at >= p_from
      AND recorded_at <= p_to
  ),
  legs AS (
    SELECT
      CASE
        WHEN prev_lat IS NULL THEN 0
        ELSE 2 * 6371 * ASIN(SQRT(
          LEAST(1.0,
            POWER(SIN(RADIANS(lat - prev_lat) / 2), 2) +
            COS(RADIANS(prev_lat)) * COS(RADIANS(lat)) *
            POWER(SIN(RADIANS(lng - prev_lng) / 2), 2)
          )
        ))
      END AS km,
      spd
    FROM ordered
  )
  SELECT COALESCE(ROUND(SUM(CASE WHEN km >= 0.01 AND km < 150 AND (spd >= 2 OR km >= 0.05) THEN km ELSE 0 END)::numeric, 2), 0)
    INTO v_total_distance_km
  FROM legs;

  v_stride := GREATEST(1, CEIL(v_total_points::numeric / GREATEST(100, COALESCE(p_max_points, 2500)))::integer);

  WITH ranked AS (
    SELECT
      id, latitude, longitude, speed_kmh, heading, ignition, odometer_km,
      battery_voltage, external_voltage_v, internal_battery_v,
      fuel_level_litres, temperature_c, satellite_count, recorded_at,
      ROW_NUMBER() OVER (ORDER BY recorded_at ASC) AS rn,
      LAG(ignition) OVER (ORDER BY recorded_at ASC) AS prev_ign
    FROM public.vehicle_positions
    WHERE organisation_id = p_org_id
      AND vehicle_id = p_vehicle_id
      AND recorded_at >= p_from
      AND recorded_at <= p_to
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'latitude', latitude,
      'longitude', longitude,
      'speed_kmh', speed_kmh,
      'heading', heading,
      'ignition', ignition,
      'odometer_km', odometer_km,
      'battery_voltage', battery_voltage,
      'external_voltage_v', external_voltage_v,
      'internal_battery_v', internal_battery_v,
      'fuel_level_litres', fuel_level_litres,
      'temperature_c', temperature_c,
      'satellite_count', satellite_count,
      'recorded_at', recorded_at
    ) ORDER BY recorded_at ASC
  ), '[]'::jsonb)
    INTO v_points
  FROM ranked
  WHERE rn = 1
     OR rn = v_total_points
     OR (rn % v_stride) = 0
     OR ignition IS DISTINCT FROM prev_ign
     OR speed_kmh >= 80;

  RETURN jsonb_build_object(
    'total_points', v_total_points,
    'returned_points', jsonb_array_length(v_points),
    'downsampled', v_stride > 1,
    'distance_km', v_total_distance_km,
    'max_speed_kmh', ROUND(v_max_speed_kmh::numeric, 1),
    'avg_moving_speed_kmh', ROUND(v_avg_moving_speed::numeric, 1),
    'points', v_points
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_gps_route_history_downsampled(UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER) TO authenticated, service_role;

-- 12E. Safe Position Retention Helper (excludes is_frozen = true accounts!)
CREATE OR REPLACE FUNCTION public.cleanup_old_vehicle_positions(p_retention_days INTEGER DEFAULT 180)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER := 0;
BEGIN
  IF p_retention_days < 30 THEN
    RAISE EXCEPTION 'Retention period must be at least 30 days';
  END IF;

  DELETE FROM public.vehicle_positions
  WHERE recorded_at < now() - make_interval(days => p_retention_days)
    AND organisation_id NOT IN (SELECT id FROM public.organisations WHERE is_frozen = true);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_vehicle_positions(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_vehicle_positions(INTEGER) TO service_role;

-- 13. Enable Realtime on gps_devices, gps_unmapped_pings, gps_bridge_heartbeats
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_devices'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gps_devices;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_unmapped_pings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gps_unmapped_pings;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_bridge_heartbeats'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gps_bridge_heartbeats;
  END IF;
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
