import { SupabaseClient } from "@supabase/supabase-js";
import { NormalizedPosition, calculateDistanceKm } from "../ingestion/normalizer";
import { config } from "../config";

export interface GeofenceZone {
  id: string;
  name: string;
  geofence_type: "circle" | "polygon";
  center_latitude?: number;
  center_longitude?: number;
  radius_meters?: number;
  polygon_coordinates?: [number, number][];
  entry_alert: boolean;
  exit_alert: boolean;
  speed_limit_kmh?: number | null;
}

const GEOFENCE_CACHE_TTL_MS = 60 * 1000; // Refresh geofences every 60s
const ALERT_COOLDOWN_MS = 5 * 60 * 1000; // 5 min cooldown per vehicle + alertType

export class AlertEvaluator {
  private supabase: SupabaseClient;
  private geofencesCache: Map<string, { zones: GeofenceZone[]; fetchedAt: number }> = new Map();
  private vehicleGeofenceState: Map<string, Set<string>> = new Map();
  private alertCooldowns: Map<string, number> = new Map(); // "vehicleId:alertType" -> lastTimestampMs
  private lastFuelLevel: Map<string, number> = new Map(); // vehicleId -> last fuel litres
  private lastConnectionMode: Map<string, string> = new Map(); // vehicleId -> cellular | satellite

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private canTrigger(vehicleId: string, alertType: string): boolean {
    const key = `${vehicleId}:${alertType}`;
    const last = this.alertCooldowns.get(key) || 0;
    const now = Date.now();
    if (now - last < ALERT_COOLDOWN_MS) {
      return false;
    }
    this.alertCooldowns.set(key, now);
    return true;
  }

  public async loadGeofences(organisationId: string, force = false): Promise<GeofenceZone[]> {
    const cached = this.geofencesCache.get(organisationId);
    if (!force && cached && Date.now() - cached.fetchedAt < GEOFENCE_CACHE_TTL_MS) {
      return cached.zones;
    }

    const { data } = await this.supabase
      .from("geofences")
      .select("*")
      .eq("organisation_id", organisationId)
      .eq("active", true);

    const zones = (data || []) as GeofenceZone[];
    this.geofencesCache.set(organisationId, { zones, fetchedAt: Date.now() });
    return zones;
  }

  /**
   * Evaluates road overspeed, zone speed limit, power cut, low battery,
   * harsh driving, SOS panic, fuel theft drop, satellite failover & geofence enter/exit.
   */
  public async evaluate(pos: NormalizedPosition): Promise<void> {
    const alertsToInsert: any[] = [];
    const eventsToInsert: any[] = [];
    const alarm = String(pos.rawAttributes?.alarm || "").toLowerCase();

    // 1. Road Overspeed Evaluation (with 5-min cooldown)
    const speedLimit = config.telematics.overspeedThresholdKmh;
    if (pos.speedKmh > speedLimit && this.canTrigger(pos.vehicleId, "overspeed")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "overspeed",
        severity: pos.speedKmh > speedLimit + 20 ? "critical" : "warning",
        title: `Overspeed Detected: ${pos.speedKmh.toFixed(0)} km/h`,
        message: `Vehicle exceeded road speed threshold of ${speedLimit} km/h (actual: ${pos.speedKmh.toFixed(0)} km/h via ${pos.connectionMode}).`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });

      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "overspeed",
        title: "Overspeed Event",
        description: `Vehicle traveled at ${pos.speedKmh.toFixed(0)} km/h`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 2. External Power Loss & Tampering
    const isPowerCut =
      !pos.externalPower ||
      alarm === "powercut" ||
      alarm === "tamper" ||
      pos.rawAttributes?.power === 0;

    if (isPowerCut && this.canTrigger(pos.vehicleId, "power_cut")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "power_cut",
        severity: "critical",
        title: "Tracker Power Disconnected / Tamper Alert",
        message: "External 12V/24V power supply removed or cut. Tracker running on internal backup battery.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });

      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "power_cut",
        title: "External Power Disconnected",
        description: "Main 12V/24V supply dropped to zero or tamper alarm received.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
    }

    // 3. SOS Panic Button
    if (alarm === "sos" && this.canTrigger(pos.vehicleId, "sos_panic")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "sos_panic",
        severity: "critical",
        title: "EMERGENCY SOS PANIC TRIGGERED",
        message: "Driver triggered cabin SOS emergency panic button. Immediate dispatcher contact required.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "sos_panic",
        title: "SOS Panic Triggered",
        description: "Driver pressed emergency SOS button",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 4. Harsh Braking / Harsh Acceleration
    if ((alarm === "hardbraking" || alarm === "braking") && this.canTrigger(pos.vehicleId, "harsh_braking")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "harsh_braking",
        severity: "warning",
        title: "Harsh Braking Detected",
        message: `Sudden deceleration detected at ${pos.speedKmh.toFixed(0)} km/h.`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "harsh_braking",
        title: "Harsh Braking",
        description: `Sudden braking event at ${pos.speedKmh.toFixed(0)} km/h`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    } else if (
      (alarm === "hardacceleration" || alarm === "acceleration") &&
      this.canTrigger(pos.vehicleId, "harsh_acceleration")
    ) {
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "harsh_acceleration",
        title: "Harsh Acceleration",
        description: `Aggressive acceleration at ${pos.speedKmh.toFixed(0)} km/h`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 5. Internal Backup Battery Critical Alert
    const backupVolts = pos.batteryVoltage;
    const backupLevel = pos.rawAttributes?.batteryLevel;
    const isLowBackup =
      (backupVolts != null && backupVolts > 0 && backupVolts < 3.65) ||
      (backupLevel != null && backupLevel > 0 && backupLevel <= 15);

    if (isLowBackup && this.canTrigger(pos.vehicleId, "low_battery")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "low_battery",
        severity: "warning",
        title: "Tracker Backup Battery Critical",
        message: `Device internal reserve battery low (${backupVolts ? `${backupVolts.toFixed(2)}V` : `${backupLevel}%`}). Reconnect external vehicle power.`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
    }

    // 6. Sudden Fuel-Drop Theft Detection (LLS sensor drop >= 25L while stationary)
    if (pos.fuelLevelLitres != null) {
      const prevFuel = this.lastFuelLevel.get(pos.vehicleId);
      if (
        prevFuel != null &&
        pos.speedKmh <= 3 &&
        prevFuel - pos.fuelLevelLitres >= 25 &&
        this.canTrigger(pos.vehicleId, "fuel_theft_drop")
      ) {
        const drop = Math.round((prevFuel - pos.fuelLevelLitres) * 10) / 10;
        alertsToInsert.push({
          organisation_id: pos.organisationId,
          vehicle_id: pos.vehicleId,
          device_id: pos.deviceId,
          alert_type: "fuel_theft_drop",
          severity: "critical",
          title: `Possible Fuel Theft: -${drop} L Drop`,
          message: `Tank sensor dropped ${drop} L while stationary (${prevFuel} L -> ${pos.fuelLevelLitres} L).`,
          latitude: pos.latitude,
          longitude: pos.longitude,
          event_time: pos.recordedAt,
        });
        eventsToInsert.push({
          organisation_id: pos.organisationId,
          vehicle_id: pos.vehicleId,
          device_id: pos.deviceId,
          event_type: "fuel_theft_drop",
          title: "Fuel Theft / Sudden Drop",
          description: `Dropped ${drop} L while stopped`,
          latitude: pos.latitude,
          longitude: pos.longitude,
          event_time: pos.recordedAt,
        });
      }
      this.lastFuelLevel.set(pos.vehicleId, pos.fuelLevelLitres);
    }

    // 7. Satellite Failover Transition Event
    const prevLink = this.lastConnectionMode.get(pos.vehicleId);
    if (pos.connectionMode === "satellite" && prevLink && prevLink !== "satellite") {
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "satellite_failover",
        title: `Satellite Failover Active (${pos.satelliteProvider || "Satellite"})`,
        description: "Cellular GSM signal lost — live tracking switched automatically to satellite link.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }
    this.lastConnectionMode.set(pos.vehicleId, pos.connectionMode);

    // 8. Geofence Evaluation (Entry, Exit, AND Per-Zone Speed Limits + gps_events!)
    const zones = await this.loadGeofences(pos.organisationId);
    if (zones.length > 0) {
      let currentInside = this.vehicleGeofenceState.get(pos.vehicleId);
      if (!currentInside) {
        currentInside = new Set<string>();
        this.vehicleGeofenceState.set(pos.vehicleId, currentInside);
      }

      for (const zone of zones) {
        const isInside = this.checkInside(pos.latitude, pos.longitude, zone);
        const wasInside = currentInside.has(zone.id);

        if (isInside && !wasInside) {
          currentInside.add(zone.id);
          eventsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            event_type: "geofence_enter",
            geofence_id: zone.id,
            title: `Entered Geofence: ${zone.name}`,
            description: `Vehicle entered designated perimeter '${zone.name}'.`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            speed_kmh: pos.speedKmh,
            event_time: pos.recordedAt,
          });
          if (zone.entry_alert) {
            alertsToInsert.push({
              organisation_id: pos.organisationId,
              vehicle_id: pos.vehicleId,
              device_id: pos.deviceId,
              alert_type: "geofence_enter",
              severity: "info",
              title: `Entered Geofence: ${zone.name}`,
              message: `Vehicle entered designated perimeter '${zone.name}'.`,
              latitude: pos.latitude,
              longitude: pos.longitude,
              event_time: pos.recordedAt,
            });
          }
        } else if (!isInside && wasInside) {
          currentInside.delete(zone.id);
          eventsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            event_type: "geofence_exit",
            geofence_id: zone.id,
            title: `Exited Geofence: ${zone.name}`,
            description: `Vehicle departed from perimeter '${zone.name}'.`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            speed_kmh: pos.speedKmh,
            event_time: pos.recordedAt,
          });
          if (zone.exit_alert) {
            alertsToInsert.push({
              organisation_id: pos.organisationId,
              vehicle_id: pos.vehicleId,
              device_id: pos.deviceId,
              alert_type: "geofence_exit",
              severity: "warning",
              title: `Exited Geofence: ${zone.name}`,
              message: `Vehicle departed from perimeter '${zone.name}'.`,
              latitude: pos.latitude,
              longitude: pos.longitude,
              event_time: pos.recordedAt,
            });
          }
        }

        // Enforce per-zone speed limit while inside geofence
        if (
          isInside &&
          zone.speed_limit_kmh != null &&
          Number(zone.speed_limit_kmh) > 0 &&
          pos.speedKmh > Number(zone.speed_limit_kmh) &&
          this.canTrigger(pos.vehicleId, `geofence_speed:${zone.id}`)
        ) {
          alertsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            alert_type: "geofence_overspeed",
            severity: "warning",
            title: `Zone Speed Breach: ${zone.name} (${Math.round(pos.speedKmh)} km/h)`,
            message: `Vehicle drove ${Math.round(pos.speedKmh)} km/h inside '${zone.name}' (limit ${zone.speed_limit_kmh} km/h).`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            event_time: pos.recordedAt,
          });
          eventsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            event_type: "geofence_overspeed",
            geofence_id: zone.id,
            title: `Geofence Speed Breach (${zone.name})`,
            description: `${Math.round(pos.speedKmh)} km/h > ${zone.speed_limit_kmh} km/h`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            speed_kmh: pos.speedKmh,
            event_time: pos.recordedAt,
          });
        }
      }
    }

    if (alertsToInsert.length > 0) {
      await this.supabase.from("gps_alerts").insert(alertsToInsert);

      // Dispatch real outbound notification for critical alerts (SMS / in-app notification bell)
      const criticalAlerts = alertsToInsert.filter((a) => a.severity === "critical");
      for (const crit of criticalAlerts) {
        await this.dispatchCriticalAlertNotification(crit);
      }
    }
    if (eventsToInsert.length > 0) {
      await this.supabase.from("gps_events").insert(eventsToInsert);
    }
  }

  private async dispatchCriticalAlertNotification(alert: any): Promise<void> {
    if (process.env.CRITICAL_ALERT_DISPATCH === "false") return;
    try {
      // Insert in-app notification for all managers/owners in the org
      const { data: managers } = await this.supabase
        .from("profiles")
        .select("id, phone")
        .eq("organisation_id", alert.organisation_id)
        .limit(10);

      if (managers && managers.length > 0) {
        const notifRows = managers.map((m: any) => ({
          organisation_id: alert.organisation_id,
          user_id: m.id,
          title: alert.title,
          message: alert.message,
          type: "gps_critical",
          read: false,
        }));
        await this.supabase.from("notifications").insert(notifRows);
      }

      // Trigger Supabase critical SMS Edge Function (best-effort)
      if (config.supabase.url && config.supabase.serviceRoleKey) {
        await fetch(`${config.supabase.url}/functions/v1/notify-critical-notification-sms`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.supabase.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            organisation_id: alert.organisation_id,
            title: alert.title,
            message: alert.message,
            severity: "critical",
          }),
        }).catch(() => {});
      }
    } catch (err: any) {
      console.warn("[AlertEvaluator] Critical alert notification dispatch warning:", err?.message);
    }
  }

  private checkInside(lat: number, lon: number, zone: GeofenceZone): boolean {
    if (zone.geofence_type === "circle" && zone.center_latitude != null && zone.center_longitude != null) {
      const distKm = calculateDistanceKm(lat, lon, zone.center_latitude, zone.center_longitude);
      const radiusKm = (zone.radius_meters || 500) / 1000;
      return distKm <= radiusKm;
    }
    if (zone.geofence_type === "polygon" && zone.polygon_coordinates && zone.polygon_coordinates.length >= 3) {
      const poly = zone.polygon_coordinates;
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
    return false;
  }
}
