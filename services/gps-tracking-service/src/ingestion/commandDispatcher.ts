import { SupabaseClient } from "@supabase/supabase-js";
import { TraccarClient } from "../traccar/client";

const SAFE_ENGINE_CUT_MAX_KMH = 10;

export class CommandDispatcher {
  private supabase: SupabaseClient;
  private traccarClient: TraccarClient;
  private pollTimer: NodeJS.Timeout | null = null;
  private channel: any = null;
  private processingIds: Set<string> = new Set();

  constructor(supabase: SupabaseClient, traccarClient: TraccarClient) {
    this.supabase = supabase;
    this.traccarClient = traccarClient;
  }

  public start() {
    console.log("[CommandDispatcher] Starting 2-way Traccar command worker...");

    // Realtime subscription for instant command execution
    this.channel = this.supabase
      .channel("bridge-gps-commands")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "gps_commands" },
        (payload: any) => {
          const cmd = payload?.new;
          if (cmd?.status === "queued") {
            void this.executeCommand(cmd);
          }
        }
      )
      .subscribe();

    // 10s polling safety net in case Realtime drops
    this.pollTimer = setInterval(() => {
      void this.pollQueuedCommands();
    }, 10000);

    // Run once at startup
    void this.pollQueuedCommands();
  }

  public stop() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.channel) {
      this.supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }

  /**
   * Called whenever a new live position arrives — automatically executes any
   * speed-guarded engineStop command once the vehicle drops below 10 km/h!
   */
  public async evaluateDeferredSpeedGuard(vehicleId: string, currentSpeedKmh: number) {
    if (currentSpeedKmh > SAFE_ENGINE_CUT_MAX_KMH) return;

    const { data: deferred } = await this.supabase
      .from("gps_commands")
      .select("*")
      .eq("vehicle_id", vehicleId)
      .eq("status", "deferred_speed_guard")
      .order("created_at", { ascending: true });

    for (const cmd of deferred || []) {
      console.log(
        `[CommandDispatcher] Vehicle ${vehicleId} slowed to ${currentSpeedKmh} km/h — executing deferred ${cmd.command_type}!`
      );
      await this.executeCommand(cmd);
    }
  }

  private async pollQueuedCommands() {
    const { data: queued } = await this.supabase
      .from("gps_commands")
      .select("*")
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(20);

    for (const cmd of queued || []) {
      await this.executeCommand(cmd);
    }
  }

  public async executeCommand(cmd: any) {
    if (!cmd?.id || this.processingIds.has(cmd.id)) return;
    this.processingIds.add(cmd.id);

    try {
      // SECURITY: Verify target vehicle belongs strictly to cmd.organisation_id
      const { data: vehicleRow } = await this.supabase
        .from("machines")
        .select("id, organisation_id")
        .eq("id", cmd.vehicle_id)
        .eq("organisation_id", cmd.organisation_id)
        .maybeSingle();

      if (!vehicleRow) {
        throw new Error("Blocked cross-tenant GPS command: vehicle does not belong to command organisation.");
      }

      // Resolve device & traccar_device_id strictly within cmd.organisation_id
      let traccarDeviceId: number | null = null;
      let deviceRecord: any = null;

      if (cmd.device_id) {
        const { data } = await this.supabase
          .from("gps_devices")
          .select("id, organisation_id, imei, name, traccar_device_id")
          .eq("id", cmd.device_id)
          .eq("organisation_id", cmd.organisation_id)
          .maybeSingle();
        deviceRecord = data;
      } else {
        const { data } = await this.supabase
          .from("vehicle_gps_assignments")
          .select("gps_devices:device_id (id, organisation_id, imei, name, traccar_device_id)")
          .eq("vehicle_id", cmd.vehicle_id)
          .eq("organisation_id", cmd.organisation_id)
          .eq("status", "active")
          .maybeSingle();
        const candidate = (data as any)?.gps_devices || null;
        if (candidate && candidate.organisation_id === cmd.organisation_id) {
          deviceRecord = candidate;
        }
      }

      if (!deviceRecord) {
        throw new Error("No verified organisation-owned GPS hardware device assigned to this vehicle.");
      }

      if (deviceRecord.traccar_device_id) {
        traccarDeviceId = Number(deviceRecord.traccar_device_id);
      }

      // Auto-provision in Traccar if still missing
      if (!traccarDeviceId && deviceRecord?.imei) {
        const ensured = await this.traccarClient.ensureDevice(
          deviceRecord.imei,
          deviceRecord.name || deviceRecord.imei
        );
        traccarDeviceId = ensured.id;
        await this.supabase
          .from("gps_devices")
          .update({ traccar_device_id: traccarDeviceId })
          .eq("id", deviceRecord.id);
      }

      if (!traccarDeviceId) {
        throw new Error("No active Traccar-provisioned GPS hardware device assigned to this vehicle.");
      }

      // Final speed check for engineStop unless safety_override is true
      if (cmd.command_type === "engineStop" && !cmd.safety_override) {
        const { data: latest } = await this.supabase
          .from("latest_vehicle_positions")
          .select("speed_kmh")
          .eq("vehicle_id", cmd.vehicle_id)
          .eq("organisation_id", cmd.organisation_id)
          .maybeSingle();

        const liveSpeed = Number(latest?.speed_kmh || 0);
        if (liveSpeed > SAFE_ENGINE_CUT_MAX_KMH) {
          await this.supabase
            .from("gps_commands")
            .update({
              status: "deferred_speed_guard",
              speed_at_request_kmh: liveSpeed,
              response_message: `Waiting for safe stop (current speed ${Math.round(liveSpeed)} km/h > ${SAFE_ENGINE_CUT_MAX_KMH} km/h).`,
              updated_at: new Date().toISOString(),
            })
            .eq("id", cmd.id);
          return;
        }
      }

      const traccarRes = await this.traccarClient.sendCommand(
        traccarDeviceId,
        cmd.command_type,
        cmd.payload || {}
      );

      const nowIso = new Date().toISOString();
      await this.supabase
        .from("gps_commands")
        .update({
          traccar_device_id: traccarDeviceId,
          status: "sent",
          traccar_command_id: traccarRes?.id ? String(traccarRes.id) : null,
          response_message: `Dispatched to tracker (Traccar device #${traccarDeviceId}) via Traccar Bridge.`,
          sent_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", cmd.id);

      console.log(
        `[CommandDispatcher] Sent ${cmd.command_type} to Traccar device #${traccarDeviceId} (cmd ${cmd.id})`
      );
    } catch (err: any) {
      console.error(`[CommandDispatcher] Command ${cmd.id} failed:`, err?.message);
      await this.supabase
        .from("gps_commands")
        .update({
          status: "failed",
          response_message: err?.message || "Failed to send command to Traccar",
          updated_at: new Date().toISOString(),
        })
        .eq("id", cmd.id);
    } finally {
      this.processingIds.delete(cmd.id);
    }
  }
}
