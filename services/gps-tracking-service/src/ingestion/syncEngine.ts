import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config";
import { TraccarClient, TraccarPosition } from "../traccar/client";
import { normalizeTraccarPosition, NormalizedPosition, calculateDistanceKm } from "./normalizer";
import { AlertEvaluator } from "../alerts/alertEvaluator";
import { CommandDispatcher } from "./commandDispatcher";

interface DeviceMapping {
  deviceId: string;
  vehicleId: string;
  organisationId: string;
  imei: string;
  name: string;
  traccarDeviceId?: number;
  connectivityMode?: "cellular" | "satellite" | "dual";
  satelliteProvider?: string | null;
}

export class GpsSyncEngine {
  private supabase: SupabaseClient;
  private traccarClient: TraccarClient | null = null;
  private commandDispatcher: CommandDispatcher | null = null;
  private alertEvaluator: AlertEvaluator;
  private imeiMap: Map<string, DeviceMapping> = new Map();
  private traccarIdMap: Map<number, DeviceMapping> = new Map();
  private latestPositionsCache: Map<string, NormalizedPosition> = new Map();
  private positionBatch: any[] = [];
  private retryQueue: any[] = [];
  private readonly maxRetryBufferSize: number = 5000;
  private isFlushing: boolean = false;
  private flushTimer: NodeJS.Timeout | null = null;
  private offlineCheckTimer: NodeJS.Timeout | null = null;

  private recentPingsCache: Set<string> = new Set();
  private readonly maxCacheEntries: number = 10000;
  private unmappedImeiLogTime: Map<string, number> = new Map();

  constructor(traccarClient?: TraccarClient) {
    this.supabase = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: { persistSession: false },
    });
    this.alertEvaluator = new AlertEvaluator(this.supabase);
    if (traccarClient) {
      this.traccarClient = traccarClient;
      this.commandDispatcher = new CommandDispatcher(this.supabase, traccarClient);
    }
  }

  public getSupabaseClient(): SupabaseClient {
    return this.supabase;
  }

  public async initialize() {
    console.log("[SyncEngine] Initializing and syncing GPS devices with Traccar...");
    await this.refreshDeviceMappings();

    if (this.commandDispatcher) {
      this.commandDispatcher.start();
    }

    this.flushTimer = setInterval(() => {
      void this.flushPositionsBatch();
    }, config.telematics.batchFlushIntervalMs);

    this.offlineCheckTimer = setInterval(() => {
      void this.checkOfflineDevices();
    }, 15 * 60 * 1000);

    setTimeout(() => {
      void this.checkOfflineDevices();
    }, 10000);
  }

  /**
   * Loads active assignments AND automatically syncs missing traccar_device_id values
   * so newly registered trackers never have live packets dropped!
   */
  public async refreshDeviceMappings() {
    const { data: assignments, error } = await this.supabase
      .from("vehicle_gps_assignments")
      .select(`
        id,
        device_id,
        vehicle_id,
        organisation_id,
        status,
        gps_devices:device_id (
          id,
          imei,
          name,
          traccar_device_id,
          connectivity_mode,
          satellite_provider
        )
      `)
      .eq("status", "active");

    if (error) {
      console.error("[SyncEngine] Failed to load vehicle_gps_assignments:", error.message);
      return;
    }

    // Fetch Traccar devices once so we can map/provision any device whose traccar_device_id is null
    const traccarByImei = new Map<string, number>();
    if (this.traccarClient && !config.telematics.simulationMode) {
      try {
        const traccarDevices = await this.traccarClient.getDevices();
        traccarDevices.forEach((td) => {
          if (td.uniqueId) traccarByImei.set(String(td.uniqueId).trim(), td.id);
        });
      } catch (err: any) {
        console.warn(`[SyncEngine] Unable to fetch Traccar device registry: ${err.message}`);
      }
    }

    this.imeiMap.clear();
    this.traccarIdMap.clear();

    for (const row of (assignments || []) as any[]) {
      const dev = row.gps_devices;
      if (!dev || !dev.imei) continue;

      const cleanImei = String(dev.imei).trim();
      let traccarId: number | undefined = dev.traccar_device_id
        ? Number(dev.traccar_device_id)
        : traccarByImei.get(cleanImei);

      // Auto-provision in Traccar if missing and Traccar API is reachable
      if (!traccarId && this.traccarClient && !config.telematics.simulationMode) {
        try {
          const ensured = await this.traccarClient.ensureDevice(cleanImei, dev.name || cleanImei);
          traccarId = ensured.id;
          traccarByImei.set(cleanImei, ensured.id);
          console.log(`[SyncEngine] Auto-provisioned device ${cleanImei} -> Traccar ID #${traccarId}`);
        } catch (err: any) {
          console.warn(`[SyncEngine] Could not auto-provision ${cleanImei} in Traccar: ${err.message}`);
        }
      }

      // Persist newly discovered traccar_device_id back to Supabase
      if (traccarId && Number(dev.traccar_device_id) !== traccarId) {
        await this.supabase
          .from("gps_devices")
          .update({ traccar_device_id: traccarId })
          .eq("id", dev.id);
      }

      const mapping: DeviceMapping = {
        deviceId: dev.id,
        vehicleId: row.vehicle_id,
        organisationId: row.organisation_id,
        imei: cleanImei,
        name: dev.name || cleanImei,
        traccarDeviceId: traccarId,
        connectivityMode: dev.connectivity_mode || "cellular",
        satelliteProvider: dev.satellite_provider || null,
      };

      this.imeiMap.set(mapping.imei, mapping);
      if (traccarId) {
        this.traccarIdMap.set(traccarId, mapping);
      }
    }

    console.log(
      `[SyncEngine] Active mappings loaded: ${this.imeiMap.size} devices (${this.traccarIdMap.size} linked to Traccar IDs).`
    );

    // Seed latestPositionsCache from Supabase on startup so out-of-order black-box replays
    // arriving right after a container restart cannot overwrite newer live coordinates.
    if (this.latestPositionsCache.size === 0 && this.imeiMap.size > 0) {
      const vehicleIds = Array.from(this.imeiMap.values()).map((m) => m.vehicleId);
      const { data: latestRows } = await this.supabase
        .from("latest_vehicle_positions")
        .select("vehicle_id, device_id, organisation_id, latitude, longitude, speed_kmh, heading, altitude, ignition, external_power_connected, motion_status, satellite_count, connection_mode, recorded_at, received_at, raw_attributes")
        .in("vehicle_id", vehicleIds);

      for (const r of latestRows || []) {
        if (r.vehicle_id && r.recorded_at && r.latitude != null && r.longitude != null) {
          this.latestPositionsCache.set(r.vehicle_id, {
            deviceId: r.device_id,
            vehicleId: r.vehicle_id,
            organisationId: r.organisation_id,
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            speedKmh: Number(r.speed_kmh || 0),
            heading: Number(r.heading || 0),
            altitude: Number(r.altitude || 0),
            ignition: Boolean(r.ignition),
            externalPower: r.external_power_connected !== false,
            motionStatus: (r.motion_status || "stopped") as any,
            satelliteCount: Number(r.satellite_count || 0),
            connectionMode: (r.connection_mode || "cellular") as any,
            recordedAt: r.recorded_at,
            receivedAt: r.received_at || r.recorded_at,
            isHistoricalReplay: false,
            isOutOfOrder: false,
            rawAttributes: (r.raw_attributes || {}) as Record<string, any>,
          });
        }
      }
    }
  }

  public async processPositionsBatch(positions: TraccarPosition[], explicitImei?: string) {
    if (!positions || positions.length === 0) return;

    const sorted = [...positions].sort((a, b) => {
      const tA = new Date(a.deviceTime || a.fixTime).getTime();
      const tB = new Date(b.deviceTime || b.fixTime).getTime();
      return tA - tB;
    });

    for (const pos of sorted) {
      await this.processPosition(pos, explicitImei);
    }
  }

  public async processPosition(pos: TraccarPosition, explicitImei?: string) {
    let mapping: DeviceMapping | undefined;

    if (explicitImei) {
      mapping = this.imeiMap.get(explicitImei.trim());
    } else if (pos.deviceId) {
      mapping = this.traccarIdMap.get(pos.deviceId);
    }

    // Dynamic fallback: if unknown Traccar deviceId arrives, refresh mappings once before dropping
    if (!mapping && pos.deviceId) {
      const key = `traccarId:${pos.deviceId}`;
      const lastLogged = this.unmappedImeiLogTime.get(key) || 0;
      if (Date.now() - lastLogged > 60 * 1000) {
        this.unmappedImeiLogTime.set(key, Date.now());
        await this.refreshDeviceMappings();
        mapping = this.traccarIdMap.get(pos.deviceId);
      }
    }

    if (!mapping) {
      const imeiKey = explicitImei || `traccarId:${pos.deviceId}`;
      const lastLogged = this.unmappedImeiLogTime.get(imeiKey) || 0;
      if (Date.now() - lastLogged > 10 * 60 * 1000) {
        console.warn(`[SyncEngine] Unmapped device packet (${imeiKey}). Assign tracker to a vehicle in /gps/devices.`);
        this.unmappedImeiLogTime.set(imeiKey, Date.now());
      }
      return;
    }

    const recordedTimestamp = pos.deviceTime || pos.fixTime;
    const dedupeKey = `${mapping.vehicleId}:${recordedTimestamp}`;
    if (this.recentPingsCache.has(dedupeKey)) {
      return;
    }
    this.recentPingsCache.add(dedupeKey);
    if (this.recentPingsCache.size > this.maxCacheEntries) {
      const iter = this.recentPingsCache.values();
      for (let i = 0; i < 2000; i++) {
        const next = iter.next();
        if (!next.done) this.recentPingsCache.delete(next.value);
      }
    }

    const prevPos = this.latestPositionsCache.get(mapping.vehicleId);
    const normalized = normalizeTraccarPosition(
      pos,
      mapping.vehicleId,
      mapping.deviceId,
      mapping.organisationId,
      prevPos ? { latitude: prevPos.latitude, longitude: prevPos.longitude, recordedAt: prevPos.recordedAt } : undefined,
      {
        connectivityMode: mapping.connectivityMode,
        satelliteProvider: mapping.satelliteProvider,
      }
    );

    if (!normalized) return;

    // Always append to historical breadcrumbs (`vehicle_positions`) so dead-zone black-box
    // trips have 100% continuous route history, mileage, and stops.
    this.positionBatch.push({
      organisation_id: normalized.organisationId,
      vehicle_id: normalized.vehicleId,
      device_id: normalized.deviceId,
      latitude: normalized.latitude,
      longitude: normalized.longitude,
      speed_kmh: normalized.speedKmh,
      heading: normalized.heading,
      altitude: normalized.altitude,
      ignition: normalized.ignition,
      odometer_km: normalized.odometerKm,
      battery_voltage: normalized.batteryVoltage,
      satellite_count: normalized.satelliteCount,
      accuracy_m: normalized.accuracyM,
      connection_mode: normalized.connectionMode,
      satellite_provider: normalized.satelliteProvider || null,
      fuel_level_litres: normalized.fuelLevelLitres ?? null,
      temperature_c: normalized.temperatureC ?? null,
      driver_rfid: normalized.driverRfid || null,
      recorded_at: normalized.recordedAt,
      received_at: normalized.receivedAt,
      raw_attributes: normalized.rawAttributes,
    });

    if (this.positionBatch.length >= config.telematics.maxBatchSize) {
      void this.flushPositionsBatch();
    }

    // Out-of-order offline black-box guard:
    // NEVER overwrite `latest_vehicle_positions` or `machines` with an older timestamp!
    if (normalized.isOutOfOrder) {
      return;
    }

    // Compute exact Haversine leg distance moved since previous known position (filters <10m parked drift)
    let legDistanceKm = 0;
    if (prevPos && prevPos.latitude != null && prevPos.longitude != null) {
      const dist = calculateDistanceKm(
        prevPos.latitude,
        prevPos.longitude,
        normalized.latitude,
        normalized.longitude
      );
      if (dist >= 0.01 && dist < 150) {
        legDistanceKm = Math.round(dist * 1000) / 1000;
      }
    }

    this.latestPositionsCache.set(mapping.vehicleId, normalized);
    await this.updateLatestPosition(normalized);

    this.updateVehicleMetrics(normalized, legDistanceKm).catch((err) => {
      console.error("[SyncEngine] Error updating machine record:", err.message);
    });

    // Skip real-time SMS/push alarm spam and deferred immobilizer triggers for stale buffered
    // black-box packets (> 15 min old) replaying after a vehicle exits a cellular dead zone.
    if (normalized.isHistoricalReplay) {
      return;
    }

    // Evaluate speed-guarded deferred engineStop commands if vehicle slowed down
    if (this.commandDispatcher) {
      this.commandDispatcher
        .evaluateDeferredSpeedGuard(normalized.vehicleId, normalized.speedKmh)
        .catch((err) => console.error("[SyncEngine] Deferred command check error:", err.message));
    }

    this.alertEvaluator.evaluate(normalized).catch((err) => {
      console.error("[SyncEngine] Alert evaluation error:", err.message);
    });
  }

  private async updateLatestPosition(pos: NormalizedPosition) {
    try {
      await this.supabase.from("latest_vehicle_positions").upsert({
        vehicle_id: pos.vehicleId,
        device_id: pos.deviceId,
        organisation_id: pos.organisationId,
        latitude: pos.latitude,
        longitude: pos.longitude,
        speed_kmh: pos.speedKmh,
        heading: pos.heading,
        altitude: pos.altitude,
        ignition: pos.ignition,
        battery_voltage: pos.batteryVoltage,
        external_power_connected: pos.externalPower,
        motion_status: pos.motionStatus,
        satellite_count: pos.satelliteCount,
        accuracy_m: pos.accuracyM,
        odometer_km: pos.odometerKm,
        connection_mode: pos.connectionMode,
        satellite_provider: pos.satelliteProvider || null,
        fuel_level_litres: pos.fuelLevelLitres ?? null,
        temperature_c: pos.temperatureC ?? null,
        driver_rfid: pos.driverRfid || null,
        address: pos.address,
        recorded_at: pos.recordedAt,
        received_at: pos.receivedAt,
        raw_attributes: pos.rawAttributes,
      });
    } catch (err: any) {
      console.error("[SyncEngine] Error upserting latest_vehicle_positions:", err.message);
    }
  }

  private async updateVehicleMetrics(pos: NormalizedPosition, legDistanceKm: number = 0) {
    const updatePayload: Record<string, any> = {
      telematics_latitude: pos.latitude,
      telematics_longitude: pos.longitude,
      telematics_speed: pos.speedKmh,
      telematics_ignition: pos.ignition,
      telematics_battery_volt: pos.batteryVoltage,
      telematics_last_at: pos.recordedAt,
      telematics_raw: {
        heading: pos.heading,
        motion_status: pos.motionStatus,
        satellites: pos.satelliteCount,
        external_power: pos.externalPower,
        connection_mode: pos.connectionMode,
        satellite_provider: pos.satelliteProvider || null,
        fuel_level_litres: pos.fuelLevelLitres ?? null,
        temperature_c: pos.temperatureC ?? null,
      },
    };

    await this.supabase.from("machines").update(updatePayload).eq("id", pos.vehicleId);

    // Atomically accumulate GPS leg distance onto calibrated dashboard odometer
    // (also updates service_schedules PM status via trg_sync_pm_status_on_odometer)
    if (legDistanceKm >= 0.01 || (pos.odometerKm != null && pos.odometerKm > 0)) {
      await this.supabase.rpc("increment_vehicle_gps_odometer", {
        p_vehicle_id: pos.vehicleId,
        p_delta_km: legDistanceKm,
        p_hardware_odometer_km: pos.odometerKm ?? null,
      });
    }

    await this.supabase
      .from("gps_devices")
      .update({ last_communication_at: pos.recordedAt, status: "active" })
      .eq("id", pos.deviceId);
  }

  private async flushPositionsBatch() {
    if (this.isFlushing) return;
    if (this.positionBatch.length === 0 && this.retryQueue.length === 0) return;

    this.isFlushing = true;

    const batch: any[] = [];
    while (this.retryQueue.length > 0 && batch.length < config.telematics.maxBatchSize) {
      batch.push(this.retryQueue.shift());
    }
    while (this.positionBatch.length > 0 && batch.length < config.telematics.maxBatchSize) {
      batch.push(this.positionBatch.shift());
    }

    if (batch.length === 0) {
      this.isFlushing = false;
      return;
    }

    try {
      const { error } = await this.supabase.from("vehicle_positions").insert(batch);
      if (error) throw error;
    } catch (err: any) {
      console.error(
        `[SyncEngine] Supabase write failed (${err.message}). Buffering ${batch.length} positions in retry queue.`
      );
      this.retryQueue.unshift(...batch);
      if (this.retryQueue.length > this.maxRetryBufferSize) {
        this.retryQueue.splice(0, this.retryQueue.length - this.maxRetryBufferSize);
      }
    } finally {
      this.isFlushing = false;
    }
  }

  public async checkOfflineDevices(thresholdHours: number = 24) {
    try {
      const cutoff = new Date(Date.now() - thresholdHours * 60 * 60 * 1000).toISOString();

      const { data: offlineDevices, error } = await this.supabase
        .from("gps_devices")
        .select(`
          id,
          imei,
          name,
          organisation_id,
          last_communication_at,
          vehicle_gps_assignments!inner(
            vehicle_id,
            status,
            vehicle:machines(id, name, plate_number)
          )
        `)
        .eq("vehicle_gps_assignments.status", "active")
        .or(`last_communication_at.lt.${cutoff},last_communication_at.is.null`)
        .neq("status", "offline");

      if (error || !offlineDevices || offlineDevices.length === 0) return;

      const nowIso = new Date().toISOString();
      for (const dev of offlineDevices as any[]) {
        await this.supabase.from("gps_devices").update({ status: "offline" }).eq("id", dev.id);
        const assign = Array.isArray(dev.vehicle_gps_assignments)
          ? dev.vehicle_gps_assignments[0]
          : dev.vehicle_gps_assignments;
        if (!assign?.vehicle_id) continue;

        await this.supabase
          .from("latest_vehicle_positions")
          .update({ motion_status: "offline" })
          .eq("vehicle_id", assign.vehicle_id);

        await this.supabase.from("gps_alerts").insert({
          organisation_id: dev.organisation_id,
          vehicle_id: assign.vehicle_id,
          device_id: dev.id,
          alert_type: "device_offline",
          severity: "warning",
          title: `Tracker Offline > ${thresholdHours}h (${dev.name})`,
          message: `Device IMEI ${dev.imei} has not transmitted GPS telemetry for over ${thresholdHours} hours.`,
          event_time: nowIso,
        });
      }
    } catch (err: any) {
      console.error("[SyncEngine] Offline watchdog error:", err.message);
    }
  }

  public stop() {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.offlineCheckTimer) clearInterval(this.offlineCheckTimer);
    if (this.commandDispatcher) this.commandDispatcher.stop();
    void this.flushPositionsBatch();
  }
}
