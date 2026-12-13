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
  curfew_start_hour?: number | null;
  curfew_end_hour?: number | null;
}

export interface OrgAlertRules {
  overspeed_heavy_kmh: number;
  overspeed_light_kmh: number;
  idle_threshold_minutes: number;
  offline_cellular_minutes: number;
  offline_satellite_minutes: number;
  fuel_drop_litres: number;
  low_external_12v: number;
  low_external_24v: number;
  low_internal_v: number;
  curfew_enabled: boolean;
  curfew_start_hour: number;
  curfew_end_hour: number;
  sms_enabled: boolean;
  sms_recipients: string[];
  email_recipients: string[];
}

const DEFAULT_RULES: OrgAlertRules = {
  overspeed_heavy_kmh: config.telematics.overspeedThresholdKmh || 80,
  overspeed_light_kmh: 100,
  idle_threshold_minutes: 15,
  offline_cellular_minutes: 120,
  offline_satellite_minutes: 720,
  fuel_drop_litres: 25,
  low_external_12v: config.telematics.lowBatteryThresholdVolts || 11.5,
  low_external_24v: 23.0,
  low_internal_v: 3.65,
  curfew_enabled: false,
  curfew_start_hour: 22,
  curfew_end_hour: 5,
  sms_enabled: true,
  sms_recipients: [],
  email_recipients: [],
};

const CACHE_TTL_MS = 60 * 1000;
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;

export class AlertEvaluator {
  private supabase: SupabaseClient;
  private geofencesCache: Map<string, { zones: GeofenceZone[]; fetchedAt: number }> = new Map();
  private rulesCache: Map<string, { rules: OrgAlertRules; fetchedAt: number }> = new Map();
  private vehicleGeofenceState: Map<string, Set<string>> = new Map();
  private geofenceStateLoaded: Set<string> = new Set();
  private alertCooldowns: Map<string, number> = new Map();
  private lastFuelLevel: Map<string, number> = new Map();
  private lastConnectionMode: Map<string, string> = new Map();
  private lastIgnitionState: Map<string, boolean> = new Map();
  private idleStartedAt: Map<string, number> = new Map();
  private lastCooldownPruneAt = Date.now();

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private canTrigger(vehicleId: string, alertType: string): boolean {
    const now = Date.now();
    // Periodically prune stale cooldowns so the map never leaks memory
    if (now - this.lastCooldownPruneAt > 15 * 60 * 1000) {
      this.lastCooldownPruneAt = now;
      for (const [k, ts] of this.alertCooldowns.entries()) {
        if (now - ts > ALERT_COOLDOWN_MS * 3) this.alertCooldowns.delete(k);
      }
    }

    const key = `${vehicleId}:${alertType}`;
    const last = this.alertCooldowns.get(key) || 0;
    if (now - last < ALERT_COOLDOWN_MS) return false;
    this.alertCooldowns.set(key, now);
    return true;
  }

  public async loadRules(organisationId: string): Promise<OrgAlertRules> {
    const cached = this.rulesCache.get(organisationId);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.rules;
    }

    const { data, error } = await this.supabase
      .from("gps_alert_rules")
      .select("*")
      .eq("organisation_id", organisationId)
      .maybeSingle();

    if (error) {
      console.warn(`[AlertEvaluator] Could not fetch gps_alert_rules: ${error.message}`);
    }

    const rules: OrgAlertRules = data
      ? {
          overspeed_heavy_kmh: Number(data.overspeed_heavy_kmh ?? DEFAULT_RULES.overspeed_heavy_kmh),
          overspeed_light_kmh: Number(data.overspeed_light_kmh ?? DEFAULT_RULES.overspeed_light_kmh),
          idle_threshold_minutes: Number(data.idle_threshold_minutes ?? DEFAULT_RULES.idle_threshold_minutes),
          offline_cellular_minutes: Number(data.offline_cellular_minutes ?? DEFAULT_RULES.offline_cellular_minutes),
          offline_satellite_minutes: Number(data.offline_satellite_minutes ?? DEFAULT_RULES.offline_satellite_minutes),
          fuel_drop_litres: Number(data.fuel_drop_litres ?? DEFAULT_RULES.fuel_drop_litres),
          low_external_12v: Number(data.low_external_12v ?? DEFAULT_RULES.low_external_12v),
          low_external_24v: Number(data.low_external_24v ?? DEFAULT_RULES.low_external_24v),
          low_internal_v: Number(data.low_internal_v ?? DEFAULT_RULES.low_internal_v),
          curfew_enabled: Boolean(data.curfew_enabled),
          curfew_start_hour: Number(data.curfew_start_hour ?? 22),
          curfew_end_hour: Number(data.curfew_end_hour ?? 5),
          sms_enabled: data.sms_enabled !== false,
          sms_recipients: Array.isArray(data.sms_recipients) ? data.sms_recipients : [],
          email_recipients: Array.isArray(data.email_recipients) ? data.email_recipients : [],
        }
      : DEFAULT_RULES;

    this.rulesCache.set(organisationId, { rules, fetchedAt: Date.now() });
    return rules;
  }

  public async loadGeofences(organisationId: string, force = false): Promise<GeofenceZone[]> {
    const cached = this.geofencesCache.get(organisationId);
    if (!force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.zones;
    }

    const { data, error } = await this.supabase
      .from("geofences")
      .select("*")
      .eq("organisation_id", organisationId)
      .eq("active", true);

    if (error) {
      console.error(`[AlertEvaluator] Failed to load geofences: ${error.message}`);
      return cached?.zones || [];
    }

    const zones = (data || []) as GeofenceZone[];
    this.geofencesCache.set(organisationId, { zones, fetchedAt: Date.now() });
    return zones;
  }

  /**
   * Hydrates persisted geofence membership from `gps_vehicle_state` on first sight
   * so restarting the VPS never emits false geofence_enter alerts for parked vehicles.
   */
  private async ensureVehicleGeofenceState(
    vehicleId: string,
    organisationId: string,
    zones: GeofenceZone[],
    lat: number,
    lon: number
  ): Promise<Set<string>> {
    if (this.geofenceStateLoaded.has(vehicleId)) {
      return this.vehicleGeofenceState.get(vehicleId) || new Set<string>();
    }

    const { data, error } = await this.supabase
      .from("gps_vehicle_state")
      .select("inside_geofence_ids, last_fuel_litres, last_ignition")
      .eq("vehicle_id", vehicleId)
      .maybeSingle();

    let stateSet: Set<string>;
    if (!error && data && Array.isArray(data.inside_geofence_ids)) {
      stateSet = new Set<string>(data.inside_geofence_ids);
      if (data.last_fuel_litres != null && !this.lastFuelLevel.has(vehicleId)) {
        this.lastFuelLevel.set(vehicleId, Number(data.last_fuel_litres));
      }
      if (data.last_ignition != null && !this.lastIgnitionState.has(vehicleId)) {
        this.lastIgnitionState.set(vehicleId, Boolean(data.last_ignition));
      }
    } else {
      // First time ever seen for this vehicle — seed silently without firing false entry alerts
      stateSet = new Set<string>();
      for (const z of zones) {
        if (this.checkInside(lat, lon, z)) stateSet.add(z.id);
      }
      await this.supabase.from("gps_vehicle_state").upsert(
        {
          vehicle_id: vehicleId,
          organisation_id: organisationId,
          inside_geofence_ids: Array.from(stateSet),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "vehicle_id" }
      );
    }

    this.vehicleGeofenceState.set(vehicleId, stateSet);
    this.geofenceStateLoaded.add(vehicleId);
    return stateSet;
  }

  public async evaluate(pos: NormalizedPosition): Promise<void> {
    const rules = await this.loadRules(pos.organisationId);
    const alertsToInsert: any[] = [];
    const eventsToInsert: any[] = [];
    const alarms = new Set<string>(pos.alarms || []);

    // 0. Ignition ON / OFF Transition Events
    const prevIgn = this.lastIgnitionState.get(pos.vehicleId);
    if (prevIgn !== undefined && prevIgn !== pos.ignition) {
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: pos.ignition ? "ignition_on" : "ignition_off",
        title: pos.ignition ? "Ignition Turned ON" : "Ignition Turned OFF",
        description: pos.ignition
          ? "Vehicle engine ignition switched ON."
          : "Vehicle engine ignition switched OFF.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }
    this.lastIgnitionState.set(pos.vehicleId, pos.ignition);

    // 1. Road Overspeed Evaluation (per-org LATRA threshold)
    const speedLimit = rules.overspeed_heavy_kmh;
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
        description: `Vehicle traveled at ${pos.speedKmh.toFixed(0)} km/h (limit ${speedLimit} km/h)`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 2. External Power Cut & Tampering / Removing
    const isTamper = alarms.has("tamper") || alarms.has("tampering") || alarms.has("removing");
    const isPowerCut =
      !pos.externalPower ||
      alarms.has("powercut") ||
      isTamper ||
      (pos.externalVoltageV != null && pos.externalVoltageV < 5);

    if (isPowerCut && this.canTrigger(pos.vehicleId, "power_cut")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: isTamper ? "tamper" : "power_cut",
        severity: "critical",
        title: isTamper ? "Tracker Tamper / Unplug Alert" : "Tracker Power Disconnected",
        message: `External 12V/24V vehicle power removed or cut${pos.internalBatteryV ? ` (running on ${pos.internalBatteryV.toFixed(2)}V backup cell)` : ""}.`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });

      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: isTamper ? "tamper" : "power_cut",
        title: isTamper ? "Tracker Tampering / Unplug" : "External Power Disconnected",
        description: "Main 12V/24V supply dropped or tamper/unplug alarm triggered.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
    }

    // 3. SOS Panic, Jamming, Tow, Crash/Accident
    if (alarms.has("sos") && this.canTrigger(pos.vehicleId, "sos_panic")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "sos_panic",
        severity: "critical",
        title: "EMERGENCY SOS PANIC TRIGGERED",
        message: "Driver triggered cabin SOS emergency panic button. Immediate dispatcher response required.",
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

    if (alarms.has("jamming") && this.canTrigger(pos.vehicleId, "jamming")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "jamming",
        severity: "critical",
        title: "GSM / GPS Signal Jamming Detected",
        message: "Teltonika anti-jamming detector flagged active RF interference near vehicle.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "jamming",
        title: "RF Jamming Detected",
        description: "Hardware anti-jamming I/O triggered",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    if (alarms.has("accident") && this.canTrigger(pos.vehicleId, "accident")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "accident",
        severity: "critical",
        title: "Impact / Crash Detected",
        message: "Accelerometer detected severe impact or possible vehicle collision.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "accident",
        title: "Crash / Impact Event",
        description: "Accelerometer crash detection triggered",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    if (alarms.has("tow") && this.canTrigger(pos.vehicleId, "tow")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "tow",
        severity: "critical",
        title: "Unauthorized Towing / Movement Detected",
        message: "Vehicle moved while engine ignition is OFF.",
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "tow",
        title: "Towing Detected",
        description: "Movement detected with ignition OFF",
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 4. Harsh Braking / Acceleration / Cornering
    if ((alarms.has("hardbraking") || alarms.has("braking")) && this.canTrigger(pos.vehicleId, "harsh_braking")) {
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
        description: `Sudden braking at ${pos.speedKmh.toFixed(0)} km/h`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }
    if ((alarms.has("hardacceleration") || alarms.has("acceleration")) && this.canTrigger(pos.vehicleId, "harsh_acceleration")) {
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
    if ((alarms.has("hardcornering") || alarms.has("cornering")) && this.canTrigger(pos.vehicleId, "harsh_cornering")) {
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "harsh_cornering",
        title: "Harsh Cornering",
        description: `Aggressive lateral turn at ${pos.speedKmh.toFixed(0)} km/h`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        event_time: pos.recordedAt,
      });
    }

    // 5. Dual Battery Monitoring (Separate 12V/24V External Supply vs 3.7V Internal Backup Cell!)
    const extV = pos.externalVoltageV;
    const isLowExternal =
      alarms.has("lowpower") ||
      (extV != null && extV >= 5 && ((extV < 18 && extV < rules.low_external_12v) || (extV >= 18 && extV < rules.low_external_24v)));

    if (isLowExternal && this.canTrigger(pos.vehicleId, "low_vehicle_battery")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "low_battery",
        severity: "warning",
        title: `Low Vehicle Battery Voltage (${extV != null ? `${extV.toFixed(1)}V` : "Low Power"})`,
        message: `Main vehicle battery supply dropped below healthy threshold (${extV != null ? `${extV.toFixed(2)}V` : "lowPower alarm"}). Check alternator & battery.`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
      eventsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        event_type: "low_battery",
        title: "Low Vehicle Battery",
        description: `External supply ${extV != null ? `${extV.toFixed(2)}V` : "low"}`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
    }

    const intV = pos.internalBatteryV;
    const intPct = pos.internalBatteryPct;
    const isLowInternal =
      alarms.has("lowbattery") ||
      (intV != null && intV > 0 && intV < rules.low_internal_v) ||
      (intPct != null && intPct > 0 && intPct <= 15);

    if (isLowInternal && this.canTrigger(pos.vehicleId, "low_internal_battery")) {
      alertsToInsert.push({
        organisation_id: pos.organisationId,
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        alert_type: "low_battery",
        severity: "warning",
        title: "Tracker Internal Backup Cell Low",
        message: `Tracker reserve battery low (${intV ? `${intV.toFixed(2)}V` : `${intPct}%`}). Inspect external power wiring.`,
        latitude: pos.latitude,
        longitude: pos.longitude,
        event_time: pos.recordedAt,
      });
    }

    // 6. Excessive Idling Alert (ignition ON, speed < 3 km/h for > idle_threshold_minutes)
    const nowMs = new Date(pos.recordedAt).getTime();
    if (pos.ignition && pos.speedKmh < 3) {
      const started = this.idleStartedAt.get(pos.vehicleId);
      if (!started) {
        this.idleStartedAt.set(pos.vehicleId, nowMs);
      } else {
        const idleMins = (nowMs - started) / 60000;
        if (idleMins >= rules.idle_threshold_minutes && this.canTrigger(pos.vehicleId, "excessive_idling")) {
          alertsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            alert_type: "excessive_idling",
            severity: "warning",
            title: `Excessive Idling (${Math.round(idleMins)} min)`,
            message: `Vehicle engine has been idling stationary for ${Math.round(idleMins)} minutes (threshold ${rules.idle_threshold_minutes} min).`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            event_time: pos.recordedAt,
          });
          eventsToInsert.push({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            device_id: pos.deviceId,
            event_type: "excessive_idling",
            title: "Excessive Idling",
            description: `Idled for ${Math.round(idleMins)} minutes`,
            latitude: pos.latitude,
            longitude: pos.longitude,
            event_time: pos.recordedAt,
          });
        }
      }
    } else {
      this.idleStartedAt.delete(pos.vehicleId);
    }

    // 7. Night-Driving Curfew Check (EAT = UTC+3)
    if (rules.curfew_enabled && pos.speedKmh >= 5) {
      const eatHour = (new Date(pos.recordedAt).getUTCHours() + 3) % 24;
      const inCurfew =
        rules.curfew_start_hour > rules.curfew_end_hour
          ? eatHour >= rules.curfew_start_hour || eatHour < rules.curfew_end_hour
          : eatHour >= rules.curfew_start_hour && eatHour < rules.curfew_end_hour;

      if (inCurfew && this.canTrigger(pos.vehicleId, "curfew_violation")) {
        alertsToInsert.push({
          organisation_id: pos.organisationId,
          vehicle_id: pos.vehicleId,
          device_id: pos.deviceId,
          alert_type: "curfew_violation",
          severity: "warning",
          title: `Night Curfew Movement (${String(eatHour).padStart(2, "0")}:00 EAT)`,
          message: `Vehicle moving at ${Math.round(pos.speedKmh)} km/h during restricted curfew hours (${rules.curfew_start_hour}:00–${rules.curfew_end_hour}:00 EAT).`,
          latitude: pos.latitude,
          longitude: pos.longitude,
          event_time: pos.recordedAt,
        });
        eventsToInsert.push({
          organisation_id: pos.organisationId,
          vehicle_id: pos.vehicleId,
          device_id: pos.deviceId,
          event_type: "curfew_violation",
          title: "Curfew Violation",
          description: `Moving during restricted curfew hours`,
          latitude: pos.latitude,
          longitude: pos.longitude,
          speed_kmh: pos.speedKmh,
          event_time: pos.recordedAt,
        });
      }
    }

    // 8. Sudden Fuel-Drop Theft Detection (configurable per-org threshold)
    if (pos.fuelLevelLitres != null) {
      const prevFuel = this.lastFuelLevel.get(pos.vehicleId);
      if (
        prevFuel != null &&
        pos.speedKmh <= 3 &&
        prevFuel - pos.fuelLevelLitres >= rules.fuel_drop_litres &&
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

    // 9. Satellite Failover Transition Event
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

    // 10. Persistent Geofence Evaluation (Entry, Exit, Dwell Log & Zone Speed Limit)
    const zones = await this.loadGeofences(pos.organisationId);
    if (zones.length > 0) {
      const currentInside = await this.ensureVehicleGeofenceState(
        pos.vehicleId,
        pos.organisationId,
        zones,
        pos.latitude,
        pos.longitude
      );
      let stateChanged = false;

      for (const zone of zones) {
        const isInside = this.checkInside(pos.latitude, pos.longitude, zone);
        const wasInside = currentInside.has(zone.id);

        if (isInside && !wasInside) {
          currentInside.add(zone.id);
          stateChanged = true;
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

          // Log geofence visit entry for Port / Border / Depot Dwell-Time analytics
          const { error: visitErr } = await this.supabase.from("gps_geofence_visits").insert({
            organisation_id: pos.organisationId,
            vehicle_id: pos.vehicleId,
            geofence_id: zone.id,
            geofence_name: zone.name,
            entered_at: pos.recordedAt,
            entry_lat: pos.latitude,
            entry_lng: pos.longitude,
          });
          if (visitErr) console.warn(`[AlertEvaluator] Geofence visit insert warning: ${visitErr.message}`);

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
          stateChanged = true;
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

          // Close open geofence visit and compute exact dwell_minutes
          const { data: openVisit } = await this.supabase
            .from("gps_geofence_visits")
            .select("id, entered_at")
            .eq("vehicle_id", pos.vehicleId)
            .eq("geofence_id", zone.id)
            .is("exited_at", null)
            .order("entered_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          if (openVisit?.id) {
            const dwellMins = Math.max(
              0,
              Math.round(((new Date(pos.recordedAt).getTime() - new Date(openVisit.entered_at).getTime()) / 60000) * 10) / 10
            );
            await this.supabase
              .from("gps_geofence_visits")
              .update({
                exited_at: pos.recordedAt,
                dwell_minutes: dwellMins,
                exit_lat: pos.latitude,
                exit_lng: pos.longitude,
              })
              .eq("id", openVisit.id);
          }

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

      if (stateChanged) {
        const { error: stateErr } = await this.supabase.from("gps_vehicle_state").upsert(
          {
            vehicle_id: pos.vehicleId,
            organisation_id: pos.organisationId,
            inside_geofence_ids: Array.from(currentInside),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "vehicle_id" }
        );
        if (stateErr) console.error(`[AlertEvaluator] Failed persisting geofence state: ${stateErr.message}`);
      }
    }

    if (alertsToInsert.length > 0) {
      const { error: alertErr } = await this.supabase.from("gps_alerts").insert(alertsToInsert);
      if (alertErr) {
        console.error(`[AlertEvaluator] Failed inserting gps_alerts: ${alertErr.message}`);
      } else {
        const criticalAlerts = alertsToInsert.filter((a) => a.severity === "critical");
        for (const crit of criticalAlerts) {
          await this.dispatchCriticalAlertNotification(crit, rules);
        }
      }
    }

    if (eventsToInsert.length > 0) {
      const { error: evErr } = await this.supabase.from("gps_events").insert(eventsToInsert);
      if (evErr) {
        console.error(`[AlertEvaluator] Failed inserting gps_events: ${evErr.message}`);
      }
    }
  }

  private async dispatchCriticalAlertNotification(alert: any, rules: OrgAlertRules): Promise<void> {
    if (process.env.CRITICAL_ALERT_DISPATCH === "false") return;
    try {
      // 1. Insert real in-app notification into `public.maintenance_notifications` (NOT non-existent `notifications`)
      const { data: notifRow, error: notifErr } = await this.supabase
        .from("maintenance_notifications")
        .insert({
          organisation_id: alert.organisation_id,
          machine_id: alert.vehicle_id,
          title: alert.title,
          description: alert.message,
          severity: "critical",
          status: "open",
        })
        .select("id")
        .maybeSingle();

      if (notifErr) {
        console.warn(`[AlertEvaluator] maintenance_notifications insert warning: ${notifErr.message}`);
      }

      // 2. Dispatch real outbound SMS via upgraded `notify-critical-notification-sms`
      if (rules.sms_enabled && config.supabase.url && config.supabase.serviceRoleKey) {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${config.supabase.serviceRoleKey}`,
          "Content-Type": "application/json",
        };
        if (config.supabase.ingestSecret) {
          headers["x-ingest-secret"] = config.supabase.ingestSecret;
        }
        const res = await fetch(`${config.supabase.url}/functions/v1/notify-critical-notification-sms`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            notificationId: notifRow?.id || undefined,
            organisation_id: alert.organisation_id,
            vehicle_id: alert.vehicle_id,
            alert_type: alert.alert_type,
            title: alert.title,
            message: alert.message,
            severity: "critical",
            recipients: rules.sms_recipients,
          }),
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          console.warn(`[AlertEvaluator] Critical SMS HTTP ${res.status}: ${txt}`);
        }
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
