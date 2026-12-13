// Supabase Edge Function: Production Traccar, Teltonika & Satellite Telemetry Ingestion Gateway
// Endpoint: POST /functions/v1/telemetry-ingest
// Supports single packets OR JSON arrays of:
//  1) Traccar HTTP Forwarding ({ device, position })
//  2) Satellite / Dual-Mode Webhooks (Iridium SBD / Teltonika TSM232 / ORBCOMM OGx / Globalstar / OsmAnd)
//  3) MachineCare Canonical Telemetry JSON ({ imei / device_id, data: { ... } })
// Zero Trakzee dependency — 100% Traccar + Teltonika + Satellite native.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key, x-ingest-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const JUMP_MAX_SPEED_KMH = 220;
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const HISTORICAL_REPLAY_THRESHOLD_MS = 15 * 60 * 1000;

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
    /(iridium|t622iridium|tsm232|orbcomm|isatdata|ogx|globalstar|spot|skylo|ntn|sateliot|inmarsat|starlink)/.test(text);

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

function extractHardwareAlarms(attrs: Record<string, any>): string[] {
  const alarms = new Set<string>();
  if (attrs?.alarm) {
    for (const part of String(attrs.alarm).split(",")) {
      const clean = part.trim().toLowerCase();
      if (clean) alarms.add(clean);
    }
  }
  if (Number(attrs?.io246) === 1) alarms.add("tow");
  if (Number(attrs?.io247) >= 1) alarms.add("accident");
  if (Number(attrs?.io249) === 1) alarms.add("jamming");
  if (Number(attrs?.io252) === 1) alarms.add("powercut");
  if (Number(attrs?.io253) === 1) alarms.add("hardacceleration");
  if (Number(attrs?.io253) === 2) alarms.add("hardbraking");
  if (Number(attrs?.io253) === 3) alarms.add("hardcornering");
  return Array.from(alarms);
}

function extractHwRelayState(attrs: Record<string, any>): "cut" | "normal" | null {
  if (attrs?.blocked === true || attrs?.out1 === true || Number(attrs?.io179) === 1 || Number(attrs?.dout1) === 1) {
    return "cut";
  }
  if (attrs?.blocked === false || attrs?.out1 === false || Number(attrs?.io179) === 0 || Number(attrs?.dout1) === 0) {
    return "normal";
  }
  return null;
}

interface ParsedPacket {
  imei?: string;
  traccarDeviceId?: number;
  deviceUuid?: string;
  satelliteModemId?: string;
  protocol: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  heading: number;
  altitude: number;
  ignition: boolean;
  externalVoltageV: number | null;
  internalBatteryV: number | null;
  internalBatteryPct: number | null;
  externalPower: boolean;
  satelliteCount: number;
  gsmSignal: number | null;
  hdop: number | null;
  accuracyM: number | null;
  odometerKm: number | null;
  stepDistanceKm: number | null;
  fuelLevelLitres: number | null;
  temperatureC: number | null;
  driverRfid: string | null;
  hwRelayState: "cut" | "normal" | null;
  alarms: string[];
  address: string | null;
  recordedAt: string;
  connectionMode: "cellular" | "satellite" | "dual";
  satelliteProvider: string | null;
  rawAttributes: Record<string, any>;
}

function parseIncomingPayload(body: any, urlParams: URLSearchParams): ParsedPacket | null {
  // Format A: OsmAnd / Traccar HTTP query params
  if (urlParams.has("lat") && urlParams.has("lon") && (urlParams.has("id") || urlParams.has("imei"))) {
    const lat = Number(urlParams.get("lat"));
    const lon = Number(urlParams.get("lon"));
    const rawSpeed = Number(urlParams.get("speed") || 0);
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
    const rawOdo = urlParams.get("odometer") ? Number(urlParams.get("odometer")) : null;
    const odoUnit = urlParams.get("odometer_unit") || "";
    const odometerKm =
      rawOdo != null && Number.isFinite(rawOdo)
        ? odoUnit === "m" || rawOdo > 2000000
          ? Math.round((rawOdo / 1000) * 10) / 10
          : Math.round(rawOdo * 10) / 10
        : null;
    const extV = normalizeVoltage(urlParams.get("power") ? Number(urlParams.get("power")) : null);
    const intV = normalizeVoltage(urlParams.get("batt") ? Number(urlParams.get("batt")) : null);
    return {
      imei: (urlParams.get("id") || urlParams.get("imei") || "").trim(),
      protocol: urlParams.get("protocol") || "osmand",
      latitude: lat,
      longitude: lon,
      speedKmh,
      heading: Number(urlParams.get("bearing") || urlParams.get("heading") || 0),
      altitude: Number(urlParams.get("altitude") || 0),
      ignition: urlParams.get("ignition") === "true" || speedKmh > 3,
      externalVoltageV: extV,
      internalBatteryV: intV,
      internalBatteryPct: urlParams.get("batteryLevel") ? Math.round(Number(urlParams.get("batteryLevel"))) : null,
      externalPower: urlParams.get("charge") !== "false",
      satelliteCount: Number(urlParams.get("sat") || 0),
      gsmSignal: urlParams.get("rssi") ? Math.round(Number(urlParams.get("rssi"))) : null,
      hdop: urlParams.get("hdop") ? Number(urlParams.get("hdop")) : null,
      accuracyM: urlParams.get("accuracy") ? Number(urlParams.get("accuracy")) : null,
      odometerKm,
      stepDistanceKm: null,
      fuelLevelLitres: urlParams.get("fuel") ? Number(urlParams.get("fuel")) : null,
      temperatureC: urlParams.get("temp") ? Number(urlParams.get("temp")) : null,
      driverRfid: urlParams.get("driver") || null,
      hwRelayState: null,
      alarms: urlParams.get("alarm") ? [String(urlParams.get("alarm")).toLowerCase()] : [],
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
    const odoMeters = pickNumAttr(attrs, ["totalDistance", "io16", "odometer"]);
    const odometerKm = odoMeters != null ? Math.round((odoMeters / 1000) * 10) / 10 : null;
    const stepMeters = pickNumAttr(attrs, ["distance"]);
    const stepDistanceKm = stepMeters != null && stepMeters >= 10 && stepMeters < 150000 ? Math.round((stepMeters / 1000) * 1000) / 1000 : null;
    const { mode, provider } = detectConnectionMode(pos.protocol, dev.category, attrs);
    const rawIgnition =
      attrs.ignition != null
        ? attrs.ignition
        : attrs.acc != null
        ? attrs.acc
        : attrs.io239 != null
        ? Number(attrs.io239) > 0
        : speedKmh > 3;

    const extV = normalizeVoltage(pickNumAttr(attrs, ["power", "io66", "extBatt", "adc1"]));
    const intV = normalizeVoltage(pickNumAttr(attrs, ["battery", "io67", "intBatt"]));
    const rawPct = pickNumAttr(attrs, ["batteryLevel", "io113"]);
    const intPct =
      rawPct != null && rawPct >= 0 && rawPct <= 100
        ? Math.round(rawPct)
        : intV != null && intV > 0 && intV <= 5
        ? Math.max(0, Math.min(100, Math.round(((intV - 3.3) / 0.9) * 100)))
        : null;

    const rawHdop = pickNumAttr(attrs, ["hdop", "io182"]);
    const hdop = rawHdop != null ? Math.round((rawHdop > 20 ? rawHdop / 10 : rawHdop) * 100) / 100 : null;
    const rawGsm = pickNumAttr(attrs, ["rssi", "io21", "gsmSignal"]);
    const rawTemp = pickNumAttr(attrs, ["temp1", "temperature", "bleTemp1", "io72", "io73", "io74", "io25", "temp", "tempSensor1"]);
    const temperatureC = rawTemp != null ? Math.round((Math.abs(rawTemp) > 150 ? rawTemp / 10 : rawTemp) * 10) / 10 : null;

    const alarms = extractHardwareAlarms(attrs);
    const driverRaw =
      attrs.driverUniqueId ?? attrs.ibutton ?? attrs.rfid ?? attrs.driverId ?? attrs.io78 ?? attrs.io207;

    return {
      imei: dev.uniqueId ? String(dev.uniqueId).trim() : undefined,
      traccarDeviceId: pos.deviceId != null ? Number(pos.deviceId) : dev.id != null ? Number(dev.id) : undefined,
      protocol: String(pos.protocol || "teltonika").toLowerCase(),
      latitude: Number(pos.latitude),
      longitude: Number(pos.longitude),
      speedKmh,
      heading: Number(pos.course || 0),
      altitude: Number(pos.altitude || 0),
      ignition: Boolean(rawIgnition),
      externalVoltageV: extV,
      internalBatteryV: intV,
      internalBatteryPct: intPct,
      externalPower:
        attrs.charge !== false &&
        attrs.extPower !== false &&
        !(extV != null && extV < 5) &&
        !alarms.includes("powercut") &&
        !alarms.includes("removing") &&
        !alarms.includes("tampering") &&
        !alarms.includes("tamper"),
      satelliteCount: Number(attrs.sat ?? attrs.satellites ?? 0),
      gsmSignal: rawGsm != null ? Math.round(rawGsm) : null,
      hdop,
      accuracyM: pos.accuracy != null ? Number(pos.accuracy) : null,
      odometerKm,
      stepDistanceKm,
      fuelLevelLitres: pickNumAttr(attrs, [
        "fuel", "fuelLevel", "ioFuel", "fuel1", "lls1", "io201", "io203",
        "bleFuel1", "io270", "io273", "canFuelLevel", "fls1",
      ]),
      temperatureC,
      driverRfid: driverRaw ? String(driverRaw).trim() : null,
      hwRelayState: extractHwRelayState(attrs),
      alarms,
      address: pos.address || null,
      recordedAt: pos.deviceTime || pos.fixTime || new Date().toISOString(),
      connectionMode: mode,
      satelliteProvider: provider,
      rawAttributes: attrs,
    };
  }

  // Format C: Canonical MachineCare JSON or Satellite Webhook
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

  const extV = normalizeVoltage(pickNumAttr(d, ["external_voltage_v", "power", "io66", "battery_voltage"]));
  const intV = normalizeVoltage(pickNumAttr(d, ["internal_battery_v", "battery", "io67"]));
  const intPctRaw = pickNumAttr(d, ["internal_battery_pct", "battery_level", "batteryLevel", "io113"]);
  const alarms = extractHardwareAlarms(d);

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
    protocol: String(body.protocol || d.protocol || "teltonika").toLowerCase(),
    latitude: lat,
    longitude: lon,
    speedKmh: Math.round(speedKmh * 10) / 10,
    heading: Number(d.heading ?? d.course ?? 0),
    altitude: Number(d.altitude ?? 0),
    ignition: d.ignition != null ? Boolean(d.ignition) : speedKmh > 3,
    externalVoltageV: extV,
    internalBatteryV: intV,
    internalBatteryPct: intPctRaw != null ? Math.round(intPctRaw) : null,
    externalPower: d.external_power !== false && !alarms.includes("powercut") && !alarms.includes("tampering"),
    satelliteCount: Number(d.satellite_count ?? d.satellites ?? d.sat ?? 0),
    gsmSignal: d.gsm_signal != null ? Math.round(Number(d.gsm_signal)) : d.rssi != null ? Math.round(Number(d.rssi)) : null,
    hdop: d.hdop != null ? Number(d.hdop) : null,
    accuracyM: d.accuracy_m != null ? Number(d.accuracy_m) : null,
    odometerKm: d.odometer_km != null ? Number(d.odometer_km) : null,
    stepDistanceKm: null,
    fuelLevelLitres: d.fuel_level_litres != null ? Number(d.fuel_level_litres) : null,
    temperatureC: d.temperature_c != null ? Number(d.temperature_c) : null,
    driverRfid: d.driver_rfid ? String(d.driver_rfid) : null,
    hwRelayState: extractHwRelayState(d),
    alarms,
    address: d.address ? String(d.address) : null,
    recordedAt: d.recorded_at || d.timestamp || new Date().toISOString(),
    connectionMode: mode,
    satelliteProvider: provider,
    rawAttributes: d,
  };
}

async function processSinglePacket(
  supabase: any,
  supabaseUrl: string,
  serviceKey: string,
  envSecret: string,
  authorizedOrgId: string,
  packet: ParsedPacket,
  remoteIp: string | null
) {
  if (
    (packet.latitude === 0 && packet.longitude === 0) ||
    packet.latitude < -90 ||
    packet.latitude > 90 ||
    packet.longitude < -180 ||
    packet.longitude > 180
  ) {
    return { status: "IGNORED", reason: "Invalid or 0,0 GPS coordinate" };
  }

  // Locate registered GPS device (handles multi-tenant IMEI gracefully without PGRST116 crash)
  const devSelect = "id, organisation_id, imei, name, status, traccar_device_id, connectivity_mode, satellite_provider";
  let device: any = null;

  if (packet.imei) {
    let q = supabase.from("gps_devices").select(devSelect).eq("imei", packet.imei).order("updated_at", { ascending: false }).limit(2);
    if (authorizedOrgId !== "*") q = q.eq("organisation_id", authorizedOrgId);
    const { data } = await q;
    if (Array.isArray(data) && data.length > 0) {
      device = data.find((d: any) => d.status === "active") || data[0];
    }
  }
  if (!device && packet.traccarDeviceId != null) {
    let q = supabase.from("gps_devices").select(devSelect).eq("traccar_device_id", packet.traccarDeviceId).limit(1);
    if (authorizedOrgId !== "*") q = q.eq("organisation_id", authorizedOrgId);
    const { data } = await q;
    device = Array.isArray(data) ? data[0] : null;
  }
  if (!device && packet.satelliteModemId) {
    let q = supabase.from("gps_devices").select(devSelect).eq("satellite_modem_id", packet.satelliteModemId).limit(1);
    if (authorizedOrgId !== "*") q = q.eq("organisation_id", authorizedOrgId);
    const { data } = await q;
    device = Array.isArray(data) ? data[0] : null;
  }
  if (!device && packet.deviceUuid) {
    let q = supabase.from("gps_devices").select(devSelect).eq("id", packet.deviceUuid).limit(1);
    if (authorizedOrgId !== "*") q = q.eq("organisation_id", authorizedOrgId);
    const { data } = await q;
    device = Array.isArray(data) ? data[0] : null;
  }

  // Log unknown IMEIs into `gps_unmapped_pings` Inbox for instant field pairing!
  if (!device) {
    const imeiId = (packet.imei || packet.satelliteModemId || (packet.traccarDeviceId ? `TRACCAR-${packet.traccarDeviceId}` : "")).trim();
    if (imeiId) {
      const { data: prevUnmapped } = await supabase
        .from("gps_unmapped_pings")
        .select("hit_count")
        .eq("imei", imeiId)
        .maybeSingle();

      await supabase.from("gps_unmapped_pings").upsert(
        {
          imei: imeiId,
          organisation_id: authorizedOrgId !== "*" ? authorizedOrgId : null,
          protocol: packet.protocol,
          remote_ip: remoteIp,
          latitude: packet.latitude,
          longitude: packet.longitude,
          speed_kmh: packet.speedKmh,
          heading: packet.heading,
          ignition: packet.ignition,
          external_voltage_v: packet.externalVoltageV,
          internal_battery_v: packet.internalBatteryV,
          internal_battery_pct: packet.internalBatteryPct,
          satellite_count: packet.satelliteCount,
          gsm_signal: packet.gsmSignal,
          hdop: packet.hdop,
          raw_attributes: packet.rawAttributes,
          last_seen_at: packet.recordedAt,
          hit_count: Number(prevUnmapped?.hit_count || 0) + 1,
        },
        { onConflict: "imei" }
      );
    }

    return {
      status: "UNMAPPED",
      message: "Telemetry authenticated and logged to Unmapped IMEI Inbox. Pair tracker in /gps/devices.",
      identifier: packet.imei || packet.satelliteModemId || packet.traccarDeviceId || packet.deviceUuid,
    };
  }

  // Honor suspended/decommissioned trackers — never reactivate!
  if (device.status === "suspended" || device.status === "decommissioned") {
    return {
      status: "SUSPENDED",
      message: "Device is suspended/decommissioned; telemetry ignored.",
      device_id: device.id,
    };
  }

  // Find active vehicle assignment
  const { data: assignment } = await supabase
    .from("vehicle_gps_assignments")
    .select("vehicle_id")
    .eq("device_id", device.id)
    .eq("status", "active")
    .maybeSingle();

  if (!assignment?.vehicle_id) {
    // Still record heartbeat + unmapped ping so technician sees live I/O while commissioning
    await supabase
      .from("gps_devices")
      .update({
        last_communication_at: packet.recordedAt,
        last_raw_attributes: packet.rawAttributes,
        ...(packet.traccarDeviceId != null && !device.traccar_device_id ? { traccar_device_id: packet.traccarDeviceId } : {}),
      })
      .eq("id", device.id);

    if (device.imei) {
      await supabase.from("gps_unmapped_pings").upsert(
        {
          imei: device.imei,
          organisation_id: device.organisation_id,
          protocol: packet.protocol,
          remote_ip: remoteIp,
          latitude: packet.latitude,
          longitude: packet.longitude,
          speed_kmh: packet.speedKmh,
          heading: packet.heading,
          ignition: packet.ignition,
          external_voltage_v: packet.externalVoltageV,
          internal_battery_v: packet.internalBatteryV,
          internal_battery_pct: packet.internalBatteryPct,
          satellite_count: packet.satelliteCount,
          gsm_signal: packet.gsmSignal,
          hdop: packet.hdop,
          raw_attributes: packet.rawAttributes,
          last_seen_at: packet.recordedAt,
          resolved_device_id: device.id,
        },
        { onConflict: "imei" }
      );
    }

    return {
      status: "HEARTBEAT_ONLY",
      message: "Device heartbeat recorded; assign tracker to a vehicle in /gps/devices.",
      device_id: device.id,
    };
  }

  const vehicleId = assignment.vehicle_id;
  const orgId = device.organisation_id;

  // Verify assigned vehicle belongs to device org
  const { data: ownedVehicle } = await supabase
    .from("machines")
    .select("id")
    .eq("id", vehicleId)
    .eq("organisation_id", orgId)
    .maybeSingle();

  if (!ownedVehicle) {
    return { status: "FORBIDDEN", error: "Assigned vehicle does not belong to GPS device organisation." };
  }

  // Fetch previous position, org rules, and persisted vehicle state in parallel
  const [{ data: prevPos }, { data: rulesRow }, { data: vState }] = await Promise.all([
    supabase
      .from("latest_vehicle_positions")
      .select("latitude, longitude, recorded_at, fuel_level_litres, connection_mode, speed_kmh, ignition")
      .eq("vehicle_id", vehicleId)
      .maybeSingle(),
    supabase
      .from("gps_alert_rules")
      .select("*")
      .eq("organisation_id", orgId)
      .maybeSingle(),
    supabase
      .from("gps_vehicle_state")
      .select("inside_geofence_ids, last_ignition, last_fuel_litres, idle_started_at")
      .eq("vehicle_id", vehicleId)
      .maybeSingle(),
  ]);

  const rules = {
    overspeed_heavy_kmh: Number(rulesRow?.overspeed_heavy_kmh ?? 80),
    fuel_drop_litres: Number(rulesRow?.fuel_drop_litres ?? 25),
    low_external_12v: Number(rulesRow?.low_external_12v ?? 11.5),
    low_external_24v: Number(rulesRow?.low_external_24v ?? 23.0),
    low_internal_v: Number(rulesRow?.low_internal_v ?? 3.65),
    curfew_enabled: Boolean(rulesRow?.curfew_enabled),
    curfew_start_hour: Number(rulesRow?.curfew_start_hour ?? 22),
    curfew_end_hour: Number(rulesRow?.curfew_end_hour ?? 5),
    sms_enabled: rulesRow?.sms_enabled !== false,
    sms_recipients: Array.isArray(rulesRow?.sms_recipients) ? rulesRow.sms_recipients : [],
  };

  const packetMs = new Date(packet.recordedAt).getTime();
  const prevMs = prevPos?.recorded_at ? new Date(prevPos.recorded_at).getTime() : null;
  const isOutOfOrder = Boolean(prevMs != null && Number.isFinite(packetMs) && packetMs < prevMs);
  const isHistoricalReplay =
    isOutOfOrder || (Number.isFinite(packetMs) && Date.now() - packetMs > HISTORICAL_REPLAY_THRESHOLD_MS);

  // Multipath jump check (forward-in-time only) + leg distance calculation
  let legDistanceKm = packet.stepDistanceKm ?? 0;
  let deltaSeconds = 0;
  if (
    !isOutOfOrder &&
    prevPos?.latitude != null &&
    prevPos?.longitude != null &&
    prevMs != null &&
    Number.isFinite(packetMs)
  ) {
    const dtSec = Math.max((packetMs - prevMs) / 1000, 1);
    const distKm = haversineKm(Number(prevPos.latitude), Number(prevPos.longitude), packet.latitude, packet.longitude);
    const impliedSpeed = (distKm / dtSec) * 3600;
    if (distKm > 20 && impliedSpeed > JUMP_MAX_SPEED_KMH) {
      return {
        status: "REJECTED_MULTIPATH",
        reason: `Rejected implausible GPS jump (${distKm.toFixed(1)} km in ${dtSec.toFixed(0)}s)`,
      };
    }
    if (distKm >= 0.01 && distKm < 150) {
      legDistanceKm = Math.round(distKm * 1000) / 1000;
    }
    if (dtSec <= 1800) deltaSeconds = Math.round(dtSec);
  }

  const motionStatus = packet.speedKmh > 3 ? "moving" : packet.ignition ? "idling" : "stopped";
  const effectiveSatProvider =
    packet.satelliteProvider ||
    (packet.connectionMode === "satellite" ? device.satellite_provider || "Satellite Link" : null);
  const persistedAttrs = isHistoricalReplay
    ? { ...packet.rawAttributes, _blackbox_replay: true }
    : packet.rawAttributes;

  // ATOMIC INGESTION RPC:
  // Handles breadcrumb dedup, monotonic latest_vehicle_positions (preserving engine_immobilized!),
  // black-box distance crediting, EAT daily rollups, and gps_trips segmentation in ONE DB call!
  const { data: rpcRes, error: rpcErr } = await supabase.rpc("ingest_gps_telemetry_point", {
    p_organisation_id: orgId,
    p_vehicle_id: vehicleId,
    p_device_id: device.id,
    p_latitude: packet.latitude,
    p_longitude: packet.longitude,
    p_speed_kmh: packet.speedKmh,
    p_heading: packet.heading,
    p_altitude: packet.altitude,
    p_ignition: packet.ignition,
    p_motion_status: motionStatus,
    p_external_power_connected: packet.externalPower,
    p_external_voltage_v: packet.externalVoltageV,
    p_internal_battery_v: packet.internalBatteryV,
    p_internal_battery_pct: packet.internalBatteryPct,
    p_satellite_count: packet.satelliteCount,
    p_gsm_signal: packet.gsmSignal,
    p_hdop: packet.hdop,
    p_accuracy_m: packet.accuracyM,
    p_hardware_odometer_km: packet.odometerKm,
    p_leg_distance_km: legDistanceKm,
    p_delta_seconds: deltaSeconds,
    p_fuel_level_litres: packet.fuelLevelLitres,
    p_temperature_c: packet.temperatureC,
    p_driver_rfid: packet.driverRfid,
    p_address: packet.address,
    p_connection_mode: packet.connectionMode,
    p_satellite_provider: effectiveSatProvider,
    p_recorded_at: packet.recordedAt,
    p_raw_attributes: persistedAttrs,
    p_hw_relay_state: packet.hwRelayState,
    p_is_overspeed: packet.speedKmh > rules.overspeed_heavy_kmh,
  });

  if (rpcErr) {
    throw new Error(`ingest_gps_telemetry_point RPC failed: ${rpcErr.message}`);
  }

  // If out-of-order black-box replay, NEVER overwrite device last_communication_at or live position!
  if (isOutOfOrder || rpcRes?.is_out_of_order) {
    return {
      status: "SUCCESS_HISTORICAL_REPLAY",
      device_id: device.id,
      vehicle_id: vehicleId,
      recorded_at: packet.recordedAt,
      alerts_triggered: 0,
    };
  }

  // Update device heartbeat (only for newer fixes, honoring suspended status) & machines lightweight snapshot
  await Promise.all([
    supabase
      .from("gps_devices")
      .update({
        last_communication_at: packet.recordedAt,
        status: "active",
        last_raw_attributes: persistedAttrs,
        ...(packet.traccarDeviceId != null && !device.traccar_device_id
          ? { traccar_device_id: packet.traccarDeviceId }
          : {}),
      })
      .eq("id", device.id)
      .neq("status", "suspended")
      .neq("status", "decommissioned"),
    supabase
      .from("machines")
      .update({
        telematics_latitude: packet.latitude,
        telematics_longitude: packet.longitude,
        telematics_speed: packet.speedKmh,
        telematics_ignition: packet.ignition,
        telematics_battery_volt: packet.externalVoltageV ?? packet.internalBatteryV,
        telematics_last_at: packet.recordedAt,
        telematics_raw: {
          heading: packet.heading,
          motion_status: motionStatus,
          satellites: packet.satelliteCount,
          gsm_signal: packet.gsmSignal,
          hdop: packet.hdop,
          external_power: packet.externalPower,
          external_voltage_v: packet.externalVoltageV,
          internal_battery_v: packet.internalBatteryV,
          internal_battery_pct: packet.internalBatteryPct,
          engine_immobilized: Boolean(rpcRes?.engine_immobilized),
          relay_output: rpcRes?.relay_output_state || "normal",
          connection_mode: packet.connectionMode,
          satellite_provider: effectiveSatProvider,
          fuel_level_litres: packet.fuelLevelLitres,
          temperature_c: packet.temperatureC,
        },
      })
      .eq("id", vehicleId),
  ]);

  if (isHistoricalReplay) {
    return {
      status: "SUCCESS_BUFFERED_SYNC",
      device_id: device.id,
      vehicle_id: vehicleId,
      recorded_at: packet.recordedAt,
      alerts_triggered: 0,
    };
  }

  // Full Alert & Geofence Evaluation (Entry, Exit, Dwell Visits, Speed, SOS, Tamper, Jamming, Battery, Fuel, Curfew)
  const cutoffIso = new Date(Date.now() - ALERT_COOLDOWN_MS).toISOString();
  const [{ data: recentAlerts }, { data: zones }] = await Promise.all([
    supabase.from("gps_alerts").select("alert_type").eq("vehicle_id", vehicleId).gte("event_time", cutoffIso),
    supabase.from("geofences").select("*").eq("organisation_id", orgId).eq("active", true),
  ]);

  const recentTypes = new Set((recentAlerts || []).map((a: any) => a.alert_type));
  const alertsToInsert: any[] = [];
  const eventsToInsert: any[] = [];
  const alarms = new Set(packet.alarms);

  // Ignition ON/OFF transition
  const prevIgn = vState?.last_ignition ?? prevPos?.ignition;
  if (prevIgn != null && Boolean(prevIgn) !== packet.ignition) {
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: packet.ignition ? "ignition_on" : "ignition_off",
      title: packet.ignition ? "Ignition Turned ON" : "Ignition Turned OFF",
      description: packet.ignition ? "Engine ignition switched ON" : "Engine ignition switched OFF",
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      event_time: packet.recordedAt,
    });
  }

  // Road Overspeed
  if (packet.speedKmh > rules.overspeed_heavy_kmh && !recentTypes.has("overspeed")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "overspeed",
      severity: packet.speedKmh > rules.overspeed_heavy_kmh + 20 ? "critical" : "warning",
      title: `Overspeed Detected: ${Math.round(packet.speedKmh)} km/h`,
      message: `Vehicle exceeded ${rules.overspeed_heavy_kmh} km/h limit (${Math.round(packet.speedKmh)} km/h).`,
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
      description: `${Math.round(packet.speedKmh)} km/h (limit ${rules.overspeed_heavy_kmh} km/h)`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      event_time: packet.recordedAt,
    });
  }

  // Power Cut & Tamper
  const isTamper = alarms.has("tamper") || alarms.has("tampering") || alarms.has("removing");
  if ((!packet.externalPower || isTamper) && !recentTypes.has("power_cut") && !recentTypes.has("tamper")) {
    const type = isTamper ? "tamper" : "power_cut";
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: type,
      severity: "critical",
      title: isTamper ? "Tracker Tamper / Unplug Alert" : "Tracker Power Disconnected",
      message: `External 12V/24V vehicle power removed or cut.${packet.internalBatteryV ? ` Backup cell: ${packet.internalBatteryV.toFixed(2)}V.` : ""}`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: type,
      title: isTamper ? "Tracker Tampering" : "External Power Cut",
      description: "Main 12V/24V supply removed",
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
  }

  // SOS Panic, Jamming, Crash, Tow
  if (alarms.has("sos") && !recentTypes.has("sos_panic")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "sos_panic",
      severity: "critical",
      title: "EMERGENCY SOS PANIC TRIGGERED",
      message: "Driver triggered cabin SOS panic button. Immediate response required.",
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: "sos_panic",
      title: "SOS Panic Triggered",
      description: "Emergency SOS button pressed",
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      event_time: packet.recordedAt,
    });
  }
  if (alarms.has("jamming") && !recentTypes.has("jamming")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "jamming",
      severity: "critical",
      title: "GSM / GPS Jamming Detected",
      message: "Hardware anti-jamming sensor triggered near vehicle.",
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
  }
  if (alarms.has("accident") && !recentTypes.has("accident")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "accident",
      severity: "critical",
      title: "Impact / Crash Detected",
      message: "Accelerometer detected severe impact.",
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
  }
  if ((alarms.has("hardbraking") || alarms.has("braking")) && !recentTypes.has("harsh_braking")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "harsh_braking",
      severity: "warning",
      title: "Harsh Braking Detected",
      message: `Sudden deceleration at ${Math.round(packet.speedKmh)} km/h.`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: "harsh_braking",
      title: "Harsh Braking",
      description: `Sudden braking at ${Math.round(packet.speedKmh)} km/h`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      event_time: packet.recordedAt,
    });
  }
  if ((alarms.has("hardacceleration") || alarms.has("acceleration")) && !recentTypes.has("harsh_acceleration")) {
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: "harsh_acceleration",
      title: "Harsh Acceleration",
      description: `Aggressive acceleration at ${Math.round(packet.speedKmh)} km/h`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      speed_kmh: packet.speedKmh,
      event_time: packet.recordedAt,
    });
  }

  // Dual Voltage Low Battery Monitoring
  const extV = packet.externalVoltageV;
  const lowExt =
    extV != null && extV >= 5 && ((extV < 18 && extV < rules.low_external_12v) || (extV >= 18 && extV < rules.low_external_24v));
  const lowInt =
    (packet.internalBatteryV != null && packet.internalBatteryV > 0 && packet.internalBatteryV < rules.low_internal_v) ||
    (packet.internalBatteryPct != null && packet.internalBatteryPct > 0 && packet.internalBatteryPct <= 15);
  if ((lowExt || lowInt) && !recentTypes.has("low_battery")) {
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "low_battery",
      severity: "warning",
      title: lowExt ? `Low Vehicle Battery (${extV?.toFixed(1)}V)` : "Low Tracker Backup Battery",
      message: lowExt
        ? `Main vehicle power dropped to ${extV?.toFixed(2)}V.`
        : `Internal backup cell dropped to ${packet.internalBatteryV ? `${packet.internalBatteryV.toFixed(2)}V` : `${packet.internalBatteryPct}%`}.`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
  }

  // Fuel Theft Drop
  const prevFuel = vState?.last_fuel_litres ?? prevPos?.fuel_level_litres;
  if (
    packet.fuelLevelLitres != null &&
    prevFuel != null &&
    packet.speedKmh <= 3 &&
    Number(prevFuel) - packet.fuelLevelLitres >= rules.fuel_drop_litres &&
    !recentTypes.has("fuel_theft_drop")
  ) {
    const dropped = Math.round((Number(prevFuel) - packet.fuelLevelLitres) * 10) / 10;
    alertsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      alert_type: "fuel_theft_drop",
      severity: "critical",
      title: `Possible Fuel Theft: -${dropped} L Sudden Drop`,
      message: `Fuel dropped ${dropped} L while stationary (${prevFuel} L -> ${packet.fuelLevelLitres} L).`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
    eventsToInsert.push({
      organisation_id: orgId,
      vehicle_id: vehicleId,
      device_id: device.id,
      event_type: "fuel_theft_drop",
      title: "Fuel Theft / Sudden Drop",
      description: `Dropped ${dropped} L while stationary`,
      latitude: packet.latitude,
      longitude: packet.longitude,
      event_time: packet.recordedAt,
    });
  }

  // Curfew Check (EAT = UTC+3)
  if (rules.curfew_enabled && packet.speedKmh >= 5 && !recentTypes.has("curfew_violation")) {
    const eatHour = (new Date(packet.recordedAt).getUTCHours() + 3) % 24;
    const inCurfew =
      rules.curfew_start_hour > rules.curfew_end_hour
        ? eatHour >= rules.curfew_start_hour || eatHour < rules.curfew_end_hour
        : eatHour >= rules.curfew_start_hour && eatHour < rules.curfew_end_hour;
    if (inCurfew) {
      alertsToInsert.push({
        organisation_id: orgId,
        vehicle_id: vehicleId,
        device_id: device.id,
        alert_type: "curfew_violation",
        severity: "warning",
        title: `Night Curfew Movement (${String(eatHour).padStart(2, "0")}:00 EAT)`,
        message: `Vehicle moving at ${Math.round(packet.speedKmh)} km/h during curfew hours.`,
        latitude: packet.latitude,
        longitude: packet.longitude,
        event_time: packet.recordedAt,
      });
    }
  }

  // Persistent Geofence Entry, Exit, Dwell Visits & Per-Zone Speed Limit!
  if (Array.isArray(zones) && zones.length > 0) {
    const prevInsideSet = new Set<string>(Array.isArray(vState?.inside_geofence_ids) ? vState.inside_geofence_ids : []);
    const hasSeededState = Boolean(vState);
    const nextInsideSet = new Set<string>();
    let stateChanged = false;

    for (const z of zones) {
      const isInside =
        z.geofence_type === "circle" && z.center_latitude != null && z.center_longitude != null
          ? haversineKm(packet.latitude, packet.longitude, Number(z.center_latitude), Number(z.center_longitude)) <=
            Number(z.radius_meters || 500) / 1000
          : z.geofence_type === "polygon" && Array.isArray(z.polygon_coordinates)
          ? pointInPolygon(packet.latitude, packet.longitude, z.polygon_coordinates)
          : false;

      if (isInside) nextInsideSet.add(z.id);
      const wasInside = prevInsideSet.has(z.id);

      if (hasSeededState && isInside && !wasInside) {
        stateChanged = true;
        eventsToInsert.push({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          device_id: device.id,
          event_type: "geofence_enter",
          geofence_id: z.id,
          title: `Entered Geofence: ${z.name}`,
          description: `Entered '${z.name}'`,
          latitude: packet.latitude,
          longitude: packet.longitude,
          speed_kmh: packet.speedKmh,
          event_time: packet.recordedAt,
        });
        await supabase.from("gps_geofence_visits").insert({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          geofence_id: z.id,
          geofence_name: z.name,
          entered_at: packet.recordedAt,
          entry_lat: packet.latitude,
          entry_lng: packet.longitude,
        });
        if (z.entry_alert) {
          alertsToInsert.push({
            organisation_id: orgId,
            vehicle_id: vehicleId,
            device_id: device.id,
            alert_type: "geofence_enter",
            severity: "info",
            title: `Entered Geofence: ${z.name}`,
            message: `Vehicle entered '${z.name}'.`,
            latitude: packet.latitude,
            longitude: packet.longitude,
            event_time: packet.recordedAt,
          });
        }
      } else if (hasSeededState && !isInside && wasInside) {
        stateChanged = true;
        eventsToInsert.push({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          device_id: device.id,
          event_type: "geofence_exit",
          geofence_id: z.id,
          title: `Exited Geofence: ${z.name}`,
          description: `Exited '${z.name}'`,
          latitude: packet.latitude,
          longitude: packet.longitude,
          speed_kmh: packet.speedKmh,
          event_time: packet.recordedAt,
        });
        const { data: openVisit } = await supabase
          .from("gps_geofence_visits")
          .select("id, entered_at")
          .eq("vehicle_id", vehicleId)
          .eq("geofence_id", z.id)
          .is("exited_at", null)
          .order("entered_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (openVisit?.id) {
          const dwellMins = Math.max(
            0,
            Math.round(((new Date(packet.recordedAt).getTime() - new Date(openVisit.entered_at).getTime()) / 60000) * 10) / 10
          );
          await supabase
            .from("gps_geofence_visits")
            .update({ exited_at: packet.recordedAt, dwell_minutes: dwellMins, exit_lat: packet.latitude, exit_lng: packet.longitude })
            .eq("id", openVisit.id);
        }
        if (z.exit_alert) {
          alertsToInsert.push({
            organisation_id: orgId,
            vehicle_id: vehicleId,
            device_id: device.id,
            alert_type: "geofence_exit",
            severity: "warning",
            title: `Exited Geofence: ${z.name}`,
            message: `Vehicle departed from '${z.name}'.`,
            latitude: packet.latitude,
            longitude: packet.longitude,
            event_time: packet.recordedAt,
          });
        }
      }

      if (isInside && z.speed_limit_kmh != null && packet.speedKmh > Number(z.speed_limit_kmh) && !recentTypes.has("geofence_overspeed")) {
        alertsToInsert.push({
          organisation_id: orgId,
          vehicle_id: vehicleId,
          device_id: device.id,
          alert_type: "geofence_overspeed",
          severity: "warning",
          title: `Zone Speed Breach in ${z.name} (${Math.round(packet.speedKmh)} km/h)`,
          message: `Drove ${Math.round(packet.speedKmh)} km/h inside '${z.name}' (limit ${z.speed_limit_kmh} km/h).`,
          latitude: packet.latitude,
          longitude: packet.longitude,
          event_time: packet.recordedAt,
        });
      }
    }

    if (!hasSeededState || stateChanged) {
      await supabase
        .from("gps_vehicle_state")
        .update({ inside_geofence_ids: Array.from(nextInsideSet), updated_at: new Date().toISOString() })
        .eq("vehicle_id", vehicleId);
    }
  }

  if (alertsToInsert.length > 0) {
    const { error: aErr } = await supabase.from("gps_alerts").insert(alertsToInsert);
    if (!aErr && rules.sms_enabled) {
      for (const crit of alertsToInsert.filter((a) => a.severity === "critical")) {
        const { data: notifRow } = await supabase
          .from("maintenance_notifications")
          .insert({
            organisation_id: orgId,
            machine_id: vehicleId,
            title: crit.title,
            description: crit.message,
            severity: "critical",
            status: "open",
          })
          .select("id")
          .maybeSingle();

        await fetch(`${supabaseUrl}/functions/v1/notify-critical-notification-sms`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            ...(envSecret ? { "x-ingest-secret": envSecret } : {}),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            notificationId: notifRow?.id,
            organisation_id: orgId,
            vehicle_id: vehicleId,
            alert_type: crit.alert_type,
            title: crit.title,
            message: crit.message,
            severity: "critical",
            recipients: rules.sms_recipients,
          }),
        }).catch(() => {});
      }
    }
  }
  if (eventsToInsert.length > 0) {
    await supabase.from("gps_events").insert(eventsToInsert);
  }

  return {
    status: "SUCCESS",
    device_id: device.id,
    vehicle_id: vehicleId,
    connection_mode: packet.connectionMode,
    new_odometer_km: rpcRes?.new_odometer_km ?? null,
    alerts_triggered: alertsToInsert.length,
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
    let matchedKeyId: string | null = null;

    if (envSecret && apiKey && apiKey === envSecret) {
      authorizedOrgId = "*";
    } else if (apiKey && apiKey.length >= 16) {
      const hashedKey = await sha256Hex(apiKey);
      // FIXED: Query actual column `key_hash` only (no nonexistent `api_key_hash`) + case-insensitive status + expiry check!
      const { data: keyRow, error: keyErr } = await supabase
        .from("connected_api_keys")
        .select("id, organisation_id, status, expires_at")
        .eq("key_hash", hashedKey)
        .ilike("status", "active")
        .maybeSingle();

      if (!keyErr && keyRow?.organisation_id) {
        const isExpired = keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now();
        if (!isExpired) {
          authorizedOrgId = keyRow.organisation_id;
          matchedKeyId = keyRow.id;
        }
      }
    }

    if (!authorizedOrgId) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: valid X-API-Key or x-ingest-secret required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (matchedKeyId) {
      await supabase
        .from("connected_api_keys")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", matchedKeyId);
    }

    const remoteIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const rawBody = req.method === "POST" ? await req.json().catch(() => ({})) : {};

    // Support JSON array batch payloads as well as single packets
    const items = Array.isArray(rawBody) ? rawBody : [rawBody];
    const results: any[] = [];

    for (const item of items) {
      const packet = parseIncomingPayload(item, url.searchParams);
      if (!packet) {
        results.push({ status: "BAD_REQUEST", error: "Missing valid lat/lng or device identifier" });
        continue;
      }
      const res = await processSinglePacket(
        supabase,
        supabaseUrl,
        serviceKey,
        envSecret,
        authorizedOrgId,
        packet,
        remoteIp
      );
      results.push(res);
    }

    if (items.length === 1) {
      const single = results[0];
      const httpCode =
        single.status === "BAD_REQUEST"
          ? 400
          : single.status === "FORBIDDEN"
          ? 403
          : single.status === "UNMAPPED"
          ? 202
          : 200;
      return new Response(JSON.stringify(single), {
        status: httpCode,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        status: "BATCH_PROCESSED",
        count: results.length,
        results,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("Telemetry Ingest Error:", err);
    return new Response(
      JSON.stringify({ error: err?.message || "Internal ingestion error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
