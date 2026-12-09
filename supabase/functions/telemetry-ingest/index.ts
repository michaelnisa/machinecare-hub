// Supabase Edge Function: Production Traccar & Satellite Telemetry Ingestion Gateway
// Endpoint: POST /functions/v1/telemetry-ingest
// Supports:
//  1) Traccar HTTP Forwarding ({ device, position })
//  2) Satellite / Dual-Mode Webhooks (Iridium SBD / Teltonika TSM232 / ORBCOMM OGx / Globalstar / OsmAnd)
//  3) MachineCare Canonical Telemetry JSON ({ imei / device_id, data: { ... } })
// Zero Trakzee dependency — 100% Traccar + Satellite native.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key, x-ingest-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const OVERSPEED_DEFAULT_KMH = 90;
const JUMP_MAX_SPEED_KMH = 220;
const ALERT_COOLDOWN_MS = 5 * 60 * 1000; // 5 min per vehicle + alert_type
const HISTORICAL_REPLAY_THRESHOLD_MS = 15 * 60 * 1000; // 15 min: suppress live alert spam for buffered 2G/4G replays

function pickNumAttr(attrs: Record<string, any>, keys: string[]): number | null {
  for (const key of keys) {
    const v = attrs?.[key];
    if (v != null && v !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function normalizeVoltage(raw: number | null): number | null {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return null;
  const v = raw > 100 ? raw / 1000 : raw;
  return Math.round(v * 100) / 100;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pointInPolygon(lat: number, lon: number, poly: [number, number][]): boolean {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect =
      yi > lon !== yj > lon && lat < ((xj - xi) * (lon - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function detectConnectionMode(
  rawProtocol?: string | null,
  rawProvider?: string | null,
  attrs?: Record<string, any>
): { mode: "cellular" | "satellite" | "dual"; provider: string | null } {
  const explicitMode = String(attrs?.connection_mode || attrs?.link_mode || "").toLowerCase();
  const text = `${rawProtocol || ""} ${rawProvider || ""} ${attrs?.network || ""} ${attrs?.carrier || ""} ${attrs?.modem || ""}`.toLowerCase();

  const isSat =
    explicitMode === "satellite" ||
    attrs?.satellite_fallback === true ||
    attrs?.tsm232 === true ||
    /(iridium|tsm232|orbcomm|isatdata|ogx|globalstar|spot|skylo|ntn|sateliot|inmarsat|starlink)/.test(text);

  if (isSat) {
    let provider = rawProvider || attrs?.satellite_provider || null;
    if (!provider) {
      if (text.includes("tsm232") || text.includes("iridium")) provider = "Iridium SBD (Traccar/TSM232)";
      else if (text.includes("orbcomm") || text.includes("ogx") || text.includes("isatdata")) provider = "ORBCOMM OGx";
      else if (text.includes("globalstar")) provider = "Globalstar IoT";
      else if (text.includes("skylo") || text.includes("ntn")) provider = "Skylo 3GPP NTN";
      else provider = "Satellite Link";
    }
    return { mode: "satellite", provider };
  }
  if (explicitMode === "dual") {
    return { mode: "dual", provider: rawProvider || attrs?.satellite_provider || null };
  }
  return { mode: "cellular", provider: null };
}

interface ParsedPacket {
  imei?: string;
  traccarDeviceId?: number;
  deviceUuid?: string;
  satelliteModemId?: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  heading: number;
  altitude: number;
  ignition: boolean;
  batteryVoltage: number | null;
  externalPower: boolean;
  satelliteCount: number;
  accuracyM: number | null;
  odometerKm: number | null;
  fuelLevelLitres: number | null;
  temperatureC: number | null;
  driverRfid: string | null;
  address: string | null;
  recordedAt: string;
  connectionMode: "cellular" | "satellite" | "dual";
  satelliteProvider: string | null;
  rawAttributes: Record<string, any>;
}

function parseIncomingPayload(body: any, urlParams: URLSearchParams): ParsedPacket | null {
  // Format A: OsmAnd / Traccar HTTP query params (GET or POST with query params)
  if (urlParams.has("lat") && urlParams.has("lon") && (urlParams.has("id") || urlParams.has("imei"))) {
    const lat = Number(urlParams.get("lat"));
    const lon = Number(urlParams.get("lon"));
    const rawSpeed = Number(urlParams.get("speed") || 0);
    // OsmAnd sends speed in knots unless unit=kmh
    const speedKmh =
      urlParams.get("unit") === "kmh"
        ? Math.round(rawSpeed * 10) / 10
        : Math.round(rawSpeed * 1.852 * 10) / 10;
    const rawTs = urlParams.get("timestamp");
    const recordedAt = rawTs
      ? /^\d+$/.test(rawTs)
        ? new Date(Number(rawTs) * (rawTs.length <= 10 ? 1000 : 1)).toISOString()
        : new Date(rawTs).toISOString()
      : new Date().toISOString();
    const { mode, provider } = detectConnectionMode(
      urlParams.get("protocol") || "osmand",
      urlParams.get("provider"),
      { connection_mode: urlParams.get("mode") }
    );
    return {
      imei: (urlParams.get("id") || urlParams.get("imei") || "").trim(),
      latitude: lat,
      longitude: lon,
      speedKmh,
      heading: Number(urlParams.get("bearing") || urlParams.get("heading") || 0),
      altitude: Number(urlParams.get("altitude") || 0),
      ignition: urlParams.get("ignition") === "true" || speedKmh > 3,
      batteryVoltage: urlParams.get("batt") ? Number(urlParams.get("batt")) : null,
      externalPower: urlParams.get("charge") !== "false",
      satelliteCount: Number(urlParams.get("sat") || 0),
      accuracyM: urlParams.get("accuracy") ? Number(urlParams.get("accuracy")) : null,
      odometerKm: urlParams.get("odometer") ? Number(urlParams.get("odometer")) : null,
      fuelLevelLitres: urlParams.get("fuel") ? Number(urlParams.get("fuel")) : null,
      temperatureC: urlParams.get("temp") ? Number(urlParams.get("temp")) : null,
      driverRfid: urlParams.get("driver") || null,
      address: null,
      recordedAt,
      connectionMode: mode,
      satelliteProvider: provider,
      rawAttributes: Object.fromEntries(urlParams.entries()),
    };
  }

  if (!body || typeof body !== "object") return null;

  // Format B: Traccar Position Forwarder ({ position: {...}, device: {...} })
  if (body.position && typeof body.position === "object") {
    const pos = body.position;
    const dev = body.device || {};
    const attrs = pos.attributes || {};
    const speedKmh = Math.round(Number(pos.speed || 0) * 1.852 * 10) / 10;
    const odoMeters = pickNumAttr(attrs, ["totalDistance", "odometer", "io16"]);
    const odometerKm = odoMeters != null ? Math.round((odoMeters / 1000) * 10) / 10 : null;
    const { mode, provider } = detectConnectionMode(pos.protocol, dev.category, attrs);
    const rawIgnition =
      attrs.ignition != null
        ? attrs.ignition
        : attrs.acc != null
        ? attrs.acc
        : attrs.io239 != null
        ? Number(attrs.io239) > 0
        : speedKmh > 3;
    const alarmStr = String(attrs.alarm || "").toLowerCase();
    const driverRaw =
      attrs.driverUniqueId ?? attrs.ibutton ?? attrs.rfid ?? attrs.driverId ?? attrs.io78;

    return {
      imei: dev.uniqueId ? String(dev.uniqueId).trim() : undefined,
      traccarDeviceId: pos.deviceId != null ? Number(pos.deviceId) : dev.id != null ? Number(dev.id) : undefined,
      latitude: Number(pos.latitude),
      longitude: Number(pos.longitude),
      speedKmh,
      heading: Number(pos.course || 0),
      altitude: Number(pos.altitude || 0),
      ignition: Boolean(rawIgnition),
      batteryVoltage: normalizeVoltage(pickNumAttr(attrs, ["power", "io66", "battery", "io67", "extBatt"])),
      externalPower:
        attrs.charge !== false &&
        attrs.extPower !== false &&
        alarmStr !== "powercut" &&
        alarmStr !== "removing" &&
        alarmStr !== "tampering",
      satelliteCount: Number(attrs.sat ?? attrs.satellites ?? attrs.io69 ?? 0),
      accuracyM: pos.accuracy != null ? Number(pos.accuracy) : null,
      odometerKm,
      fuelLevelLitres: pickNumAttr(attrs, [
        "fuel",
        "fuelLevel",
        "ioFuel",
        "fuel1",
        "lls1",
        "bleFuel1",
        "io270",
        "io273",
        "canFuelLevel",
        "fls1",
      ]),
      temperatureC: pickNumAttr(attrs, [
        "temp1",
        "temperature",
        "bleTemp1",
        "io72",
        "io25",
        "temp",
        "tempSensor1",
      ]),
      driverRfid: driverRaw ? String(driverRaw).trim() : null,
      address: pos.address || null,
      recordedAt: pos.deviceTime || pos.fixTime || new Date().toISOString(),
      connectionMode: mode,
      satelliteProvider: provider,
      rawAttributes: attrs,
    };
  }

  // Format C: Canonical MachineCare JSON or Satellite Webhook ({ imei / device_id / mobile_id, data?: {...} })
  const d = body.data && typeof body.data === "object" ? body.data : body;
  const lat = Number(d.latitude ?? d.lat);
  const lon = Number(d.longitude ?? d.lon ?? d.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const speedKmh =
    d.speed_kmh != null
      ? Number(d.speed_kmh)
      : d.speed_knots != null
      ? Math.round(Number(d.speed_knots) * 1.852 * 10) / 10
      : Number(d.speed || 0);

  const { mode, provider } = detectConnectionMode(
    body.protocol || d.protocol,
    body.satellite_provider || d.satellite_provider || body.provider,
    { ...d, connection_mode: body.connection_mode || d.connection_mode }
  );

  return {
    imei: body.imei || d.imei ? String(body.imei || d.imei).trim() : undefined,
    deviceUuid:
      typeof body.device_id === "string" && body.device_id.includes("-") ? body.device_id : undefined,
    traccarDeviceId:
      typeof body.traccar_device_id === "number"
        ? body.traccar_device_id
        : typeof body.device_id === "number"
        ? body.device_id
        : undefined,
    satelliteModemId:
      body.satellite_modem_id || body.mobile_id || d.esn || d.mobile_id
        ? String(body.satellite_modem_id || body.mobile_id || d.esn || d.mobile_id).trim()
        : undefined,
    latitude: lat,
    longitude: lon,
    speedKmh: Math.round(speedKmh * 10) / 10,
    heading: Number(d.heading ?? d.course ?? 0),
    altitude: Number(d.altitude ?? 0),
    ignition: d.ignition != null ? Boolean(d.ignition) : speedKmh > 3,
    batteryVoltage:
      d.battery_voltage != null
        ? Number(d.battery_voltage)
        : d.power != null
        ? Number(d.power)
        : null,
    externalPower: d.external_power !== false && d.alarm !== "powerCut",
    satelliteCount: Number(d.satellite_count ?? d.satellites ?? d.sat ?? 0),
    accuracyM: d.accuracy_m != null ? Number(d.accuracy_m) : null,
    odometerKm: d.odometer_km != null ? Number(d.odometer_km) : null,
    fuelLevelLitres: d.fuel_level_litres != null ? Number(d.fuel_level_litres) : null,
    temperatureC: d.temperature_c != null ? Number(d.temperature_c) : null,
    driverRfid: d.driver_rfid ? String(d.driver_rfid) : null,
    address: d.address ? String(d.address) : null,
    recordedAt: d.recorded_at || d.timestamp || new Date().toISOString(),
    connectionMode: mode,
    satelliteProvider: provider,
    rawAttributes: d,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const url = new URL(req.url);
    const apiKey = (
      req.headers.get("x-api-key") ||
      req.headers.get("x-ingest-secret") ||
      url.searchParams.get("api_key") ||
      ""
    ).trim();

    const envSecret = (Deno.env.get("TELEMETRY_INGEST_SECRET") || "").trim();
    let authorizedOrgId: string | null = null;

    if (envSecret && apiKey && apiKey === envSecret) {
      authorizedOrgId = "*"; // Global Traccar/Satellite bridge key
    } else if (apiKey && apiKey.length >= 16) {
      const hashedKey = await sha256Hex(apiKey);
      const { data: keyRow } = await supabase
        .from("connected_api_keys")
        .select("id, organisation_id, status")
        .or(`key_hash.eq.${hashedKey},api_key_hash.eq.${hashedKey}`)
        .eq("status", "active")
        .maybeSingle();

      if (keyRow?.organisation_id) {
        authorizedOrgId = keyRow.organisation_id;
      }
    }

    if (!authorizedOrgId) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: valid X-API-Key or ingest secret required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const packet = parseIncomingPayload(body, url.searchParams);

    if (!packet) {
      return new Response(
        JSON.stringify({
          error: "Bad Request: Payload must contain valid GPS coordinates (latitude/longitude) and device identifier (imei, traccar_device_id, satellite_modem_id, or device_id)",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Coordinate sanity check
    if (
      (packet.latitude === 0 && packet.longitude === 0) ||
      packet.latitude < -90 ||
      packet.latitude > 90 ||
      packet.longitude < -180 ||
      packet.longitude > 180
    ) {
      return new Response(
        JSON.stringify({ status: "IGNORED", reason: "Invalid or 0,0 GPS coordinate" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Locate registered GPS device
    let devQuery = supabase.from("gps_devices").select("id, organisation_id, imei, name, traccar_device_id, connectivity_mode, satellite_provider");
    if (authorizedOrgId !== "*") {
      devQuery = devQuery.eq("organisation_id", authorizedOrgId);
    }

    let device: any = null;
    if (packet.imei) {
      const { data } = await devQuery.eq("imei", packet.imei).maybeSingle();
      device = data;
    }
    if (!device && packet.traccarDeviceId != null) {
      let q2 = supabase.from("gps_devices").select("id, organisation_id, imei, name, traccar_device_id, connectivity_mode, satellite_provider");
      if (authorizedOrgId !== "*") q2 = q2.eq("organisation_id", authorizedOrgId);
      const { data } = await q2.eq("traccar_device_id", packet.traccarDeviceId).maybeSingle();
      device = data;
    }
    if (!device && packet.satelliteModemId) {
      let q3 = supabase.from("gps_devices").select("id, organisation_id, imei, name, traccar_device_id, connectivity_mode, satellite_provider");
      if (authorizedOrgId !== "*") q3 = q3.eq("organisation_id", authorizedOrgId);
      const { data } = await q3.eq("satellite_modem_id", packet.satelliteModemId).maybeSingle();
      device = data;
    }
    if (!device && packet.deviceUuid) {
      let q4 = supabase.from("gps_devices").select("id, organisation_id, imei, name, traccar_device_id, connectivity_mode, satellite_provider");
      if (authorizedOrgId !== "*") q4 = q4.eq("organisation_id", authorizedOrgId);
      const { data } = await q4.eq("id", packet.deviceUuid).maybeSingle();
      device = data;
    }

    if (!device) {
      return new Response(
        JSON.stringify({
          status: "UNMAPPED",
          message: "Telemetry authenticated, but device is not registered in gps_devices",
          identifier: packet.imei || packet.satelliteModemId || packet.traccarDeviceId || packet.deviceUuid,
        }),
        { status: 202, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Find active vehicle assignment
    const { data: assignment } = await supabase
      .from("vehicle_gps_assignments")
      .select("vehicle_id")
      .eq("device_id", device.id)
      .eq("status", "active")
      .maybeSingle();

    const receivedAt = new Date().toISOString();

    // Update device heartbeat & backfill traccar_device_id if missing
    await supabase
      .from("gps_devices")
      .update({
        last_communication_at: packet.recordedAt,
        status: "active",
        ...(packet.traccarDeviceId != null && !device.traccar_device_id
          ? { traccar_device_id: packet.traccarDeviceId }
          : {}),
      })
      .eq("id", device.id);

    if (!assignment?.vehicle_id) {
      return new Response(
        JSON.stringify({
          status: "HEARTBEAT_ONLY",
          message: "Device heartbeat recorded, but tracker is not assigned to a vehicle yet.",
          device_id: device.id,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const vehicleId = assignment.vehicle_id;
    const orgId = device.organisation_id;

    // SECURITY: Verify assigned vehicle actually belongs to this GPS device's organisation
    const { data: ownedVehicle } = await supabase
      .from("machines")
      .select("id")
      .eq("id", vehicleId)
      .eq("organisation_id", orgId)
      .maybeSingle();

    if (!ownedVehicle) {
      return new Response(
        JSON.stringify({
          error: "Forbidden: Assigned vehicle does not belong to the GPS device organisation.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Fetch previous position for offline black-box replay detection, multipath jump check & fuel-drop detection
    const { data: prevPos } = await supabase
      .from("latest_vehicle_positions")
      .select("latitude, longitude, recorded_at, fuel_level_litres, connection_mode, speed_kmh")
      .eq("vehicle_id", vehicleId)
      .maybeSingle();

    const packetMs = new Date(packet.recordedAt).getTime();
    const prevMs = prevPos?.recorded_at ? new Date(prevPos.recorded_at).getTime() : null;
    const isOutOfOrder = Boolean(
      prevMs != null && Number.isFinite(packetMs) && packetMs < prevMs
    );
    const isHistoricalReplay =
      isOutOfOrder ||
      (Number.isFinite(packetMs) && Date.now() - packetMs > HISTORICAL_REPLAY_THRESHOLD_MS);

    // Only check multipath jump on forward-in-time points; NEVER reject older offline black-box replays
    let legDistanceKm = 0;
    if (
      !isOutOfOrder &&
      prevPos?.latitude != null &&
      prevPos?.longitude != null &&
      prevMs != null &&
      Number.isFinite(packetMs)
    ) {
      const dtSec = Math.max((packetMs - prevMs) / 1000, 1);
      const distKm = haversineKm(
        Number(prevPos.latitude),
        Number(prevPos.longitude),
        packet.latitude,
        packet.longitude
      );
      const impliedSpeed = (distKm / dtSec) * 3600;
      if (distKm > 20 && impliedSpeed > JUMP_MAX_SPEED_KMH) {
        return new Response(
          JSON.stringify({
            status: "REJECTED_MULTIPATH",
            reason: `Rejected implausible GPS jump (${distKm.toFixed(1)} km in ${dtSec.toFixed(0)}s)`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (distKm >= 0.01 && distKm < 150) {
        legDistanceKm = Math.round(distKm * 1000) / 1000;
      }
    }

    const motionStatus =
      packet.speedKmh > 3 ? "moving" : packet.ignition ? "idling" : "stopped";

    const effectiveSatProvider =
      packet.satelliteProvider ||
      (packet.connectionMode === "satellite" ? device.satellite_provider || "Satellite Link" : null);

    const persistedAttrs = isHistoricalReplay
      ? { ...packet.rawAttributes, _blackbox_replay: true }
      : packet.rawAttributes;

    // 1. Always insert historical breadcrumb into vehicle_positions (complete dead-zone route history)
    await supabase.from("vehicle_positions").insert({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      heading: packet.heading,
      altitude: packet.altitude,
      ignition: packet.ignition,
      odometer_km: packet.odometerKm,
      battery_voltage: packet.batteryVoltage,
      satellite_count: packet.satelliteCount,
      accuracy_m: packet.accuracyM,
      connection_mode: packet.connectionMode,
      satellite_provider: effectiveSatProvider,
      fuel_level_litres: packet.fuelLevelLitres,
      temperature_c: packet.temperatureC,
      driver_rfid: packet.driverRfid,
      recorded_at: packet.recordedAt,
      received_at: receivedAt,
      raw_attributes: persistedAttrs,
    });

    // If out-of-order buffered black-box packet (older than latest known position),
    // preserve trip history ONLY — never jump the Live Map backward or fire stale alerts.
    if (isOutOfOrder) {
      return new Response(
        JSON.stringify({
          status: "SUCCESS_HISTORICAL_REPLAY",
          message: "Out-of-order offline black-box breadcrumb archived without overwriting live position",
          received_at: receivedAt,
          recorded_at: packet.recordedAt,
          device_id: device.id,
          vehicle_id: vehicleId,
          alerts_triggered: 0,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Upsert latest_vehicle_positions
    await supabase.from("latest_vehicle_positions").upsert({
      vehicle_id: vehicleId,
      device_id: device.id,
      organisation_id: orgId,
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      heading: packet.heading,
      altitude: packet.altitude,
      ignition: packet.ignition,
      battery_voltage: packet.batteryVoltage,
      external_power_connected: packet.externalPower,
      motion_status: motionStatus,
      satellite_count: packet.satelliteCount,
      accuracy_m: packet.accuracyM,
      odometer_km: packet.odometerKm,
      address: packet.address,
      connection_mode: packet.connectionMode,
      satellite_provider: effectiveSatProvider,
      fuel_level_litres: packet.fuelLevelLitres,
      temperature_c: packet.temperatureC,
      driver_rfid: packet.driverRfid,
      recorded_at: packet.recordedAt,
      received_at: receivedAt,
      raw_attributes: persistedAttrs,
    });

    // 3. Sync machines snapshot
    const machinePatch: Record<string, any> = {
      telematics_latitude: packet.latitude,
      telematics_longitude: packet.longitude,
      telematics_speed: packet.speedKmh,
      telematics_ignition: packet.ignition,
      telematics_battery_volt: packet.batteryVoltage,
      telematics_last_at: packet.recordedAt,
      telematics_raw: {
        heading: packet.heading,
        motion_status: motionStatus,
        satellites: packet.satelliteCount,
        external_power: packet.externalPower,
        connection_mode: packet.connectionMode,
        satellite_provider: effectiveSatProvider,
        fuel_level_litres: packet.fuelLevelLitres,
        temperature_c: packet.temperatureC,
      },
    };
    await supabase.from("machines").update(machinePatch).eq("id", vehicleId);

    // Atomically accumulate GPS distance moved into calibrated vehicle odometer & refresh PM statuses
    if (legDistanceKm >= 0.01 || (packet.odometerKm != null && packet.odometerKm > 0)) {
      await supabase.rpc("increment_vehicle_gps_odometer", {
        p_vehicle_id: vehicleId,
        p_delta_km: legDistanceKm,
        p_hardware_odometer_km: packet.odometerKm ?? null,
      });
    }

    // Suppress live real-time alert spam for stale buffered black-box packets (> 15 min old)
    if (isHistoricalReplay) {
      return new Response(
        JSON.stringify({
          status: "SUCCESS_BUFFERED_SYNC",
          message: "Historical black-box packet persisted; real-time alerts suppressed for stale timestamp",
          received_at: receivedAt,
          recorded_at: packet.recordedAt,
          device_id: device.id,
          vehicle_id: vehicleId,
          alerts_triggered: 0,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Alert Evaluation with 5-minute cooldown deduplication
    const cutoffIso = new Date(Date.now() - ALERT_COOLDOWN_MS).toISOString();
    const { data: recentAlerts } = await supabase
      .from("gps_alerts")
      .select("alert_type")
      .eq("vehicle_id", vehicleId)
      .gte("event_time", cutoffIso);

    const recentTypes = new Set((recentAlerts || []).map((a: any) => a.alert_type));
    const alertsToInsert: any[] = [];
    const eventsToInsert: any[] = [];

    if (packet.speedKmh > OVERSPEED_DEFAULT_KMH && !recentTypes.has("overspeed")) {
      alertsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        alert_type: "overspeed",
        severity: packet.speedKmh > OVERSPEED_DEFAULT_KMH + 20 ? "critical" : "warning",
        title: `Overspeed Detected: ${Math.round(packet.speedKmh)} km/h`,
        message: `Vehicle exceeded ${OVERSPEED_DEFAULT_KMH} km/h limit (${Math.round(packet.speedKmh)} km/h via ${packet.connectionMode}).`,
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        event_type: "overspeed",
        title: "Overspeed Event",
        description: `${Math.round(packet.speedKmh)} km/h`,
        latitude: packet.latitude,
        longitude: packet.longitude,
        speed_kmh: packet.speedKmh,
        event_time: packet.recordedAt,
      });
    }

    if (!packet.externalPower && !recentTypes.has("power_cut")) {
      alertsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        alert_type: "power_cut",
        severity: "critical",
        title: "Tracker Power Disconnected / Tamper Alert",
        message: "External 12V/24V vehicle power was removed or cut. Device is on backup battery.",
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        event_type: "power_cut",
        title: "External Power Cut",
        description: "12V/24V supply lost",
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
    }

    // Sudden fuel-drop theft alert (> 25L drop while parked/stopped)
    if (
      packet.fuelLevelLitres != null &&
      prevPos?.fuel_level_litres != null &&
      packet.speedKmh <= 3 &&
      Number(prevPos.fuel_level_litres) - packet.fuelLevelLitres >= 25 &&
      !recentTypes.has("fuel_theft_drop")
    ) {
      const dropped = Math.round((Number(prevPos.fuel_level_litres) - packet.fuelLevelLitres) * 10) / 10;
      alertsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        alert_type: "fuel_theft_drop",
        severity: "critical",
        title: `Possible Fuel Theft: -${dropped} L Sudden Drop`,
        message: `Fuel level dropped by ${dropped} L while vehicle was stationary (${prevPos.fuel_level_litres} L -> ${packet.fuelLevelLitres} L).`,
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        event_type: "fuel_theft_drop",
        title: "Sudden Fuel Drop Detected",
        description: `Dropped ${dropped} L while parked`,
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
    }

    // Satellite failover transition log
    if (packet.connectionMode === "satellite" && prevPos?.connection_mode !== "satellite") {
      eventsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        event_type: "satellite_failover",
        title: `Switched to Satellite Link (${effectiveSatProvider || "Satellite"})`,
        description: "Cellular signal unavailable — telemetry continuing via satellite fallback.",
        latitude: packet.latitude,
        longitude: packet.longitude,
        speed_kmh: packet.speedKmh,
        event_time: packet.recordedAt,
      });
    }

    // Geofence per-zone speed check
    const { data: zones } = await supabase
      .from("geofences")
      .select("id, name, geofence_type, center_latitude, center_longitude, radius_meters, polygon_coordinates, speed_limit_kmh")
      .eq("organisation_id", orgId)
      .eq("active", true);

    for (const z of zones || []) {
      const inside =
        z.geofence_type === "circle" && z.center_latitude != null && z.center_longitude != null
          ? haversineKm(packet.latitude, packet.longitude, Number(z.center_latitude), Number(z.center_longitude)) <=
            Number(z.radius_meters || 500) / 1000
          : z.geofence_type === "polygon" && Array.isArray(z.polygon_coordinates)
          ? pointInPolygon(packet.latitude, packet.longitude, z.polygon_coordinates)
          : false;

      if (
        inside &&
        z.speed_limit_kmh != null &&
        packet.speedKmh > Number(z.speed_limit_kmh) &&
        !recentTypes.has("geofence_overspeed")
      ) {
        alertsToInsert.push({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          device_id: device.id,
          alert_type: "geofence_overspeed",
          severity: "warning",
          title: `Zone Speed Breach in ${z.name} (${Math.round(packet.speedKmh)} km/h)`,
          message: `Vehicle traveled at ${Math.round(packet.speedKmh)} km/h inside '${z.name}' (zone limit: ${z.speed_limit_kmh} km/h).`,
          latitude: packet.latitude,
          longitude: packet.longitude,
          event_time: packet.recordedAt,
        });
        eventsToInsert.push({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          device_id: device.id,
          event_type: "geofence_overspeed",
          title: `Zone Speed Limit Exceeded (${z.name})`,
          description: `${Math.round(packet.speedKmh)} km/h > ${z.speed_limit_kmh} km/h`,
          geofence_id: z.id,
          latitude: packet.latitude,
          longitude: packet.longitude,
          speed_kmh: packet.speedKmh,
          event_time: packet.recordedAt,
        });
      }
    }

    if (alertsToInsert.length > 0) {
      await supabase.from("gps_alerts").insert(alertsToInsert);
    }
    if (eventsToInsert.length > 0) {
      await supabase.from("gps_events").insert(eventsToInsert);
    }

    return new Response(
      JSON.stringify({
        status: "SUCCESS",
        message: "Telemetry persisted and evaluated",
        received_at: receivedAt,
        device_id: device.id,
        vehicle_id: vehicleId,
        connection_mode: packet.connectionMode,
        satellite_provider: effectiveSatProvider,
        alerts_triggered: alertsToInsert.length,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("telemetry-ingest error:", err);
    return new Response(
      JSON.stringify({ error: err?.message || "Internal Ingestion Error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
