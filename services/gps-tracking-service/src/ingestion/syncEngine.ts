import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config";
import { TraccarClient, TraccarDevice, TraccarPosition } from "../traccar/client";
import {
  normalizeTraccarPosition,
  NormalizedPosition,
  calculateDistanceKm,
  normalizeVoltage,
} from "./normalizer";
import { AlertEvaluator } from "../alerts/alertEvaluator";
import { CommandDispatcher } from "./commandDispatcher";

interface DeviceMapping {
  deviceId: string;
  vehicleId: string;
  organisationId: string;
  imei: string;
  name: string;
  status: string;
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
  private traccarDeviceCache: Map<number, TraccarDevice> = new Map();
  private latestPositionsCache: Map<string, NormalizedPosition> = new Map();
  private offlineCheckTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  private recentPingsCache: Set<string> = new Set();
  private readonly maxCacheEntries: number = 15000;
  private unmappedImeiLogTime: Map<string, number> = new Map();

  // Live bridge metrics for gps_bridge_heartbeats
  private positionsIngestedTotal = 0;
  private positionsLastMinute = 0;
  private lastSyncError: string | null = null;
  private wsStatusProvider: (() => { connected: boolean; lastError: string | null }) | null = null;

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

  public setWsStatusProvider(provider: () => { connected: boolean; lastError: string | null }) {
    this.wsStatusProvider = provider;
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

    this.offlineCheckTimer = setInterval(() => {
      void this.checkOfflineDevices();
    }, 5 * 60 * 1000);

    this.heartbeatTimer = setInterval(() => {
      void this.publishHeartbeat();
    }, 30 * 1000);

    setTimeout(() => {
      void this.checkOfflineDevices();
      void this.publishHeartbeat();
    }, 5000);
  }

  public async handleTraccarEvent(event: any) {
    if (!event) return;
    if (event.type === "commandResult" && event.deviceId && this.commandDispatcher) {
      await this.commandDispatcher.handleTraccarCommandResult(Number(event.deviceId), event);
    }
  }

  /**
   * Loads ALL active assignments (paginated beyond PostgREST's 1,000-row cap)
   * and atomically swaps maps so concurrent WebSocket packets never see an empty map!
   */
  public async refreshDeviceMappings() {
    const allAssignments: any[] = [];
    const pageSize = 1000;
    let from = 0;

    while (true) {
      const { data, error } = await this.supabase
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
            status,
            traccar_device_id,
            connectivity_mode,
            satellite_provider
          )
        `)
        .eq("status", "active")
        .range(from, from + pageSize - 1);

      if (error) {
        this.lastSyncError = `vehicle_gps_assignments load failed: ${error.message}`;
        console.error(`[SyncEngine] ${this.lastSyncError}`);
        return;
      }

      if (!data || data.length === 0) break;
      allAssignments.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }

    // Fetch Traccar devices ONCE (no N+1 GET /devices calls!)
    const traccarByImei = new Map<string, TraccarDevice>();
    const nextTraccarCache = new Map<number, TraccarDevice>();
    if (this.traccarClient && !config.telematics.simulationMode) {
      try {
        const traccarDevices = await this.traccarClient.getDevices();
        for (const td of traccarDevices) {
          nextTraccarCache.set(td.id, td);
          if (td.uniqueId) traccarByImei.set(String(td.uniqueId).trim(), td);
        }
        this.traccarDeviceCache = nextTraccarCache;
      } catch (err: any) {
        this.lastSyncError = `Traccar /devices failed: ${err.message}`;
        console.warn(`[SyncEngine] ${this.lastSyncError}`);
      }
    }

    // Build replacement maps first, then swap atomically
    const nextImeiMap = new Map<string, DeviceMapping>();
    const nextTraccarIdMap = new Map<number, DeviceMapping>();

    for (const row of allAssignments) {
      const dev = row.gps_devices;
      if (!dev || !dev.imei) continue;

      const cleanImei = String(dev.imei).trim();
      let traccarId: number | undefined = dev.traccar_device_id
        ? Number(dev.traccar_device_id)
        : traccarByImei.get(cleanImei)?.id;

      // Auto-provision in Traccar if missing and Traccar API is reachable
      if (!traccarId && this.traccarClient && !config.telematics.simulationMode) {
        try {
          const ensured = await this.traccarClient.ensureDevice(
            cleanImei,
            dev.name || cleanImei,
            { organisationId: row.organisation_id },
            traccarByImei
          );
          traccarId = ensured.id;
          nextTraccarCache.set(ensured.id, ensured);
          console.log(`[SyncEngine] Auto-provisioned device ${cleanImei} -> Traccar ID #${traccarId}`);
        } catch (err: any) {
          console.warn(`[SyncEngine] Could not auto-provision ${cleanImei} in Traccar: ${err.message}`);
        }
      }

      if (traccarId && Number(dev.traccar_device_id) !== traccarId) {
        const { error: updErr } = await this.supabase
          .from("gps_devices")
          .update({ traccar_device_id: traccarId })
          .eq("id", dev.id);
        if (updErr) {
          console.warn(`[SyncEngine] Could not save traccar_device_id for ${cleanImei}: ${updErr.message}`);
        }
      }

      const mapping: DeviceMapping = {
        deviceId: dev.id,
        vehicleId: row.vehicle_id,
        organisationId: row.organisation_id,
        imei: cleanImei,
        name: dev.name || cleanImei,
        status: dev.status || "active",
        traccarDeviceId: traccarId,
        connectivityMode: dev.connectivity_mode || "cellular",
        satelliteProvider: dev.satellite_provider || null,
      };

      if (nextImeiMap.has(mapping.imei)) {
        console.warn(
          `[SyncEngine] Duplicate active IMEI ${mapping.imei} across organisations — keeping first mapping.`
        );
      } else {
        nextImeiMap.set(mapping.imei, mapping);
      }
      if (traccarId && !nextTraccarIdMap.has(traccarId)) {
        nextTraccarIdMap.set(traccarId, mapping);
      }
    }

    // Atomic swap
    this.imeiMap = nextImeiMap;
    this.traccarIdMap = nextTraccarIdMap;

    console.log(
      `[SyncEngine] Active mappings loaded: ${this.imeiMap.size} devices (${this.traccarIdMap.size} linked to Traccar IDs).`
    );

    // Seed latestPositionsCache for any newly assigned vehicle not yet in cache
    const missingVehicleIds = Array.from(this.imeiMap.values())
      .map((m) => m.vehicleId)
      .filter((vid) => !this.latestPositionsCache.has(vid));

    if (missingVehicleIds.length > 0) {
      for (let i = 0; i < missingVehicleIds.length; i += 200) {
        const chunk = missingVehicleIds.slice(i, i + 200);
        const { data: latestRows, error: lpErr } = await this.supabase
          .from("latest_vehicle_positions")
          .select(
            "vehicle_id, device_id, organisation_id, latitude, longitude, speed_kmh, heading, altitude, ignition, external_power_connected, external_voltage_v, internal_battery_v, internal_battery_pct, motion_status, satellite_count, connection_mode, recorded_at, received_at, raw_attributes"
          )
          .in("vehicle_id", chunk);

        if (lpErr) {
          console.warn(`[SyncEngine] Failed seeding latestPositionsCache: ${lpErr.message}`);
          continue;
        }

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
              externalVoltageV: r.external_voltage_v != null ? Number(r.external_voltage_v) : undefined,
              internalBatteryV: r.internal_battery_v != null ? Number(r.internal_battery_v) : undefined,
              internalBatteryPct: r.internal_battery_pct != null ? Number(r.internal_battery_pct) : undefined,
              externalPower: r.external_power_connected !== false,
              motionStatus: (r.motion_status || "stopped") as any,
              satelliteCount: Number(r.satellite_count || 0),
              alarms: [],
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
  }

  /**
   * Processes different vehicles concurrently while preserving strict chronological order
   * within each individual vehicle!
   */
  public async processPositionsBatch(positions: TraccarPosition[], explicitImei?: string) {
    if (!positions || positions.length === 0) return;

    const byDevice = new Map<string, TraccarPosition[]>();
    for (const pos of positions) {
      const key = explicitImei ? explicitImei.trim() : `dev:${pos.deviceId}`;
      const list = byDevice.get(key) || [];
      list.push(pos);
      byDevice.set(key, list);
    }

    await Promise.all(
      Array.from(byDevice.entries()).map(async ([, list]) => {
        const sorted = [...list].sort(
          (a, b) => new Date(a.deviceTime || a.fixTime).getTime() - new Date(b.deviceTime || b.fixTime).getTime()
        );
        for (const pos of sorted) {
          try {
            await this.processPosition(pos, explicitImei);
          } catch (err: any) {
            console.error(`[SyncEngine] Error processing position: ${err?.message}`);
          }
        }
      })
    );
  }

  public async processPosition(pos: TraccarPosition, explicitImei?: string) {
    let mapping: DeviceMapping | undefined;

    if (explicitImei) {
      mapping = this.imeiMap.get(explicitImei.trim());
    } else if (pos.deviceId) {
      mapping = this.traccarIdMap.get(pos.deviceId);
    }

    if (!mapping && pos.deviceId) {
      const key = `traccarId:${pos.deviceId}`;
      const lastLogged = this.unmappedImeiLogTime.get(key) || 0;
      if (Date.now() - lastLogged > 60 * 1000) {
        this.unmappedImeiLogTime.set(key, Date.now());
        await this.refreshDeviceMappings();
        mapping = this.traccarIdMap.get(pos.deviceId);
      }
    }

    // Capture unmapped IMEIs into `gps_unmapped_pings` so field technicians immediately see
    // newly powered-up Teltonika trackers in the UI Unmapped IMEI Inbox!
    if (!mapping) {
      await this.recordUnmappedPing(pos, explicitImei);
      return;
    }

    // Honor suspended devices (never silently re-activate a suspended tracker!)
    if (mapping.status === "suspended" || mapping.status === "decommissioned") {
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
      for (let i = 0; i < 3000; i++) {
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

    // Compute leg distance & time delta for BOTH live and black-box packets
    let legDistanceKm = 0;
    let deltaSeconds = 0;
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
      const dt = Math.abs(
        Math.round((new Date(normalized.recordedAt).getTime() - new Date(prevPos.recordedAt).getTime()) / 1000)
      );
      if (dt > 0 && dt <= 1800) deltaSeconds = dt;
    } else if (pos.attributes?.distance && Number(pos.attributes.distance) >= 10) {
      // Fallback to Traccar's own computed step distance (meters -> km) for black-box replays
      const stepKm = Number(pos.attributes.distance) / 1000;
      if (stepKm < 150) legDistanceKm = Math.round(stepKm * 1000) / 1000;
    }

    // Atomic single-RPC ingestion:
    // - Deduplicates breadcrumb in vehicle_positions
    // - Preserves engine_immobilized unless hardware DOUT1 changes
    // - Credits odometer & EAT daily rollups (EVEN for black-box replays!)
    // - Segments Ignition ON->OFF trips in gps_trips
    const { data: rpcRes, error: rpcErr } = await this.supabase.rpc("ingest_gps_telemetry_point", {
      p_organisation_id: normalized.organisationId,
      p_vehicle_id: normalized.vehicleId,
      p_device_id: normalized.deviceId,
      p_latitude: normalized.latitude,
      p_longitude: normalized.longitude,
      p_speed_kmh: normalized.speedKmh,
      p_heading: normalized.heading,
      p_altitude: normalized.altitude,
      p_ignition: normalized.ignition,
      p_motion_status: normalized.motionStatus,
      p_external_power_connected: normalized.externalPower,
      p_external_voltage_v: normalized.externalVoltageV ?? null,
      p_internal_battery_v: normalized.internalBatteryV ?? null,
      p_internal_battery_pct: normalized.internalBatteryPct ?? null,
      p_satellite_count: normalized.satelliteCount,
      p_gsm_signal: normalized.gsmSignal ?? null,
      p_hdop: normalized.hdop ?? null,
      p_accuracy_m: normalized.accuracyM ?? null,
      p_hardware_odometer_km: normalized.odometerKm ?? null,
      p_leg_distance_km: legDistanceKm,
      p_delta_seconds: deltaSeconds,
      p_fuel_level_litres: normalized.fuelLevelLitres ?? null,
      p_temperature_c: normalized.temperatureC ?? null,
      p_driver_rfid: normalized.driverRfid ?? null,
      p_address: normalized.address ?? null,
      p_connection_mode: normalized.connectionMode,
      p_satellite_provider: normalized.satelliteProvider ?? null,
      p_recorded_at: normalized.recordedAt,
      p_raw_attributes: normalized.rawAttributes,
      p_hw_relay_state: normalized.hwRelayState ?? null,
      p_is_overspeed: normalized.speedKmh > config.telematics.overspeedThresholdKmh,
    });

    if (rpcErr) {
      this.lastSyncError = `ingest_gps_telemetry_point failed: ${rpcErr.message}`;
      console.error(`[SyncEngine] ${this.lastSyncError}`);
      return;
    }

    this.positionsIngestedTotal++;
    this.positionsLastMinute++;

    // If out-of-order black-box replay, stop here (breadcrumb & odometer already credited,
    // without clobbering latest_vehicle_positions or device last_communication_at!)
    if (normalized.isOutOfOrder || rpcRes?.is_out_of_order) {
      return;
    }

    this.latestPositionsCache.set(mapping.vehicleId, normalized);

    // Sync lightweight snapshot to `machines` & `gps_devices` (preserving engine_immobilized & suspended status!)
    const { error: machErr } = await this.supabase
      .from("machines")
      .update({
        telematics_latitude: normalized.latitude,
        telematics_longitude: normalized.longitude,
        telematics_speed: normalized.speedKmh,
        telematics_ignition: normalized.ignition,
        telematics_battery_volt: normalized.externalVoltageV ?? normalized.batteryVoltage ?? null,
        telematics_last_at: normalized.recordedAt,
        telematics_raw: {
          heading: normalized.heading,
          motion_status: normalized.motionStatus,
          satellites: normalized.satelliteCount,
          gsm_signal: normalized.gsmSignal ?? null,
          hdop: normalized.hdop ?? null,
          external_power: normalized.externalPower,
          external_voltage_v: normalized.externalVoltageV ?? null,
          internal_battery_v: normalized.internalBatteryV ?? null,
          internal_battery_pct: normalized.internalBatteryPct ?? null,
          engine_immobilized: Boolean(rpcRes?.engine_immobilized),
          relay_output: rpcRes?.relay_output_state || "normal",
          connection_mode: normalized.connectionMode,
          satellite_provider: normalized.satelliteProvider || null,
          fuel_level_litres: normalized.fuelLevelLitres ?? null,
          temperature_c: normalized.temperatureC ?? null,
        },
      })
      .eq("id", normalized.vehicleId);

    if (machErr) {
      console.error(`[SyncEngine] machines update error: ${machErr.message}`);
    }

    const { error: devErr } = await this.supabase
      .from("gps_devices")
      .update({
        last_communication_at: normalized.recordedAt,
        status: "active",
        last_raw_attributes: normalized.rawAttributes,
      })
      .eq("id", normalized.deviceId)
      .neq("status", "suspended")
      .neq("status", "decommissioned");

    if (devErr) {
      console.error(`[SyncEngine] gps_devices update error: ${devErr.message}`);
    }

    if (normalized.isHistoricalReplay) {
      return;
    }

    if (this.commandDispatcher) {
      this.commandDispatcher
        .evaluateDeferredSpeedGuard(normalized.vehicleId, normalized.speedKmh)
        .catch((err) => console.error("[SyncEngine] Deferred command check error:", err.message));
    }

    this.alertEvaluator.evaluate(normalized).catch((err) => {
      console.error("[SyncEngine] Alert evaluation error:", err.message);
    });
  }

  private async recordUnmappedPing(pos: TraccarPosition, explicitImei?: string) {
    const td = pos.deviceId ? this.traccarDeviceCache.get(pos.deviceId) : undefined;
    const imei = (explicitImei || td?.uniqueId || (pos.deviceId ? `TRACCAR-${pos.deviceId}` : "")).trim();
    if (!imei) return;

    const attrs = pos.attributes || {};
    const extV = normalizeVoltage(Number(attrs.power ?? attrs.io66));
    const intV = normalizeVoltage(Number(attrs.battery ?? attrs.io67));

    // Check if the IMEI is already registered in gps_devices (just unassigned) so we tag its org!
    const { data: regDev } = await this.supabase
      .from("gps_devices")
      .select("id, organisation_id")
      .eq("imei", imei)
      .limit(1)
      .maybeSingle();

    const { data: existingPing } = await this.supabase
      .from("gps_unmapped_pings")
      .select("id, hit_count")
      .eq("imei", imei)
      .maybeSingle();

    const payload = {
      imei,
      organisation_id: regDev?.organisation_id || null,
      protocol: pos.protocol || "teltonika",
      latitude: pos.latitude,
      longitude: pos.longitude,
      speed_kmh: Math.round(Number(pos.speed || 0) * 1.852 * 10) / 10,
      heading: Number(pos.course || 0),
      ignition: Boolean(attrs.ignition ?? (Number(attrs.io239) > 0)),
      external_voltage_v: extV ?? null,
      internal_battery_v: intV ?? null,
      satellite_count: Number(attrs.sat ?? 0),
      gsm_signal: attrs.rssi != null ? Math.round(Number(attrs.rssi)) : attrs.io21 != null ? Math.round(Number(attrs.io21)) : null,
      raw_attributes: attrs,
      last_seen_at: pos.deviceTime || pos.fixTime || new Date().toISOString(),
      hit_count: (existingPing?.hit_count || 0) + 1,
      resolved_device_id: regDev?.id || null,
    };

    const { error } = await this.supabase
      .from("gps_unmapped_pings")
      .upsert(payload, { onConflict: "imei" });

    if (error) {
      console.warn(`[SyncEngine] Failed logging unmapped IMEI ${imei}: ${error.message}`);
    } else if (!existingPing) {
      console.log(`[SyncEngine] Captured new unmapped hardware IMEI ${imei} (${pos.protocol}) in Inbox.`);
    }
  }

  public async checkOfflineDevices(defaultCellularMinutes: number = 120) {
    try {
      const cutoff = new Date(Date.now() - defaultCellularMinutes * 60 * 1000).toISOString();

      // Strictly skip 'suspended', 'decommissioned', 'unassigned', and already 'offline' devices!
      const { data: offlineDevices, error } = await this.supabase
        .from("gps_devices")
        .select(`
          id,
          imei,
          name,
          organisation_id,
          connectivity_mode,
          last_communication_at,
          vehicle_gps_assignments!inner(
            vehicle_id,
            status,
            vehicle:machines(id, name, plate_number)
          )
        `)
        .eq("vehicle_gps_assignments.status", "active")
        .eq("status", "active")
        .or(`last_communication_at.lt.${cutoff},last_communication_at.is.null`);

      if (error) {
        console.error("[SyncEngine] Offline watchdog query error:", error.message);
        return;
      }
      if (!offlineDevices || offlineDevices.length === 0) return;

      const nowIso = new Date().toISOString();
      const nowMs = Date.now();

      for (const dev of offlineDevices as any[]) {
        // Respect longer satellite reporting interval (12h default vs 2h cellular)
        const rules = await this.alertEvaluator.loadRules(dev.organisation_id);
        const maxSilentMinutes =
          dev.connectivity_mode === "satellite"
            ? rules.offline_satellite_minutes
            : rules.offline_cellular_minutes;

        if (dev.last_communication_at) {
          const silentMins = (nowMs - new Date(dev.last_communication_at).getTime()) / 60000;
          if (silentMins < maxSilentMinutes) continue;
        }

        const { error: uErr } = await this.supabase
          .from("gps_devices")
          .update({ status: "offline" })
          .eq("id", dev.id)
          .eq("status", "active");
        if (uErr) continue;

        const assign = Array.isArray(dev.vehicle_gps_assignments)
          ? dev.vehicle_gps_assignments[0]
          : dev.vehicle_gps_assignments;
        if (!assign?.vehicle_id) continue;

        await this.supabase
          .from("latest_vehicle_positions")
          .update({ motion_status: "offline" })
          .eq("vehicle_id", assign.vehicle_id);

        await this.supabase.from("gps_events").insert({
          organisation_id: dev.organisation_id,
          vehicle_id: assign.vehicle_id,
          device_id: dev.id,
          event_type: "device_offline",
          title: `Tracker Offline (${dev.name})`,
          description: `IMEI ${dev.imei} silent for over ${maxSilentMinutes} min.`,
          event_time: nowIso,
        });

        await this.supabase.from("gps_alerts").insert({
          organisation_id: dev.organisation_id,
          vehicle_id: assign.vehicle_id,
          device_id: dev.id,
          alert_type: "device_offline",
          severity: "warning",
          title: `Tracker Offline > ${Math.round(maxSilentMinutes / 60)}h (${dev.name})`,
          message: `Device IMEI ${dev.imei} has not transmitted GPS telemetry for over ${maxSilentMinutes} minutes.`,
          event_time: nowIso,
        });
      }
    } catch (err: any) {
      console.error("[SyncEngine] Offline watchdog error:", err.message);
    }
  }

  public async publishHeartbeat() {
    try {
      const wsState = this.wsStatusProvider ? this.wsStatusProvider() : { connected: false, lastError: null };
      let traccarConnected = wsState.connected;
      if (!traccarConnected && this.traccarClient && !config.telematics.simulationMode) {
        try {
          await this.traccarClient.getServerInfo();
          traccarConnected = true;
        } catch {
          traccarConnected = false;
        }
      }

      const lastMinCount = this.positionsLastMinute;
      this.positionsLastMinute = 0;

      await this.supabase.from("gps_bridge_heartbeats").upsert(
        {
          service_id: config.serviceId,
          traccar_url: config.traccar.apiUrl,
          traccar_connected: traccarConnected,
          ws_connected: wsState.connected,
          devices_synced: this.imeiMap.size,
          positions_ingested_total: this.positionsIngestedTotal,
          positions_last_minute: lastMinCount,
          last_error: wsState.lastError || this.lastSyncError,
          metadata: {
            node_version: process.version,
            simulation_mode: config.telematics.simulationMode,
            traccar_linked_devices: this.traccarIdMap.size,
          },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "service_id" }
      );
    } catch (err: any) {
      console.warn(`[SyncEngine] Heartbeat publish warning: ${err?.message}`);
    }
  }

  public async stop() {
    if (this.offlineCheckTimer) clearInterval(this.offlineCheckTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.commandDispatcher) this.commandDispatcher.stop();
    await this.publishHeartbeat();
  }
}
