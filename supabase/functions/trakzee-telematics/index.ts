// Supabase Edge Function: Trakzee Telematics & Live GPS Fleet Sync
// Bridges MachineCare with Trakzee Webservice API for Logistixwave Tanzania Limited
// Security Hardened: HTTPS Auto-probe, 30s Cooldown Rate-limiting, Input Sanitization

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface TrakzeeVehicleData {
  Vehicle_Name?: string;
  Vehicle_No?: string;
  Company?: string;
  Latitude?: string;
  Longitude?: string;
  GPS?: string;
  Speed?: string;
  Imeino?: string;
  Odometer?: string;
  IGN?: string;
  Status?: string;
  battery_percentage?: number;
  ExternalVolt?: string;
  DeviceModel?: string;
  GPSActualTime?: string;
  Datetime?: string;
  Angle?: string;
  [key: string]: any;
}

// Sanitize alphanumeric / standard symbols to prevent injection
function sanitizeString(str: string | null | undefined, maxLen = 120): string {
  if (!str) return "";
  return str.replace(/[\r\n\t\0<>"']/g, "").trim().substring(0, maxLen);
}

// Clean plate numbers (e.g. "T 123 ABC" -> "T123ABC")
function normalizePlate(plate: string | null | undefined): string {
  if (!plate) return "";
  return plate.replace(/[\s\-_]/g, "").toUpperCase();
}

// Normalize telematics status to Running | Idle | Inactive | Stopped
function normalizeTelematicsStatus(
  rawStatus?: string | null,
  speed?: number | null,
  ignition?: boolean | null,
  lastAt?: string | null,
  hasGps?: boolean | null
): "Running" | "Idle" | "Inactive" | "Stopped" {
  if (rawStatus) {
    const s = String(rawStatus).trim().toLowerCase();
    if (s === "running" || s === "moving") return "Running";
    if (s === "idle" || s === "idling") return "Idle";
    if (s === "inactive" || s === "offline" || s === "nodata" || s === "no_data") return "Inactive";
    if (s === "stopped" || s === "parked") return "Stopped";
  }

  if (hasGps === false && (!lastAt || isNaN(Date.parse(lastAt)))) {
    return "Inactive";
  }
  if (lastAt) {
    const timeDiff = Date.now() - new Date(lastAt).getTime();
    if (timeDiff > 24 * 60 * 60 * 1000) {
      return "Inactive";
    }
  }
  const spd = Number(speed || 0);
  if (spd > 0) return "Running";
  if (ignition) return "Idle";
  return "Stopped";
}

// Convert raw odometer to km (Trakzee can report in meters or km depending on device profile)
function parseOdometerKm(rawOdo: string | number | undefined): number | null {
  if (rawOdo === undefined || rawOdo === null || rawOdo === "--" || rawOdo === "") return null;
  const num = Number(rawOdo);
  if (isNaN(num) || num <= 0) return null;
  // If reading is greater than 1,000,000 it is reported in meters (e.g. 9050007 m = 9,050 km)
  if (num > 1000000) {
    return Math.round(num / 1000);
  }
  return Math.round(num);
}

const DEFAULT_VEHICLE_SERVICE_INTERVAL_KM = 4500;

function getPmAutoWoThresholdKm(intervalKm: number): number {
  if (!intervalKm || intervalKm <= 0) return 450;
  return Math.min(500, Math.max(200, Math.round(intervalKm * 0.1)));
}

function parseTrakzeeNumber(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || s === "--" || s.toLowerCase() === "na" || s.toLowerCase() === "n/a" || s.toLowerCase() === "null" || s === "-") {
    return null;
  }
  const cleaned = s.replace(/[^\d.-]/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseTrakzeeString(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  const low = s.toLowerCase();
  if (!s || s === "--" || s === "-" || low === "na" || low === "n/a" || low === "null" || low === "none" || low === "undefined") {
    return null;
  }
  return s;
}

function parseTrakzeeBool(val: unknown): boolean | null {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  const s = parseTrakzeeString(val);
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === "on" || low === "1" || low === "true" || low === "yes" || low === "active" || low === "open" || low === "connected") {
    return true;
  }
  if (low === "off" || low === "0" || low === "false" || low === "no" || low === "inactive" || low === "closed" || low === "disconnected") {
    return false;
  }
  return null;
}

function parseTrakzeeDateIso(val: unknown, fallbackIso: string): string {
  if (val === undefined || val === null) return fallbackIso;
  if (typeof val === "number" && Number.isFinite(val)) {
    const ms = val > 1e12 ? val : val * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString();
  }
  const s = parseTrakzeeString(val);
  if (!s) return fallbackIso;
  // Support DD-MM-YYYY HH:mm:ss (common on Uffizio/Trakzee servers)
  const dmyMatch = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dmyMatch) {
    const [, dd, mm, yyyy, hh = "00", mi = "00", ss = "00"] = dmyMatch;
    const isoCandidate = `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}Z`;
    const parsed = new Date(isoCandidate);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  // Support YYYY-MM-DD HH:mm:ss
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(" ", "T") : s;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? fallbackIso : parsed.toISOString();
}

function parseTrakzeeDurationMinutes(val: unknown): number | null {
  const s = parseTrakzeeString(val);
  if (!s) return null;
  // HH:MM:SS or HH:MM
  const hms = s.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
  if (hms) {
    const hours = Number(hms[1]);
    const mins = Number(hms[2]);
    const secs = Number(hms[3] || 0);
    return Math.round(hours * 60 + mins + secs / 60);
  }
  // e.g. "2 hr 15 min", "1d 3h 20m", "45 mins"
  let total = 0;
  let matched = false;
  const days = s.match(/(\d+)\s*(?:d|day|days)/i);
  const hrs = s.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)/i);
  const mins = s.match(/(\d+)\s*(?:m|min|mins|minute|minutes)/i);
  if (days) { total += Number(days[1]) * 1440; matched = true; }
  if (hrs) { total += Number(hrs[1]) * 60; matched = true; }
  if (mins) { total += Number(mins[1]); matched = true; }
  if (matched) return total;
  const numeric = Number(s);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return numeric > 600 ? Math.round(numeric / 60) : Math.round(numeric);
  }
  return null;
}

function formatTrakzeeDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function cleanTrakzeeDriverName(tVehicle: Record<string, any>): string | null {
  const parts = [
    parseTrakzeeString(tVehicle.Driver_First_Name),
    parseTrakzeeString(tVehicle.Driver_Middle_Name),
    parseTrakzeeString(tVehicle.Driver_Last_Name),
  ].filter(Boolean) as string[];
  const raw = parts.length > 0
    ? parts.join(" ")
    : parseTrakzeeString(tVehicle.Driver_Name || tVehicle.driver || tVehicle.DriverName);
  if (!raw) return null;
  const uniqueWords: string[] = [];
  for (const w of raw.split(/\s+/).filter(Boolean)) {
    if (!uniqueWords.some((e) => e.toLowerCase() === w.toLowerCase())) {
      uniqueWords.push(w);
    }
  }
  return uniqueWords
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ") || null;
}

function extractExtendedTelematics(tVehicle: Record<string, any>, nowIso: string) {
  const canOdo = parseOdometerKm(tVehicle.can_odometer ?? tVehicle.CAN_Odometer);
  const gpsOdo = parseOdometerKm(tVehicle.Odometer ?? tVehicle.odometer);
  const odoKm = canOdo ?? gpsOdo;
  const speed = parseTrakzeeNumber(tVehicle.Speed ?? tVehicle.speed) ?? 0;
  const lat = parseTrakzeeNumber(tVehicle.Latitude ?? tVehicle.latitude);
  const lng = parseTrakzeeNumber(tVehicle.Longitude ?? tVehicle.longitude);
  const ignParsed = parseTrakzeeBool(tVehicle.IGN ?? tVehicle.Ignition ?? tVehicle.ignition);
  const ign = ignParsed ?? false;
  const volt = parseTrakzeeNumber(tVehicle.ExternalVolt ?? tVehicle.external_volt ?? tVehicle.Power ?? tVehicle.Voltage);
  const batteryPct = parseTrakzeeNumber(
    tVehicle.battery_percentage ?? tVehicle.InternalBattery ?? tVehicle.Battery ?? tVehicle.battery_pct
  );
  const location = parseTrakzeeString(tVehicle.Location ?? tVehicle.location ?? tVehicle.Address);
  const driverName = cleanTrakzeeDriverName(tVehicle);
  const heading = parseTrakzeeNumber(tVehicle.Angle ?? tVehicle.Heading ?? tVehicle.angle);
  const deviceModel = parseTrakzeeString(tVehicle.DeviceModel ?? tVehicle.device_model) || "GPS";
  const gpsTime = parseTrakzeeDateIso(
    tVehicle.GPSActualTime ?? tVehicle.Datetime ?? tVehicle.datetime ?? tVehicle.GPS_Time,
    nowIso
  );
  const gpsFix = parseTrakzeeBool(tVehicle.GPS ?? tVehicle.GPS_Status ?? tVehicle.gps_fix);
  const todayDistanceKm = parseTrakzeeNumber(
    tVehicle.TodayDistance ?? tVehicle.TodaysDistance ?? tVehicle.Today_Distance ?? tVehicle.DailyDistance ?? tVehicle.Distance
  );
  const fuelLevel = parseTrakzeeNumber(tVehicle.Fuel ?? tVehicle.FuelLevel ?? tVehicle.Fuel_Level ?? tVehicle.fuel_level);
  const temperatureC = parseTrakzeeNumber(tVehicle.Temperature ?? tVehicle.Temp ?? tVehicle.Temp1 ?? tVehicle.Temperature1);
  const acStatus = parseTrakzeeBool(tVehicle.AC ?? tVehicle.Ac ?? tVehicle.AC_Status);
  const doorStatus = parseTrakzeeString(tVehicle.Door ?? tVehicle.Door_Status);
  const immobilizer = parseTrakzeeBool(tVehicle.Immobilizer ?? tVehicle.Relay);
  const satellites = parseTrakzeeNumber(tVehicle.Satellites ?? tVehicle.GPS_Satellites ?? tVehicle.NoOfSatellites);
  const signalStrength = parseTrakzeeNumber(tVehicle.Signal ?? tVehicle.GSM_Signal ?? tVehicle.GsmSignal);
  const poi = parseTrakzeeString(tVehicle.POI ?? tVehicle.Poi ?? tVehicle.Geofence ?? tVehicle.GeofenceName ?? tVehicle.Zone);
  const idleDuration = parseTrakzeeString(tVehicle.IdleTime ?? tVehicle.IdleDuration ?? tVehicle.Idle_Time);
  const stopDuration = parseTrakzeeString(tVehicle.StopTime ?? tVehicle.StopDuration ?? tVehicle.Stop_Time);
  const statusDuration = parseTrakzeeString(tVehicle.Duration ?? tVehicle.StatusDuration ?? tVehicle.InactiveTime ?? tVehicle.Since);
  const status = normalizeTelematicsStatus(
    tVehicle.Status ?? tVehicle.status,
    speed,
    ign,
    gpsTime,
    lat != null && lng != null && !(lat === 0 && lng === 0)
  );

  return {
    odoKm,
    canOdo,
    gpsOdo,
    speed,
    lat,
    lng,
    ign,
    volt,
    batteryPct,
    location,
    driverName,
    heading,
    deviceModel,
    gpsTime,
    gpsFix,
    todayDistanceKm,
    fuelLevel,
    temperatureC,
    acStatus,
    doorStatus,
    immobilizer,
    satellites,
    signalStrength,
    poi,
    idleDuration,
    stopDuration,
    statusDuration,
    status,
  };
}

function classifyTrakzeeAlert(
  rawType: string,
  opts?: { speed?: number | null; volt?: number | null; batteryPct?: number | null; message?: string | null }
): {
  alertType: string;
  severity: "critical" | "warning" | "info";
  title: string;
} {
  const combined = `${rawType || ""} ${opts?.message || ""}`.toLowerCase().trim();
  const spd = Number(opts?.speed || 0);
  const volt = opts?.volt;
  const batt = opts?.batteryPct;

  if (combined.includes("sos") || combined.includes("panic") || combined.includes("emergency")) {
    return { alertType: "sos", severity: "critical", title: "SOS Emergency Panic Alert" };
  }
  if (
    combined.includes("power cut") ||
    combined.includes("powercut") ||
    combined.includes("battery cut") ||
    combined.includes("main power") ||
    combined.includes("power disconnect") ||
    combined.includes("external power") ||
    (volt !== undefined && volt !== null && volt === 0)
  ) {
    return { alertType: "power_cut", severity: "critical", title: "Tracker Power Disconnection / Cut" };
  }
  if (
    combined.includes("tamper") ||
    combined.includes("tamp") ||
    combined.includes("jamming") ||
    combined.includes("jammer") ||
    combined.includes("antenna cut") ||
    combined.includes("tow") ||
    combined.includes("theft")
  ) {
    return { alertType: "tampering", severity: "critical", title: "GPS Hardware Tampering / Anti-Theft Alert" };
  }
  if (
    combined.includes("fuel drop") ||
    combined.includes("fuel theft") ||
    combined.includes("fuel drain") ||
    combined.includes("siphon")
  ) {
    return { alertType: "fuel_drop", severity: "critical", title: "Sudden Fuel Drop / Theft Alert" };
  }
  if (
    combined.includes("fatigue") ||
    combined.includes("drows") ||
    combined.includes("distract") ||
    combined.includes("yawn") ||
    combined.includes("smoking") ||
    combined.includes("phone") ||
    combined.includes("seatbelt") ||
    combined.includes("collision") ||
    combined.includes("lane departure")
  ) {
    return { alertType: "fatigue_dms", severity: "critical", title: `Driver Safety / DMS Alert: ${rawType || "Violation"}` };
  }
  if (combined.includes("over speed") || combined.includes("overspeed") || combined.includes("speeding") || spd > 80) {
    const isSevere = spd >= 95 || combined.includes("severe") || combined.includes("critical");
    return {
      alertType: "overspeed",
      severity: isSevere ? "critical" : "warning",
      title: spd > 0 ? `Over Speed Violation (${Math.round(spd)} km/h)` : "Over Speed Violation",
    };
  }
  if (combined.includes("harsh brak") || combined.includes("sudden brak") || combined.includes("hard brak")) {
    return { alertType: "harsh_braking", severity: "warning", title: "Harsh Braking Event" };
  }
  if (combined.includes("harsh accel") || combined.includes("rapid accel") || combined.includes("hard accel")) {
    return { alertType: "harsh_acceleration", severity: "warning", title: "Harsh Acceleration / Aggressive Throttle" };
  }
  if (combined.includes("harsh corner") || combined.includes("sharp turn") || combined.includes("harsh turn")) {
    return { alertType: "harsh_cornering", severity: "warning", title: "Harsh Cornering / Sharp Turn" };
  }
  if (combined.includes("temp") || combined.includes("reefer") || combined.includes("overheat")) {
    return { alertType: "temperature_alert", severity: "warning", title: "Temperature Threshold Breach" };
  }
  if (
    combined.includes("geofence exit") ||
    combined.includes("geo exit") ||
    combined.includes("out of zone") ||
    combined.includes("route deviation") ||
    combined.includes("boundary")
  ) {
    return { alertType: "geofence_exit", severity: "warning", title: "Geofence / Route Deviation Exit" };
  }
  if (combined.includes("geofence entry") || combined.includes("geo enter") || combined.includes("zone enter")) {
    return { alertType: "geofence_entry", severity: "info", title: "Geofence / Depot Entry" };
  }
  if (combined.includes("idle") || combined.includes("idling")) {
    return { alertType: "idling", severity: "info", title: "Excessive Engine Idling" };
  }
  if (
    combined.includes("low batt") ||
    combined.includes("low volt") ||
    (volt !== undefined && volt !== null && volt > 0 && volt < 11.5) ||
    (batt !== undefined && batt !== null && batt > 0 && batt <= 15)
  ) {
    const isLowCrit = (volt != null && volt > 0 && volt < 11.0) || (batt != null && batt > 0 && batt <= 10);
    return {
      alertType: "low_battery",
      severity: isLowCrit ? "warning" : "info",
      title: "Low Battery / Voltage Warning",
    };
  }
  if (combined.includes("gps lost") || combined.includes("no gps") || combined.includes("gps signal")) {
    return { alertType: "gps_signal_lost", severity: "warning", title: "GPS Signal Lost While Engine ON" };
  }
  if (combined.includes("offline") || combined.includes("inactive") || combined.includes("no data")) {
    return { alertType: "device_offline", severity: "info", title: "GPS Tracker Offline (>24h)" };
  }
  if (combined.includes("ignition") || combined.includes("night driv") || combined.includes("unauthor")) {
    return { alertType: "ignition_alert", severity: "info", title: rawType || "Ignition / Movement Notice" };
  }

  return {
    alertType: "general_alert",
    severity: "warning",
    title: rawType ? `Trakzee Alert: ${rawType}` : "Telematics Safety Alert",
  };
}

interface CandidateAlertRow {
  organisation_id: string;
  vehicle_id: string;
  alert_type: string;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  latitude: number | null;
  longitude: number | null;
  event_time: string;
  is_acknowledged: boolean;
  notes: string;
  _dedupeSource: "trakzee_api" | "trakzee_live_telematics";
  _externalId?: string | null;
}

function extractLiveTelemetrySafetyAlerts(
  tVehicle: Record<string, any>,
  match: { id: string; name: string; plate_number: string | null },
  targetOrgId: string,
  nowIso: string
): CandidateAlertRow[] {
  const ext = extractExtendedTelematics(tVehicle, nowIso);
  const plate = match.plate_number || match.name || String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "Truck");
  const rawStatus = String(tVehicle.Status || "").trim();
  const alerts: CandidateAlertRow[] = [];

  const pushAlert = (
    alertType: string,
    severity: "critical" | "warning" | "info",
    title: string,
    message: string,
    extraNotes: Record<string, unknown> = {}
  ) => {
    alerts.push({
      organisation_id: targetOrgId,
      vehicle_id: match.id,
      alert_type: alertType,
      severity,
      title,
      message,
      latitude: ext.lat,
      longitude: ext.lng,
      event_time: ext.gpsTime || nowIso,
      is_acknowledged: false,
      notes: JSON.stringify({
        source: "trakzee_live_telematics",
        driver_name: ext.driverName,
        speed_kmh: ext.speed > 0 ? ext.speed : null,
        location: ext.location,
        voltage: ext.volt,
        battery_pct: ext.batteryPct,
        ignition: ext.ign,
        odometer_km: ext.odoKm,
        ...extraNotes,
      }),
      _dedupeSource: "trakzee_live_telematics",
    });
  };

  // 1. Over-speed (> 80 km/h commercial heavy vehicle highway limit)
  if (ext.speed > 80 || rawStatus.toLowerCase().includes("speed")) {
    const isSevere = ext.speed >= 95;
    pushAlert(
      "overspeed",
      isSevere ? "critical" : "warning",
      `Live Over Speed Alert (${Math.round(ext.speed)} km/h)`,
      `Truck ${plate} recorded ${Math.round(ext.speed)} km/h exceeding 80 km/h highway limit${ext.location ? ` near ${ext.location}` : ""}.`
    );
  }

  // 2. External power disconnection / sabotage (0V)
  if (ext.volt !== null && ext.volt === 0) {
    pushAlert(
      "power_cut",
      "critical",
      "Tracker Power Disconnection / Cut (0V)",
      `External vehicle power dropped to 0V on truck ${plate}. Tracker running on internal backup battery${ext.batteryPct != null ? ` (${Math.round(ext.batteryPct)}%)` : ""}.`
    );
  } else if (
    (ext.volt !== null && ext.volt > 0 && ext.volt < 11.5) ||
    (ext.batteryPct !== null && ext.batteryPct > 0 && ext.batteryPct <= 15)
  ) {
    // 3. Low voltage / critically low backup battery
    const isWarn = (ext.volt !== null && ext.volt < 11.0) || (ext.batteryPct !== null && ext.batteryPct <= 10);
    const detailParts: string[] = [];
    if (ext.volt !== null && ext.volt > 0 && ext.volt < 11.5) detailParts.push(`external voltage ${ext.volt.toFixed(1)}V`);
    if (ext.batteryPct !== null && ext.batteryPct > 0 && ext.batteryPct <= 15) detailParts.push(`backup battery ${Math.round(ext.batteryPct)}%`);
    pushAlert(
      "low_battery",
      isWarn ? "warning" : "info",
      "Low Battery / Voltage Warning",
      `Truck ${plate} reported ${detailParts.join(" and ")}. Inspect alternator, battery terminals, or tracker harness.`
    );
  }

  // 4. Explicit alarm / SOS / Tamper / Harsh driving flags inside VehicleData if hardware reports them
  const explicitAlarmFields = [
    tVehicle.SOS,
    tVehicle.Panic,
    tVehicle.Tamper,
    tVehicle.Alarm,
    tVehicle.AlarmType,
    tVehicle.Alert,
    tVehicle.Alerts,
    tVehicle.HarshBraking,
    tVehicle.HarshAcceleration,
  ];
  const explicitSignals: string[] = [];
  if (parseTrakzeeBool(tVehicle.SOS) === true || parseTrakzeeBool(tVehicle.Panic) === true || rawStatus.toLowerCase().includes("sos") || rawStatus.toLowerCase().includes("panic")) {
    explicitSignals.push("SOS Panic");
  }
  if (parseTrakzeeBool(tVehicle.Tamper) === true || rawStatus.toLowerCase().includes("tamper")) {
    explicitSignals.push("Hardware Tampering");
  }
  if (parseTrakzeeBool(tVehicle.HarshBraking) === true) {
    explicitSignals.push("Harsh Braking");
  }
  if (parseTrakzeeBool(tVehicle.HarshAcceleration) === true) {
    explicitSignals.push("Harsh Acceleration");
  }
  for (const field of [tVehicle.Alarm, tVehicle.AlarmType, tVehicle.Alert, tVehicle.Alerts]) {
    const val = parseTrakzeeString(field);
    if (val && val !== "0" && val.toLowerCase() !== "normal" && val.toLowerCase() !== "ok" && val.toLowerCase() !== "no") {
      explicitSignals.push(val);
    }
  }
  const seenExplicit = new Set<string>();
  for (const sig of explicitSignals) {
    const classified = classifyTrakzeeAlert(sig, { speed: ext.speed, volt: ext.volt, batteryPct: ext.batteryPct });
    if (seenExplicit.has(classified.alertType)) continue;
    // Skip duplicate overspeed/power_cut/low_battery already emitted above
    if (alerts.some((a) => a.alert_type === classified.alertType)) continue;
    seenExplicit.add(classified.alertType);
    pushAlert(
      classified.alertType,
      classified.severity,
      classified.title,
      `Live Trakzee telemetry flagged "${sig}" on truck ${plate}${ext.location ? ` at ${ext.location}` : ""}.`,
      { raw_signal: sig }
    );
  }
  void explicitAlarmFields;

  // 5. GPS antenna/signal loss while ignition is ON
  if (ext.gpsFix === false && ext.ign === true) {
    pushAlert(
      "gps_signal_lost",
      "warning",
      "GPS Signal Lost While Engine ON",
      `Truck ${plate} has Ignition ON but GPS status is OFF. Check GPS antenna connection or potential signal obstruction.`
    );
  }

  // 6. Excessive idling (>= 30 minutes with ignition ON & speed <= 2 km/h)
  const idleMinutes = parseTrakzeeDurationMinutes(ext.idleDuration || (ext.status === "Idle" ? ext.statusDuration : null));
  if (ext.ign === true && ext.speed <= 2 && idleMinutes !== null && idleMinutes >= 30) {
    pushAlert(
      "idling",
      idleMinutes >= 60 ? "warning" : "info",
      `Excessive Engine Idling (${idleMinutes} min)`,
      `Truck ${plate} has been idling with engine ON for ${ext.idleDuration || `${idleMinutes} min`}${ext.location ? ` at ${ext.location}` : ""}.`,
      { duration: ext.idleDuration || `${idleMinutes} min` }
    );
  }

  // 7. Tracker offline / inactive for > 24 hours
  const gpsAgeMs = ext.gpsTime ? Date.now() - new Date(ext.gpsTime).getTime() : 0;
  if (gpsAgeMs > 24 * 60 * 60 * 1000) {
    const hrs = Math.round(gpsAgeMs / (3600 * 1000));
    pushAlert(
      "device_offline",
      "info",
      `GPS Tracker Offline (${hrs}h No Ping)`,
      `Truck ${plate} last reported GPS fix ${hrs} hours ago${ext.location ? ` near ${ext.location}` : ""}. Verify SIM connectivity or main battery switch.`,
      { duration: `${hrs}h` }
    );
  }

  return alerts;
}

function makeAlertDedupeKey(
  vehicleId: string,
  alertType: string,
  eventTimeIso: string,
  source: string,
  externalId?: string | null
): string {
  if (externalId) {
    return `ext|${vehicleId}|${alertType}|${externalId}`;
  }
  const ts = new Date(eventTimeIso).getTime();
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  // Historical API alerts dedupe by 1-minute bucket; live telemetry snapshots dedupe by 30-minute bucket
  const bucketMs = source === "trakzee_live_telematics" ? 30 * 60 * 1000 : 60 * 1000;
  const bucket = Math.floor(safeTs / bucketMs);
  return `${source}|${vehicleId}|${alertType}|${bucket}`;
}

async function fetchTrakzeeAlertData(
  serverUrl: string,
  projectId: string,
  token: string,
  username: string,
  password: string,
  companyName: string,
  options?: { from?: string; to?: string; vehiclePlate?: string }
): Promise<{
  alerts: any[];
  status: "ok" | "empty" | "unsupported_or_error";
  message: string;
  httpStatus: number;
  endpointUsed: string;
}> {
  // Uffizio Trakzee getAlertData enforces a strict <= 24 hour window between `from` and `to`.
  const nowMs = Date.now();
  const parsedTo = options?.to ? new Date(options.to).getTime() : nowMs;
  const toMs = Number.isFinite(parsedTo) ? Math.min(parsedTo, nowMs) : nowMs;
  const maxSpanMs = Math.floor(23.5 * 3600 * 1000); // 23.5h safely inside 24h limit
  const parsedFrom = options?.from ? new Date(options.from).getTime() : toMs - maxSpanMs;
  const fromMs = Number.isFinite(parsedFrom) ? Math.max(parsedFrom, toMs - maxSpanMs) : toMs - maxSpanMs;

  const extractList = (payload: any): any[] => {
    if (!payload) return [];
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload.data)) return payload.data;
    if (Array.isArray(payload.AlertData)) return payload.AlertData;
    if (Array.isArray(payload.root?.AlertData)) return payload.root.AlertData;
    if (Array.isArray(payload.data?.AlertData)) return payload.data.AlertData;
    if (Array.isArray(payload.data?.root?.AlertData)) return payload.data.root.AlertData;
    return [];
  };

  // Attempt 1: Official Trakzee Premium getAlertData contract (epoch ms `from`/`to` within 24h)
  const payload1: Record<string, any> = {
    access_token: token,
    username,
    password,
    format: "json",
    from: fromMs,
    to: toMs,
  };
  if (companyName) payload1.company_names = companyName;
  if (options?.vehiclePlate) payload1.vehicle = [options.vehiclePlate];

  let lastMsg = "No alert records returned";
  let lastHttp = 0;

  try {
    const res1 = await fetch(`${serverUrl}?token=getAlertData`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-code": token },
      body: JSON.stringify(payload1),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    lastHttp = res1.status;
    const parsed1 = await safeParseJson(res1);
    if (parsed1.ok) {
      const list1 = extractList(parsed1.data);
      const apiMsg = String(parsed1.data?.message || parsed1.data?.error || "").trim();
      const apiResult = parsed1.data?.status ?? parsed1.data?.result;
      if (list1.length > 0) {
        return {
          alerts: list1,
          status: "ok",
          message: apiMsg || `Retrieved ${list1.length} alert(s) from Trakzee getAlertData`,
          httpStatus: lastHttp,
          endpointUsed: "getAlertData (epoch-ms)",
        };
      }
      if (apiResult === 1 || apiResult === "1" || apiResult === true || apiMsg.toLowerCase().includes("success")) {
        return {
          alerts: [],
          status: "empty",
          message: apiMsg || "Trakzee getAlertData connected (0 historical alerts in last 24h)",
          httpStatus: lastHttp,
          endpointUsed: "getAlertData (epoch-ms)",
        };
      }
      if (apiMsg) lastMsg = apiMsg;
    } else if (parsed1.rawText) {
      lastMsg = `HTTP ${lastHttp} non-JSON response`;
    }
  } catch (err: any) {
    lastMsg = err?.message || "getAlertData request timeout";
  }

  // Attempt 2: Trakzee server variant with ProjectId + formatted YYYY-MM-DD HH:mm:ss timestamps
  try {
    const fromStr = formatTrakzeeDateTime(new Date(fromMs));
    const toStr = formatTrakzeeDateTime(new Date(toMs));
    const payload2: Record<string, any> = {
      access_token: token,
      username,
      password,
      format: "json",
      company_names: companyName,
      from: fromStr,
      to: toStr,
      from_date: fromStr,
      to_date: toStr,
    };
    if (options?.vehiclePlate) payload2.vehicle = options.vehiclePlate;

    const url2 = projectId
      ? `${serverUrl}?token=getAlertData&ProjectId=${encodeURIComponent(projectId)}`
      : `${serverUrl}?token=getAlertData`;
    const res2 = await fetch(url2, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-code": token },
      body: JSON.stringify(payload2),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    lastHttp = res2.status;
    const parsed2 = await safeParseJson(res2);
    if (parsed2.ok) {
      const list2 = extractList(parsed2.data);
      const apiMsg = String(parsed2.data?.message || parsed2.data?.error || "").trim();
      const apiResult = parsed2.data?.status ?? parsed2.data?.result;
      if (list2.length > 0) {
        return {
          alerts: list2,
          status: "ok",
          message: apiMsg || `Retrieved ${list2.length} alert(s) from Trakzee getAlertData`,
          httpStatus: lastHttp,
          endpointUsed: "getAlertData (datetime+ProjectId)",
        };
      }
      if (apiResult === 1 || apiResult === "1" || apiResult === true || apiMsg.toLowerCase().includes("success")) {
        return {
          alerts: [],
          status: "empty",
          message: apiMsg || "Trakzee getAlertData connected (0 alerts in last 24h)",
          httpStatus: lastHttp,
          endpointUsed: "getAlertData (datetime+ProjectId)",
        };
      }
      if (apiMsg) lastMsg = apiMsg;
    }
  } catch (err: any) {
    lastMsg = err?.message || lastMsg;
  }

  return {
    alerts: [],
    status: "unsupported_or_error",
    message: lastMsg,
    httpStatus: lastHttp,
    endpointUsed: "getAlertData",
  };
}

async function ingestAndDeduplicateAlerts(
  supabase: any,
  targetOrgId: string,
  candidates: CandidateAlertRow[]
): Promise<{ inserted: number; skippedDuplicates: number }> {
  if (candidates.length === 0) return { inserted: 0, skippedDuplicates: 0 };

  // Fetch recent alerts (last 72 hours) for this org to deduplicate cleanly
  const sinceIso = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
  const { data: existingRows } = await supabase
    .from("gps_alerts")
    .select("vehicle_id, alert_type, event_time, notes")
    .eq("organisation_id", targetOrgId)
    .gte("event_time", sinceIso)
    .limit(1000);

  const existingKeys = new Set<string>();
  for (const row of existingRows || []) {
    let source = "trakzee_api";
    let extId: string | null = null;
    try {
      if (row.notes && typeof row.notes === "string" && row.notes.startsWith("{")) {
        const parsed = JSON.parse(row.notes);
        if (parsed.source) source = String(parsed.source);
        if (parsed.external_alert_id) extId = String(parsed.external_alert_id);
      }
    } catch (_) {}
    existingKeys.add(makeAlertDedupeKey(row.vehicle_id, row.alert_type, row.event_time, source, extId));
  }

  const rowsToInsert: any[] = [];
  let skippedDuplicates = 0;

  for (const cand of candidates) {
    const key = makeAlertDedupeKey(
      cand.vehicle_id,
      cand.alert_type,
      cand.event_time,
      cand._dedupeSource,
      cand._externalId
    );
    if (existingKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    existingKeys.add(key);
    rowsToInsert.push({
      organisation_id: cand.organisation_id,
      vehicle_id: cand.vehicle_id,
      alert_type: cand.alert_type,
      severity: cand.severity,
      title: cand.title,
      message: cand.message,
      latitude: cand.latitude,
      longitude: cand.longitude,
      event_time: cand.event_time,
      is_acknowledged: cand.is_acknowledged,
      notes: cand.notes,
    });
  }

  let inserted = 0;
  if (rowsToInsert.length > 0) {
    const { error: insErr } = await supabase.from("gps_alerts").insert(rowsToInsert);
    if (!insErr) {
      inserted = rowsToInsert.length;
    }
  }
  return { inserted, skippedDuplicates };
}

async function fetchFormattedOrgAlerts(supabase: any, targetOrgId: string) {
  const { data } = await supabase
    .from("gps_alerts")
    .select(`
      id,
      organisation_id,
      vehicle_id,
      alert_type,
      severity,
      title,
      message,
      latitude,
      longitude,
      event_time,
      is_acknowledged,
      acknowledged_at,
      notes,
      vehicle:machines(id, name, plate_number)
    `)
    .eq("organisation_id", targetOrgId)
    .order("event_time", { ascending: false })
    .limit(250);

  return (data || []).map((d: any) => {
    let parsedNotes: any = {};
    if (d.notes && typeof d.notes === "string" && d.notes.startsWith("{")) {
      try {
        parsedNotes = JSON.parse(d.notes);
      } catch (_) {}
    }
    return {
      id: d.id,
      organisation_id: d.organisation_id,
      vehicle_id: d.vehicle_id,
      vehicle_plate: d.vehicle?.plate_number || d.vehicle?.name || "Truck",
      vehicle_name: d.vehicle?.name || "Fleet Vehicle",
      driver_name: parsedNotes.driver_name || null,
      alert_type: d.alert_type,
      severity: d.severity,
      title: d.title,
      message: d.message,
      speed_kmh: parsedNotes.speed_kmh ?? null,
      voltage: parsedNotes.voltage ?? null,
      battery_pct: parsedNotes.battery_pct ?? null,
      latitude: d.latitude != null ? Number(d.latitude) : null,
      longitude: d.longitude != null ? Number(d.longitude) : null,
      location: parsedNotes.location || null,
      event_time: d.event_time,
      is_acknowledged: Boolean(d.is_acknowledged),
      acknowledged_at: d.acknowledged_at || null,
      duration: parsedNotes.duration || null,
      source: parsedNotes.source || "trakzee_api",
      notes: d.notes || null,
    };
  });
}

// Safely parse JSON from a response that might return HTML on 502/504 errors
async function safeParseJson(res: Response): Promise<{ ok: boolean; data?: any; rawText?: string }> {
  try {
    const text = await res.text();
    try {
      const data = JSON.parse(text);
      return { ok: true, data };
    } catch {
      return { ok: false, rawText: text.substring(0, 300) };
    }
  } catch (err: any) {
    return { ok: false, rawText: err?.message };
  }
}

// Strict SSRF validator: allow only public HTTPS URLs (reject loopback, link-local, RFC1918, metadata IPs)
function assertSafeExternalUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Invalid Trakzee server URL format");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Trakzee server URL must use HTTPS");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^0\./.test(host) ||
    host === "::1" ||
    host.startsWith("[::") ||
    host.startsWith("[fe80:") ||
    host.startsWith("[fc") ||
    host.startsWith("[fd")
  ) {
    throw new Error("Refused unsafe or private Trakzee server URL");
  }
  return cleaned;
}

// Resolve Trakzee credentials strictly from server-side organisation_secrets or Supabase Function Secrets
async function resolveTrakzeeCredentials(
  supabase: any,
  orgId: string,
  orgRow: any,
  bodyOverride?: { server_url?: string; username?: string; password?: string; company_name?: string; project_id?: string },
  allowBodyCreds = false,
): Promise<{ serverUrl: string; username: string; password: string; companyName: string; projectId: string }> {
  const { data: sec } = await supabase
    .from("organisation_secrets")
    .select("trakzee_username, trakzee_password")
    .eq("organisation_id", orgId)
    .maybeSingle();

  // SECURITY: Strict UUID match ONLY — never match org names by substring
  const isLogistix = orgId === "df6b0c4b-e56b-4694-838a-0381eb480043";

  const envUser = isLogistix ? (Deno.env.get("TRAKZEE_LOGISTIX_USERNAME") ?? "") : "";
  const envPass = isLogistix ? (Deno.env.get("TRAKZEE_LOGISTIX_PASSWORD") ?? "") : "";

  const savedServerUrl = assertSafeExternalUrl(
    sanitizeString(orgRow?.trakzee_server_url || "https://trakzee.uffizio.com/webservice", 200),
  );
  const rawServerUrl = sanitizeString(
    (allowBodyCreds && bodyOverride?.server_url) || savedServerUrl,
    200,
  );
  const serverUrl = assertSafeExternalUrl(rawServerUrl);

  // SECURITY: Never transmit server-stored Trakzee passwords to a different caller-supplied server_url
  const isCustomServerUrl =
    allowBodyCreds &&
    Boolean(bodyOverride?.server_url) &&
    serverUrl.toLowerCase() !== savedServerUrl.toLowerCase();

  if (isCustomServerUrl && (!bodyOverride?.username || !bodyOverride?.password)) {
    throw new Error(
      "Explicit Trakzee username and password are required when testing a different server URL",
    );
  }

  const username = sanitizeString(
    (allowBodyCreds && bodyOverride?.username) ||
      (isCustomServerUrl ? "" : sec?.trakzee_username || orgRow?.trakzee_username || envUser),
  );
  const password = String(
    (allowBodyCreds && bodyOverride?.password) ||
      (isCustomServerUrl ? "" : sec?.trakzee_password || envPass || ""),
  ).trim();
  const companyName = sanitizeString(
    (allowBodyCreds && bodyOverride?.company_name) || orgRow?.trakzee_company_name || (isLogistix ? "LOGISTIXWARE" : ""),
  );
  const projectId = sanitizeString(
    (allowBodyCreds && bodyOverride?.project_id) || orgRow?.trakzee_project_id || "37",
    20,
  );

  return { serverUrl, username, password, companyName, projectId };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    // SECURITY: Require authenticated Supabase user JWT on every request
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    const jwt = authHeader?.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";
    if (!jwt) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: valid session required. Please sign in again." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });

    // Explicitly pass JWT to getUser(jwt) so stateless Edge Functions never fail with AuthSessionMissingError
    let userResult = await supabase.auth.getUser(jwt);
    if (userResult.error || !userResult.data?.user) {
      userResult = await userClient.auth.getUser(jwt);
    }
    const user = userResult.data?.user ?? null;
    if (!user) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Unauthorized: invalid or expired session (${userResult.error?.message || "please sign out and sign in again"})`,
        }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Resolve caller's authoritative organisation from profiles (never trust body.organisation_id blindly)
    const [{ data: callerProfile }, { data: platformAdminRow }] = await Promise.all([
      supabase.from("profiles").select("organisation_id, department").eq("id", user.id).maybeSingle(),
      supabase.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    ]);

    const isPlatformAdmin = Boolean(platformAdminRow);
    const callerOrgId = callerProfile?.organisation_id ?? null;
    if (!callerOrgId && !isPlatformAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: "Forbidden: no organisation membership found" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, error: "Invalid JSON request body" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const action = body.action || "sync_fleet";
    const resolvedOrgId =
      isPlatformAdmin && typeof body.organisation_id === "string" && body.organisation_id.trim()
        ? sanitizeString(body.organisation_id, 64)
        : String(callerOrgId || "");

    const { data: callerRoles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("organisation_id", resolvedOrgId);

    const roleSet = new Set((callerRoles || []).map((r: any) => String(r.role || "").toLowerCase()));
    const callerIsManager =
      isPlatformAdmin ||
      roleSet.has("owner") ||
      roleSet.has("manager") ||
      roleSet.has("fleet_manager");
    const roleAllowsWrite =
      callerIsManager ||
      roleSet.has("engineer") ||
      roleSet.has("technician") ||
      roleSet.has("hr") ||
      roleSet.has("accountant") ||
      roleSet.has("dispatcher") ||
      roleSet.has("operator") ||
      (roleSet.has("viewer") &&
        /(dispatch|fleet|operation|logistics|stores|inventory|procurement|safety)/i.test(
          String(callerProfile?.department || "")
        ));

    let canWriteRpc = false;
    if (!roleAllowsWrite) {
      try {
        const { data: rpcData } = await userClient.rpc("can_write", { _org_id: resolvedOrgId });
        canWriteRpc = Boolean(rpcData);
      } catch (_) {}
    }
    const callerCanWrite = isPlatformAdmin || roleAllowsWrite || canWriteRpc;

    if (action === "purge_manual_vehicles") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: only organisation owners or managers may purge vehicles" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const targetOrgId = resolvedOrgId;
      const { data: orgRow } = await supabase
        .from("organisations")
        .select("id, name, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", targetOrgId)
        .maybeSingle();

      // 1. Fetch live vehicles from Trakzee using server-stored secrets
      const { serverUrl, username, password, companyName, projectId } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        orgRow,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Trakzee credentials are not configured yet. Please open Settings → Trakzee Telematics and save your Trakzee username and password.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      const loginParsed = await safeParseJson(loginRes);
      const token = loginParsed.data?.data?.token;

      if (!token) {
        return new Response(
          JSON.stringify({ success: false, error: "Could not authenticate with Trakzee to verify live fleet" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "auth-code": token },
        body: JSON.stringify({ company_names: companyName, format: "json" }),
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
      const liveParsed = await safeParseJson(liveRes);
      const trakzeeVehicles = liveParsed.data?.root?.VehicleData || liveParsed.data?.VehicleData || (Array.isArray(liveParsed.data) ? liveParsed.data : []);

      if (trakzeeVehicles.length === 0) {
        return new Response(
          JSON.stringify({ success: false, error: "Trakzee returned 0 vehicles; aborting purge to protect fleet." }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const trakzeePlates = new Set(trakzeeVehicles.map((v) => normalizePlate(v.Vehicle_No || v.Vehicle_Name)));
      const trakzeeImeis = new Set(trakzeeVehicles.map((v) => normalizePlate(v.Imeino)));

      // 2. Fetch all machines for this organisation
      const { data: allMachines } = await supabase
        .from("machines")
        .select("id, name, plate_number, notes")
        .eq("organisation_id", targetOrgId);

      const toDeleteIds: string[] = [];
      const deletedDetails: any[] = [];

      for (const m of (allMachines || [])) {
        const normPlate = normalizePlate(m.plate_number || m.name);
        let imei = "";
        try {
          if (m.notes && m.notes.startsWith("{")) {
            const parsed = JSON.parse(m.notes);
            imei = normalizePlate(parsed.telematics_imei || parsed.telematics?.imei);
          }
        } catch (_) {}

        const isTrakzee = (normPlate && trakzeePlates.has(normPlate)) || (imei && trakzeeImeis.has(imei));
        if (!isTrakzee) {
          toDeleteIds.push(m.id);
          deletedDetails.push({ id: m.id, name: m.name, plate: m.plate_number });
        }
      }

      if (toDeleteIds.length > 0) {
        // Cascade cleanup child references if any
        for (const mid of toDeleteIds) {
          await supabase.from("trips").delete().eq("machine_id", mid);
          await supabase.from("service_schedules").delete().eq("machine_id", mid);
          await supabase.from("service_logs").delete().eq("machine_id", mid);
          await supabase.from("meter_readings").delete().eq("machine_id", mid);
          await supabase.from("vehicle_documents").delete().eq("machine_id", mid);
          await supabase.from("machine_downtime_events").delete().eq("machine_id", mid);
          await supabase.from("tyres").delete().eq("machine_id", mid);
          await supabase.from("fault_reports").delete().eq("machine_id", mid);
          await supabase.from("work_orders").delete().eq("machine_id", mid);
        }

        const { error: delErr } = await supabase
          .from("machines")
          .delete()
          .in("id", toDeleteIds);

        if (delErr) {
          return new Response(
            JSON.stringify({ success: false, error: `Failed to remove manual vehicles: ${delErr.message}` }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const { count: remainingCount } = await supabase
        .from("machines")
        .select("id", { count: "exact", head: true })
        .eq("organisation_id", targetOrgId);

      return new Response(
        JSON.stringify({
          success: true,
          deletedCount: toDeleteIds.length,
          deletedVehicles: deletedDetails,
          remainingFleetCount: remainingCount,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 1: Test Connection
    // ─────────────────────────────────────────────────────────────
    if (action === "test_connection") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: only owners or managers can test telematics credentials" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: orgRow } = await supabase
        .from("organisations")
        .select("id, name, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", resolvedOrgId)
        .maybeSingle();

      const { serverUrl, username, password } = await resolveTrakzeeCredentials(
        supabase,
        resolvedOrgId,
        orgRow,
        { server_url: body.server_url, username: body.username, password: body.password },
        true,
      );
      const isHttps = serverUrl.startsWith("https://");

      if (!username || !password) {
        return new Response(
          JSON.stringify({ success: false, error: "Username and password are required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginUrl = `${serverUrl}?token=generateAccessToken`;

      let loginRes: Response;
      try {
        loginRes = await fetch(loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Could not reach Trakzee server at ${serverUrl} (${netErr?.message || "Connection timed out"}). Verify IP and connectivity.`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const parsed = await safeParseJson(loginRes);
      if (!parsed.ok) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Trakzee server returned a non-JSON response (HTTP ${loginRes.status}). Verify URL endpoint.`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginData = parsed.data;
      const token = loginData?.data?.token;

      if (!token) {
        return new Response(
          JSON.stringify({
            success: false,
            error: loginData?.message || loginData?.error || "Invalid credentials or failed to generate token from Trakzee",
            raw: loginData,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: `Connected to Trakzee API! (${isHttps ? "Secure HTTPS" : "HTTP link verified"})`,
          token_preview: token.substring(0, 16) + "...",
          is_https: isHttps,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 2: Sync Fleet Telematics (with 30s Cooldown Protection)
    // ─────────────────────────────────────────────────────────────
    if (action === "sync_fleet") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required to sync fleet telematics" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const targetOrgId = resolvedOrgId;

      // 1. Fetch caller's organisation settings strictly
      const { data: org } = await supabase
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id, trakzee_last_synced_at")
        .eq("id", targetOrgId)
        .maybeSingle();

      if (!org) {
        return new Response(
          JSON.stringify({ success: false, error: "Organisation not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Rate limit: only check if trakzee_last_synced_at exists on org object and not auto_import
      if (org.trakzee_last_synced_at && !body.auto_import) {
        const lastSync = new Date(org.trakzee_last_synced_at).getTime();
        const now = Date.now();
        const diffSeconds = (now - lastSync) / 1000;
        if (diffSeconds < 15) {
          const waitTime = Math.ceil(15 - diffSeconds);
          return new Response(
            JSON.stringify({
              success: false,
              rate_limited: true,
              error: `Sync rate limit: Fleet was synced recently. Please wait ${waitTime}s before refreshing.`,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const { serverUrl, username, password, companyName, projectId } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        org,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Trakzee credentials are not configured yet. Please open Settings → Trakzee Telematics and save your Trakzee username and password.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 2. Fetch active vehicles for this organisation in MachineCare (include home_depot so sync never overwrites configured depot)
      const { data: rawMachines, error: mErr } = await supabase
        .from("machines")
        .select("id, name, plate_number, current_odometer_km, current_hours, status, home_depot, notes")
        .eq("organisation_id", targetOrgId);

      if (mErr) {
        return new Response(
          JSON.stringify({ success: false, error: `Error loading fleet vehicles: ${mErr.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Parse telematics and notes JSON
      const machines = (rawMachines || []).map((m: any) => {
        let imei = (m as any).telematics_imei || null;
        let notesObj: any = {};
        if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
          try {
            notesObj = JSON.parse(m.notes);
            imei = imei || notesObj.telematics_imei || notesObj.telematics?.imei || null;
          } catch (_) {}
        }
        return {
          ...m,
          telematics_imei: imei,
          _parsedNotes: notesObj,
        };
      });

      // Collect plate numbers and IMEIs
      const plateList = (machines || [])
        .map((m: any) => sanitizeString(m.plate_number))
        .filter(Boolean);

      const imeiList = (machines || [])
        .map((m: any) => sanitizeString(m.telematics_imei))
        .filter(Boolean);

      // 3. Step-1: Authenticate with Trakzee
      const loginUrl = `${serverUrl}?token=generateAccessToken`;
      let loginRes: Response;
      try {
        loginRes = await fetch(loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Trakzee login timeout: ${netErr?.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginParsed = await safeParseJson(loginRes);
      if (!loginParsed.ok) {
        return new Response(
          JSON.stringify({ success: false, error: `Invalid server response during authentication (HTTP ${loginRes.status})` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const token = loginParsed.data?.data?.token;
      if (!token) {
        return new Response(
          JSON.stringify({
            success: false,
            error: loginParsed.data?.message || loginParsed.data?.error || "Could not generate Trakzee token (invalid credentials)",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 4. Step-2: Fetch Live Telemetry Data
      const liveDataUrl = `${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`;
      const requestPayload: any = {
        company_names: companyName,
        format: "json",
      };

      // Only filter if explicitly requested; leaving vehicle_nos and imei_nos empty
      // retrieves live data for the entire fleet associated with the company account.
      if (body.vehicle_nos) requestPayload.vehicle_nos = sanitizeString(body.vehicle_nos);
      if (body.imei_nos) requestPayload.imei_nos = sanitizeString(body.imei_nos);

      let liveRes: Response;
      try {
        liveRes = await fetch(liveDataUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "auth-code": token,
          },
          body: JSON.stringify(requestPayload),
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Telemetry request timeout: ${netErr?.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveParsed = await safeParseJson(liveRes);
      if (!liveParsed.ok) {
        return new Response(
          JSON.stringify({ success: false, error: `Invalid telematics response (HTTP ${liveRes.status})` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveData = liveParsed.data;
      const vehicleList: TrakzeeVehicleData[] =
        liveData?.root?.VehicleData ||
        liveData?.VehicleData ||
        (Array.isArray(liveData) ? liveData : []);

      if (vehicleList.length === 0) {
        return new Response(
          JSON.stringify({ success: true, vehicles_returned: 0, vehicles_updated: 0, raw_response: liveData }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 5. Match and update vehicles in Supabase
      let updatedCount = 0;
      const nowIso = new Date().toISOString();
      const syncLogs: any[] = [];
      const driversToSync = new Map<string, { fullName: string; vehiclePlate: string }>();
      const liveAlertCandidates: CandidateAlertRow[] = [];
      const latestPosRows: any[] = [];
      const availableFieldSet = new Set<string>();

      for (const tVehicle of vehicleList) {
        for (const k of Object.keys(tVehicle || {})) {
          if (parseTrakzeeString((tVehicle as any)[k]) !== null) availableFieldSet.add(k);
        }

        const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
        const normPlate = normalizePlate(rawPlate);
        const imei = sanitizeString(tVehicle.Imeino);

        // Match against existing machine in this org
        const match = (machines || []).find((m) => {
          if (imei && m.telematics_imei && normalizePlate(m.telematics_imei) === normalizePlate(imei)) return true;
          if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
          return false;
        });

        const ext = extractExtendedTelematics(tVehicle, nowIso);
        const {
          odoKm,
          canOdo,
          speed,
          lat,
          lng,
          ign,
          volt,
          batteryPct,
          location,
          driverName,
          heading,
          deviceModel,
          gpsTime,
          gpsFix,
          todayDistanceKm,
          fuelLevel,
          temperatureC,
          acStatus,
          doorStatus,
          immobilizer,
          satellites,
          signalStrength,
          poi,
          idleDuration,
          stopDuration,
          statusDuration,
          status: tStatus,
        } = ext;

        if (driverName && driverName.length > 1) {
          const normKey = driverName.toLowerCase();
          if (!driversToSync.has(normKey)) {
            driversToSync.set(normKey, { fullName: driverName, vehiclePlate: rawPlate || "" });
          }
        }

        const telematicsBlock = {
          imei: imei || null,
          speed,
          ignition: ign,
          battery_volt: volt,
          battery_percentage: batteryPct,
          latitude: lat,
          longitude: lng,
          location,
          driver_name: driverName,
          heading,
          device_model: deviceModel,
          gps_time: gpsTime,
          gps_fix: gpsFix,
          odometer_km: odoKm,
          can_odometer_km: canOdo,
          today_distance_km: todayDistanceKm,
          fuel_level: fuelLevel,
          temperature_c: temperatureC,
          ac_status: acStatus,
          door_status: doorStatus,
          immobilizer,
          satellites,
          signal_strength: signalStrength,
          poi,
          idle_duration: idleDuration,
          stop_duration: stopDuration,
          status_duration: statusDuration,
          status: tStatus,
          last_at: nowIso,
          raw: tVehicle,
        };

        const queueLatestPosition = (vehicleId: string) => {
          if (lat != null && lng != null && !(lat === 0 && lng === 0)) {
            const motionStatus =
              tStatus === "Running"
                ? "moving"
                : tStatus === "Idle"
                ? "idling"
                : tStatus === "Inactive"
                ? "offline"
                : "stopped";
            latestPosRows.push({
              vehicle_id: vehicleId,
              organisation_id: targetOrgId,
              latitude: lat,
              longitude: lng,
              speed_kmh: speed,
              heading: heading ?? 0,
              ignition: ign,
              battery_voltage: volt,
              external_power_connected: volt === null ? true : volt > 0,
              motion_status: motionStatus,
              satellite_count: satellites != null ? Math.round(satellites) : 0,
              odometer_km: odoKm,
              address: location,
              recorded_at: gpsTime,
              received_at: nowIso,
              raw_attributes: {
                source: "trakzee",
                imei: imei || null,
                battery_percentage: batteryPct,
                today_distance_km: todayDistanceKm,
                fuel_level: fuelLevel,
                temperature_c: temperatureC,
                poi,
              },
            });
          }
        };

        if (!match) {
          // Default to auto-importing any unmatched vehicles from Trakzee unless explicitly disabled
          const shouldAutoImport = body.auto_import !== false && body.auto_import !== "false";
          if (shouldAutoImport && rawPlate) {
            const metaNotes: any = {
              vehicle_code: rawPlate,
              category: "Vehicle",
              text: `[Auto-imported from Trakzee telematics | Model: ${deviceModel}]`,
              telematics_imei: imei || null,
              telematics: telematicsBlock,
            };

            const newMachPayload: any = {
              organisation_id: targetOrgId,
              name: rawPlate,
              plate_number: rawPlate,
              category: "Vehicle",
              status: "operational",
              fuel_type: "Diesel",
              current_odometer_km: odoKm && odoKm > 0 ? odoKm : 0,
              current_hours: 0,
              home_depot: location || "LOGISTIXWARE Depot",
              notes: JSON.stringify(metaNotes),
            };

            const { data: createdMach, error: insErr } = await supabase
              .from("machines")
              .insert(newMachPayload)
              .select("id")
              .maybeSingle();

            if (!insErr && createdMach?.id) {
              updatedCount++;
              queueLatestPosition(createdMach.id);
              liveAlertCandidates.push(
                ...extractLiveTelemetrySafetyAlerts(
                  tVehicle,
                  { id: createdMach.id, name: rawPlate, plate_number: rawPlate },
                  targetOrgId,
                  nowIso
                )
              );
              syncLogs.push({
                machine_id: createdMach.id,
                plate: rawPlate,
                odometer_km: odoKm,
                speed,
                status: tStatus,
                imported: true,
              });
            }
          }
          continue;
        }

        // Merge telematics snapshot into notes JSON
        const existingNotes = match._parsedNotes || {};
        const updatedNotes = {
          ...existingNotes,
          telematics_imei: imei || existingNotes.telematics_imei || null,
          telematics: {
            ...(existingNotes.telematics || {}),
            ...telematicsBlock,
            imei: imei || existingNotes.telematics?.imei || null,
            battery_percentage: batteryPct ?? existingNotes.telematics?.battery_percentage ?? null,
            location: location || existingNotes.telematics?.location || null,
            driver_name: driverName || existingNotes.telematics?.driver_name || null,
            heading: heading ?? existingNotes.telematics?.heading ?? null,
          },
        };

        const baseUpdatePayload: any = {
          notes: JSON.stringify(updatedNotes),
        };

        // Cache and persist odometer reading: only update if valid and >= current
        if (odoKm !== null && odoKm > 0) {
          if (!match.current_odometer_km || odoKm >= match.current_odometer_km) {
            baseUpdatePayload.current_odometer_km = odoKm;
          }
        }

        // Never overwrite a truck's configured home_depot with a transient roadside GPS address!
        if (location && !match.home_depot) {
          baseUpdatePayload.home_depot = location;
        }

        const fullUpdatePayload: any = {
          ...baseUpdatePayload,
          telematics_imei: imei || match.telematics_imei || null,
          telematics_speed: speed,
          telematics_ignition: ign,
          telematics_battery_volt: volt,
          telematics_latitude: lat,
          telematics_longitude: lng,
          telematics_last_at: gpsTime,
          telematics_raw: tVehicle,
        };

        let { error: updErr } = await supabase
          .from("machines")
          .update(fullUpdatePayload)
          .eq("id", match.id);

        if (updErr) {
          // Graceful fallback if dedicated telematics_* columns are unavailable in schema cache
          const retry = await supabase
            .from("machines")
            .update(baseUpdatePayload)
            .eq("id", match.id);
          updErr = retry.error;
        }

        if (!updErr) {
          updatedCount++;
          queueLatestPosition(match.id);
          liveAlertCandidates.push(
            ...extractLiveTelemetrySafetyAlerts(
              tVehicle,
              { id: match.id, name: match.name, plate_number: match.plate_number },
              targetOrgId,
              nowIso
            )
          );
          syncLogs.push({
            machine_id: match.id,
            plate: match.plate_number,
            odometer_km: odoKm ?? match.current_odometer_km,
            speed,
            status: tStatus,
          });
        }
      }

      // Best-effort upsert into latest_vehicle_positions so GPS Live Map stays 100% synced
      if (latestPosRows.length > 0) {
        try {
          await supabase
            .from("latest_vehicle_positions")
            .upsert(latestPosRows, { onConflict: "vehicle_id" });
        } catch (_) {}
      }

      // Automatically persist deduplicated real-time safety alerts detected during live fleet sync
      let liveAlertsInserted = 0;
      if (liveAlertCandidates.length > 0) {
        try {
          const alertRes = await ingestAndDeduplicateAlerts(supabase, targetOrgId, liveAlertCandidates);
          liveAlertsInserted = alertRes.inserted;
        } catch (_) {}
      }

      // Ingest detected live drivers into the drivers table (skipping excluded & already-edited drivers)
      if (driversToSync.size > 0) {
        try {
          const normKeyFn = (v: unknown) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
          const excludedKeys = new Set<string>();
          try {
            const { data: exOrg } = await supabase
              .from("organisations")
              .select("trakzee_excluded_drivers")
              .eq("id", targetOrgId)
              .maybeSingle();
            if (Array.isArray(exOrg?.trakzee_excluded_drivers)) {
              for (const item of exOrg.trakzee_excluded_drivers) {
                const k = normKeyFn(item);
                if (k) excludedKeys.add(k);
              }
            }
          } catch (_) {}

          const { data: existingDrivers } = await supabase
            .from("drivers")
            .select("id, full_name, notes")
            .eq("organisation_id", targetOrgId);

          const existingKeys = new Set<string>();
          let maxDriverSeq = 0;
          const currentYear = new Date().getFullYear();
          for (const d of existingDrivers || []) {
            const nk = normKeyFn(d.full_name);
            if (nk) existingKeys.add(nk);
            if (d.notes && typeof d.notes === "string" && d.notes.trim().startsWith("{")) {
              try {
                const parsed = JSON.parse(d.notes);
                const tk = normKeyFn(parsed?.trakzee_driver_key);
                if (tk) existingKeys.add(tk);
                const codeStr = String(parsed?.driver_code || "");
                const seqMatch = codeStr.match(/^LW\/\d{4}\/(\d+)$/i);
                if (seqMatch) {
                  const n = Number(seqMatch[1]);
                  if (Number.isFinite(n) && n > maxDriverSeq) maxDriverSeq = n;
                }
              } catch (_) {}
            }
          }

          for (const [normKey, dInfo] of driversToSync.entries()) {
            const cleanKey = normKeyFn(dInfo.fullName) || normKeyFn(normKey);
            if (!cleanKey || excludedKeys.has(cleanKey) || existingKeys.has(cleanKey)) {
              continue;
            }
            maxDriverSeq += 1;
            const newDriver = {
              organisation_id: targetOrgId,
              full_name: dInfo.fullName,
              phone: null,
              status: "active",
              notes: JSON.stringify({
                driver_code: `LW/${currentYear}/${String(maxDriverSeq).padStart(5, "0")}`,
                source: "trakzee_telematics",
                trakzee_driver_key: cleanKey,
                assigned_vehicle: dInfo.vehiclePlate,
                manually_edited: false,
              }),
            };
            const { error: dErr } = await supabase.from("drivers").insert(newDriver);
            if (!dErr) {
              existingKeys.add(cleanKey);
            }
          }
        } catch (_) {}
      }

      // Automated Odometer PM Trigger: Strictly scoped to targetOrgId's machines (4,500 km default interval)
      let pmTriggerCount = 0;
      const pmTriggerDetails: string[] = [];
      try {
        const { data: orgMachinesForPm } = await supabase
          .from("machines")
          .select("id")
          .eq("organisation_id", targetOrgId);
        const orgMachineIdsForPm = (orgMachinesForPm || []).map((m: any) => m.id);

        const { data: activeSchedules } = orgMachineIdsForPm.length > 0
          ? await supabase
              .from("service_schedules")
              .select("id, machine_id, name, service_type, interval_hours, last_service_hours, next_due_hours, instructions, status")
              .in("machine_id", orgMachineIdsForPm)
              .in("status", ["ok", "due_soon", "overdue", "active"])
          : { data: [] };

        if (activeSchedules && activeSchedules.length > 0) {
          const scheduleMachineIds = Array.from(new Set(activeSchedules.map((s: any) => s.machine_id)));
          const { data: openWos } = await supabase
            .from("work_orders")
            .select("id, machine_id, schedule_id")
            .in("machine_id", scheduleMachineIds)
            .in("status", ["open", "assigned", "in_progress", "waiting_parts"]);

          const existingOpenWos = new Set(
            (openWos || []).map((w: any) => `${w.machine_id}_${w.schedule_id}`)
          );

          const { data: freshMachines } = await supabase
            .from("machines")
            .select("id, name, plate_number, current_odometer_km")
            .in("id", scheduleMachineIds);

          const freshMachineMap = new Map((freshMachines || []).map((m: any) => [m.id, m]));

          for (const s of activeSchedules) {
            const m: any = freshMachineMap.get(s.machine_id);
            if (!m) continue;

            const currentOdo = Number(m.current_odometer_km || 0);
            const nextDue = Number(s.next_due_hours || 0);
            const interval = Number(s.interval_hours || DEFAULT_VEHICLE_SERVICE_INTERVAL_KM);
            const dueThreshold = getPmAutoWoThresholdKm(interval);

            if (currentOdo <= 0 || nextDue <= 0) continue;

            const remaining = nextDue - currentOdo;
            if (remaining <= dueThreshold) {
              const dedupeKey = `${s.machine_id}_${s.id}`;
              const isOverdue = remaining <= 0;

              await supabase
                .from("service_schedules")
                .update({ status: isOverdue ? "overdue" : "due_soon" })
                .eq("id", s.id);

              if (!existingOpenWos.has(dedupeKey)) {
                const plate = m.plate_number || m.name;
                const title = `PM: ${s.name} · ${plate}`;
                const description = `Automated Odometer-Triggered PM Work Order.\n` +
                  `Vehicle: ${plate} (${m.name})\n` +
                  `Live Telematics Odometer: ${currentOdo.toLocaleString()} km\n` +
                  `Target Threshold: ${nextDue.toLocaleString()} km (Interval: ${interval.toLocaleString()} km)\n` +
                  `Status: ${isOverdue ? `Overdue by ${Math.abs(remaining).toLocaleString()} km` : `Due in ${remaining.toLocaleString()} km`}\n\n` +
                  `Required Tasks:\n${s.instructions || "Inspect and replace scheduled maintenance items."}`;

                const { error: woErr } = await supabase.from("work_orders").insert({
                  organisation_id: targetOrgId,
                  machine_id: s.machine_id,
                  schedule_id: s.id,
                  title,
                  description,
                  priority: isOverdue ? "high" : "normal",
                  status: "open",
                  due_date: new Date().toISOString().slice(0, 10),
                });

                if (!woErr) {
                  existingOpenWos.add(dedupeKey);
                  pmTriggerCount++;
                  pmTriggerDetails.push(`${plate}: ${s.name} (${currentOdo.toLocaleString()} km)`);
                }
              }
            }
          }
        }
      } catch (pmErr) {
        console.error("Error in automated PM evaluation:", pmErr);
      }

      // Update last synced timestamp on organisation
      try {
        await supabase
          .from("organisations")
          .update({ trakzee_last_synced_at: nowIso })
          .eq("id", targetOrgId);
      } catch (_) {}

      return new Response(
        JSON.stringify({
          success: true,
          vehicles_returned: vehicleList.length,
          vehicles_updated: updatedCount,
          last_synced_at: nowIso,
          alerts_detected: liveAlertCandidates.length,
          alerts_inserted: liveAlertsInserted,
          available_fields: Array.from(availableFieldSet).sort(),
          pm_work_orders_created: pmTriggerCount,
          pm_details: pmTriggerDetails,
          details: syncLogs,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "evaluate_pm") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const targetOrgId = resolvedOrgId;
      // Scope strictly to machines belonging to targetOrgId
      const { data: orgMachines } = await supabase
        .from("machines")
        .select("id")
        .eq("organisation_id", targetOrgId);
      const orgMachineIds = (orgMachines || []).map((m: any) => m.id);

      const { data: activeSchedules } = orgMachineIds.length > 0
        ? await supabase
            .from("service_schedules")
            .select("id, machine_id, name, service_type, interval_hours, last_service_hours, next_due_hours, instructions, status")
            .in("machine_id", orgMachineIds)
            .in("status", ["ok", "due_soon", "overdue", "active"])
        : { data: [] };

      let pmCreated = 0;
      const details: string[] = [];

      if (activeSchedules && activeSchedules.length > 0) {
        const scheduleMachineIds = Array.from(new Set(activeSchedules.map((s: any) => s.machine_id)));
        const { data: openWos } = await supabase
          .from("work_orders")
          .select("id, machine_id, schedule_id")
          .in("machine_id", scheduleMachineIds)
          .in("status", ["open", "assigned", "in_progress", "waiting_parts"]);

        const existingOpenWos = new Set(
          (openWos || []).map((w: any) => `${w.machine_id}_${w.schedule_id}`)
        );

        const { data: freshMachines } = await supabase
          .from("machines")
          .select("id, name, plate_number, current_odometer_km")
          .in("id", scheduleMachineIds);

        const freshMachineMap = new Map((freshMachines || []).map((m: any) => [m.id, m]));

        for (const s of activeSchedules) {
          const m: any = freshMachineMap.get(s.machine_id);
          if (!m) continue;

          const currentOdo = Number(m.current_odometer_km || 0);
          const nextDue = Number(s.next_due_hours || 0);
          const interval = Number(s.interval_hours || DEFAULT_VEHICLE_SERVICE_INTERVAL_KM);
          const dueThreshold = getPmAutoWoThresholdKm(interval);

          if (currentOdo <= 0 || nextDue <= 0) continue;

          const remaining = nextDue - currentOdo;
          if (remaining <= dueThreshold) {
            const dedupeKey = `${s.machine_id}_${s.id}`;
            const isOverdue = remaining <= 0;

            await supabase
              .from("service_schedules")
              .update({ status: isOverdue ? "overdue" : "due_soon" })
              .eq("id", s.id);

            if (!existingOpenWos.has(dedupeKey)) {
              const plate = m.plate_number || m.name;
              const title = `PM: ${s.name} · ${plate}`;
              const description = `Automated Odometer-Triggered PM Work Order.\n` +
                `Vehicle: ${plate} (${m.name})\n` +
                `Live Telematics Odometer: ${currentOdo.toLocaleString()} km\n` +
                `Target Threshold: ${nextDue.toLocaleString()} km (Interval: ${interval.toLocaleString()} km)\n` +
                `Status: ${isOverdue ? `Overdue by ${Math.abs(remaining).toLocaleString()} km` : `Due in ${remaining.toLocaleString()} km`}\n\n` +
                `Required Tasks:\n${s.instructions || "Inspect and replace scheduled maintenance items."}`;

              const { error: woErr } = await supabase.from("work_orders").insert({
                organisation_id: targetOrgId,
                machine_id: s.machine_id,
                schedule_id: s.id,
                title,
                description,
                priority: isOverdue ? "high" : "normal",
                status: "open",
                due_date: new Date().toISOString().slice(0, 10),
              });

              if (!woErr) {
                existingOpenWos.add(dedupeKey);
                pmCreated++;
                details.push(`${plate}: ${s.name}`);
              }
            }
          }
        }
      }

      return new Response(
        JSON.stringify({ success: true, pm_work_orders_created: pmCreated, details }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "sync_alerts") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const targetOrgId = resolvedOrgId;

      // 1. Fetch caller's organisation settings
      const { data: org } = await supabase
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", targetOrgId)
        .maybeSingle();

      const { serverUrl, username, password, companyName, projectId } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        org,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Trakzee credentials are not configured yet. Please open Settings → Trakzee Telematics and save your Trakzee username and password.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 2. Login to Trakzee
      let loginRes: Response;
      try {
        loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Trakzee login timeout: ${netErr?.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginParsed = await safeParseJson(loginRes);
      const token = loginParsed.data?.data?.token;
      if (!token) {
        return new Response(
          JSON.stringify({
            success: false,
            error: loginParsed.data?.message || loginParsed.data?.error || "Failed to authenticate with Trakzee API for alerts",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 3. Fetch machines for targetOrgId only
      const { data: rawMachines } = await supabase
        .from("machines")
        .select("id, name, plate_number, current_odometer_km, notes")
        .eq("organisation_id", targetOrgId);

      const machines = (rawMachines || []).map((m: any) => {
        let mImei = "";
        let parsedNotes: any = {};
        try {
          if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
            parsedNotes = JSON.parse(m.notes);
            mImei = normalizePlate(parsedNotes.telematics_imei || parsedNotes.telematics?.imei);
          }
        } catch (_) {}
        return { ...m, _normImei: mImei, _normPlate: normalizePlate(m.plate_number || m.name), _parsedNotes: parsedNotes };
      });

      const matchMachine = (rawPlate: string, rawImei: string) => {
        const normPlate = normalizePlate(rawPlate);
        const normImei = normalizePlate(rawImei);
        return machines.find((m: any) => {
          if (normImei && m._normImei && m._normImei === normImei) return true;
          if (normPlate && m._normPlate && m._normPlate === normPlate) return true;
          if (normPlate && m._normPlate && (m._normPlate.includes(normPlate) || normPlate.includes(m._normPlate))) return true;
          return false;
        });
      };

      const candidates: CandidateAlertRow[] = [];
      const nowIso = new Date().toISOString();

      // 4. Query Trakzee Premium getAlertData (respecting <= 24h window & epoch-ms format + fallback)
      const alertApiRes = await fetchTrakzeeAlertData(
        serverUrl,
        projectId,
        token,
        username,
        password,
        companyName,
        {
          from: typeof body.from === "string" ? body.from : undefined,
          to: typeof body.to === "string" ? body.to : undefined,
          vehiclePlate: typeof body.vehicle_plate === "string" ? sanitizeString(body.vehicle_plate, 40) : undefined,
        }
      );

      let historicalAlertsMatched = 0;
      for (const item of alertApiRes.alerts) {
        const rawPlate = String(item.vehicle_no || item.vehicle_name || item.Vehicle_No || "").trim();
        const rawImei = sanitizeString(item.imei != null ? String(item.imei) : item.Imeino);
        const match = matchMachine(rawPlate, rawImei);
        if (!match) continue;

        historicalAlertsMatched++;
        const rawAlertType = parseTrakzeeString(item.alert_type || item.Alert_Type || item.alert) || "Telematics Alert";
        const speed = parseTrakzeeNumber(item.speed ?? item.Speed);
        const infoText = parseTrakzeeString(item.alert_info || item.description) || rawAlertType;
        const classified = classifyTrakzeeAlert(rawAlertType, { speed, message: infoText });
        const eventTimeIso = parseTrakzeeDateIso(
          item.alert_generation || item.datetime || item.Datetime || item.timestamp,
          nowIso
        );
        const loc = parseTrakzeeString(item.alert_location || item.location || item.Location);
        const driver = cleanTrakzeeDriverName(item);
        const externalId = item.alert_id != null ? `${item.alert_id}_${eventTimeIso.slice(0, 16)}` : null;

        candidates.push({
          organisation_id: targetOrgId,
          vehicle_id: match.id,
          alert_type: classified.alertType,
          severity: classified.severity,
          title: classified.title,
          message: infoText,
          latitude: parseTrakzeeNumber(item.latitude ?? item.Latitude),
          longitude: parseTrakzeeNumber(item.longitude ?? item.Longitude),
          event_time: eventTimeIso,
          is_acknowledged: false,
          notes: JSON.stringify({
            source: "trakzee_api",
            external_alert_id: externalId,
            raw_alert_type: rawAlertType,
            driver_name: driver,
            speed_kmh: speed != null && speed > 0 ? speed : null,
            location: loc,
            duration: parseTrakzeeString(item.alert_duration),
            raw: item,
          }),
          _dedupeSource: "trakzee_api",
          _externalId: externalId,
        });
      }

      // 5. Pull live fleet telemetry stream (getTokenBaseLiveData) & extract real-time safety alerts
      let liveVehiclesCount = 0;
      let liveAlertsDetected = 0;
      let liveApiError: string | null = null;
      const availableFieldSet = new Set<string>();
      const liveVehiclesSummary: any[] = [];

      try {
        const liveRes = await fetch(
          `${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "auth-code": token },
            body: JSON.stringify({ company_names: companyName, format: "json" }),
            redirect: "error",
            signal: AbortSignal.timeout(20000),
          }
        );
        const liveParsed = await safeParseJson(liveRes);
        const liveList: any[] =
          liveParsed.data?.root?.VehicleData ||
          liveParsed.data?.VehicleData ||
          (Array.isArray(liveParsed.data) ? liveParsed.data : []);
        liveVehiclesCount = liveList.length;

        for (const tVehicle of liveList) {
          for (const k of Object.keys(tVehicle || {})) {
            if (parseTrakzeeString((tVehicle as any)[k]) !== null) availableFieldSet.add(k);
          }

          const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
          const rawImei = sanitizeString(tVehicle.Imeino || tVehicle.imei);
          const match = matchMachine(rawPlate, rawImei);
          const ext = extractExtendedTelematics(tVehicle, nowIso);

          liveVehiclesSummary.push({
            vehicle_id: match?.id || null,
            plate: match?.plate_number || rawPlate || "Unknown",
            vehicle_name: match?.name || rawPlate || "Fleet Truck",
            imei: rawImei || null,
            status: ext.status,
            speed_kmh: ext.speed,
            ignition: ext.ign,
            odometer_km: ext.odoKm ?? match?.current_odometer_km ?? null,
            today_distance_km: ext.todayDistanceKm,
            battery_volt: ext.volt,
            battery_pct: ext.batteryPct,
            fuel_level: ext.fuelLevel,
            temperature_c: ext.temperatureC,
            ac_status: ext.acStatus,
            gps_fix: ext.gpsFix,
            satellites: ext.satellites,
            heading: ext.heading,
            latitude: ext.lat,
            longitude: ext.lng,
            location: ext.location,
            poi: ext.poi,
            driver_name: ext.driverName,
            idle_duration: ext.idleDuration,
            stop_duration: ext.stopDuration,
            status_duration: ext.statusDuration,
            device_model: ext.deviceModel,
            gps_time: ext.gpsTime,
          });

          if (!match) continue;

          const vAlerts = extractLiveTelemetrySafetyAlerts(tVehicle, match, targetOrgId, nowIso);
          liveAlertsDetected += vAlerts.length;
          candidates.push(...vAlerts);
        }
      } catch (liveErr: any) {
        liveApiError = liveErr?.message || "Failed to poll live telematics stream";
      }

      // 6. Deduplicate & ingest new alerts into public.gps_alerts
      const { inserted, skippedDuplicates } = await ingestAndDeduplicateAlerts(supabase, targetOrgId, candidates);

      // 7. Return full DB-hydrated TrakzeeTruckAlert[] + live vehicles + transparent diagnostics
      const hydratedAlerts = await fetchFormattedOrgAlerts(supabase, targetOrgId);

      return new Response(
        JSON.stringify({
          success: true,
          alerts_found: candidates.length,
          alerts_inserted: inserted,
          alerts_skipped_duplicates: skippedDuplicates,
          alerts: hydratedAlerts,
          live_vehicles: liveVehiclesSummary,
          diagnostics: {
            synced_at: nowIso,
            vehicles_live_count: liveVehiclesCount,
            available_fields: Array.from(availableFieldSet).sort(),
            alert_api_status: alertApiRes.status,
            alert_api_message: alertApiRes.message,
            alert_api_http_status: alertApiRes.httpStatus,
            alert_api_endpoint: alertApiRes.endpointUsed,
            alert_api_count: alertApiRes.alerts.length,
            historical_alerts_matched: historicalAlertsMatched,
            live_alerts_detected: liveAlertsDetected,
            live_api_error: liveApiError,
          },
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: false, error: `Unknown action: ${action}` }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || "Internal server error" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
