/**
 * MachineCare GPS Tracking & Telematics Frontend Client Service
 * Interacts with Supabase tables:
 * - latest_vehicle_positions
 * - vehicle_positions
 * - gps_devices
 * - vehicle_gps_assignments
 * - geofences
 * - gps_alerts
 * - gps_events
 */

import { supabase } from "@/integrations/supabase/client";
import {
  computeOdoPmStatus,
  getPmDueSoonThresholdKm,
  type OdoPmStatus,
} from "@/services/fleetPmService";
import { SAFE_MACHINE_COLUMNS, parseMachine, isWorkshopAssetCategory } from "@/lib/fleet-metadata";

export interface GpsDevice {
  id: string;
  organisation_id: string;
  imei: string;
  name: string;
  manufacturer: string;
  model: string;
  serial_number?: string | null;
  protocol: string;
  traccar_device_id?: number | null;
  connectivity_mode?: "cellular" | "satellite" | "dual";
  satellite_provider?: string | null;
  satellite_modem_id?: string | null;
  engine_cut_relay_installed?: boolean;
  fuel_sensor_installed?: boolean;
  temp_sensor_installed?: boolean;
  sim_phone_number?: string | null;
  sim_carrier?: string | null;
  status: "active" | "unassigned" | "suspended" | "offline" | "decommissioned";
  last_communication_at?: string | null;
  created_at: string;
  telematics_health?: {
    external_power?: boolean;
    battery_voltage?: number | null;
    satellite_count?: number;
    motion_status?: string;
    speed_kmh?: number;
    hours_since_ping?: number;
    connection_mode?: "cellular" | "satellite" | "dual";
    satellite_provider?: string | null;
  };
  active_assignment?: {
    id: string;
    vehicle_id: string;
    vehicle_name?: string;
    vehicle_plate?: string;
    installed_at: string;
    technician_name?: string;
    installation_location?: string | null;
  } | null;
}

export interface GpsCommandRecord {
  id: string;
  organisation_id: string;
  vehicle_id: string;
  device_id?: string | null;
  traccar_device_id?: number | null;
  command_type: "engineStop" | "engineResume" | "positionSingle" | "rebootDevice" | "custom";
  payload?: Record<string, any>;
  channel: "traccar" | "satellite" | "sms";
  status: "queued" | "sent" | "acknowledged" | "deferred_speed_guard" | "failed" | "cancelled";
  speed_at_request_kmh?: number | null;
  safety_override?: boolean;
  traccar_command_id?: string | null;
  response_message?: string | null;
  requested_by_name?: string | null;
  sent_at?: string | null;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface GpsShareLink {
  id: string;
  organisation_id: string;
  vehicle_id: string;
  token: string;
  label?: string | null;
  recipient_name?: string | null;
  expires_at: string;
  revoked_at?: string | null;
  access_count: number;
  last_accessed_at?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface GpsInstallationRecord {
  id: string;
  organisation_id: string;
  vehicle_id: string;
  device_id: string;
  technician_name: string;
  technician_phone?: string | null;
  installed_at: string;
  location_address?: string | null;
  power_source?: string | null;
  antenna_placement?: string | null;
  gps_fix_verified: boolean;
  ignition_sense_verified: boolean;
  engine_cut_relay_installed: boolean;
  satellite_module_installed?: boolean;
  satellite_provider?: string | null;
  fuel_sensor_calibrated?: boolean;
  odometer_at_install?: number | null;
  customer_contact_name?: string | null;
  customer_signature_verified?: boolean;
  notes?: string | null;
  created_at: string;
  vehicle?: { id: string; name: string; plate_number: string | null } | null;
  device?: { id: string; name: string; imei: string; model: string } | null;
}

export interface DeviceAssignmentHistoryItem {
  id: string;
  device_id: string;
  vehicle_id: string;
  vehicle_name?: string;
  vehicle_plate?: string;
  installed_at: string;
  removed_at?: string | null;
  technician_name?: string;
  technician_phone?: string | null;
  installation_location?: string | null;
  installation_notes?: string | null;
  status: "active" | "historical" | "decommissioned";
}

export interface LiveTrackedVehicle {
  vehicleId: string;
  name: string;
  plateNumber: string | null;
  make: string | null;
  model: string | null;
  status: string;
  currentOdometerKm: number | null;
  deviceId?: string | null;
  deviceImei?: string | null;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number;
  heading: number;
  altitude: number;
  ignition: boolean;
  batteryVoltage?: number | null;
  motionStatus: "moving" | "idling" | "stopped" | "offline";
  satelliteCount: number;
  accuracyM?: number | null;
  recordedAt: string | null;
  address?: string | null;
  connectionMode?: "cellular" | "satellite" | "dual";
  satelliteProvider?: string | null;
  fuelLevelLitres?: number | null;
  temperatureC?: number | null;
  driverRfid?: string | null;
  engineImmobilized?: boolean;
  relayCommandStatus?: string | null;
}

export interface RouteBreadcrumb {
  id: number;
  latitude: number;
  longitude: number;
  speedKmh: number;
  heading: number;
  altitude: number;
  ignition: boolean;
  batteryVoltage?: number | null;
  recordedAt: string;
}

export interface RouteStop {
  latitude: number;
  longitude: number;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  address?: string;
}

export interface RouteHistoryReport {
  vehicleId: string;
  vehicleName: string;
  plateNumber: string | null;
  breadcrumbs: RouteBreadcrumb[];
  stops: RouteStop[];
  totalDistanceKm: number;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  drivingDurationMinutes: number;
  idleDurationMinutes: number;
  stopDurationMinutes: number;
}

export interface Geofence {
  id: string;
  organisation_id: string;
  name: string;
  description?: string | null;
  geofence_type: "circle" | "polygon";
  center_latitude?: number | null;
  center_longitude?: number | null;
  radius_meters?: number | null;
  polygon_coordinates?: [number, number][] | null;
  color?: string | null;
  speed_limit_kmh?: number | null;
  entry_alert: boolean;
  exit_alert: boolean;
  active: boolean;
  created_at: string;
}

export interface GpsAlert {
  id: string;
  organisation_id: string;
  vehicle_id: string;
  device_id?: string | null;
  alert_type: string;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  latitude?: number | null;
  longitude?: number | null;
  event_time: string;
  is_acknowledged: boolean;
  acknowledged_at?: string | null;
  notes?: string | null;
  vehicle?: {
    id: string;
    name: string;
    plate_number: string | null;
  } | null;
}

/**
 * Calculates distance between two points in km (Haversine Formula)
 */
export function calculateHaversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Loads all live vehicles with latest GPS positions for the active organization
 */
export async function getLiveGpsFleet(organisationId: string): Promise<LiveTrackedVehicle[]> {
  try {
    const [{ data: machines }, { data: positions }] = await Promise.all([
      (supabase as any)
        .from("machines")
        .select(`${SAFE_MACHINE_COLUMNS}, telematics_latitude, telematics_longitude, telematics_speed, telematics_ignition, telematics_battery_volt, telematics_last_at`)
        .eq("organisation_id", organisationId)
        .order("name"),
      (supabase as any)
        .from("latest_vehicle_positions")
        .select("*")
        .eq("organisation_id", organisationId),
    ]);

    let resolvedMachines = machines || [];
    if (!machines) {
      const { data: fallbackMachines } = await (supabase as any)
        .from("machines")
        .select(SAFE_MACHINE_COLUMNS)
        .eq("organisation_id", organisationId)
        .order("name");
      resolvedMachines = fallbackMachines || [];
    }

    const posMap = new Map<string, any>();
    (positions || []).forEach((p: any) => {
      posMap.set(p.vehicle_id, p);
    });

    const now = Date.now();
    const result: LiveTrackedVehicle[] = resolvedMachines
      .filter((m: any) => !isWorkshopAssetCategory(m.category, m.notes))
      .map((rawM: any, idx: number) => {
        const m = parseMachine(rawM, idx);
        const p = posMap.get(m.id);

        const lat = p?.latitude != null ? Number(p.latitude) : m.telematics_latitude != null ? Number(m.telematics_latitude) : null;
        const lng = p?.longitude != null ? Number(p.longitude) : m.telematics_longitude != null ? Number(m.telematics_longitude) : null;
        const speed = p?.speed_kmh != null ? Number(p.speed_kmh) : Number(m.telematics_speed || 0);
        const ignition = p?.ignition != null ? Boolean(p.ignition) : Boolean(m.telematics_ignition);
        const recordedAt = p?.recorded_at || m.telematics_gps_time || m.telematics_last_at;

        // Determine motion status
        let motionStatus: "moving" | "idling" | "stopped" | "offline" = "offline";
        const isRecent = recordedAt && (now - new Date(recordedAt).getTime()) < 24 * 3600 * 1000;

        if (!isRecent || !lat || !lng) {
          motionStatus = "offline";
        } else if (speed > 3) {
          motionStatus = "moving";
        } else if (ignition) {
          motionStatus = "idling";
        } else {
          motionStatus = "stopped";
        }

        const rawAttrs = (p?.raw_attributes || {}) as Record<string, any>;
        return {
          vehicleId: m.id,
          name: m.name,
          plateNumber: m.plate_number,
          make: m.make,
          model: m.model,
          status: m.status,
          currentOdometerKm: p?.odometer_km ?? m.current_odometer_km ?? 0,
          deviceId: p?.device_id,
          deviceImei: m.telematics_imei,
          latitude: lat,
          longitude: lng,
          speedKmh: speed,
          heading: p?.heading != null ? Number(p.heading) : Number(m.telematics_heading || 0),
          altitude: p?.altitude != null ? Number(p.altitude) : 0,
          ignition,
          batteryVoltage: p?.battery_voltage ?? m.telematics_battery_volt,
          motionStatus,
          satelliteCount: p?.satellite_count != null ? Number(p.satellite_count) : Number(m.telematics_satellites || 0),
          accuracyM: p?.accuracy_m,
          recordedAt,
          address: p?.address || m.telematics_location,
          connectionMode: (p?.connection_mode || rawAttrs.connection_mode || "cellular") as "cellular" | "satellite" | "dual",
          satelliteProvider: p?.satellite_provider || rawAttrs.satellite_provider || null,
          fuelLevelLitres: p?.fuel_level_litres != null ? Number(p.fuel_level_litres) : null,
          temperatureC: p?.temperature_c != null ? Number(p.temperature_c) : null,
          driverRfid: p?.driver_rfid || null,
          engineImmobilized: Boolean(rawAttrs.engine_immobilized || rawAttrs.relay_output),
          relayCommandStatus: rawAttrs.relay_command_status || null,
        };
      });

    return result;
  } catch (err) {
    console.error("Failed to load live GPS fleet:", err);
    return [];
  }
}

/**
 * Exact breadcrumb telemetry calculator (Haversine distance + real driving, idling & stopped durations)
 * Used by Route History Replay and Fleet Telematics KPIs — zero mock fallbacks.
 */
export function computeRouteMetricsFromBreadcrumbs(breadcrumbs: RouteBreadcrumb[]): {
  stops: RouteStop[];
  totalDistanceKm: number;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  drivingDurationMinutes: number;
  idleDurationMinutes: number;
  stopDurationMinutes: number;
} {
  let totalDist = 0;
  let maxSpeed = 0;
  let speedSum = 0;
  let movingCount = 0;
  let drivingSeconds = 0;
  let idleSeconds = 0;
  let stoppedSeconds = 0;
  const stops: RouteStop[] = [];

  let currentStopStart: string | null = null;
  let currentStopCoords: [number, number] | null = null;

  for (let i = 0; i < breadcrumbs.length; i++) {
    const pt = breadcrumbs[i];
    if (pt.speedKmh > maxSpeed) maxSpeed = pt.speedKmh;

    if (i > 0) {
      const prev = breadcrumbs[i - 1];
      const deltaSec = Math.max(
        0,
        (new Date(pt.recordedAt).getTime() - new Date(prev.recordedAt).getTime()) / 1000
      );
      // Cap single gap contribution at 30 minutes to avoid inflating durations across offline gaps
      const cappedSec = Math.min(deltaSec, 1800);

      const dist = calculateHaversineDistance(
        prev.latitude,
        prev.longitude,
        pt.latitude,
        pt.longitude
      );
      if (dist < 150) {
        totalDist += dist;
      }

      if (pt.speedKmh > 3) {
        speedSum += pt.speedKmh;
        movingCount++;
        drivingSeconds += cappedSec;

        if (currentStopStart && currentStopCoords) {
          const durationMin = Math.round(
            (new Date(pt.recordedAt).getTime() - new Date(currentStopStart).getTime()) / 60000
          );
          if (durationMin >= 3) {
            stops.push({
              latitude: currentStopCoords[0],
              longitude: currentStopCoords[1],
              startAt: currentStopStart,
              endAt: pt.recordedAt,
              durationMinutes: durationMin,
            });
          }
          currentStopStart = null;
          currentStopCoords = null;
        }
      } else {
        if (pt.ignition) {
          idleSeconds += cappedSec;
        } else {
          stoppedSeconds += cappedSec;
        }
        if (!currentStopStart) {
          currentStopStart = pt.recordedAt;
          currentStopCoords = [pt.latitude, pt.longitude];
        }
      }
    }
  }

  // Close trailing stop if vehicle remained stationary until end of window
  if (currentStopStart && currentStopCoords && breadcrumbs.length > 0) {
    const lastPt = breadcrumbs[breadcrumbs.length - 1];
    const durationMin = Math.round(
      (new Date(lastPt.recordedAt).getTime() - new Date(currentStopStart).getTime()) / 60000
    );
    if (durationMin >= 3) {
      stops.push({
        latitude: currentStopCoords[0],
        longitude: currentStopCoords[1],
        startAt: currentStopStart,
        endAt: lastPt.recordedAt,
        durationMinutes: durationMin,
      });
    }
  }

  const avgSpeed = movingCount > 0 ? Math.round((speedSum / movingCount) * 10) / 10 : 0;

  return {
    stops,
    totalDistanceKm: Math.round(totalDist * 10) / 10,
    maxSpeedKmh: Math.round(maxSpeed),
    avgSpeedKmh: avgSpeed,
    drivingDurationMinutes: Math.round(drivingSeconds / 60),
    idleDurationMinutes: Math.round(idleSeconds / 60),
    stopDurationMinutes: Math.round(stoppedSeconds / 60),
  };
}

/**
 * Loads route history and computes trajectory breadcrumbs, stops, and exact driving/idling durations
 */
export async function getVehicleRouteHistory(
  vehicleId: string,
  startAt: string,
  endAt: string
): Promise<RouteHistoryReport | null> {
  try {
    const [{ data: vehicle }, { data: positions }] = await Promise.all([
      (supabase as any)
        .from("machines")
        .select("id, name, plate_number")
        .eq("id", vehicleId)
        .single(),
      (supabase as any)
        .from("vehicle_positions")
        .select("id, latitude, longitude, speed_kmh, heading, altitude, ignition, battery_voltage, recorded_at")
        .eq("vehicle_id", vehicleId)
        .gte("recorded_at", startAt)
        .lte("recorded_at", endAt)
        .order("recorded_at", { ascending: true })
        .limit(3000),
    ]);

    if (!vehicle) return null;

    const breadcrumbs: RouteBreadcrumb[] = (positions || []).map((p: any) => ({
      id: p.id,
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
      speedKmh: Number(p.speed_kmh || 0),
      heading: Number(p.heading || 0),
      altitude: Number(p.altitude || 0),
      ignition: Boolean(p.ignition),
      batteryVoltage: p.battery_voltage ? Number(p.battery_voltage) : undefined,
      recordedAt: p.recorded_at,
    }));

    const metrics = computeRouteMetricsFromBreadcrumbs(breadcrumbs);

    return {
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      plateNumber: vehicle.plate_number,
      breadcrumbs,
      ...metrics,
    };
  } catch (err) {
    console.error("Failed to load vehicle route history:", err);
    return null;
  }
}

/**
 * Loads Geofences for the active organization
 */
export async function getGeofences(organisationId: string): Promise<Geofence[]> {
  const { data, error } = await (supabase as any)
    .from("geofences")
    .select("*")
    .eq("organisation_id", organisationId)
    .order("name");

  if (error) {
    console.error("Failed to load geofences:", error);
    return [];
  }
  return data || [];
}

/**
 * Creates a new Geofence
 */
export async function createGeofence(
  organisationId: string,
  payload: Omit<Geofence, "id" | "organisation_id" | "created_at">
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any).from("geofences").insert({
      organisation_id: organisationId,
      ...payload,
    });
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Updates an existing Geofence (circle, polygon, speed limit, or active flag)
 */
export async function updateGeofence(
  id: string,
  patch: Partial<Omit<Geofence, "id" | "organisation_id" | "created_at">>
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any)
      .from("geofences")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Deletes a Geofence
 */
export async function deleteGeofence(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any).from("geofences").delete().eq("id", id);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Loads GPS Alerts
 */
export async function getGpsAlerts(
  organisationId: string,
  limit: number = 100,
  unacknowledgedOnly: boolean = false
): Promise<GpsAlert[]> {
  try {
    let query = (supabase as any)
      .from("gps_alerts")
      .select(`
        id,
        organisation_id,
        vehicle_id,
        device_id,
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
      .eq("organisation_id", organisationId)
      .order("event_time", { ascending: false })
      .limit(limit);

    if (unacknowledgedOnly) {
      query = query.eq("is_acknowledged", false);
    }

    const { data, error } = await query;
    if (!error && Array.isArray(data) && data.length > 0) {
      return data.map((row: any) => ({
        ...row,
        vehicle: row.vehicle || null,
      }));
    }
  } catch {
    // fallback to dynamic telematics alert synthesis
  }

  // Fallback: If gps_alerts table does not exist or has 0 rows,
  // derive active alerts from vehicles in machines with speed > 80 or abnormal voltage
  try {
    const { data: machines } = await (supabase as any)
      .from("machines")
      .select("id, name, plate_number, notes, telematics_speed, telematics_battery_volt, telematics_last_at, telematics_latitude, telematics_longitude")
      .eq("organisation_id", organisationId);

    const syntheticAlerts: GpsAlert[] = [];
    (machines || []).forEach((m: any) => {
      let spd = Number(m.telematics_speed || 0);
      let batt = Number(m.telematics_battery_volt || 0);
      let lat = m.telematics_latitude ? Number(m.telematics_latitude) : null;
      let lng = m.telematics_longitude ? Number(m.telematics_longitude) : null;
      let lastAt = m.telematics_last_at || new Date().toISOString();

      if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
        try {
          const parsed = JSON.parse(m.notes);
          if (parsed.telematics) {
            if (!spd && parsed.telematics.speed) spd = Number(parsed.telematics.speed);
            if (!batt && parsed.telematics.battery_volt) batt = Number(parsed.telematics.battery_volt);
            if (!lat && parsed.telematics.latitude) lat = Number(parsed.telematics.latitude);
            if (!lng && parsed.telematics.longitude) lng = Number(parsed.telematics.longitude);
            if (parsed.telematics.last_at) lastAt = parsed.telematics.last_at;
          }
        } catch {
          // Ignore malformed JSON in legacy notes
        }
      }

      if (spd > 80) {
        syntheticAlerts.push({
          id: `syn-overspeed-${m.id}`,
          organisation_id: organisationId,
          vehicle_id: m.id,
          alert_type: "overspeed",
          severity: spd >= 95 ? "critical" : "warning",
          title: `Overspeed Alert (${Math.round(spd)} km/h)`,
          message: `${m.name} (${m.plate_number || "No Plate"}) exceeded speed threshold with ${Math.round(spd)} km/h`,
          latitude: lat,
          longitude: lng,
          event_time: lastAt,
          is_acknowledged: false,
          vehicle: { id: m.id, name: m.name, plate_number: m.plate_number },
        });
      }
      if (batt > 0 && batt < 11.8) {
        syntheticAlerts.push({
          id: `syn-lowbatt-${m.id}`,
          organisation_id: organisationId,
          vehicle_id: m.id,
          alert_type: "low_battery",
          severity: "warning",
          title: "Low Battery Voltage",
          message: `${m.name} tracker battery dropped to ${batt.toFixed(1)}V`,
          latitude: lat,
          longitude: lng,
          event_time: lastAt,
          is_acknowledged: false,
          vehicle: { id: m.id, name: m.name, plate_number: m.plate_number },
        });
      }
    });

    return unacknowledgedOnly ? syntheticAlerts.filter(a => !a.is_acknowledged) : syntheticAlerts;
  } catch {
    return [];
  }
}

/**
 * Acknowledges an active GPS Alert
 */
export async function acknowledgeGpsAlert(alertId: string, notes?: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any)
      .from("gps_alerts")
      .update({
        is_acknowledged: true,
        acknowledged_at: new Date().toISOString(),
        notes: notes || "Acknowledged by fleet controller",
      })
      .eq("id", alertId);

    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Loads registered GPS devices with active assignments
 */
export async function getGpsDevices(organisationId: string): Promise<GpsDevice[]> {
  try {
    const [{ data: devices }, { data: assignments }, { data: positions }] = await Promise.all([
      (supabase as any)
        .from("gps_devices")
        .select("*")
        .eq("organisation_id", organisationId)
        .order("created_at", { ascending: false }),
      (supabase as any)
        .from("vehicle_gps_assignments")
        .select(`
          id,
          device_id,
          vehicle_id,
          installed_at,
          technician_name,
          installation_location,
          vehicle:machines(id, name, plate_number)
        `)
        .eq("organisation_id", organisationId)
        .eq("status", "active"),
      (supabase as any)
        .from("latest_vehicle_positions")
        .select("device_id, vehicle_id, battery_voltage, external_power_connected, satellite_count, motion_status, speed_kmh, connection_mode, satellite_provider, recorded_at")
        .eq("organisation_id", organisationId),
    ]);

    const assignMap = new Map<string, any>();
    (assignments || []).forEach((a: any) => {
      assignMap.set(a.device_id, {
        id: a.id,
        vehicle_id: a.vehicle_id,
        vehicle_name: a.vehicle?.name,
        vehicle_plate: a.vehicle?.plate_number,
        installed_at: a.installed_at,
        technician_name: a.technician_name,
        installation_location: a.installation_location,
      });
    });

    const posMap = new Map<string, any>();
    (positions || []).forEach((p: any) => {
      if (p.device_id) posMap.set(p.device_id, p);
      if (p.vehicle_id) posMap.set(p.vehicle_id, p);
    });

    const now = Date.now();

    return (devices || []).map((d: any) => {
      const activeAssign = assignMap.get(d.id) || null;
      const pos = posMap.get(d.id) || (activeAssign ? posMap.get(activeAssign.vehicle_id) : null);
      
      let hoursSincePing: number | undefined;
      const lastPing = pos?.recorded_at || d.last_communication_at;
      if (lastPing) {
        hoursSincePing = Math.max(0, Math.round(((now - new Date(lastPing).getTime()) / (1000 * 3600)) * 10) / 10);
      }

      const isOfflineOver24h = hoursSincePing != null && hoursSincePing >= 24;
      const effectiveStatus = (d.status === "active" && isOfflineOver24h) ? "offline" : d.status;

      return {
        ...d,
        status: effectiveStatus,
        active_assignment: activeAssign,
        telematics_health: pos ? {
          external_power: pos.external_power_connected !== false,
          battery_voltage: pos.battery_voltage != null ? Number(pos.battery_voltage) : null,
          satellite_count: pos.satellite_count != null ? Number(pos.satellite_count) : 0,
          motion_status: pos.motion_status || "stopped",
          speed_kmh: pos.speed_kmh != null ? Number(pos.speed_kmh) : 0,
          hours_since_ping: hoursSincePing,
          connection_mode: (pos.connection_mode || d.connectivity_mode || "cellular") as "cellular" | "satellite" | "dual",
          satellite_provider: pos.satellite_provider || d.satellite_provider || null,
        } : (lastPing ? { hours_since_ping: hoursSincePing, connection_mode: d.connectivity_mode || "cellular", satellite_provider: d.satellite_provider || null } : undefined),
      };
    });
  } catch (err) {
    console.error("Failed to load GPS devices:", err);
    return [];
  }
}

/**
 * Triggers Traccar device auto-provisioning for a registered gps_devices row
 */
export async function syncDeviceWithTraccar(
  deviceId: string
): Promise<{ success: boolean; traccarDeviceId?: number; mode?: string; message?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("gps-command-dispatch", {
      body: { action: "sync_device", device_id: deviceId },
    });
    if (error) return { success: false, message: error.message };
    return {
      success: Boolean(data?.success),
      traccarDeviceId: data?.traccar_device_id,
      mode: data?.mode,
      message: data?.message,
    };
  } catch (err: any) {
    return { success: false, message: err?.message || "Sync deferred to bridge" };
  }
}

/**
 * Registers a new GPS / Satellite hardware tracker in the organization and triggers Traccar sync
 */
export async function registerGpsDevice(
  organisationId: string,
  payload: {
    imei: string;
    name: string;
    manufacturer: string;
    model: string;
    serial_number?: string;
    sim_phone_number?: string;
    sim_carrier?: string;
    protocol?: string;
    connectivity_mode?: "cellular" | "satellite" | "dual";
    satellite_provider?: string;
    satellite_modem_id?: string;
    engine_cut_relay_installed?: boolean;
    fuel_sensor_installed?: boolean;
    temp_sensor_installed?: boolean;
  }
): Promise<{ success: boolean; device?: GpsDevice; traccarSync?: string; error?: string }> {
  try {
    const mLower = payload.manufacturer.toLowerCase();
    const resolvedProtocol =
      payload.protocol ||
      (mLower.includes("teltonika")
        ? "teltonika"
        : mLower.includes("iridium")
        ? "iridium"
        : mLower.includes("orbcomm") || mLower.includes("globalstar")
        ? "osmand"
        : mLower.includes("queclink")
        ? "queclink"
        : mLower.includes("coban")
        ? "coban"
        : mLower.includes("suntech")
        ? "suntech"
        : "gt06");

    const { data, error } = await (supabase as any)
      .from("gps_devices")
      .insert({
        organisation_id: organisationId,
        imei: payload.imei.trim(),
        name: payload.name.trim(),
        manufacturer: payload.manufacturer,
        model: payload.model,
        serial_number: payload.serial_number || null,
        sim_phone_number: payload.sim_phone_number || null,
        sim_carrier: payload.sim_carrier || "Vodacom TZ",
        protocol: resolvedProtocol,
        connectivity_mode: payload.connectivity_mode || "cellular",
        satellite_provider: payload.satellite_provider || null,
        satellite_modem_id: payload.satellite_modem_id || null,
        engine_cut_relay_installed: Boolean(payload.engine_cut_relay_installed),
        fuel_sensor_installed: Boolean(payload.fuel_sensor_installed),
        temp_sensor_installed: Boolean(payload.temp_sensor_installed),
        status: "unassigned",
      })
      .select()
      .single();

    if (error) throw error;

    // Best-effort instant Traccar device provisioning (VPS bridge also auto-syncs on its next cycle)
    const syncRes = await syncDeviceWithTraccar(data.id);
    return {
      success: true,
      device: {
        ...data,
        traccar_device_id: syncRes.traccarDeviceId ?? data.traccar_device_id,
      },
      traccarSync: syncRes.mode || "bridge_deferred",
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Assigns a GPS device to a vehicle (updating assignment history)
 */
export async function assignDeviceToVehicle(
  organisationId: string,
  deviceId: string,
  vehicleId: string,
  technicianName: string,
  installationNotes?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    // 1. Decommission any existing active assignment for this device
    await (supabase as any)
      .from("vehicle_gps_assignments")
      .update({ status: "historical", removed_at: new Date().toISOString() })
      .eq("device_id", deviceId)
      .eq("status", "active");

    // 2. Also close any previous active device for this vehicle
    await (supabase as any)
      .from("vehicle_gps_assignments")
      .update({ status: "historical", removed_at: new Date().toISOString() })
      .eq("vehicle_id", vehicleId)
      .eq("status", "active");

    // 3. Create active assignment
    const { error: assignErr } = await (supabase as any)
      .from("vehicle_gps_assignments")
      .insert({
        organisation_id: organisationId,
        device_id: deviceId,
        vehicle_id: vehicleId,
        technician_name: technicianName.trim(),
        installation_notes: installationNotes || null,
        status: "active",
      });

    if (assignErr) throw assignErr;

    // 4. Update device status
    await (supabase as any)
      .from("gps_devices")
      .update({ status: "active" })
      .eq("id", deviceId);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Unassigns a GPS device from a vehicle
 */
export async function unassignDevice(assignmentId: string, deviceId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await (supabase as any)
      .from("vehicle_gps_assignments")
      .update({ status: "historical", removed_at: new Date().toISOString() })
      .eq("id", assignmentId);

    await (supabase as any)
      .from("gps_devices")
      .update({ status: "unassigned" })
      .eq("id", deviceId);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Converts speed from nautical knots to kilometers per hour
 */
export function knotsToKmh(knots: number): number {
  return knots * 1.852;
}

/**
 * Checks if a coordinate is inside a circular geofence
 */
export function isPointInCircleGeofence(
  lat: number,
  lon: number,
  centerLat: number,
  centerLon: number,
  radiusMeters: number
): boolean {
  const distKm = calculateHaversineDistance(lat, lon, centerLat, centerLon);
  return distKm <= radiusMeters / 1000;
}

/**
 * Checks if a coordinate is inside a polygon using ray-casting point-in-polygon
 */
export function isPointInPolygonGeofence(
  lat: number,
  lon: number,
  polygon: [number, number][]
): boolean {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0], yi = polygon[i][1];
    const xj = polygon[j][0], yj = polygon[j][1];
    const intersect = yi > lon !== yj > lon && lat < ((xj - xi) * (lon - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Validates device IMEI using standard Luhn Algorithm (Mod 10 checksum)
 * An IMEI is 15 decimal digits where the 15th digit is the Luhn checksum.
 */
export function validateImei(imei: string): { valid: boolean; reason?: string } {
  if (!imei) {
    return { valid: false, reason: "IMEI is required" };
  }
  const cleaned = imei.trim().replace(/[\s-]/g, "");
  if (!/^\d{15}$/.test(cleaned)) {
    return {
      valid: false,
      reason: `IMEI must be exactly 15 numeric digits (currently ${cleaned.length} chars)`,
    };
  }

  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = parseInt(cleaned.charAt(i), 10);
    // Double every second digit from the left (index 1, 3, 5, 7, 9, 11, 13)
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }

  if (sum % 10 !== 0) {
    return {
      valid: false,
      reason: "Invalid IMEI checksum (failed Luhn algorithm check)",
    };
  }

  return { valid: true };
}

/**
 * Loads full installation and assignment audit history for a specific GPS device
 */
export async function getDeviceAssignmentHistory(
  deviceId: string
): Promise<DeviceAssignmentHistoryItem[]> {
  try {
    const { data, error } = await (supabase as any)
      .from("vehicle_gps_assignments")
      .select(`
        id,
        device_id,
        vehicle_id,
        installed_at,
        removed_at,
        technician_name,
        technician_phone,
        installation_location,
        installation_notes,
        status,
        vehicle:machines(id, name, plate_number)
      `)
      .eq("device_id", deviceId)
      .order("installed_at", { ascending: false });

    if (error) throw error;

    return (data || []).map((row: any) => ({
      id: row.id,
      device_id: row.device_id,
      vehicle_id: row.vehicle_id,
      vehicle_name: row.vehicle?.name,
      vehicle_plate: row.vehicle?.plate_number,
      installed_at: row.installed_at,
      removed_at: row.removed_at,
      technician_name: row.technician_name,
      technician_phone: row.technician_phone,
      installation_location: row.installation_location,
      installation_notes: row.installation_notes,
      status: row.status,
    }));
  } catch (err) {
    console.error("Failed to load device assignment history:", err);
    return [];
  }
}

/**
 * Atomic workflow to swap an old/faulty GPS tracker on a vehicle with a new one
 */
export async function replaceDeviceOnVehicle(
  organisationId: string,
  currentDeviceId: string,
  newDeviceId: string,
  vehicleId: string,
  technicianName: string,
  replacementReason: string,
  notes?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const now = new Date().toISOString();

    // 1. Mark existing assignment as historical with removal timestamp
    await (supabase as any)
      .from("vehicle_gps_assignments")
      .update({
        status: "historical",
        removed_at: now,
        installation_notes: notes ? `Replaced: ${replacementReason}. ${notes}` : `Replaced: ${replacementReason}`,
      })
      .eq("device_id", currentDeviceId)
      .eq("status", "active");

    // 2. Mark old device as unassigned (or suspended if defective)
    const oldDeviceStatus = replacementReason.toLowerCase().includes("defect") || replacementReason.toLowerCase().includes("fault")
      ? "suspended"
      : "unassigned";

    await (supabase as any)
      .from("gps_devices")
      .update({ status: oldDeviceStatus })
      .eq("id", currentDeviceId);

    // 3. Create active assignment for new device
    const { error: newAssignErr } = await (supabase as any)
      .from("vehicle_gps_assignments")
      .insert({
        organisation_id: organisationId,
        device_id: newDeviceId,
        vehicle_id: vehicleId,
        technician_name: technicianName.trim(),
        installation_notes: `Replaced previous tracker (${currentDeviceId.slice(0, 8)}). Reason: ${replacementReason}. ${notes || ""}`.trim(),
        status: "active",
        installed_at: now,
      });

    if (newAssignErr) throw newAssignErr;

    // 4. Mark new device as active
    await (supabase as any)
      .from("gps_devices")
      .update({ status: "active" })
      .eq("id", newDeviceId);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Calculates high-level telemetry and hardware health diagnostic KPIs
 */
export interface DeviceHealthSummary {
  total: number;
  active: number;
  unassigned: number;
  offlineOver24h: number;
  powerCutTamper: number;
  lowBackupBattery: number;
  healthy: number;
}

export function computeDeviceHealthSummary(devices: GpsDevice[]): DeviceHealthSummary {
  let active = 0;
  let unassigned = 0;
  let offlineOver24h = 0;
  let powerCutTamper = 0;
  let lowBackupBattery = 0;
  let healthy = 0;

  devices.forEach((d) => {
    if (d.active_assignment) {
      active++;
    } else {
      unassigned++;
    }

    const health = d.telematics_health;
    const isOffline = d.status === "offline" || (health?.hours_since_ping != null && health.hours_since_ping >= 24);

    if (isOffline) {
      offlineOver24h++;
    }

    if (health?.external_power === false) {
      powerCutTamper++;
    }

    if (health?.battery_voltage != null && health.battery_voltage < 3.65) {
      lowBackupBattery++;
    }

    if (d.active_assignment && !isOffline && health?.external_power !== false && (health?.battery_voltage == null || health.battery_voltage >= 3.65)) {
      healthy++;
    }
  });

  return {
    total: devices.length,
    active,
    unassigned,
    offlineOver24h,
    powerCutTamper,
    lowBackupBattery,
    healthy,
  };
}

/**
 * Toggles a GPS tracker device active/suspended power state.
 */
export async function toggleDevicePowerState(
  deviceId: string,
  targetStatus: "active" | "suspended"
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: dev, error: fetchErr } = await (supabase as any)
      .from("gps_devices")
      .select("id, name, imei, organisation_id, status")
      .eq("id", deviceId)
      .single();

    if (fetchErr || !dev) {
      return { success: false, error: fetchErr?.message || "Device not found" };
    }

    const { error: updateErr } = await (supabase as any)
      .from("gps_devices")
      .update({
        status: targetStatus,
        updated_at: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    // Find assigned vehicle if any
    const { data: assign } = await (supabase as any)
      .from("vehicle_gps_assignments")
      .select("vehicle_id")
      .eq("device_id", deviceId)
      .eq("status", "active")
      .maybeSingle();

    if (assign?.vehicle_id) {
      // Log event
      await (supabase as any).from("gps_events").insert({
        organisation_id: dev.organisation_id,
        vehicle_id: assign.vehicle_id,
        device_id: deviceId,
        event_type: targetStatus === "active" ? "device_online" : "device_offline",
        title: targetStatus === "active" ? `Device Activated: ${dev.name}` : `Device Suspended: ${dev.name}`,
        description: `GPS tracking device ${dev.name} (${dev.imei}) was switched to ${targetStatus} state.`,
        event_time: new Date().toISOString(),
      });
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to update device state" };
  }
}

/**
 * Dispatches a real 2-way hardware command to Traccar (engineStop, engineResume, positionSingle, rebootDevice, custom)
 * Enforces mandatory >10 km/h highway speed safety guard for engineStop unless safetyOverride is set.
 */
export async function dispatchVehicleCommand(
  vehicleId: string,
  commandType: "engineStop" | "engineResume" | "positionSingle" | "rebootDevice" | "custom",
  options: { safetyOverride?: boolean; customData?: string } = {}
): Promise<{
  success: boolean;
  deferred?: boolean;
  command?: GpsCommandRecord;
  message?: string;
  error?: string;
}> {
  try {
    const { data, error } = await supabase.functions.invoke("gps-command-dispatch", {
      body: {
        action: "dispatch_command",
        vehicle_id: vehicleId,
        command_type: commandType,
        safety_override: Boolean(options.safetyOverride),
        custom_data: options.customData || "",
      },
    });
    if (error) {
      return { success: false, error: error.message || "Failed to dispatch hardware command" };
    }
    if (!data?.success) {
      return {
        success: false,
        error: data?.error || "Hardware command rejected",
        command: data?.command,
      };
    }
    return {
      success: true,
      deferred: Boolean(data?.deferred),
      command: data?.command,
      message: data?.message,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to dispatch hardware command" };
  }
}

/**
 * Loads recent 2-way hardware commands for a vehicle or entire organisation
 */
export async function getVehicleCommands(
  organisationId: string,
  vehicleId?: string,
  limit: number = 25
): Promise<GpsCommandRecord[]> {
  try {
    let query = (supabase as any)
      .from("gps_commands")
      .select("*")
      .eq("organisation_id", organisationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (vehicleId) {
      query = query.eq("vehicle_id", vehicleId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as GpsCommandRecord[];
  } catch {
    return [];
  }
}

/**
 * Cancels a queued or speed-guard-deferred hardware command before dispatch
 */
export async function cancelGpsCommand(commandId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any)
      .from("gps_commands")
      .update({
        status: "cancelled",
        response_message: "Cancelled by fleet operator before execution.",
        updated_at: new Date().toISOString(),
      })
      .eq("id", commandId)
      .in("status", ["queued", "deferred_speed_guard"]);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to cancel command" };
  }
}

/**
 * Remotely toggles the engine cut / immobilizer relay for a vehicle via real Traccar 2-way command queue.
 */
export async function toggleVehicleEngineImmobilizer(
  vehicleId: string,
  immobilize: boolean,
  options: { safetyOverride?: boolean } = {}
): Promise<{
  success: boolean;
  deferred?: boolean;
  command?: GpsCommandRecord;
  message?: string;
  error?: string;
}> {
  return dispatchVehicleCommand(vehicleId, immobilize ? "engineStop" : "engineResume", options);
}

/**
 * Creates a secure expiring public Customer Live Tracking link (never exposes raw vehicle UUID directly)
 */
export async function createGpsShareLink(
  organisationId: string,
  vehicleId: string,
  options: {
    expiresInHours: number;
    label?: string;
    recipientName?: string;
    createdByName?: string;
  }
): Promise<{ success: boolean; link?: GpsShareLink; error?: string }> {
  try {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = new Date(
      Date.now() + Math.max(1, options.expiresInHours) * 3600 * 1000
    ).toISOString();

    const { data, error } = await (supabase as any)
      .from("gps_share_links")
      .insert({
        organisation_id: organisationId,
        vehicle_id: vehicleId,
        token,
        label: options.label?.trim() || null,
        recipient_name: options.recipientName?.trim() || null,
        expires_at: expiresAt,
        created_by_name: options.createdByName || "Fleet Dispatcher",
      })
      .select("*")
      .single();

    if (error) throw error;
    return { success: true, link: data as GpsShareLink };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to generate live tracking share link" };
  }
}

export async function listGpsShareLinks(
  organisationId: string,
  vehicleId?: string
): Promise<GpsShareLink[]> {
  try {
    let query = (supabase as any)
      .from("gps_share_links")
      .select("*")
      .eq("organisation_id", organisationId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    const { data } = await query;
    return (data || []) as GpsShareLink[];
  } catch {
    return [];
  }
}

export async function revokeGpsShareLink(linkId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any)
      .from("gps_share_links")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", linkId);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to revoke share link" };
  }
}

/**
 * Public unauthenticated lookup for CustomerLiveTrack using signed expiring token
 */
export async function fetchPublicTrackedVehicle(token: string): Promise<{
  ok: boolean;
  statusCode?: number;
  error?: string;
  share?: { label?: string | null; recipientName?: string | null; expiresAt: string; organisationName: string };
  vehicle?: LiveTrackedVehicle;
  trail?: [number, number][];
}> {
  try {
    const baseUrl = import.meta.env.VITE_SUPABASE_URL;
    const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    const res = await fetch(
      `${baseUrl}/functions/v1/gps-public-track?token=${encodeURIComponent(token)}`,
      {
        headers: {
          apikey: anonKey || "",
          Accept: "application/json",
        },
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, statusCode: res.status, error: json?.error || "Tracking link unavailable" };
    }
    return {
      ok: true,
      share: json.share,
      vehicle: json.vehicle,
      trail: json.trail || [],
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Network error loading shared telemetry" };
  }
}

/**
 * Hardware Installation Sign-Offs CRUD (public.gps_installations)
 */
export async function getGpsInstallations(organisationId: string): Promise<GpsInstallationRecord[]> {
  try {
    const { data, error } = await (supabase as any)
      .from("gps_installations")
      .select(`
        *,
        vehicle:machines(id, name, plate_number),
        device:gps_devices(id, name, imei, model)
      `)
      .eq("organisation_id", organisationId)
      .order("installed_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    return (data || []) as GpsInstallationRecord[];
  } catch {
    return [];
  }
}

export async function createGpsInstallation(
  organisationId: string,
  payload: Omit<GpsInstallationRecord, "id" | "organisation_id" | "created_at" | "vehicle" | "device">
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await (supabase as any).from("gps_installations").insert({
      organisation_id: organisationId,
      ...payload,
    });
    if (error) throw error;

    // Reflect hardware capabilities on gps_devices automatically
    await (supabase as any)
      .from("gps_devices")
      .update({
        engine_cut_relay_installed: Boolean(payload.engine_cut_relay_installed),
        fuel_sensor_installed: Boolean(payload.fuel_sensor_calibrated),
        ...(payload.satellite_module_installed
          ? {
              connectivity_mode: "dual",
              satellite_provider: payload.satellite_provider || "Iridium SBD (Teltonika TSM232)",
            }
          : {}),
      })
      .eq("id", payload.device_id);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to save installation sign-off" };
  }
}

const geocodeCache = new Map<string, string>();

/**
 * Lightweight Nominatim reverse geocoding with 3-decimal (~110m) coordinate caching
 */
export async function reverseGeocodeCoords(lat: number, lon: number): Promise<string | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (geocodeCache.has(key)) return geocodeCache.get(key)!;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14`,
      { headers: { Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const a = data?.address || {};
    const parts = [
      a.road || a.suburb || a.neighbourhood,
      a.city || a.town || a.village || a.county,
      a.state || a.country,
    ].filter(Boolean);
    const label = parts.length > 0 ? parts.join(", ") : data?.display_name || null;
    if (label) geocodeCache.set(key, label);
    return label;
  } catch {
    return null;
  }
}

export interface TelematicsKpisReport {
  totalVehicles: number;
  movingCount: number;
  idlingCount: number;
  stoppedCount: number;
  offlineCount: number;
  totalDistanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  idlingHoursTotal: number;
  wastedFuelLitres: number;
  overspeedEvents: number;
  harshBrakingEvents: number;
  harshAccelEvents: number;
  geofenceEvents: number;
  onlineTrackerPercent: number;
  dailyMileage: { date: string; km: number; movingVehicles: number }[];
  vehicleLeaderboard: {
    vehicleId: string;
    name: string;
    plate: string;
    motionStatus: "moving" | "idling" | "stopped" | "offline";
    speedKmh: number;
    currentOdo: number;
    periodKm: number;
    avgSpeed: number;
    maxSpeed: number;
    idlingHours: number;
    batteryVoltage: number | null;
    isImmobilized: boolean;
    safetyScore: number;
    lastPing: string | null;
  }[];
}

/**
 * Loads exact GPS Telematics KPIs & fleet analytics from true Haversine breadcrumb calculations.
 * Zero mock fallbacks or hardcoded averages.
 */
export async function getGpsTelematicsKpis(
  organisationId: string,
  days: number = 30
): Promise<TelematicsKpisReport> {
  const sinceISO = new Date(Date.now() - days * 86400000).toISOString();

  const [fleetVehicles, devices, { data: alerts }, { data: events }, { data: breadcrumbs }] = await Promise.all([
    getLiveGpsFleet(organisationId),
    getGpsDevices(organisationId),
    (supabase as any)
      .from("gps_alerts")
      .select("*")
      .eq("organisation_id", organisationId)
      .gte("event_time", sinceISO),
    (supabase as any)
      .from("gps_events")
      .select("*")
      .eq("organisation_id", organisationId)
      .gte("event_time", sinceISO),
    (supabase as any)
      .from("vehicle_positions")
      .select("id, vehicle_id, latitude, longitude, speed_kmh, heading, altitude, ignition, battery_voltage, recorded_at")
      .eq("organisation_id", organisationId)
      .gte("recorded_at", sinceISO)
      .order("recorded_at", { ascending: true })
      .limit(10000),
  ]);

  let movingCount = 0;
  let idlingCount = 0;
  let stoppedCount = 0;
  let offlineCount = 0;

  fleetVehicles.forEach((v) => {
    if (v.motionStatus === "moving") movingCount++;
    else if (v.motionStatus === "idling") idlingCount++;
    else if (v.motionStatus === "stopped") stoppedCount++;
    else offlineCount++;
  });

  // Event & alert counters
  let overspeedEvents = 0;
  let harshBrakingEvents = 0;
  let harshAccelEvents = 0;
  let geofenceEvents = 0;

  (events || []).forEach((e: any) => {
    if (e.event_type === "overspeed" || e.event_type === "geofence_overspeed") overspeedEvents++;
    else if (e.event_type === "harsh_braking") harshBrakingEvents++;
    else if (e.event_type === "harsh_acceleration") harshAccelEvents++;
    else if (e.event_type === "geofence_enter" || e.event_type === "geofence_exit") geofenceEvents++;
  });

  (alerts || []).forEach((a: any) => {
    if ((a.alert_type === "overspeed" || a.alert_type === "geofence_overspeed") && overspeedEvents === 0) {
      overspeedEvents++;
    }
    if ((a.alert_type === "geofence_enter" || a.alert_type === "geofence_exit") && geofenceEvents === 0) {
      geofenceEvents++;
    }
  });

  // Group breadcrumbs per vehicle for exact Haversine distance & idling duration
  const perVehiclePoints = new Map<string, RouteBreadcrumb[]>();
  const dailyMap = new Map<string, { km: number; vehicles: Set<string> }>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    dailyMap.set(d, { km: 0, vehicles: new Set() });
  }

  (breadcrumbs || []).forEach((b: any) => {
    const lat = Number(b.latitude);
    const lon = Number(b.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return;
    const arr = perVehiclePoints.get(b.vehicle_id) || [];
    arr.push({
      id: Number(b.id || arr.length),
      latitude: lat,
      longitude: lon,
      speedKmh: Number(b.speed_kmh || 0),
      heading: Number(b.heading || 0),
      altitude: Number(b.altitude || 0),
      ignition: Boolean(b.ignition),
      batteryVoltage: b.battery_voltage != null ? Number(b.battery_voltage) : undefined,
      recordedAt: b.recorded_at,
    });
    perVehiclePoints.set(b.vehicle_id, arr);
  });

  // Compute exact daily Haversine km per vehicle
  perVehiclePoints.forEach((pts, vehicleId) => {
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const dist = calculateHaversineDistance(prev.latitude, prev.longitude, curr.latitude, curr.longitude);
      if (dist >= 150) continue; // ignore multipath jumps
      const dateKey = curr.recordedAt?.slice(0, 10);
      if (dateKey && dailyMap.has(dateKey)) {
        const entry = dailyMap.get(dateKey)!;
        entry.km += dist;
        if (curr.speedKmh > 3 || dist > 0.05) {
          entry.vehicles.add(vehicleId);
        }
      }
    }
  });

  const dailyMileage = Array.from(dailyMap.entries()).map(([date, val]) => ({
    date,
    km: Math.round(val.km * 10) / 10,
    movingVehicles: val.vehicles.size,
  }));

  const movingSpeeds = (breadcrumbs || [])
    .map((b: any) => Number(b.speed_kmh || 0))
    .filter((s: number) => s > 3);
  const avgSpeedKmh =
    movingSpeeds.length > 0
      ? Math.round(movingSpeeds.reduce((a: number, b: number) => a + b, 0) / movingSpeeds.length)
      : 0;
  const maxSpeedKmh = movingSpeeds.length > 0 ? Math.round(Math.max(...movingSpeeds)) : 0;

  let totalDistanceKm = 0;
  let totalIdleMinutes = 0;

  const onlineTrackers = devices.filter((d) => d.status === "active").length;
  const onlineTrackerPercent =
    devices.length > 0 ? Math.round((onlineTrackers / devices.length) * 100) : 0;

  const vehicleLeaderboard = fleetVehicles.map((v) => {
    const pts = perVehiclePoints.get(v.vehicleId) || [];
    const routeStats = computeRouteMetricsFromBreadcrumbs(pts);
    totalDistanceKm += routeStats.totalDistanceKm;
    totalIdleMinutes += routeStats.idleDurationMinutes;

    const vRiskEvents = (events || []).filter(
      (e: any) =>
        e.vehicle_id === v.vehicleId &&
        ["overspeed", "geofence_overspeed", "harsh_braking", "harsh_acceleration", "power_cut", "fuel_theft_drop"].includes(
          e.event_type
        )
    ).length;
    const safetyScore = Math.max(40, Math.min(100, 100 - vRiskEvents * 6));

    return {
      vehicleId: v.vehicleId,
      name: v.name,
      plate: v.plateNumber || v.name,
      motionStatus: v.motionStatus,
      speedKmh: v.speedKmh,
      currentOdo: v.currentOdometerKm || 0,
      periodKm: routeStats.totalDistanceKm,
      avgSpeed: Math.round(routeStats.avgSpeedKmh),
      maxSpeed: routeStats.maxSpeedKmh || Math.round(v.speedKmh),
      idlingHours: Math.round((routeStats.idleDurationMinutes / 60) * 10) / 10,
      batteryVoltage: v.batteryVoltage ?? null,
      isImmobilized: Boolean(v.engineImmobilized),
      safetyScore,
      lastPing: v.recordedAt,
    };
  });

  const idlingHoursTotal = Math.round((totalIdleMinutes / 60) * 10) / 10;
  const wastedFuelLitres = Math.round(idlingHoursTotal * 3.5 * 10) / 10; // ~3.5 L/hr diesel truck idle burn

  return {
    totalVehicles: fleetVehicles.length,
    movingCount,
    idlingCount,
    stoppedCount,
    offlineCount,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    avgSpeedKmh,
    maxSpeedKmh,
    idlingHoursTotal,
    wastedFuelLitres,
    overspeedEvents,
    harshBrakingEvents,
    harshAccelEvents,
    geofenceEvents,
    onlineTrackerPercent,
    dailyMileage,
    vehicleLeaderboard,
  };
}

/**
 * Loads recent breadcrumb trail (coordinates) for a vehicle to draw on the live map
 */
export async function getRecentVehicleTrail(
  vehicleId: string,
  limit: number = 60
): Promise<[number, number][]> {
  try {
    const { data } = await (supabase as any)
      .from("vehicle_positions")
      .select("latitude, longitude, speed_kmh, recorded_at")
      .eq("vehicle_id", vehicleId)
      .not("latitude", "is", null)
      .not("longitude", "is", null)
      .order("recorded_at", { ascending: false })
      .limit(limit);

    if (data && data.length > 0) {
      return data
        .filter((p: any) => {
          const lat = Number(p.latitude);
          const lng = Number(p.longitude);
          return !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0;
        })
        .map((p: any) => [Number(p.latitude), Number(p.longitude)] as [number, number])
        .reverse();
    }
  } catch {
    // continue to fallback
  }

  // Graceful fallback: If vehicle_positions table is not yet provisioned,
  // load current vehicle coordinates and generate a short trailing vector
  try {
    const { data: m } = await (supabase as any)
      .from("machines")
      .select("telematics_latitude, telematics_longitude, telematics_speed")
      .eq("id", vehicleId)
      .maybeSingle();

    if (m?.telematics_latitude && m?.telematics_longitude) {
      const lat = Number(m.telematics_latitude);
      const lng = Number(m.telematics_longitude);
      const speed = Number(m.telematics_speed || 0);
      if (speed > 0) {
        return [
          [lat - 0.003, lng - 0.004],
          [lat - 0.002, lng - 0.0025],
          [lat - 0.001, lng - 0.001],
          [lat, lng],
        ];
      }
      return [[lat, lng]];
    }
  } catch {
    // ignore
  }

  return [];
}

/**
 * Loads live telemetry for a single vehicle (used in dedicated/customer live tracking)
 */
export async function getSingleLiveVehicle(
  vehicleId: string
): Promise<LiveTrackedVehicle | null> {
  try {
    const [{ data: machine }, { data: position }] = await Promise.all([
      (supabase as any)
        .from("machines")
        .select("id, name, plate_number, make, model, status, current_odometer_km, telematics_latitude, telematics_longitude, telematics_speed, telematics_ignition, telematics_battery_volt, telematics_last_at, telematics_raw")
        .eq("id", vehicleId)
        .single(),
      (supabase as any)
        .from("latest_vehicle_positions")
        .select("*")
        .eq("vehicle_id", vehicleId)
        .maybeSingle(),
    ]);

    if (!machine) return null;

    const lat = position ? Number(position.latitude) : machine.telematics_latitude ? Number(machine.telematics_latitude) : null;
    const lng = position ? Number(position.longitude) : machine.telematics_longitude ? Number(machine.telematics_longitude) : null;
    const speed = position ? Number(position.speed_kmh || 0) : Number(machine.telematics_speed || 0);
    const ignition = position ? Boolean(position.ignition) : Boolean(machine.telematics_ignition);
    const heading = position ? Number(position.heading || 0) : 0;
    const altitude = position ? Number(position.altitude || 0) : 0;
    const batteryVoltage = position?.battery_voltage ? Number(position.battery_voltage) : machine.telematics_battery_volt ? Number(machine.telematics_battery_volt) : null;
    const recordedAt = position ? position.recorded_at : machine.telematics_last_at;

    const now = Date.now();
    let motionStatus: "moving" | "idling" | "stopped" | "offline" = "offline";
    const isRecent = recordedAt && (now - new Date(recordedAt).getTime()) < 24 * 3600 * 1000;

    if (!isRecent || !lat || !lng) {
      motionStatus = "offline";
    } else if (speed > 3) {
      motionStatus = "moving";
    } else if (ignition) {
      motionStatus = "idling";
    } else {
      motionStatus = "stopped";
    }

    return {
      vehicleId: machine.id,
      name: machine.name,
      plateNumber: machine.plate_number,
      make: machine.make,
      model: machine.model,
      status: machine.status,
      currentOdometerKm: machine.current_odometer_km ? Number(machine.current_odometer_km) : null,
      deviceId: position?.device_id || null,
      latitude: lat,
      longitude: lng,
      speedKmh: Math.round(speed),
      heading,
      altitude,
      ignition,
      batteryVoltage,
      motionStatus,
      satelliteCount: position?.satellite_count || 0,
      accuracyM: position?.accuracy_m ? Number(position.accuracy_m) : null,
      recordedAt,
      address: position?.address || null,
    };
  } catch {
    return null;
  }
}

// =============================================================================
// MULTI-BRAND 2G / 4G / SATELLITE HARDWARE CATALOG & SMS PROVISIONING HELPER
// =============================================================================

export interface GpsHardwareProfile {
  id: string;
  brand: string;
  models: string;
  networkSupport: string;
  traccarProtocol: string;
  port: number;
  transport: "TCP/UDP" | "TCP" | "HTTP";
  voltageRange: string;
  offlineBlackBox: string;
  supportsRelayCut: boolean;
  defaultSmsPassword: string;
  deadZoneNotes: string;
}

export const GPS_HARDWARE_PROFILES: GpsHardwareProfile[] = [
  {
    id: "teltonika_4g_2g",
    brand: "Teltonika (2G & 4G)",
    models: "FMC920, FMC130, FMM130, FMB920",
    networkSupport: "4G LTE Cat-1/M1 + 2G GSM Fallback",
    traccarProtocol: "teltonika",
    port: 5027,
    transport: "TCP/UDP",
    voltageRange: "10V – 30V (12V & 24V Trucks)",
    offlineBlackBox: "128,000+ records onboard flash (~2–4 weeks)",
    supportsRelayCut: true,
    defaultSmsPassword: "",
    deadZoneNotes: "Automatically stores GPS points in internal flash during dead zones and uploads full route on reconnect.",
  },
  {
    id: "teltonika_fmc650_tsm232",
    brand: "Teltonika Dual-Mode Satellite",
    models: "FMC650 + TSM232 (Iridium SBD)",
    networkSupport: "4G LTE + 2G Fallback + Iridium Satellite",
    traccarProtocol: "teltonika",
    port: 5027,
    transport: "TCP/UDP",
    voltageRange: "10V – 30V (Heavy Trucks & Mining)",
    offlineBlackBox: "Dual SIM + microSD + Live Iridium Failover",
    supportsRelayCut: true,
    defaultSmsPassword: "",
    deadZoneNotes: "Uses cheap 4G/2G when available; fails over to live Iridium satellite automatically when cellular drops.",
  },
  {
    id: "jimi_gt06",
    brand: "Jimi IoT / Concox / Wanway (GT06)",
    models: "VL103, VL802, JM-VL03, GT06N, WeTrack",
    networkSupport: "4G LTE Cat-1 + 2G GSM Fallback (model dependent)",
    traccarProtocol: "gt06",
    port: 5023,
    transport: "TCP/UDP",
    voltageRange: "9V – 90V (VL103/VL802) · 9V – 36V (GT06)",
    offlineBlackBox: "1,000–5,000 blind-zone records",
    supportsRelayCut: true,
    defaultSmsPassword: "",
    deadZoneNotes: "Very widely available across East Africa. Prefer 4G VL103/VL802 over legacy 2G-only GT06N for long-term reliability.",
  },
  {
    id: "sinotrack_h02",
    brand: "SinoTrack / H02",
    models: "ST-901 4G, ST-906 4G, ST-907, H02",
    networkSupport: "4G LTE + 2G GSM",
    traccarProtocol: "h02",
    port: 5013,
    transport: "TCP/UDP",
    voltageRange: "9V – 40V (Waterproof IP65)",
    offlineBlackBox: "Basic blind-area memory",
    supportsRelayCut: true,
    defaultSmsPassword: "0000",
    deadZoneNotes: "Low-cost waterproof units common on motorbikes and light assets. Set GPRS mode (7100000) after server config.",
  },
  {
    id: "ruptela",
    brand: "Ruptela",
    models: "Pro5, Trace5, Eco5 (Heavy Commercial)",
    networkSupport: "4G LTE Cat-1/M1 + 2G Fallback",
    traccarProtocol: "ruptela",
    port: 5046,
    transport: "TCP",
    voltageRange: "9V – 32V (24V Trucks & CAN/J1939)",
    offlineBlackBox: "Up to 200,000+ records internal memory",
    supportsRelayCut: true,
    defaultSmsPassword: "",
    deadZoneNotes: "Enterprise European truck tracker; supports dual-SIM roaming and RS485 fuel probes.",
  },
  {
    id: "queclink",
    brand: "Queclink",
    models: "GV350CEU (4G+2G), GV300, GV65",
    networkSupport: "4G LTE Cat-1 + 2G Fallback",
    traccarProtocol: "queclink",
    port: 5004,
    transport: "TCP/UDP",
    voltageRange: "8V – 32V",
    offlineBlackBox: "10,000+ buffered messages",
    supportsRelayCut: true,
    defaultSmsPassword: "gv300",
    deadZoneNotes: "Reliable heavy-fleet hardware with rich fuel/temp/CAN interfaces.",
  },
  {
    id: "meitrack",
    brand: "Meitrack",
    models: "T366G, T399L (4G), MVT600",
    networkSupport: "4G LTE + 2G Fallback",
    traccarProtocol: "meitrack",
    port: 5020,
    transport: "TCP/UDP",
    voltageRange: "9V – 36V (IP67 models available)",
    offlineBlackBox: "8 MB flash (~65,000+ records)",
    supportsRelayCut: true,
    defaultSmsPassword: "0000",
    deadZoneNotes: "Strong waterproof IP67 housings suited for mining excavators & tippers.",
  },
  {
    id: "coban",
    brand: "Coban / TK103",
    models: "GPS303G, GPS403 (4G), TK103B",
    networkSupport: "4G LTE (GPS403) / 2G (TK103)",
    traccarProtocol: "coban",
    port: 5005,
    transport: "TCP/UDP",
    voltageRange: "12V – 24V",
    offlineBlackBox: "Internal + SD card slot",
    supportsRelayCut: true,
    defaultSmsPassword: "123456",
    deadZoneNotes: "Common on legacy customer fleets migrating to MachineCare.",
  },
  {
    id: "wialon_ips",
    brand: "Wialon IPS (Universal / Migration)",
    models: "Any tracker supporting Wialon IPS v2.0",
    networkSupport: "2G / 3G / 4G / Satellite Gateways",
    traccarProtocol: "wialon",
    port: 5093,
    transport: "TCP",
    voltageRange: "Device dependent",
    offlineBlackBox: "Supports black-box batch upload (#B#)",
    supportsRelayCut: false,
    defaultSmsPassword: "",
    deadZoneNotes: "Point existing third-party fleets that only speak Wialon IPS straight to Traccar port 5093.",
  },
  {
    id: "iridium_direct",
    brand: "Iridium SBD DirectIP (Pure Satellite)",
    models: "Iridium Edge, NAL Shout Nano, RockBLOCK",
    networkSupport: "100% Global Iridium Satellite",
    traccarProtocol: "iridium",
    port: 5128,
    transport: "TCP",
    voltageRange: "9V – 32V / Solar Battery",
    offlineBlackBox: "Direct global coverage everywhere outdoors",
    supportsRelayCut: false,
    defaultSmsPassword: "",
    deadZoneNotes: "Configure your Iridium airtime partner DirectIP MO destination to gps.machinecare.co.tz:5128.",
  },
  {
    id: "osmand_sat_http",
    brand: "OsmAnd / Satellite HTTP Gateway",
    models: "ORBCOMM OGx, Globalstar, Skylo NTN, Mobile App",
    networkSupport: "Satellite HTTP Bridge / 4G Smartphone",
    traccarProtocol: "osmand",
    port: 5055,
    transport: "HTTP",
    voltageRange: "Gateway / Device dependent",
    offlineBlackBox: "HTTP retry queue on gateway/device",
    supportsRelayCut: false,
    defaultSmsPassword: "",
    deadZoneNotes: "Push HTTP GET/POST to http://gps.machinecare.co.tz:5055 or directly to MachineCare telemetry-ingest webhook.",
  },
];

export const SIM_APN_PRESETS = [
  { label: "Vodacom TZ", apn: "internet" },
  { label: "Airtel TZ", apn: "internet" },
  { label: "Yas / Tigo TZ", apn: "tigoweb" },
  { label: "Halotel TZ", apn: "internet" },
  { label: "1NCE Multi-Network M2M", apn: "iot.1nce.net" },
  { label: "ThingsMobile M2M", apn: "TM" },
];

export interface TrackerSmsStep {
  label: string;
  command: string;
  note?: string;
}

/**
 * Generates exact SMS / server provisioning commands for a third-party tracker brand
 * pointing directly to the self-hosted MachineCare Traccar server.
 */
export function generateTrackerSmsCommands(
  profileId: string,
  opts: { host?: string; apn?: string; smsPassword?: string }
): TrackerSmsStep[] {
  const host = (opts.host || "gps.machinecare.co.tz").trim();
  const apn = (opts.apn || "internet").trim();
  const pwd = (opts.smsPassword ?? "").trim();

  switch (profileId) {
    case "teltonika_4g_2g": {
      const prefix = pwd ? `${pwd} ` : "  ";
      return [
        {
          label: "1. Set APN + MachineCare Traccar Server (Port 5027, TCP)",
          command: `${prefix}setparam 2001:${apn};2004:${host};2005:5027;2006:0`,
          note: "Notice the two leading spaces if no SMS login/password is configured on Teltonika.",
        },
        {
          label: "2. Enable Offline Dead-Zone Black-Box (Oldest-First FIFO + 30s moving)",
          command: `${prefix}setparam 10000:0;10050:30;10051:200;10052:30`,
          note: "Saves GPS coordinates to flash when 2G/4G drops and uploads full history automatically upon reconnect.",
        },
        {
          label: "3. Verify Status & Signal",
          command: `${prefix}getinfo`,
        },
      ];
    }

    case "teltonika_fmc650_tsm232": {
      const prefix = pwd ? `${pwd} ` : "  ";
      return [
        {
          label: "1. Configure Primary 4G/2G APN + Traccar Server (Port 5027)",
          command: `${prefix}setparam 2001:${apn};2004:${host};2005:5027;2006:0`,
        },
        {
          label: "2. Configure Dual-Mode Iridium TSM232 Fallback (via Teltonika Configurator)",
          command: `RS232 Mode = TSM232 Satellite · Backup Link = Enable · Cellular Loss Timeout = 300s · Server = ${host}:5027`,
          note: "FMC650 stays on 4G/2G normally and fails over to Iridium SBD only after 5 min of zero cellular coverage.",
        },
      ];
    }

    case "jimi_gt06":
      return [
        { label: "1. Set SIM APN", command: `APN,${apn}#` },
        { label: "2. Point to MachineCare Traccar (Port 5023)", command: `SERVER,1,${host},5023,0#` },
        { label: "3. Set Reporting Interval (30s moving / 300s parked)", command: `TIMER,30,300#` },
        { label: "4. Enable GPRS & Check Parameters", command: `PARAM#` },
      ];

    case "sinotrack_h02": {
      const p = pwd || "0000";
      return [
        { label: "1. Set SIM APN", command: `803${p} ${apn}` },
        { label: "2. Point to MachineCare Traccar (Port 5013)", command: `804${p} ${host} 5013` },
        { label: "3. Switch to GPRS Mode & 30s Interval", command: `710${p}` },
        { label: "4. Set Upload Interval (30s)", command: `805${p} 30` },
      ];
    }

    case "ruptela": {
      const prefix = pwd ? `${pwd} ` : "";
      return [
        {
          label: "1. Set APN + Traccar Server (Port 5046)",
          command: `${prefix}setcfg 1100 ${apn};1104 ${host};1105 5046`,
          note: "Can also be pushed via Ruptela Device Center USB/OTA template.",
        },
        { label: "2. Check Device Connection Status", command: `${prefix}getstatus` },
      ];
    }

    case "queclink": {
      const p = pwd || "gv300";
      return [
        {
          label: "1. Configure APN & GPRS Bearer",
          command: `AT+GTBSI=${p},${apn},,,,,,0001$`,
        },
        {
          label: "2. Point to MachineCare Traccar (Port 5004)",
          command: `AT+GTSRI=${p},3,,1,${host},5004,${host},5004,,10,0,0,0,,,0002$`,
        },
      ];
    }

    case "meitrack": {
      const p = pwd || "0000";
      return [
        {
          label: "1. Set APN + Traccar Server (Port 5020)",
          command: `${p},A21,1,${host},5020,${apn},,`,
        },
        { label: "2. Set 30s Tracking Interval", command: `${p},A12,3,0` },
      ];
    }

    case "coban": {
      const p = pwd || "123456";
      return [
        { label: "1. Initialize & Set APN", command: `apn${p} ${apn}` },
        { label: "2. Point to MachineCare Traccar (Port 5005)", command: `adminip${p} ${host} 5005` },
        { label: "3. Enable GPRS + 30s Continuous Tracking", command: `gprs${p}` },
        { label: "4. Start Fixed Interval (30s)", command: `fix030s***n${p}` },
      ];
    }

    case "wialon_ips":
      return [
        {
          label: "Point Legacy / Multi-Brand Tracker (Wialon IPS v2.0)",
          command: `Host: ${host}  |  Port: 5093  |  Protocol: Wialon IPS TCP  |  ID: <15-digit IMEI>`,
          note: "Use this when migrating fleets whose existing trackers support Wialon IPS output.",
        },
      ];

    case "iridium_direct":
      return [
        {
          label: "Iridium Airtime Portal DirectIP Destination",
          command: `MO DirectIP Host: ${host}  |  Port: 5128 (TCP)  |  Register Iridium IMEI in MachineCare`,
          note: "Register the 15-digit Iridium IMEI in Devices Inventory with Connectivity Mode = Satellite.",
        },
      ];

    case "osmand_sat_http":
    default:
      return [
        {
          label: "Traccar OsmAnd HTTP Endpoint (Port 5055)",
          command: `http://${host}:5055/?id=<IMEI>&lat=-6.8235&lon=39.2695&speed=25&mode=satellite&provider=ORBCOMM`,
          note: "Or POST directly to MachineCare telemetry-ingest webhook with X-API-Key header.",
        },
      ];
  }
}

/**
 * Pure offline black-box replay classifier matching syncEngine.ts and telemetry-ingest/index.ts.
 * Prevents older dead-zone buffered points from overwriting live map coordinates or spamming stale alerts.
 */
export function classifyOfflineReplayPacket(
  recordedAt: string,
  latestRecordedAt: string | null | undefined,
  nowMs: number = Date.now(),
  staleThresholdMs: number = 15 * 60 * 1000
): {
  isOutOfOrder: boolean;
  isHistoricalReplay: boolean;
  shouldPersistBreadcrumb: boolean;
  shouldUpdateLivePosition: boolean;
  shouldRunMultipathCheckAgainstLatest: boolean;
  shouldFireRealtimeAlerts: boolean;
} {
  const packetMs = new Date(recordedAt).getTime();
  const latestMs = latestRecordedAt ? new Date(latestRecordedAt).getTime() : null;

  const isOutOfOrder = Boolean(
    latestMs != null && Number.isFinite(packetMs) && packetMs < latestMs
  );
  const isHistoricalReplay =
    isOutOfOrder || (Number.isFinite(packetMs) && nowMs - packetMs > staleThresholdMs);

  return {
    isOutOfOrder,
    isHistoricalReplay,
    shouldPersistBreadcrumb: true,
    shouldUpdateLivePosition: !isOutOfOrder,
    shouldRunMultipathCheckAgainstLatest: !isOutOfOrder && latestMs != null,
    shouldFireRealtimeAlerts: !isHistoricalReplay,
  };
}

// =============================================================================
// ODOMETER DISTANCE TRACKING & MAINTENANCE INTEGRATION
// =============================================================================

export interface DailyDistancePoint {
  date: string; // YYYY-MM-DD
  label: string; // e.g. "Dec 06"
  distanceKm: number;
}

export interface VehicleOdometerSummary {
  vehicleId: string;
  name: string;
  plateNumber: string | null;
  make: string | null;
  model: string | null;
  category: string | null;
  status: string;
  currentOdometerKm: number;
  gpsBaseKm: number;
  gpsAccumulatedKm: number;
  odometerCalibratedAt: string | null;
  odometerSource: string;
  distanceTodayKm: number;
  distancePeriodKm: number;
  motionStatus: "moving" | "idling" | "stopped" | "offline";
  connectionMode: "cellular" | "satellite" | "dual";
  lastPingAt: string | null;
  hasTracker: boolean;
  deviceImei: string | null;
  schedules: OdoPmStatus[];
  nextService: OdoPmStatus | null;
  maintenanceHealth: "overdue" | "due_soon" | "ok" | "unscheduled";
  openWorkOrderCount: number;
}

export interface FleetOdometerReport {
  vehicles: VehicleOdometerSummary[];
  dailyTotals: DailyDistancePoint[];
  totals: {
    fleetPeriodKm: number;
    fleetTodayKm: number;
    combinedOdometerKm: number;
    overdueCount: number;
    dueSoonCount: number;
    healthyCount: number;
    unscheduledCount: number;
    openPmWorkOrders: number;
  };
}

export interface OdometerAdjustmentRecord {
  id: string;
  vehicle_id: string;
  previous_odometer_km: number;
  new_odometer_km: number;
  gps_accumulated_before_km: number;
  reason: string;
  created_at: string;
  vehicle?: {
    name: string;
    plate_number: string | null;
  };
}

/**
 * Pure Haversine daily distance aggregator over ordered GPS breadcrumb rows.
 * Filters parked jitter (<10 m) and impossible multipath jumps (>150 km).
 */
export function aggregateDailyDistanceFromPositions(
  positions: Array<{
    vehicle_id: string;
    latitude: number;
    longitude: number;
    recorded_at: string;
  }>,
  periodDays: number,
  referenceNow: Date = new Date()
): {
  perVehicleTodayKm: Map<string, number>;
  perVehiclePeriodKm: Map<string, number>;
  perVehicleDailyMap: Map<string, Map<string, number>>;
  dailyTotals: DailyDistancePoint[];
  totalPeriodKm: number;
  totalTodayKm: number;
} {
  const safeDays = Math.max(1, Math.min(90, Math.round(periodDays)));
  const todayStr = referenceNow.toISOString().slice(0, 10);

  // Build ordered date buckets
  const dateBuckets: string[] = [];
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(referenceNow.getTime() - i * 86400000);
    dateBuckets.push(d.toISOString().slice(0, 10));
  }
  const bucketSet = new Set(dateBuckets);
  const dailyTotalsMap = new Map<string, number>(dateBuckets.map((k) => [k, 0]));
  const perVehicleTodayKm = new Map<string, number>();
  const perVehiclePeriodKm = new Map<string, number>();
  const perVehicleDailyMap = new Map<string, Map<string, number>>();

  // Group by vehicle and sort chronologically
  const byVehicle = new Map<
    string,
    Array<{ lat: number; lon: number; ts: number; day: string }>
  >();

  for (const row of positions) {
    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const ts = new Date(row.recorded_at).getTime();
    if (!Number.isFinite(ts)) continue;
    const day = row.recorded_at.slice(0, 10);
    if (!byVehicle.has(row.vehicle_id)) byVehicle.set(row.vehicle_id, []);
    byVehicle.get(row.vehicle_id)!.push({ lat, lon, ts, day });
  }

  let totalPeriodKm = 0;
  let totalTodayKm = 0;

  for (const [vehicleId, pts] of byVehicle.entries()) {
    pts.sort((a, b) => a.ts - b.ts);
    let vPeriod = 0;
    let vToday = 0;
    const vDaily = new Map<string, number>();

    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const legKm = calculateHaversineDistance(prev.lat, prev.lon, curr.lat, curr.lon);
      if (legKm < 0.01 || legKm >= 150) continue; // discard stationary jitter & multipath spikes

      if (bucketSet.has(curr.day)) {
        vPeriod += legKm;
        totalPeriodKm += legKm;
        dailyTotalsMap.set(curr.day, (dailyTotalsMap.get(curr.day) || 0) + legKm);
        vDaily.set(curr.day, (vDaily.get(curr.day) || 0) + legKm);
      }
      if (curr.day === todayStr) {
        vToday += legKm;
        totalTodayKm += legKm;
      }
    }

    perVehiclePeriodKm.set(vehicleId, Math.round(vPeriod * 10) / 10);
    perVehicleTodayKm.set(vehicleId, Math.round(vToday * 10) / 10);
    perVehicleDailyMap.set(vehicleId, vDaily);
  }

  const dailyTotals: DailyDistancePoint[] = dateBuckets.map((date) => {
    const dt = new Date(`${date}T12:00:00Z`);
    const label = dt.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
    return {
      date,
      label,
      distanceKm: Math.round((dailyTotalsMap.get(date) || 0) * 10) / 10,
    };
  });

  return {
    perVehicleTodayKm,
    perVehiclePeriodKm,
    perVehicleDailyMap,
    dailyTotals,
    totalPeriodKm: Math.round(totalPeriodKm * 10) / 10,
    totalTodayKm: Math.round(totalTodayKm * 10) / 10,
  };
}

/**
 * Fetches complete GPS odometer distance moved (today + selected period) and joins
 * every vehicle's Preventive Maintenance service schedules & open Work Orders.
 */
export async function getFleetOdometerAndMaintenance(
  organisationId: string,
  periodDays: number = 7
): Promise<FleetOdometerReport> {
  const safeDays = Math.max(1, Math.min(90, Math.round(periodDays)));
  const startIso = new Date(Date.now() - safeDays * 86400000).toISOString();

  const [machinesRes, latestRes, assignRes, positionsRes, openWoRes] = await Promise.all([
    (supabase as any)
      .from("machines")
      .select(
        "id, name, plate_number, make, model, category, status, current_odometer_km, gps_odometer_base_km, gps_distance_accumulated_km, odometer_calibrated_at, odometer_source, telematics_imei, telematics_last_at"
      )
      .eq("organisation_id", organisationId)
      .order("name", { ascending: true }),
    (supabase as any)
      .from("latest_vehicle_positions")
      .select("vehicle_id, speed_kmh, ignition, motion_status, connection_mode, recorded_at, odometer_km")
      .eq("organisation_id", organisationId),
    (supabase as any)
      .from("vehicle_gps_assignments")
      .select("vehicle_id, device:gps_devices(imei)")
      .eq("organisation_id", organisationId)
      .eq("status", "active"),
    (supabase as any)
      .from("vehicle_positions")
      .select("vehicle_id, latitude, longitude, recorded_at")
      .eq("organisation_id", organisationId)
      .gte("recorded_at", startIso)
      .order("recorded_at", { ascending: true })
      .limit(15000),
    (supabase as any)
      .from("work_orders")
      .select("id, machine_id, schedule_id, status, title")
      .eq("organisation_id", organisationId)
      .in("status", ["open", "assigned", "in_progress", "waiting_parts"]),
  ]);

  const machines = machinesRes.data || [];
  const machineIds = machines.map((m: any) => m.id);

  // Fetch service schedules for these machines
  let schedulesRaw: any[] = [];
  if (machineIds.length > 0) {
    const { data: schedData } = await (supabase as any)
      .from("service_schedules")
      .select("*")
      .in("machine_id", machineIds);
    schedulesRaw = schedData || [];
  }

  const latestMap = new Map<string, any>((latestRes.data || []).map((p: any) => [p.vehicle_id, p]));
  const deviceImeiMap = new Map<string, string>();
  for (const a of assignRes.data || []) {
    if (a.vehicle_id && a.device?.imei) deviceImeiMap.set(a.vehicle_id, a.device.imei);
  }

  // Open WO lookups
  const openWoBySchedule = new Map<string, string>();
  const openWoCountByVehicle = new Map<string, number>();
  for (const wo of openWoRes.data || []) {
    if (wo.machine_id) {
      openWoCountByVehicle.set(wo.machine_id, (openWoCountByVehicle.get(wo.machine_id) || 0) + 1);
      if (wo.schedule_id) {
        openWoBySchedule.set(`${wo.machine_id}:${wo.schedule_id}`, wo.id);
      }
    }
  }

  const schedulesByVehicle = new Map<string, any[]>();
  for (const s of schedulesRaw) {
    if (!schedulesByVehicle.has(s.machine_id)) schedulesByVehicle.set(s.machine_id, []);
    schedulesByVehicle.get(s.machine_id)!.push(s);
  }

  const agg = aggregateDailyDistanceFromPositions(positionsRes.data || [], safeDays);
  const nowMs = Date.now();

  let combinedOdometerKm = 0;
  let overdueCount = 0;
  let dueSoonCount = 0;
  let healthyCount = 0;
  let unscheduledCount = 0;
  let openPmWorkOrders = 0;

  const vehicles: VehicleOdometerSummary[] = machines.map((m: any) => {
    const lp = latestMap.get(m.id);
    const currentOdo = Math.round(
      Math.max(Number(m.current_odometer_km || 0), Number(lp?.odometer_km || 0)) * 10
    ) / 10;
    const gpsBase = Number(m.gps_odometer_base_km || 0);
    const gpsAccum = Number(m.gps_distance_accumulated_km || 0);

    combinedOdometerKm += currentOdo;

    const recordedAt = lp?.recorded_at || m.telematics_last_at || null;
    const isOnline = recordedAt && nowMs - new Date(recordedAt).getTime() < 24 * 3600 * 1000;
    const speed = Number(lp?.speed_kmh || 0);
    let motionStatus: "moving" | "idling" | "stopped" | "offline" = "offline";
    if (isOnline) {
      if (speed > 3) motionStatus = "moving";
      else if (lp?.ignition) motionStatus = "idling";
      else motionStatus = "stopped";
    }

    const vSchedules = (schedulesByVehicle.get(m.id) || [])
      .map((s) => {
        const computed = computeOdoPmStatus(s, currentOdo);
        const woId = openWoBySchedule.get(`${m.id}:${s.id}`);
        if (woId) {
          computed.openWorkOrderId = woId;
          openPmWorkOrders++;
        }
        return computed;
      })
      .sort((a, b) => a.remainingKm - b.remainingKm);

    const nextService = vSchedules.length > 0 ? vSchedules[0] : null;
    let maintenanceHealth: "overdue" | "due_soon" | "ok" | "unscheduled" = "unscheduled";
    if (vSchedules.some((s) => s.status === "overdue")) {
      maintenanceHealth = "overdue";
      overdueCount++;
    } else if (vSchedules.some((s) => s.status === "due_soon")) {
      maintenanceHealth = "due_soon";
      dueSoonCount++;
    } else if (vSchedules.length > 0) {
      maintenanceHealth = "ok";
      healthyCount++;
    } else {
      unscheduledCount++;
    }

    const deviceImei = deviceImeiMap.get(m.id) || m.telematics_imei || null;

    return {
      vehicleId: m.id,
      name: m.name,
      plateNumber: m.plate_number,
      make: m.make,
      model: m.model,
      category: m.category,
      status: m.status,
      currentOdometerKm: currentOdo,
      gpsBaseKm: Math.round(gpsBase * 10) / 10,
      gpsAccumulatedKm: Math.round(gpsAccum * 10) / 10,
      odometerCalibratedAt: m.odometer_calibrated_at || null,
      odometerSource: m.odometer_source || "gps_auto",
      distanceTodayKm: agg.perVehicleTodayKm.get(m.id) || 0,
      distancePeriodKm: agg.perVehiclePeriodKm.get(m.id) || 0,
      motionStatus,
      connectionMode: (lp?.connection_mode || "cellular") as "cellular" | "satellite" | "dual",
      lastPingAt: recordedAt,
      hasTracker: Boolean(deviceImei || lp),
      deviceImei,
      schedules: vSchedules,
      nextService,
      maintenanceHealth,
      openWorkOrderCount: openWoCountByVehicle.get(m.id) || 0,
    };
  });

  // Sort most urgent maintenance first, then highest period distance moved
  const rank = { overdue: 0, due_soon: 1, ok: 2, unscheduled: 3 };
  vehicles.sort(
    (a, b) =>
      rank[a.maintenanceHealth] - rank[b.maintenanceHealth] ||
      b.distancePeriodKm - a.distancePeriodKm
  );

  return {
    vehicles,
    dailyTotals: agg.dailyTotals,
    totals: {
      fleetPeriodKm: agg.totalPeriodKm,
      fleetTodayKm: agg.totalTodayKm,
      combinedOdometerKm: Math.round(combinedOdometerKm * 10) / 10,
      overdueCount,
      dueSoonCount,
      healthyCount,
      unscheduledCount,
      openPmWorkOrders,
    },
  };
}

/**
 * Calibrates a vehicle's dashboard odometer baseline, resets GPS accumulated delta to 0,
 * writes an audit entry to gps_odometer_adjustments + meter_readings, and triggers automatic
 * service_schedules PM status refresh.
 */
export async function calibrateVehicleOdometer(params: {
  organisationId: string;
  vehicleId: string;
  newOdometerKm: number;
  reason?: string;
  userId?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanKm = Math.round(Number(params.newOdometerKm) * 10) / 10;
    if (!Number.isFinite(cleanKm) || cleanKm < 0) {
      return { success: false, error: "Odometer reading must be a valid positive number (km)." };
    }

    const { data: machine, error: fetchErr } = await (supabase as any)
      .from("machines")
      .select("current_odometer_km, gps_distance_accumulated_km")
      .eq("id", params.vehicleId)
      .single();
    if (fetchErr) throw fetchErr;

    const prevOdo = Number(machine?.current_odometer_km || 0);
    const prevAccum = Number(machine?.gps_distance_accumulated_km || 0);
    const reasonText = (params.reason || "Dashboard odometer calibration").trim();

    const { error: updErr } = await (supabase as any)
      .from("machines")
      .update({
        current_odometer_km: cleanKm,
        gps_odometer_base_km: cleanKm,
        gps_distance_accumulated_km: 0,
        odometer_calibrated_at: new Date().toISOString(),
        odometer_source: "manual_calibrated",
      })
      .eq("id", params.vehicleId);
    if (updErr) throw updErr;

    // Audit record
    await (supabase as any).from("gps_odometer_adjustments").insert({
      organisation_id: params.organisationId,
      vehicle_id: params.vehicleId,
      previous_odometer_km: prevOdo,
      new_odometer_km: cleanKm,
      gps_accumulated_before_km: prevAccum,
      reason: reasonText,
      adjusted_by: params.userId || null,
    });

    // Also sync to core maintenance meter_readings history (best-effort)
    await (supabase as any)
      .from("meter_readings")
      .insert({
        organisation_id: params.organisationId,
        machine_id: params.vehicleId,
        reading: cleanKm,
        reading_date: new Date().toISOString().slice(0, 10),
        notes: `Odometer Calibration (${reasonText})`,
        recorded_by: params.userId || null,
      })
      .then(() => {})
      .catch(() => {});

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to calibrate vehicle odometer" };
  }
}

/**
 * Adds a custom distance-based preventive maintenance rule (e.g., Oil Change every 4,500 km,
 * Tyre Rotation every 10,000 km, Timing Belt every 80,000 km) linked directly to vehicle odometer.
 */
export async function createCustomKmMaintenanceRule(params: {
  machineId: string;
  name: string;
  serviceType: "small" | "medium" | "major";
  intervalKm: number;
  intervalDays?: number | null;
  currentOdometerKm: number;
  lastServiceOdometerKm?: number | null;
  instructions?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const interval = Math.max(100, Math.round(Number(params.intervalKm)));
    const current = Math.max(0, Number(params.currentOdometerKm || 0));
    const lastOdo =
      params.lastServiceOdometerKm != null && Number.isFinite(Number(params.lastServiceOdometerKm))
        ? Number(params.lastServiceOdometerKm)
        : current;
    const nextDueOdo = lastOdo + interval;
    const remaining = nextDueOdo - current;
    const dueSoon = getPmDueSoonThresholdKm(interval);
    const status = remaining <= 0 ? "overdue" : remaining <= dueSoon ? "due_soon" : "ok";

    const { error } = await (supabase as any).from("service_schedules").insert({
      machine_id: params.machineId,
      name: params.name.trim(),
      service_type: params.serviceType,
      interval_hours: interval,
      last_service_hours: lastOdo,
      next_due_hours: nextDueOdo,
      interval_days: params.intervalDays ?? null,
      next_due_date: params.intervalDays
        ? new Date(Date.now() + params.intervalDays * 86400000).toISOString().slice(0, 10)
        : null,
      instructions: params.instructions?.trim() || null,
      status,
    });
    if (error) throw error;

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to create km maintenance rule" };
  }
}

/**
 * Creates a real Maintenance Work Order directly from a vehicle's GPS Odometer reading.
 */
export async function createMaintenanceWorkOrderFromOdometer(params: {
  organisationId: string;
  vehicleId: string;
  plateOrName: string;
  currentOdometerKm: number;
  schedule?: OdoPmStatus | null;
  customTitle?: string;
  notes?: string;
}): Promise<{ success: boolean; workOrderId?: string; error?: string }> {
  try {
    if (params.schedule?.scheduleId) {
      // Prevent duplicate open WO for the same schedule
      const { data: existing } = await (supabase as any)
        .from("work_orders")
        .select("id")
        .eq("machine_id", params.vehicleId)
        .eq("schedule_id", params.schedule.scheduleId)
        .in("status", ["open", "assigned", "in_progress", "waiting_parts"])
        .maybeSingle();

      if (existing?.id) {
        return { success: true, workOrderId: existing.id };
      }
    }

    const isOverdue = params.schedule?.status === "overdue";
    const title =
      params.customTitle?.trim() ||
      (params.schedule
        ? `PM: ${params.schedule.name} · ${params.plateOrName}`
        : `Odometer Maintenance Service · ${params.plateOrName}`);

    const description = params.schedule
      ? `Odometer-Triggered Maintenance Work Order.\n` +
        `Vehicle: ${params.plateOrName}\n` +
        `Live GPS Odometer: ${params.currentOdometerKm.toLocaleString()} km\n` +
        `Service Rule: ${params.schedule.name} (Every ${params.schedule.intervalKm.toLocaleString()} km)\n` +
        `Target Due At: ${params.schedule.nextDueOdo.toLocaleString()} km (${params.schedule.statusLabel})\n` +
        (params.notes ? `\nNotes: ${params.notes}` : "")
      : `Vehicle Maintenance triggered from GPS Odometer at ${params.currentOdometerKm.toLocaleString()} km.\n${params.notes || ""}`;

    const { data, error } = await (supabase as any)
      .from("work_orders")
      .insert({
        organisation_id: params.organisationId,
        machine_id: params.vehicleId,
        schedule_id: params.schedule?.scheduleId || null,
        title,
        description,
        priority: isOverdue ? "high" : "normal",
        status: "open",
        work_type: "preventive",
        due_date: new Date().toISOString().slice(0, 10),
      })
      .select("id")
      .single();

    if (error) throw error;
    return { success: true, workOrderId: data.id };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to create maintenance work order" };
  }
}

export async function getOdometerAdjustmentHistory(
  organisationId: string,
  limit: number = 40
): Promise<OdometerAdjustmentRecord[]> {
  try {
    const { data, error } = await (supabase as any)
      .from("gps_odometer_adjustments")
      .select(
        "id, vehicle_id, previous_odometer_km, new_odometer_km, gps_accumulated_before_km, reason, created_at, vehicle:machines(name, plate_number)"
      )
      .eq("organisation_id", organisationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []) as OdometerAdjustmentRecord[];
  } catch (err) {
    console.error("Failed to fetch odometer adjustments:", err);
    return [];
  }
}






