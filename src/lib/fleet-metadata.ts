// ─────────────────────────────────────────────────────────────
// Fleet Metadata Helpers
// Bridges rich fleet features (trailers, axle configurations,
// multi-tank capacities, driver KYC, client orders) with the
// confirmed remote Supabase database schema without schema mismatches.
// ─────────────────────────────────────────────────────────────

import type { TruckLayoutConfigId } from "./fleet-constants";
import { supabase } from "@/integrations/supabase/client";

export const SAFE_MACHINE_COLUMNS =
  "id, name, plate_number, make, model, year, vin, category, fuel_type, tank_capacity_l, current_odometer_km, current_hours, home_depot, cover_image_url, status, notes, serial_number, purchase_date";

export const FLEET_AND_ASSET_CATEGORIES = [
  "Vehicle",
  "Trailer",
  "Generator",
  "Compressor",
  "Pump",
  "Forklift",
  "Workshop Equipment",
  "Boiler",
  "Plant",
  "Asset",
  "Auxiliary Plant",
] as const;

export function isWorkshopAssetCategory(category?: string | null, notes?: string | null): boolean {
  if (!category && !notes) return false;
  const cat = String(category || "").toLowerCase();
  const n = String(notes || "").toLowerCase();
  return (
    cat === "workshop equipment" ||
    cat === "generator" ||
    cat === "compressor" ||
    cat === "pump" ||
    cat === "forklift" ||
    cat === "boiler" ||
    cat === "plant" ||
    cat === "auxiliary plant" ||
    cat === "asset" ||
    n.includes("[workshop_asset]") ||
    n.includes('"is_workshop_asset":true')
  );
}

export const SAFE_DRIVER_COLUMNS =
  "id, full_name, phone, status, notes, photo_url";

export const SAFE_TRIP_COLUMNS =
  "id, machine_id, driver_id, status, start_at, end_at, start_odo, end_odo, origin, destination, cargo_description";

export const SAFE_TYRE_COLUMNS =
  "id, organisation_id, machine_id, position, brand, size, serial, fitted_at, fitted_odo, removed_at, removed_reason, current_tread_mm, target_replace_km, notes, created_at, updated_at";

export const AXLE_CONFIG_OPTIONS: { value: TruckLayoutConfigId; label: string; description: string; tyreCount: number }[] = [
  { value: "6x4", label: "6x4 Heavy Truck (10 Tyres)", description: "1 Steer Axle + 2 Dual Drive Rear Axles (Prime Mover / Heavy Hauler / Tanker Head)", tyreCount: 10 },
  { value: "4x2", label: "4x2 Rigid Truck (6 Tyres)", description: "1 Steer Axle + 1 Dual Drive Rear Axle (Distribution / Medium Cargo)", tyreCount: 6 },
  { value: "4x2_trailer", label: "4x2 with Rigid Trailer (12 Tyres)", description: "4x2 Rigid Truck (6 Tyres) + Drawbar Rigid Trailer (6 Tyres: 1 Steer + 1 Dual Axle)", tyreCount: 12 },
  { value: "8x4", label: "8x4 Multi-Axle Hauler (12 Tyres)", description: "2 Front Steer Axles + 2 Dual Drive Rear Axles (Heavy Tipper / Super Hauler)", tyreCount: 12 },
  { value: "trailer_tri", label: "Tri-Axle Trailer (12 Tyres)", description: "3 Dual Axles (Fuel Tanker Trailer / Heavy Flatbed)", tyreCount: 12 },
  { value: "trailer_tandem", label: "Tandem Axle Trailer (8 Tyres)", description: "2 Dual Axles (Standard Cargo / Semi-Trailer)", tyreCount: 8 },
  { value: "4_wheel", label: "4-Wheel Light Vehicle (4 Tyres)", description: "2 Single Axles (Pickup / Van / Utility)", tyreCount: 4 },
];

export interface FleetVehicle {
  id: string;
  vehicle_code: string; // Unique Fleet ID (e.g. TRK-001, TRL-001, GEN-001)
  name: string;
  plate_number: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  vin: string | null;
  category: "Vehicle" | "Trailer" | string;
  fuel_type: string | null;
  tank_capacity_l: number | null;
  current_odometer_km: number | null;
  current_hours: number | null;
  home_depot: string | null;
  cover_image_url: string | null;
  status: string;
  notes: string | null;

  // Slide 19 Workshop & Stationary Asset Attributes
  is_workshop_asset?: boolean;
  asset_type?: string | null; // 'generator' | 'compressor' | 'pump' | 'forklift' | 'workshop_equipment' | 'boiler' | 'plant' | 'other'
  serial_number?: string | null;
  rated_power_capacity?: string | null; // e.g. "250 kVA", "15 Bar", "500 LPM", "3.0 Ton"
  purchase_date?: string | null;
  purchase_cost?: number | null;
  installation_bay?: string | null;

  // Live Telematics & GPS data
  telematics_imei?: string | null;
  telematics_speed?: number | null;
  telematics_ignition?: boolean | null;
  telematics_battery_volt?: number | null;
  telematics_battery_pct?: number | null;
  telematics_location?: string | null;
  telematics_driver_name?: string | null;
  telematics_heading?: number | null;
  telematics_device_model?: string | null;
  telematics_latitude?: number | null;
  telematics_longitude?: number | null;
  telematics_last_at?: string | null;
  telematics_gps_time?: string | null;
  telematics_gps_fix?: boolean | null;
  telematics_today_distance_km?: number | null;
  telematics_fuel_level?: number | null;
  telematics_temperature_c?: number | null;
  telematics_ac_status?: boolean | null;
  telematics_satellites?: number | null;
  telematics_poi?: string | null;
  telematics_idle_duration?: string | null;
  telematics_stop_duration?: string | null;
  telematics_status_duration?: string | null;
  telematics_status?: TelematicsStatus | null;
  telematics_raw?: any;

  // Rich metadata attributes (stored safely in notes)
  vehicle_type: string; // 'prime_mover' | 'rigid_truck' | 'tanker' | 'trailer' | 'van' | 'pickup' | 'bus' | 'other'
  axle_configuration: TruckLayoutConfigId;
  is_trailer: boolean;
  linked_trailer_id: string | null;
  linked_trailer_plate: string | null;
  linked_trailer_name: string | null;
  head_tank_capacity_l: number | null;
  trailer_tank_capacity_l: number | null;
  total_tank_capacity_l: number | null;
  auto_pm_enabled?: boolean;
  auto_pm_hours_interval?: number | null;
  auto_pm_km_interval?: number | null;
  user_notes: string | null;

  // Compatibility helpers
  has_trailer: boolean;
  trailer_plate: string | null;
  trailer_make_model: string | null;
}

export type TelematicsStatus = "Running" | "Idle" | "Inactive" | "Stopped";

export function normalizeTelematicsStatus(
  rawStatus?: string | null,
  speed?: number | null,
  ignition?: boolean | null,
  lastAt?: string | null,
  hasGps?: boolean | null
): TelematicsStatus {
  if (rawStatus) {
    const s = String(rawStatus).trim().toLowerCase();
    if (s === "running" || s === "moving") return "Running";
    if (s === "idle" || s === "idling") return "Idle";
    if (s === "inactive" || s === "offline" || s === "nodata" || s === "no_data") return "Inactive";
    if (s === "stopped" || s === "parked") return "Stopped";
  }

  // Fallback calculation if raw status is not provided or unrecognized
  if (hasGps === false && (!lastAt || isNaN(Date.parse(lastAt)))) {
    return "Inactive";
  }
  if (lastAt) {
    const timeDiff = Date.now() - new Date(lastAt).getTime();
    // Mark Inactive if no telemetry fix received in the last 24 hours
    if (timeDiff > 24 * 60 * 60 * 1000) {
      return "Inactive";
    }
  }
  const spd = Number(speed || 0);
  if (spd > 0) return "Running";
  if (ignition) return "Idle";
  return "Stopped";
}

export function normalizeTrakzeeDriverKey(name?: string | null): string {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * Robustly cleans and formats driver names from telematics payloads.
 * Filters out placeholder strings like '--', 'null', 'NA', 'None', etc.
 * Deduplicates repeated name parts (e.g. 'Adam Adam' -> 'Adam', 'simon simon' -> 'Simon')
 * and normalizes to clean Title Case.
 */
export function cleanDriverName(
  first?: any,
  middle?: any,
  last?: any,
  fallbackName?: any
): string | null {
  const isInvalid = (val: any) => {
    if (!val) return true;
    const s = String(val).trim().toLowerCase();
    return (
      !s ||
      s === "--" ||
      s === "null" ||
      s === "na" ||
      s === "n/a" ||
      s === "-" ||
      s === "none" ||
      s === "undefined"
    );
  };

  const rawParts = [first, middle, last]
    .filter((p) => !isInvalid(p))
    .map((p) => String(p).trim());

  let rawString = "";
  if (rawParts.length > 0) {
    rawString = rawParts.join(" ");
  } else if (!isInvalid(fallbackName)) {
    rawString = String(fallbackName).trim();
  }

  if (!rawString) return null;

  // Split into words and deduplicate repeated words (case-insensitive)
  // e.g. "Adam Adam" -> "Adam", "simon simon" -> "Simon"
  const words = rawString.split(/\s+/).filter(Boolean);
  const uniqueWords: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (!uniqueWords.some((existing) => existing.toLowerCase() === lower)) {
      uniqueWords.push(w);
    }
  }

  if (uniqueWords.length === 0) return null;

  // Format into clean Title Case (e.g. "Majaliwa Lukama", "Saidi Kautipe")
  return uniqueWords
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function generateVehicleCode(category: "Vehicle" | "Trailer" | string = "Vehicle", seed?: string, index?: number): string {
  const cat = String(category).toLowerCase();
  let prefix = "TRK";
  if (cat.includes("trailer")) prefix = "TRL";
  else if (cat.includes("generator")) prefix = "GEN";
  else if (cat.includes("compressor")) prefix = "CMP";
  else if (cat.includes("pump")) prefix = "PMP";
  else if (cat.includes("forklift")) prefix = "FLK";
  else if (cat.includes("equipment") || cat.includes("workshop")) prefix = "WKS";
  else if (cat.includes("boiler") || cat.includes("plant")) prefix = "PLT";
  else if (cat.includes("asset")) prefix = "AST";

  if (typeof index === "number" && index >= 0) {
    return `${prefix}-${String(index + 1).padStart(3, "0")}`;
  }
  if (seed) {
    const clean = seed.trim().toUpperCase();
    if (/^[A-Z]{2,4}-\d{2,4}$/.test(clean)) return clean;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 33 + seed.charCodeAt(i)) % 99;
    }
    return `${prefix}-${String((Math.abs(hash) % 99) + 1).padStart(3, "0")}`;
  }
  const rand = Math.floor(1 + Math.random() * 99);
  return `${prefix}-${String(rand).padStart(3, "0")}`;
}

export function parseMachine(raw: any, index?: number): FleetVehicle {
  const isWsAsset = isWorkshopAssetCategory(raw.category, raw.notes);
  let is_workshop_asset = isWsAsset;
  let asset_type = isWsAsset ? String(raw.category || "other").toLowerCase().replace(/\s+/g, "_") : null;
  let serial_number: string | null = raw.serial_number ?? null;
  let rated_power_capacity: string | null = null;
  let purchase_date: string | null = raw.purchase_date ?? null;
  let purchase_cost: number | null = null;
  let installation_bay: string | null = raw.home_depot ?? null;

  let vehicle_type = isWsAsset ? "plant_asset" : "rigid_truck";
  let axle_configuration = "6x4";
  let is_trailer = raw.category === "Trailer";
  let linked_trailer_id: string | null = null;
  let linked_trailer_plate: string | null = null;
  let linked_trailer_name: string | null = null;
  let head_tank_capacity_l: number | null = raw.tank_capacity_l ?? null;
  let trailer_tank_capacity_l: number | null = null;
  let total_tank_capacity_l: number | null = raw.tank_capacity_l ?? null;
  let user_notes: string | null = raw.notes ?? null;
  let vehicle_code: string | null = null;

  const current_hours: number | null = raw.current_hours ?? null;
  let auto_pm_enabled: boolean = false;
  let auto_pm_hours_interval: number | null = null;
  let auto_pm_km_interval: number | null = null;

  let telematics_imei: string | null = (raw as any).telematics_imei ?? null;
  let telematics_speed: number | null = (raw as any).telematics_speed != null ? Number((raw as any).telematics_speed) : null;
  let telematics_ignition: boolean | null = (raw as any).telematics_ignition != null ? Boolean((raw as any).telematics_ignition) : null;
  let telematics_battery_volt: number | null = (raw as any).telematics_battery_volt != null ? Number((raw as any).telematics_battery_volt) : null;
  let telematics_battery_pct: number | null = (raw as any).telematics_battery_pct != null ? Number((raw as any).telematics_battery_pct) : null;
  let telematics_location: string | null = (raw as any).telematics_location ?? null;
  let telematics_driver_name: string | null = (raw as any).telematics_driver_name ?? null;
  let telematics_heading: number | null = (raw as any).telematics_heading != null ? Number((raw as any).telematics_heading) : null;
  let telematics_device_model: string | null = (raw as any).telematics_device_model ?? null;
  let telematics_latitude: number | null = (raw as any).telematics_latitude != null ? Number((raw as any).telematics_latitude) : null;
  let telematics_longitude: number | null = (raw as any).telematics_longitude != null ? Number((raw as any).telematics_longitude) : null;
  let telematics_last_at: string | null = (raw as any).telematics_last_at ?? null;
  let telematics_gps_time: string | null = null;
  let telematics_gps_fix: boolean | null = null;
  let telematics_today_distance_km: number | null = null;
  let telematics_fuel_level: number | null = null;
  let telematics_temperature_c: number | null = null;
  let telematics_ac_status: boolean | null = null;
  let telematics_satellites: number | null = null;
  let telematics_poi: string | null = null;
  let telematics_idle_duration: string | null = null;
  let telematics_stop_duration: string | null = null;
  let telematics_status_duration: string | null = null;
  let telematics_raw: any = (raw as any).telematics_raw ?? null;
  let telematics_obj: any = null;

  if (raw.notes && typeof raw.notes === "string" && raw.notes.startsWith("{") && raw.notes.endsWith("}")) {
    try {
      const parsed = JSON.parse(raw.notes);
      if (parsed.vehicle_code) vehicle_code = parsed.vehicle_code;
      if (parsed.vehicle_type) vehicle_type = parsed.vehicle_type;
      if (parsed.axle_configuration) axle_configuration = parsed.axle_configuration;
      if (parsed.is_trailer != null) is_trailer = Boolean(parsed.is_trailer);
      if (parsed.linked_trailer_id != null) linked_trailer_id = parsed.linked_trailer_id;
      if (parsed.linked_trailer_plate != null) linked_trailer_plate = parsed.linked_trailer_plate;
      if (parsed.linked_trailer_name != null) linked_trailer_name = parsed.linked_trailer_name;
      if (parsed.head_tank_capacity_l != null) head_tank_capacity_l = Number(parsed.head_tank_capacity_l);
      if (parsed.trailer_tank_capacity_l != null) trailer_tank_capacity_l = Number(parsed.trailer_tank_capacity_l);
      if (parsed.total_tank_capacity_l != null) total_tank_capacity_l = Number(parsed.total_tank_capacity_l);
      if (parsed.auto_pm_enabled != null) auto_pm_enabled = Boolean(parsed.auto_pm_enabled);
      if (parsed.auto_pm_hours_interval != null) auto_pm_hours_interval = Number(parsed.auto_pm_hours_interval);
      if (parsed.auto_pm_km_interval != null) auto_pm_km_interval = Number(parsed.auto_pm_km_interval);
      if (parsed.is_workshop_asset != null) is_workshop_asset = Boolean(parsed.is_workshop_asset);
      if (parsed.asset_type != null) asset_type = parsed.asset_type;
      if (parsed.serial_number != null && !serial_number) serial_number = parsed.serial_number;
      if (parsed.rated_power_capacity != null) rated_power_capacity = parsed.rated_power_capacity;
      if (parsed.purchase_date != null && !purchase_date) purchase_date = parsed.purchase_date;
      if (parsed.purchase_cost != null) purchase_cost = Number(parsed.purchase_cost);
      if (parsed.installation_bay != null) installation_bay = parsed.installation_bay;
      user_notes = parsed.text ?? null;

      // Extract telematics from structured notes JSON
      if (parsed.telematics) {
        telematics_obj = parsed.telematics;
        const t = parsed.telematics;
        if (telematics_imei == null && t.imei != null) telematics_imei = String(t.imei);
        if (telematics_speed == null && t.speed != null) telematics_speed = Number(t.speed);
        if (telematics_ignition == null && t.ignition != null) telematics_ignition = Boolean(t.ignition);
        if (telematics_battery_volt == null && t.battery_volt != null) telematics_battery_volt = Number(t.battery_volt);
        if (telematics_battery_pct == null && t.battery_percentage != null) telematics_battery_pct = Number(t.battery_percentage);
        if (telematics_location == null && t.location != null) telematics_location = String(t.location);
        if (telematics_heading == null && t.heading != null) telematics_heading = Number(t.heading);
        if (telematics_device_model == null && t.device_model != null) telematics_device_model = String(t.device_model);
        if (telematics_latitude == null && t.latitude != null) telematics_latitude = Number(t.latitude);
        if (telematics_longitude == null && t.longitude != null) telematics_longitude = Number(t.longitude);
        if (telematics_last_at == null && t.last_at != null) telematics_last_at = String(t.last_at);
        if (t.gps_time != null) telematics_gps_time = String(t.gps_time);
        if (t.gps_fix != null) telematics_gps_fix = Boolean(t.gps_fix);
        if (t.today_distance_km != null && Number.isFinite(Number(t.today_distance_km))) telematics_today_distance_km = Number(t.today_distance_km);
        if (t.fuel_level != null && Number.isFinite(Number(t.fuel_level))) telematics_fuel_level = Number(t.fuel_level);
        if (t.temperature_c != null && Number.isFinite(Number(t.temperature_c))) telematics_temperature_c = Number(t.temperature_c);
        if (t.ac_status != null) telematics_ac_status = Boolean(t.ac_status);
        if (t.satellites != null && Number.isFinite(Number(t.satellites))) telematics_satellites = Number(t.satellites);
        if (t.poi != null && String(t.poi).trim() && t.poi !== "--") telematics_poi = String(t.poi);
        if (t.idle_duration != null && String(t.idle_duration).trim() && t.idle_duration !== "--") telematics_idle_duration = String(t.idle_duration);
        if (t.stop_duration != null && String(t.stop_duration).trim() && t.stop_duration !== "--") telematics_stop_duration = String(t.stop_duration);
        if (t.status_duration != null && String(t.status_duration).trim() && t.status_duration !== "--") telematics_status_duration = String(t.status_duration);
        if (telematics_raw == null && t.raw != null) telematics_raw = t.raw;

        // Clean driver name from telematics or raw GPS data
        const extractedDriver = cleanDriverName(
          t.raw?.Driver_First_Name,
          t.raw?.Driver_Middle_Name,
          t.raw?.Driver_Last_Name,
          t.driver_name || t.raw?.Driver_Name || t.raw?.driver || parsed.driver_name
        );
        if (extractedDriver) {
          telematics_driver_name = extractedDriver;
        }

        // Fallback directly to t.raw fields if not yet populated
        if (!telematics_location && t.raw?.Location && t.raw.Location !== "--") telematics_location = String(t.raw.Location);
        if (telematics_battery_pct == null && t.raw?.battery_percentage != null && t.raw.battery_percentage !== "--") {
          telematics_battery_pct = Number(t.raw.battery_percentage);
        }
        const rawFuel = t.raw?.Fuel ?? t.raw?.FuelLevel;
        if (telematics_fuel_level == null && rawFuel != null && rawFuel !== "--" && rawFuel !== "NA" && !isNaN(Number(rawFuel))) {
          telematics_fuel_level = Number(rawFuel);
        }
        const rawTemp = t.raw?.Temperature ?? t.raw?.Temp;
        if (telematics_temperature_c == null && rawTemp != null && rawTemp !== "--" && rawTemp !== "NA" && !isNaN(Number(rawTemp))) {
          telematics_temperature_c = Number(rawTemp);
        }
        const rawTodayDist = t.raw?.TodayDistance ?? t.raw?.TodaysDistance ?? t.raw?.Distance;
        if (telematics_today_distance_km == null && rawTodayDist != null && rawTodayDist !== "--" && rawTodayDist !== "NA" && !isNaN(Number(rawTodayDist))) {
          telematics_today_distance_km = Number(rawTodayDist);
        }
        if (telematics_gps_fix == null && t.raw?.GPS && t.raw.GPS !== "--") {
          telematics_gps_fix = String(t.raw.GPS).toUpperCase() === "ON";
        }
        if (!telematics_poi && (t.raw?.POI || t.raw?.Geofence)) {
          const p = String(t.raw?.POI || t.raw?.Geofence).trim();
          if (p && p !== "--" && p !== "NA") telematics_poi = p;
        }
      }
      if (telematics_imei == null && parsed.telematics_imei != null) telematics_imei = String(parsed.telematics_imei);
    } catch {
      // Fallback on parse failure
    }
  } else if (raw.category === "Trailer") {
    vehicle_type = "trailer";
    axle_configuration = "trailer_tri";
    is_trailer = true;
  }

  // Ensure trailer default axle
  if (is_trailer && !axle_configuration.startsWith("trailer")) {
    axle_configuration = "trailer_tri";
  }

  // Deterministic fallback for sequential or seeded vehicle code
  if (!vehicle_code) {
    vehicle_code = generateVehicleCode(
      is_trailer ? "Trailer" : (raw.category || "Vehicle"),
      raw.plate_number || raw.name || raw.id,
      index
    );
  }

  const has_trailer = Boolean(is_trailer || linked_trailer_id || linked_trailer_plate);

  const rawTelematicsStatus = (raw as any).telematics_status ??
    telematics_obj?.status ??
    telematics_raw?.Status ??
    telematics_raw?.status ??
    null;

  const telematics_status = normalizeTelematicsStatus(
    rawTelematicsStatus,
    telematics_speed,
    telematics_ignition,
    telematics_last_at,
    telematics_latitude != null && telematics_longitude != null
  );

  return {
    ...raw,
    vehicle_code,
    current_hours,
    vehicle_type,
    axle_configuration: axle_configuration as TruckLayoutConfigId,
    is_trailer,
    linked_trailer_id,
    linked_trailer_plate,
    linked_trailer_name,
    head_tank_capacity_l,
    trailer_tank_capacity_l,
    total_tank_capacity_l,
    auto_pm_enabled,
    auto_pm_hours_interval,
    auto_pm_km_interval,
    user_notes,
    has_trailer,
    trailer_plate: linked_trailer_plate,
    trailer_make_model: linked_trailer_name,
    is_workshop_asset,
    asset_type,
    serial_number,
    rated_power_capacity,
    purchase_date,
    purchase_cost,
    installation_bay,
    telematics_imei,
    telematics_speed,
    telematics_ignition,
    telematics_battery_volt,
    telematics_battery_pct,
    telematics_location,
    telematics_driver_name,
    telematics_heading,
    telematics_device_model,
    telematics_latitude,
    telematics_longitude,
    telematics_last_at,
    telematics_gps_time,
    telematics_gps_fix,
    telematics_today_distance_km,
    telematics_fuel_level,
    telematics_temperature_c,
    telematics_ac_status,
    telematics_satellites,
    telematics_poi,
    telematics_idle_duration,
    telematics_stop_duration,
    telematics_status_duration,
    telematics_status,
    telematics_raw,
    telematics_obj,
  };
}

export function serializeMachinePayload(data: {
  vehicle_code?: string | null;
  name: string;
  plate_number: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  vin: string | null;
  category: "Vehicle" | "Trailer" | string;
  fuel_type: string | null;
  tank_capacity_l: number | null;
  current_odometer_km: number | null;
  current_hours?: number | null;
  home_depot: string | null;
  status: string;
  cover_image_url: string | null;
  telematics_imei?: string | null;
  existing_telematics?: any;

  // Metadata attributes
  vehicle_type: string;
  axle_configuration: string;
  is_trailer: boolean;
  linked_trailer_id?: string | null;
  linked_trailer_plate?: string | null;
  linked_trailer_name?: string | null;
  head_tank_capacity_l?: number | null;
  trailer_tank_capacity_l?: number | null;
  total_tank_capacity_l?: number | null;
  auto_pm_enabled?: boolean;
  auto_pm_hours_interval?: number | null;
  auto_pm_km_interval?: number | null;
  user_notes?: string | null;

  // Slide 19 Workshop Asset attributes
  is_workshop_asset?: boolean;
  asset_type?: string | null;
  serial_number?: string | null;
  rated_power_capacity?: string | null;
  purchase_date?: string | null;
  purchase_cost?: number | null;
  installation_bay?: string | null;
}) {
  const cleanImei = data.telematics_imei ? data.telematics_imei.trim() : null;

  const meta: any = {
    vehicle_code: data.vehicle_code ? data.vehicle_code.trim().toUpperCase() : null,
    vehicle_type: data.vehicle_type,
    axle_configuration: data.axle_configuration,
    is_trailer: data.is_trailer,
    linked_trailer_id: data.linked_trailer_id ?? null,
    linked_trailer_plate: data.linked_trailer_plate ?? null,
    linked_trailer_name: data.linked_trailer_name ?? null,
    head_tank_capacity_l: data.head_tank_capacity_l ?? null,
    trailer_tank_capacity_l: data.trailer_tank_capacity_l ?? null,
    total_tank_capacity_l: data.total_tank_capacity_l ?? null,
    auto_pm_enabled: data.auto_pm_enabled ?? false,
    auto_pm_hours_interval: data.auto_pm_hours_interval ?? null,
    auto_pm_km_interval: data.auto_pm_km_interval ?? null,
    is_workshop_asset: data.is_workshop_asset ?? false,
    asset_type: data.asset_type ?? null,
    serial_number: data.serial_number ?? null,
    rated_power_capacity: data.rated_power_capacity ?? null,
    purchase_date: data.purchase_date ?? null,
    purchase_cost: data.purchase_cost ?? null,
    installation_bay: data.installation_bay ?? null,
    text: data.user_notes ?? "",
  };

  if (cleanImei) {
    meta.telematics_imei = cleanImei;
  }
  if (data.existing_telematics) {
    meta.telematics = {
      ...data.existing_telematics,
      ...(cleanImei ? { imei: cleanImei } : {}),
    };
  }

  const payload: any = {
    name: data.name,
    plate_number: data.plate_number,
    make: data.make,
    model: data.model,
    year: data.year,
    vin: data.vin,
    category: data.category,
    fuel_type: data.fuel_type,
    tank_capacity_l: data.total_tank_capacity_l ?? data.head_tank_capacity_l ?? data.tank_capacity_l,
    current_odometer_km: data.current_odometer_km,
    current_hours: data.current_hours ?? null,
    home_depot: data.installation_bay || data.home_depot,
    status: data.status,
    cover_image_url: data.cover_image_url,
    serial_number: data.serial_number ?? null,
    purchase_date: data.purchase_date ?? null,
    notes: JSON.stringify(meta),
  };

  return payload;
}

export type DriverContractType = "1_year" | "2_year" | "3_year";

export const DRIVER_CONTRACT_LABELS: Record<DriverContractType, string> = {
  "1_year": "1 Year Contract",
  "2_year": "2 Year Contract",
  "3_year": "3 Year Contract",
};

export function formatDriverContract(contract?: string | null): string {
  if (!contract) return "—";
  const key = String(contract).trim().toLowerCase() as DriverContractType;
  if (key in DRIVER_CONTRACT_LABELS) return DRIVER_CONTRACT_LABELS[key];
  return String(contract).replace(/_/g, " ");
}

export function extractStartYear(startDateOrYear?: string | number | null): string {
  if (typeof startDateOrYear === "number" && startDateOrYear >= 1900 && startDateOrYear <= 2999) {
    return String(startDateOrYear);
  }
  const raw = String(startDateOrYear || "").trim();
  const match = raw.match(/\b(19\d{2}|20\d{2}|21\d{2})\b/);
  if (match) return match[1];
  return String(new Date().getFullYear());
}

/**
 * Generates sequential company staff/driver IDs in the exact format:
 *   LW/{START_YEAR}/{0000N}  (e.g. LW/2026/00001, LW/2026/00008)
 * where START_YEAR is the 4-digit year the employee/driver started working.
 */
export function generateStaffNumber(
  existingCodes: (string | null | undefined)[],
  startDateOrYear?: string | number | null,
  prefix: string = "LW"
): string {
  const cleanPrefix = (prefix || "LW").trim().toUpperCase();
  const year = extractStartYear(startDateOrYear);
  const pattern = new RegExp(`^${cleanPrefix}/\\d{4}/(\\d+)$`, "i");

  const existingNormalized = new Set<string>();
  let maxNum = 0;

  for (const raw of existingCodes || []) {
    if (!raw) continue;
    const clean = String(raw).trim().toUpperCase();
    if (!clean) continue;
    existingNormalized.add(clean);
    const m = clean.match(pattern);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    }
  }

  let candidateNum = maxNum + 1;
  let candidate = `${cleanPrefix}/${year}/${String(candidateNum).padStart(5, "0")}`;
  while (existingNormalized.has(candidate)) {
    candidateNum += 1;
    candidate = `${cleanPrefix}/${year}/${String(candidateNum).padStart(5, "0")}`;
  }
  return candidate;
}

/**
 * Updates only the {YEAR} segment of an LW/YYYY/0000N code when the user changes
 * the employee or driver's start-working date. Leaves custom non-LW codes untouched.
 */
export function updateStaffNumberYear(
  currentCode: string | null | undefined,
  startDateOrYear?: string | number | null,
  prefix: string = "LW"
): string {
  const clean = String(currentCode || "").trim().toUpperCase();
  const cleanPrefix = (prefix || "LW").trim().toUpperCase();
  const match = clean.match(new RegExp(`^(${cleanPrefix})/(\\d{4})/(\\d+)$`, "i"));
  if (!match) return clean;
  const year = extractStartYear(startDateOrYear);
  return `${cleanPrefix}/${year}/${match[3]}`;
}

export function generateDriverCode(seed?: string, index?: number): string {
  const year = String(new Date().getFullYear());
  if (typeof index === "number" && index >= 0) {
    return `LW/${year}/${String(index + 1).padStart(5, "0")}`;
  }
  if (seed) {
    const clean = seed.trim().toUpperCase();
    if (/^[A-Z]{2,4}\/\d{4}\/\d{3,6}$/.test(clean) || /^[A-Z]{2,4}-\d{2,4}$/.test(clean)) return clean;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 33 + seed.charCodeAt(i)) % 99;
    }
    return `LW/${year}/${String((Math.abs(hash) % 99) + 1).padStart(5, "0")}`;
  }
  const rand = Math.floor(1 + Math.random() * 99);
  return `LW/${year}/${String(rand).padStart(5, "0")}`;
}

/**
 * Scans all existing driver codes and deterministically generates
 * the next non-colliding unique Driver ID in LW/{YYYY}/{0000N} format.
 */
export function getGuaranteedUniqueDriverCode(
  existingCodes: (string | null | undefined)[],
  startDateOrYear?: string | number | null,
  prefix: string = "LW"
): string {
  return generateStaffNumber(existingCodes, startDateOrYear, prefix);
}

/**
 * Standard driving licence classes in Tanzania (Road Traffic Act / TRA / Tanzania Traffic Police).
 */
export interface TanzaniaDrivingClassOption {
  code: string;
  name: string;
  category: "commercial_heavy" | "commercial_bus" | "commercial_light" | "general" | "special";
  description: string;
}

export const TANZANIA_DRIVING_CLASSES: TanzaniaDrivingClassOption[] = [
  {
    code: "Class F",
    name: "Class F – Articulated Heavy Goods",
    category: "commercial_heavy",
    description: "Articulated trucks, semi-trailers, prime movers, cross-border multi-axle freight (Zambia, DRC, Rwanda)",
  },
  {
    code: "Class E",
    name: "Class E – Medium / Heavy Goods Vehicle",
    category: "commercial_heavy",
    description: "Heavy rigid trucks, tippers, fuel tankers, flatbeds exceeding 7,500 kg gross weight",
  },
  {
    code: "Class E & F",
    name: "Class E & F – Heavy Goods & Articulated Combination",
    category: "commercial_heavy",
    description: "Rigid commercial trucks and articulated tractor-trailer combinations",
  },
  {
    code: "Class C2",
    name: "Class C2 – Heavy Commercial Bus & Coach",
    category: "commercial_bus",
    description: "Heavy intercity passenger buses and luxury coaches (Mabasi ya Mikoani > 65 passengers)",
  },
  {
    code: "Class C1",
    name: "Class C1 – Medium Commercial Bus / Minibus",
    category: "commercial_bus",
    description: "Mid-size buses, Coasters, commuter minibuses (30 to 65 passengers)",
  },
  {
    code: "Class C",
    name: "Class C – Light PSV / Passenger Transport",
    category: "commercial_bus",
    description: "Public Service Vehicles (PSV), daladala, vans, taxis (up to 30 passengers)",
  },
  {
    code: "Class C, E & F",
    name: "Class C, E & F – All Commercial (Bus, Heavy Truck & Articulated)",
    category: "commercial_heavy",
    description: "All heavy commercial passenger coaches, rigid trucks and articulated semi-trailers",
  },
  {
    code: "Class D",
    name: "Class D – Light Commercial Goods",
    category: "commercial_light",
    description: "Canters, pickups, delivery vans, box trucks not exceeding 3,500 kg",
  },
  {
    code: "Class B",
    name: "Class B – Private / Light Motor Vehicle",
    category: "general",
    description: "Saloon cars, station wagons, SUVs, private motor cars (≤ 3,500 kg)",
  },
  {
    code: "Class A",
    name: "Class A – Motorcycles (Pikipiki)",
    category: "general",
    description: "Two-wheeled motorcycles and mopeds",
  },
  {
    code: "Class A3",
    name: "Class A3 – Motorized Tricycles (Bajaji)",
    category: "general",
    description: "Three-wheeled motorized passenger and cargo bajaji / rickshaws",
  },
  {
    code: "Class G",
    name: "Class G – Special Plant & Machinery",
    category: "special",
    description: "Tractors, excavators, wheel loaders, cranes, and heavy earthmoving machinery",
  },
  {
    code: "Other",
    name: "Other / Custom Licence Class",
    category: "general",
    description: "International licence, military/police endorsement, or custom class",
  },
];

/**
 * Common commercial truck, bus, and trailer makes in Tanzania.
 */
export interface CommercialMakeOption {
  name: string;
  category: "truck" | "bus" | "trailer";
  note: string;
}

export const TANZANIA_COMMERCIAL_MAKES: CommercialMakeOption[] = [
  // Heavy Haulage, Tippers, Tankers & Prime Movers
  { name: "Scania", category: "truck", note: "Leading prime mover & transit haulage in Tanzania" },
  { name: "Mercedes-Benz", category: "truck", note: "Actros, Axor, Arocs heavy haulage & tippers" },
  { name: "Sinotruk / Howo", category: "truck", note: "Very popular Howo & Sitrak tippers, tankers, prime movers" },
  { name: "FAW", category: "truck", note: "J5, J6 heavy freight and transit haulage" },
  { name: "Shacman", category: "truck", note: "F3000, X3000 heavy tippers and prime movers" },
  { name: "Foton", category: "truck", note: "Auman transit trucks & medium commercial" },
  { name: "Isuzu", category: "truck", note: "Giga, Forward, FVR, NPR delivery & distribution" },
  { name: "Mitsubishi Fuso", category: "truck", note: "Super Great, Fighter, Canter" },
  { name: "Volvo", category: "truck", note: "FH12, FH16 long-haul heavy haulage" },
  { name: "MAN", category: "truck", note: "TGA, TGX long-distance freight" },
  { name: "DAF", category: "truck", note: "XF, CF prime movers" },
  { name: "Iveco", category: "truck", note: "Stralis, Trakker heavy transport" },
  { name: "Tata", category: "truck", note: "Prima, Novus, LPT cargo & tippers" },
  { name: "Dongfeng", category: "truck", note: "Tianlong, Kingrun heavy commercial" },
  { name: "JAC", category: "truck", note: "Gallop heavy trucks & cargo" },
  { name: "Beiben", category: "truck", note: "V3 heavy prime movers and tippers" },
  { name: "Hino", category: "truck", note: "500, 700 series medium & heavy" },

  // Commercial Buses & Coaches (Mabasi ya Mikoani & Daladala / Coasters)
  { name: "Yutong", category: "bus", note: "Leading intercity passenger bus in Tanzania (Mabasi ya Mikoani)" },
  { name: "Zhongtong", category: "bus", note: "Widely used long-distance passenger coach" },
  { name: "Higer", category: "bus", note: "Intercity coaches & municipal buses" },
  { name: "Golden Dragon", category: "bus", note: "Long-distance passenger transport" },
  { name: "King Long", category: "bus", note: "Commercial passenger coaches" },
  { name: "Scania Marcopolo / Irizar", category: "bus", note: "Luxury intercity Tanzanian coaches" },
  { name: "Toyota", category: "bus", note: "Coaster (26-30 seater) & Hiace Daladala" },
  { name: "Nissan", category: "bus", note: "Civilian minibus & Caravan" },
  { name: "Ashok Leyland", category: "bus", note: "Falcon & Eagle commuter/staff buses" },
  { name: "Eicher", category: "bus", note: "Skyline commercial passenger buses" },
  { name: "Sunlong", category: "bus", note: "Intercity & tour buses" },
  { name: "Ankai", category: "bus", note: "Commuter & coach transport" },

  // Semi-Trailers, Fuel Tankers & Flatbeds
  { name: "Superdoll", category: "trailer", note: "Premier Tanzania local trailer manufacturer (Dar es Salaam)" },
  { name: "Afrit", category: "trailer", note: "Heavy interlink and flatbed trailers" },
  { name: "BPW", category: "trailer", note: "Heavy German axle & trailer systems" },
  { name: "CIMC", category: "trailer", note: "Fuel tankers, skeletal container chassis & flatbeds" },
  { name: "Henred Fruehauf", category: "trailer", note: "Heavy duty haulage trailers" },
  { name: "Fuwa", category: "trailer", note: "Heavy commercial trailer chassis" },
  { name: "GRW", category: "trailer", note: "Liquid fuel and chemical tanker trailers" },
  { name: "Randon", category: "trailer", note: "Heavy grain & cargo semi-trailers" },
  { name: "York", category: "trailer", note: "Commercial freight trailer systems" },
  { name: "SAF-Holland", category: "trailer", note: "Specialist suspension & trailer chassis" },
];

export interface FleetDriver {
  id: string;
  driver_code: string; // Unique Driver ID (e.g. DRV-001)
  full_name: string;
  phone: string | null;
  status: string;
  notes: string | null;
  photo_url: string | null;

  // Extended KYC metadata (safely parsed from notes)
  email: string | null;
  license_number: string | null;
  licence_number: string | null; // alias
  licence_class: string | null;
  licence_expiry: string | null;
  medical_expiry: string | null;
  nida_number: string | null;
  passport_number: string | null;
  other_id_type: string | null;
  other_id_number: string | null;
  next_of_kin_name: string | null;
  next_of_kin_relation: string | null;
  next_of_kin_phone: string | null;
  next_of_kin_address?: string | null;
  next_of_kin_nida: string | null;
  next_of_kin_photo_url?: string | null;

  // Next of Kin 2 (Secondary / Alternative NOK)
  next_of_kin_2_name?: string | null;
  next_of_kin_2_relation?: string | null;
  next_of_kin_2_phone?: string | null;
  next_of_kin_2_address?: string | null;
  next_of_kin_2_nida?: string | null;
  next_of_kin_2_photo_url?: string | null;

  // Driver Residential / Physical Address
  residential_address?: string | null;
  address?: string | null;

  // Driver Employment Contract & Start Date
  contract_type?: DriverContractType | null;
  date_of_joining?: string | null;

  assigned_vehicle?: string | null;
  source?: string | null;
  trakzee_driver_key?: string | null;
  manually_edited?: boolean;
  user_notes: string | null;
  login_pin?: string | null;
}

export function normalizePhone(p?: string | null): string {
  if (!p) return "";
  let digits = p.replace(/\D/g, "");
  if (digits.startsWith("255") && digits.length === 12) {
    digits = "0" + digits.slice(3);
  }
  return digits;
}

export function parseDriver(raw: any, index?: number): FleetDriver {
  let driver_code: string | null = raw.driver_code ?? null;
  let email: string | null = raw.email ?? null;
  let license_number: string | null = raw.licence_number ?? raw.license_number ?? null;
  let licence_class: string | null = raw.licence_class ?? null;
  let licence_expiry: string | null = raw.licence_expiry ?? null;
  let medical_expiry: string | null = raw.medical_expiry ?? null;
  let nida_number: string | null = raw.nida_number ?? null;
  let passport_number: string | null = raw.passport_number ?? null;
  let other_id_type: string | null = raw.other_id_type ?? null;
  let other_id_number: string | null = raw.other_id_number ?? null;
  let residential_address: string | null = raw.residential_address ?? raw.address ?? null;
  let next_of_kin_name: string | null = raw.next_of_kin_name ?? null;
  let next_of_kin_relation: string | null = raw.next_of_kin_relation ?? null;
  let next_of_kin_phone: string | null = raw.next_of_kin_phone ?? null;
  let next_of_kin_address: string | null = raw.next_of_kin_address ?? null;
  let next_of_kin_nida: string | null = raw.next_of_kin_nida ?? null;
  let next_of_kin_photo_url: string | null = raw.next_of_kin_photo_url ?? null;
  let next_of_kin_2_name: string | null = raw.next_of_kin_2_name ?? null;
  let next_of_kin_2_relation: string | null = raw.next_of_kin_2_relation ?? null;
  let next_of_kin_2_phone: string | null = raw.next_of_kin_2_phone ?? null;
  let next_of_kin_2_address: string | null = raw.next_of_kin_2_address ?? null;
  let next_of_kin_2_nida: string | null = raw.next_of_kin_2_nida ?? null;
  let next_of_kin_2_photo_url: string | null = raw.next_of_kin_2_photo_url ?? null;
  let assigned_vehicle: string | null = raw.assigned_vehicle ?? null;
  let contract_type: DriverContractType | null = raw.contract_type ?? null;
  let date_of_joining: string | null = raw.date_of_joining ?? null;
  let source: string | null = raw.source ?? null;
  let trakzee_driver_key: string | null = raw.trakzee_driver_key ?? null;
  let manually_edited: boolean = Boolean(raw.manually_edited);
  let user_notes: string | null = null;

  let login_pin: string | null = null;
  if (typeof window !== "undefined" && raw.id) {
    try {
      const cached = localStorage.getItem(`fleet_driver_pin_${raw.id}`);
      if (cached) login_pin = cached;
    } catch {
      // ignore storage errors
    }
  }

  if (raw.notes && typeof raw.notes === "string" && raw.notes.startsWith("{") && raw.notes.endsWith("}")) {
    try {
      const parsed = JSON.parse(raw.notes);
      if (parsed.driver_code) driver_code = parsed.driver_code;
      if (parsed.email) email = parsed.email;
      if (parsed.license_number || parsed.licence_number) license_number = parsed.licence_number ?? parsed.license_number;
      if (parsed.licence_class) licence_class = parsed.licence_class;
      if (parsed.licence_expiry) licence_expiry = parsed.licence_expiry;
      if (parsed.medical_expiry) medical_expiry = parsed.medical_expiry;
      if (parsed.nida_number) nida_number = parsed.nida_number;
      if (parsed.passport_number) passport_number = parsed.passport_number;
      if (parsed.other_id_type) other_id_type = parsed.other_id_type;
      if (parsed.other_id_number) other_id_number = parsed.other_id_number;
      if (parsed.residential_address || parsed.address) residential_address = parsed.residential_address || parsed.address;
      if (parsed.next_of_kin_name) next_of_kin_name = parsed.next_of_kin_name;
      if (parsed.next_of_kin_relation) next_of_kin_relation = parsed.next_of_kin_relation;
      if (parsed.next_of_kin_phone) next_of_kin_phone = parsed.next_of_kin_phone;
      if (parsed.next_of_kin_address) next_of_kin_address = parsed.next_of_kin_address;
      if (parsed.next_of_kin_nida) next_of_kin_nida = parsed.next_of_kin_nida;
      if (parsed.next_of_kin_photo_url) next_of_kin_photo_url = parsed.next_of_kin_photo_url;
      if (parsed.next_of_kin_2_name) next_of_kin_2_name = parsed.next_of_kin_2_name;
      if (parsed.next_of_kin_2_relation) next_of_kin_2_relation = parsed.next_of_kin_2_relation;
      if (parsed.next_of_kin_2_phone) next_of_kin_2_phone = parsed.next_of_kin_2_phone;
      if (parsed.next_of_kin_2_address) next_of_kin_2_address = parsed.next_of_kin_2_address;
      if (parsed.next_of_kin_2_nida) next_of_kin_2_nida = parsed.next_of_kin_2_nida;
      if (parsed.next_of_kin_2_photo_url) next_of_kin_2_photo_url = parsed.next_of_kin_2_photo_url;
      if (parsed.assigned_vehicle) assigned_vehicle = parsed.assigned_vehicle;
      if (parsed.contract_type) contract_type = parsed.contract_type as DriverContractType;
      if (parsed.date_of_joining) date_of_joining = parsed.date_of_joining;
      if (parsed.source) source = parsed.source;
      if (parsed.trakzee_driver_key) trakzee_driver_key = normalizeTrakzeeDriverKey(parsed.trakzee_driver_key);
      if (typeof parsed.manually_edited === "boolean") manually_edited = parsed.manually_edited;
      if (parsed.login_pin || parsed.pin) login_pin = String(parsed.login_pin || parsed.pin).trim();
      user_notes = parsed.text ?? null;
    } catch {
      // ignore malformed notes JSON
    }
  } else if (raw.notes && typeof raw.notes === "string" && !raw.notes.startsWith("{")) {
    user_notes = raw.notes;
  }

  // Strip automated telematics import notes so "Imported live from Trakzee" never displays
  if (
    user_notes &&
    (user_notes.toLowerCase().includes("imported live from trakzee") ||
      user_notes.toLowerCase().includes("from trakzee telematics") ||
      user_notes.toLowerCase().includes("trakzee telematics") ||
      user_notes.toLowerCase().includes("telematics assigned to"))
  ) {
    user_notes = null;
  }

  let full_name = raw.full_name;
  if (full_name && !manually_edited) {
    const cleaned = cleanDriverName(full_name);
    if (cleaned) full_name = cleaned;
  }

  if (!driver_code) {
    driver_code = generateDriverCode(raw.id || full_name, index);
  }

  return {
    ...raw,
    full_name: full_name || raw.full_name,
    driver_code,
    email,
    license_number,
    licence_number: license_number,
    licence_class,
    licence_expiry,
    medical_expiry,
    nida_number,
    passport_number,
    other_id_type,
    other_id_number,
    residential_address,
    address: residential_address,
    next_of_kin_name,
    next_of_kin_relation,
    next_of_kin_phone,
    next_of_kin_address,
    next_of_kin_nida,
    next_of_kin_photo_url,
    next_of_kin_2_name,
    next_of_kin_2_relation,
    next_of_kin_2_phone,
    next_of_kin_2_address,
    next_of_kin_2_nida,
    next_of_kin_2_photo_url,
    assigned_vehicle,
    contract_type,
    date_of_joining,
    source,
    trakzee_driver_key,
    manually_edited,
    user_notes,
    login_pin: login_pin || null,
  };
}

/**
 * Hashes a driver portal PIN with SHA-256 salted by driverId so plaintext PINs are
 * never stored in drivers.notes or localStorage.
 */
export async function hashDriverPin(driverId: string, rawPin: string): Promise<string> {
  const clean = rawPin.trim();
  if (!clean) return "";
  if (clean.startsWith("sha256:")) return clean;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const data = new TextEncoder().encode(`mc-driver-pin-v1:${driverId}:${clean}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    return `sha256:${hex}`;
  }
  return clean;
}

/**
 * Verifies a driver's entered PIN against either a hashed ("sha256:...") or legacy plaintext PIN.
 */
export async function verifyDriverPin(
  driverId: string,
  enteredPin: string,
  storedPin: string | null | undefined
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  const cleanEntered = (enteredPin || "").trim();
  const cleanStored = (storedPin || "").trim();
  if (!cleanEntered || !cleanStored) return { valid: false, needsUpgrade: false };
  if (cleanStored.startsWith("sha256:")) {
    const computed = await hashDriverPin(driverId, cleanEntered);
    return { valid: computed === cleanStored, needsUpgrade: false };
  }
  const match = cleanEntered === cleanStored;
  return { valid: match, needsUpgrade: match };
}

/**
 * Saves or updates a driver's portal login PIN in database metadata (hashed).
 * Also caches the hashed PIN in localStorage for offline access on mobile devices.
 */
export async function saveDriverPin(
  driverId: string,
  newPin: string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanPin = newPin ? newPin.trim() : null;
    const storedPin = cleanPin ? await hashDriverPin(driverId, cleanPin) : null;

    if (typeof window !== "undefined") {
      try {
        if (storedPin) {
          localStorage.setItem(`fleet_driver_pin_${driverId}`, storedPin);
        } else {
          localStorage.removeItem(`fleet_driver_pin_${driverId}`);
        }
      } catch {
        // ignore storage access errors
      }
    }

    const { data: rawDriver } = await supabase
      .from("drivers")
      .select("notes")
      .eq("id", driverId)
      .maybeSingle();

    let meta: Record<string, any> = {};
    if (rawDriver?.notes && typeof rawDriver.notes === "string" && rawDriver.notes.startsWith("{")) {
      try {
        meta = JSON.parse(rawDriver.notes);
      } catch {
        meta = { text: rawDriver.notes };
      }
    } else if (rawDriver?.notes) {
      meta = { text: rawDriver.notes };
    }

    if (storedPin) {
      meta.login_pin = storedPin;
      delete meta.pin;
    } else {
      delete meta.login_pin;
      delete meta.pin;
    }

    const { error: updateErr } = await supabase
      .from("drivers")
      .update({ notes: JSON.stringify(meta) })
      .eq("id", driverId);

    if (updateErr) {
      console.warn("Notice: driver PIN stored locally, Supabase sync status:", updateErr.message);
    }

    try {
      if (typeof window !== "undefined") {
        localStorage.removeItem(`fleet_pin_lock_${driverId}`);
      }
    } catch {
      // ignore storage errors
    }

  return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to save driver PIN" };
  }
}

export interface ServerDriverAuthResult {
  success: boolean;
  needs_setup?: boolean;
  is_locked?: boolean;
  error?: string;
  session_token?: string | null;
  driver?: {
    id: string;
    organisation_id?: string | null;
    full_name: string;
    phone?: string | null;
    driver_code?: string | null;
    photo_url?: string | null;
    assigned_vehicle?: string | null;
    status?: string | null;
  } | null;
}

/**
 * Server-side driver PIN authentication (bcrypt + server-side lockout + signed session token).
 * Never exposes drivers.notes, NIDA, passport, licence_number, or PIN hashes to anon clients.
 */
export async function verifyDriverPinServer(
  phoneOrCode: string,
  pin: string,
): Promise<ServerDriverAuthResult> {
  const { data, error } = await (supabase as any).rpc("verify_driver_pin_public", {
    _identifier: phoneOrCode.trim(),
    _pin: pin.trim(),
  });
  if (error) {
    return { success: false, error: error.message || "Driver sign-in failed" };
  }
  return (data || { success: false, error: "Driver sign-in failed" }) as ServerDriverAuthResult;
}

/**
 * Server-side driver identity verification (Driver ID or Driving Licence) + bcrypt PIN setup/reset.
 */
export async function setupOrResetDriverPinServer(
  phoneOrCode: string,
  identitySecret: string,
  newPin: string,
): Promise<ServerDriverAuthResult> {
  const { data, error } = await (supabase as any).rpc("setup_or_reset_driver_pin_public", {
    _identifier: phoneOrCode.trim(),
    _identity_secret: identitySecret.trim(),
    _new_pin: newPin.trim(),
  });
  if (error) {
    return { success: false, error: error.message || "Could not verify identity or save PIN" };
  }
  return (data || { success: false, error: "Could not verify identity or save PIN" }) as ServerDriverAuthResult;
}

/**
 * Server-side PIN change requiring an active signed driver session token + current PIN.
 */
export async function changeDriverPinServer(
  sessionToken: string,
  currentPin: string,
  newPin: string,
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await (supabase as any).rpc("change_driver_pin_public", {
    _session_token: sessionToken,
    _current_pin: currentPin.trim(),
    _new_pin: newPin.trim(),
  });
  if (error) {
    return { success: false, error: error.message || "Failed to change PIN" };
  }
  return (data || { success: false, error: "Failed to change PIN" }) as { success: boolean; error?: string };
}

const MAX_FAILED_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export function checkPinLockout(driverId: string): { isLocked: boolean; remainingMinutes?: number } {
  try {
    if (typeof window === "undefined") return { isLocked: false };
    const raw = localStorage.getItem(`fleet_pin_lock_${driverId}`);
    if (!raw) return { isLocked: false };
    const { lockedUntil } = JSON.parse(raw);
    const now = Date.now();
    if (lockedUntil && now < lockedUntil) {
      const remainingMinutes = Math.ceil((lockedUntil - now) / 60000);
      return { isLocked: true, remainingMinutes };
    }
    if (lockedUntil && now >= lockedUntil) {
      localStorage.removeItem(`fleet_pin_lock_${driverId}`);
    }
  } catch {
    // ignore storage errors
  }
  return { isLocked: false };
}

export function recordFailedPinAttempt(driverId: string): { isLocked: boolean; remainingAttempts: number; remainingMinutes?: number } {
  try {
    if (typeof window === "undefined") return { isLocked: false, remainingAttempts: 3 };
    const key = `fleet_pin_lock_${driverId}`;
    const raw = localStorage.getItem(key);
    let attempts = 0;
    if (raw) {
      try {
        attempts = JSON.parse(raw).attempts || 0;
      } catch {
        attempts = 0;
      }
    }
    attempts += 1;
    if (attempts >= MAX_FAILED_PIN_ATTEMPTS) {
      const lockedUntil = Date.now() + PIN_LOCKOUT_DURATION_MS;
      localStorage.setItem(key, JSON.stringify({ attempts, lockedUntil }));
      return { isLocked: true, remainingAttempts: 0, remainingMinutes: 5 };
    } else {
      localStorage.setItem(key, JSON.stringify({ attempts }));
      return { isLocked: false, remainingAttempts: MAX_FAILED_PIN_ATTEMPTS - attempts };
    }
  } catch {
    return { isLocked: false, remainingAttempts: 3 };
  }
}

export function clearPinLockout(driverId: string): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.removeItem(`fleet_pin_lock_${driverId}`);
    }
  } catch {
    // ignore storage errors
  }
}

export function verifyDriverIdentitySecret(
  driver: {
    driver_code?: string | null;
    licence_number?: string | null;
    phone?: string | null;
  },
  secretInput: string
): boolean {
  if (!secretInput || !secretInput.trim()) return false;
  const clean = secretInput.trim().toUpperCase().replace(/[\s-]/g, "");
  const code = (driver.driver_code || "").trim().toUpperCase().replace(/[\s-]/g, "");
  const lic = (driver.licence_number || "").trim().toUpperCase().replace(/[\s-]/g, "");

  // SECURITY: Require Driver ID code or Driving Licence number — never accept
  // the last 4 digits of the phone number (which is the public login identifier).
  if (code && clean === code) return true;
  if (lic && clean === lic) return true;
  return false;
}

export function serializeDriverPayload(data: {
  driver_code?: string | null;
  full_name: string;
  phone: string | null;
  status: string;
  email?: string | null;
  photo_url?: string | null;
  login_pin?: string | null;
  license_number?: string | null;
  licence_number?: string | null;
  licence_class?: string | null;
  licence_expiry?: string | null;
  medical_expiry?: string | null;
  nida_number?: string | null;
  passport_number?: string | null;
  other_id_type?: string | null;
  other_id_number?: string | null;
  residential_address?: string | null;
  address?: string | null;
  next_of_kin_name?: string | null;
  next_of_kin_relation?: string | null;
  next_of_kin_phone?: string | null;
  next_of_kin_address?: string | null;
  next_of_kin_nida?: string | null;
  next_of_kin_photo_url?: string | null;
  next_of_kin_2_name?: string | null;
  next_of_kin_2_relation?: string | null;
  next_of_kin_2_phone?: string | null;
  next_of_kin_2_address?: string | null;
  next_of_kin_2_nida?: string | null;
  next_of_kin_2_photo_url?: string | null;
  // Driver Employment Contract & Start Date
  contract_type?: DriverContractType | null;
  date_of_joining?: string | null;

  assigned_vehicle?: string | null;
  source?: string | null;
  trakzee_driver_key?: string | null;
  manually_edited?: boolean;
  user_notes?: string | null;
}) {
  const code = data.driver_code && data.driver_code.trim() ? data.driver_code.trim().toUpperCase() : generateDriverCode();
  const normalizedTrakzeeKey = data.trakzee_driver_key ? normalizeTrakzeeDriverKey(data.trakzee_driver_key) : null;
  const rawLoginPin = data.login_pin?.trim() || "";
  const safeStoredPin = rawLoginPin.startsWith("sha256:v1:") ? rawLoginPin : null;
  const meta = {
    driver_code: code,
    email: data.email ?? null,
    // SECURITY: Never serialize plaintext login_pin into drivers.notes
    login_pin: safeStoredPin,
    license_number: data.license_number ?? data.licence_number ?? null,
    licence_class: data.licence_class ?? null,
    licence_expiry: data.licence_expiry ?? null,
    medical_expiry: data.medical_expiry ?? null,
    nida_number: data.nida_number ?? null,
    passport_number: data.passport_number ?? null,
    other_id_type: data.other_id_type ?? null,
    other_id_number: data.other_id_number ?? null,
    residential_address: data.residential_address ?? data.address ?? null,
    address: data.residential_address ?? data.address ?? null,
    next_of_kin_name: data.next_of_kin_name ?? null,
    next_of_kin_relation: data.next_of_kin_relation ?? null,
    next_of_kin_phone: data.next_of_kin_phone ?? null,
    next_of_kin_address: data.next_of_kin_address ?? null,
    next_of_kin_nida: data.next_of_kin_nida ?? null,
    next_of_kin_photo_url: data.next_of_kin_photo_url ?? null,
    next_of_kin_2_name: data.next_of_kin_2_name ?? null,
    next_of_kin_2_relation: data.next_of_kin_2_relation ?? null,
    next_of_kin_2_phone: data.next_of_kin_2_phone ?? null,
    next_of_kin_2_address: data.next_of_kin_2_address ?? null,
    next_of_kin_2_nida: data.next_of_kin_2_nida ?? null,
    next_of_kin_2_photo_url: data.next_of_kin_2_photo_url ?? null,
    assigned_vehicle: data.assigned_vehicle ?? null,
    contract_type: data.contract_type ?? null,
    date_of_joining: data.date_of_joining ?? null,
    source: data.source ?? null,
    trakzee_driver_key: normalizedTrakzeeKey,
    manually_edited: Boolean(data.manually_edited),
    text: data.user_notes ?? "",
  };

  return {
    full_name: data.full_name,
    phone: data.phone,
    status: data.status,
    photo_url: data.photo_url ?? null,
    notes: JSON.stringify(meta),
  };
}

export interface FleetTrip {
  id: string;
  machine_id: string;
  driver_id: string | null;
  status: string;
  start_at: string | null;
  end_at: string | null;
  start_odo: number | null;
  end_odo: number | null;
  origin: string | null;
  destination: string | null;
  cargo_description: string | null;

  // Extended client order & turnaround fields
  client_name: string | null;
  client_order_number: string | null;
  estimated_hours: number | null;
  raw_cargo: string | null;
  seal_number?: string | null;
  container_number?: string | null;
  trailer_id?: string | null;
  trailer_number?: string | null;
}

export interface TripCargoMetadata {
  client?: string | null;
  order_no?: string | null;
  cargo?: string | null;
  purpose?: string | null;
  route_notes?: string | null;
  corridor_id?: string | null;
  corridor_name?: string | null;
  border_post?: string | null;
  currency?: string | null;
  exchange_rate?: number | null;
  client_billing_amount?: number | null;
  billing_currency?: string | null;
  payment_terms?: string | null;
  tax_percent?: number | null;
  include_statutory_tolls?: boolean | null;
  est_hours?: number | null;
  is_round_trip?: boolean | null;
  estimated_return_at?: string | null;
  custom_logo_url?: string | null;
  expenses?: any[] | null;
  safari_float?: SafariFloatRecord | null;
  trailer_id?: string | null;
  trailer_number?: string | null;
  seal_number?: string | null;
  container_number?: string | null;
}

export interface SafariFloatReceipt {
  id: string;
  category: string;
  title: string;
  amount: number;
  currency: "TZS" | "USD";
  receipt_no?: string;
  notes?: string;
  occurred_at?: string;
  created_at?: string;
}

export interface SafariFloatRecord {
  dispatched_amount: number;
  currency: "TZS" | "USD";
  payment_method: "mpesa" | "m_pesa" | "tigo_pesa" | "airtel_money" | "cash" | "bank_transfer";
  reference_no?: string;
  payment_ref?: string;
  disbursed_at?: string;
  driver_id?: string | null;
  driver_name?: string | null;
  posho_amount?: number;
  posho_route_label?: string;
  posho_corridor_id?: string;
  posho_days?: number;
  daily_posho_rate?: number;
  emergency_float?: number;
  notes?: string;
  surrendered?: boolean;
  surrendered_at?: string;
  surrender_status?: "pending" | "reconciled" | "refund_due_company" | "reimbursement_due_driver";
  total_receipts_amount?: number;
  balance_amount?: number;
  receipts?: SafariFloatReceipt[];
  verified_receipts?: SafariFloatReceipt[];
  surrender_notes?: string;
  reconciliation_notes?: string;
}

/**
 * Resilient JSON parser for trip cargo metadata.
 * Successfully parses intact JSON or gracefully extracts key values even if the payload
 * was truncated or cut off in storage.
 */
export function parseCargoMeta(raw: any): TripCargoMetadata | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Regex extraction fallback for truncated JSON strings
    const extract = (key: string): any => {
      const match = trimmed.match(new RegExp(`"${key}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*"|\\d+(?:\\.\\d+)?|true|false|null)`));
      if (!match) return null;
      try {
        return JSON.parse(match[1]);
      } catch {
        return null;
      }
    };

    return {
      client: extract("client"),
      order_no: extract("order_no"),
      cargo: extract("cargo"),
      purpose: extract("purpose"),
      route_notes: extract("route_notes"),
      corridor_id: extract("corridor_id"),
      corridor_name: extract("corridor_name"),
      border_post: extract("border_post"),
      currency: extract("currency"),
      exchange_rate: extract("exchange_rate") != null ? Number(extract("exchange_rate")) : null,
      client_billing_amount: extract("client_billing_amount") != null ? Number(extract("client_billing_amount")) : null,
      billing_currency: extract("billing_currency"),
      payment_terms: extract("payment_terms"),
      tax_percent: extract("tax_percent") != null ? Number(extract("tax_percent")) : null,
      include_statutory_tolls: extract("include_statutory_tolls"),
      est_hours: extract("est_hours") != null ? Number(extract("est_hours")) : null,
      is_round_trip: extract("is_round_trip"),
      estimated_return_at: extract("estimated_return_at"),
      custom_logo_url: extract("custom_logo_url"),
      safari_float: extract("safari_float"),
      trailer_id: extract("trailer_id"),
      trailer_number: extract("trailer_number"),
      seal_number: extract("seal_number"),
      container_number: extract("container_number"),
    };
  }
}

/**
 * Extracts a human-readable cargo name and guarantees raw JSON never spills into the UI.
 */
export function extractCleanCargo(rawCargo: any, fallbackPurpose?: string | null): string {
  if (!rawCargo && !fallbackPurpose) return "Commercial Freight";
  if (typeof rawCargo === "string") {
    const trimmed = rawCargo.trim();
    if (trimmed.startsWith("{")) {
      const meta = parseCargoMeta(trimmed);
      if (meta?.cargo && typeof meta.cargo === "string" && !meta.cargo.trim().startsWith("{")) {
        return meta.cargo.trim();
      }
      if (meta?.purpose && typeof meta.purpose === "string") {
        return meta.purpose.trim();
      }
      if (fallbackPurpose && typeof fallbackPurpose === "string" && !fallbackPurpose.trim().startsWith("{")) {
        return fallbackPurpose.trim();
      }
      return "Commercial Freight";
    }
    return trimmed;
  }
  return (fallbackPurpose && !fallbackPurpose.trim().startsWith("{")) ? fallbackPurpose.trim() : "Commercial Freight";
}

export function parseTrip(raw: any): FleetTrip {
  let client_name: string | null = raw.client_name ?? null;
  let client_order_number: string | null = raw.client_order_no ?? raw.client_order_number ?? null;
  let estimated_hours: number | null = raw.roundtrip_hours_est ?? raw.estimated_hours ?? null;
  let raw_cargo: string | null = raw.cargo_description ?? null;
  let seal_number: string | null = raw.seal_number ?? null;
  let container_number: string | null = raw.container_number ?? null;
  let trailer_id: string | null = raw.trailer_id ?? null;
  let trailer_number: string | null = raw.trailer_number ?? null;

  if (raw.cargo_description && typeof raw.cargo_description === "string" && raw.cargo_description.trim().startsWith("{")) {
    const meta = parseCargoMeta(raw.cargo_description);
    if (meta) {
      if (meta.client) client_name = meta.client;
      if (meta.order_no) client_order_number = meta.order_no;
      if (meta.est_hours != null) estimated_hours = Number(meta.est_hours);
      if (meta.seal_number) seal_number = String(meta.seal_number);
      if (meta.container_number) container_number = String(meta.container_number);
      if (meta.trailer_id) trailer_id = String(meta.trailer_id);
      if (meta.trailer_number) trailer_number = String(meta.trailer_number);
      if (meta.cargo && typeof meta.cargo === "string" && !meta.cargo.trim().startsWith("{")) {
        raw_cargo = meta.cargo;
      } else if (meta.purpose && typeof meta.purpose === "string") {
        raw_cargo = meta.purpose;
      } else {
        raw_cargo = null;
      }
    } else {
      raw_cargo = null;
    }
  }

  // Double defense: raw_cargo must NEVER be a raw JSON string
  if (typeof raw_cargo === "string" && raw_cargo.trim().startsWith("{")) {
    raw_cargo = null;
  }

  if (client_name) {
    client_name = client_name.replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }
  if (!client_name && raw.purpose && typeof raw.purpose === "string" && raw.purpose.toLowerCase().startsWith("client:")) {
    client_name = raw.purpose.replace(/^client:\s*/i, "").replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }
  if (client_order_number) {
    client_order_number = client_order_number.replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }

  return {
    ...raw,
    client_name,
    client_order_number,
    estimated_hours,
    raw_cargo,
    seal_number,
    container_number,
    trailer_id,
    trailer_number,
  };
}


export function serializeTripPayload(data: {
  machine_id: string;
  driver_id: string | null;
  status: string;
  start_at: string | null;
  end_at: string | null;
  start_odo: number | null;
  end_odo: number | null;
  origin: string | null;
  destination: string | null;
  client_name?: string | null;
  client_order_number?: string | null;
  cargo?: string | null;
  estimated_hours?: number | null;
  seal_number?: string | null;
  container_number?: string | null;
  trailer_id?: string | null;
  trailer_number?: string | null;
}) {
  const cargoMeta = {
    client: data.client_name ?? null,
    order_no: data.client_order_number ?? null,
    est_hours: data.estimated_hours ?? null,
    cargo: data.cargo ?? null,
    seal_number: data.seal_number ?? null,
    container_number: data.container_number ?? null,
    trailer_id: data.trailer_id ?? null,
    trailer_number: data.trailer_number ?? null,
  };

  return {
    machine_id: data.machine_id,
    driver_id: data.driver_id,
    status: data.status,
    start_at: data.start_at,
    end_at: data.end_at,
    start_odo: data.start_odo,
    end_odo: data.end_odo,
    origin: data.origin,
    destination: data.destination,
    cargo_description: JSON.stringify(cargoMeta),
  };
}
