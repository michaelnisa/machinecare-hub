import { SupabaseClient } from "@supabase/supabase-js";
import { TraccarClient } from "../traccar/client";
import { config } from "../config";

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
    console.log("[CommandDispatcher] Starting 2-way Traccar & SMS command worker...");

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

    this.pollTimer = setInterval(() => {
      void this.pollQueuedCommands();
    }, 10000);

    void this.pollQueuedCommands();
  }

  public stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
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

    const { data: deferred, error } = await this.supabase
      .from("gps_commands")
      .select("*")
      .eq("vehicle_id", vehicleId)
      .eq("status", "deferred_speed_guard")
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[CommandDispatcher] Error polling deferred commands:", error.message);
      return;
    }

    for (const cmd of deferred || []) {
      console.log(
        `[CommandDispatcher] Vehicle ${vehicleId} slowed to ${currentSpeedKmh} km/h — executing deferred ${cmd.command_type}!`
      );
      await this.executeCommand(cmd, true);
    }
  }

  /**
   * Handles Traccar `commandResult` WebSocket events so `gps_commands` transitions
   * cleanly from `sent`/`queued_offline` -> `acknowledged` with full device response!
   */
  public async handleTraccarCommandResult(traccarDeviceId: number, event: any) {
    try {
      const resultText =
        event?.attributes?.result ||
        event?.attributes?.message ||
        (typeof event?.attributes === "object" ? JSON.stringify(event.attributes) : "Hardware ACK received");

      const { data: pendingCmd, error } = await this.supabase
        .from("gps_commands")
        .select("id, organisation_id, vehicle_id, device_id, command_type")
        .eq("traccar_device_id", traccarDeviceId)
        .in("status", ["sent", "queued_offline"])
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !pendingCmd) return;

      const nowIso = new Date().toISOString();
      const { error: updErr } = await this.supabase
        .from("gps_commands")
        .update({
          status: "acknowledged",
          acknowledged_at: nowIso,
          response_message: String(resultText).slice(0, 500),
          response_payload: event?.attributes || {},
          updated_at: nowIso,
        })
        .eq("id", pendingCmd.id);

      if (updErr) {
        console.error("[CommandDispatcher] Failed updating command ACK:", updErr.message);
        return;
      }

      await this.supabase.from("gps_events").insert({
        organisation_id: pendingCmd.organisation_id,
        vehicle_id: pendingCmd.vehicle_id,
        device_id: pendingCmd.device_id,
        event_type: "command_acknowledged",
        title: `Hardware ACK: ${pendingCmd.command_type}`,
        description: String(resultText).slice(0, 300),
        event_time: nowIso,
        metadata: event?.attributes || {},
      });

      console.log(`[CommandDispatcher] Command ${pendingCmd.id} ACKNOWLEDGED by device #${traccarDeviceId}: ${resultText}`);
    } catch (err: any) {
      console.error("[CommandDispatcher] Error processing commandResult event:", err?.message);
    }
  }

  private async pollQueuedCommands() {
    const { data: queued, error } = await this.supabase
      .from("gps_commands")
      .select("*")
      .eq("status", "queued")
      .order("created_at", { ascending: true })
      .limit(20);

    if (error) {
      console.error("[CommandDispatcher] Error polling queued commands:", error.message);
      return;
    }

    for (const cmd of queued || []) {
      await this.executeCommand(cmd, false);
    }
  }

  public async executeCommand(cmd: any, wasDeferred = false) {
    if (!cmd?.id || this.processingIds.has(cmd.id)) return;
    this.processingIds.add(cmd.id);

    try {
      // ATOMIC CLAIM: Prevents double-dispatch when Edge Function & Bridge both run!
      const expectedStatus = wasDeferred ? "deferred_speed_guard" : "queued";
      const { data: claimed, error: claimErr } = await this.supabase
        .from("gps_commands")
        .update({ status: "dispatching", updated_at: new Date().toISOString() })
        .eq("id", cmd.id)
        .eq("status", expectedStatus)
        .select("*")
        .maybeSingle();

      if (claimErr || !claimed) {
        // Another worker (e.g. gps-command-dispatch Edge Function) already claimed it
        return;
      }

      // SECURITY: Verify target vehicle belongs strictly to cmd.organisation_id
      const { data: vehicleRow } = await this.supabase
        .from("machines")
        .select("id, organisation_id, name, plate_number")
        .eq("id", cmd.vehicle_id)
        .eq("organisation_id", cmd.organisation_id)
        .maybeSingle();

      if (!vehicleRow) {
        throw new Error("Blocked cross-tenant GPS command: vehicle does not belong to command organisation.");
      }

      // Resolve device & protocol strictly within cmd.organisation_id
      let deviceRecord: any = null;
      if (cmd.device_id) {
        const { data } = await this.supabase
          .from("gps_devices")
          .select("id, organisation_id, imei, name, protocol, sim_phone_number, traccar_device_id")
          .eq("id", cmd.device_id)
          .eq("organisation_id", cmd.organisation_id)
          .maybeSingle();
        deviceRecord = data;
      } else {
        const { data } = await this.supabase
          .from("vehicle_gps_assignments")
          .select("gps_devices:device_id (id, organisation_id, imei, name, protocol, sim_phone_number, traccar_device_id)")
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

      const nowIso = new Date().toISOString();

      // SMS Channel Dispatch (e.g. Teltonika SMS command fallback when GPRS is offline)
      if (cmd.channel === "sms") {
        if (!deviceRecord.sim_phone_number) {
          throw new Error("SMS command failed: Tracker SIM phone number is not configured on this device.");
        }
        const smsText = this.buildTeltonikaSmsCommand(cmd.command_type, cmd.payload);
        if (!config.supabase.url || !config.supabase.serviceRoleKey) {
          throw new Error("Supabase URL / Service Key not configured for SMS command dispatch.");
        }
        const smsRes = await fetch(`${config.supabase.url}/functions/v1/send-sms`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.supabase.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            to: deviceRecord.sim_phone_number,
            message: smsText,
            organisation_id: cmd.organisation_id,
          }),
        });
        if (!smsRes.ok) {
          const errTxt = await smsRes.text().catch(() => "");
          throw new Error(`SMS gateway error [${smsRes.status}]: ${errTxt}`);
        }

        await this.supabase
          .from("gps_commands")
          .update({
            status: "sent",
            response_message: `SMS command dispatched to SIM ${deviceRecord.sim_phone_number}: "${smsText}"`,
            sent_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", cmd.id);

        if (cmd.command_type === "engineStop" || cmd.command_type === "engineResume") {
          await this.persistRelayState(cmd, deviceRecord.id, vehicleRow, cmd.command_type === "engineStop");
        }
        return;
      }

      // Traccar GPRS Channel Dispatch
      let traccarDeviceId: number | null = deviceRecord.traccar_device_id
        ? Number(deviceRecord.traccar_device_id)
        : null;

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

      const traccarRes = await this.traccarClient.sendCommand(
        traccarDeviceId,
        cmd.command_type,
        cmd.payload || {},
        deviceRecord.protocol
      );

      const finalStatus = traccarRes.queuedOffline ? "queued_offline" : "sent";
      const msg = traccarRes.queuedOffline
        ? `Tracker currently offline — queued in Traccar (HTTP 202, device #${traccarDeviceId}) and will deliver on reconnect.`
        : `Transmitted directly to live tracker (Traccar device #${traccarDeviceId}) via Bridge.`;

      const { error: updErr } = await this.supabase
        .from("gps_commands")
        .update({
          traccar_device_id: traccarDeviceId,
          status: finalStatus,
          traccar_command_id: traccarRes.data?.id ? String(traccarRes.data.id) : null,
          response_message: msg,
          sent_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", cmd.id);

      if (updErr) console.error("[CommandDispatcher] Error updating gps_commands:", updErr.message);

      // Persist immobilizer state & log audit alert/event (especially important for deferred speed-guard execution!)
      if (cmd.command_type === "engineStop" || cmd.command_type === "engineResume") {
        await this.persistRelayState(cmd, deviceRecord.id, vehicleRow, cmd.command_type === "engineStop", wasDeferred);
      }

      console.log(
        `[CommandDispatcher] ${finalStatus.toUpperCase()} ${cmd.command_type} -> Traccar #${traccarDeviceId} (cmd ${cmd.id})`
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

  private buildTeltonikaSmsCommand(commandType: string, payload?: any): string {
    const loginPrefix = payload?.smsLogin || "  "; // Teltonika default blank login+pass = two spaces
    if (commandType === "engineStop") return `${loginPrefix}setdigout 1`;
    if (commandType === "engineResume") return `${loginPrefix}setdigout 0`;
    if (commandType === "rebootDevice") return `${loginPrefix}cpureset`;
    if (commandType === "positionSingle") return `${loginPrefix}getgps`;
    if (commandType === "custom" && payload?.data) return `${loginPrefix}${payload.data}`;
    return `${loginPrefix}getinfo`;
  }

  private async persistRelayState(
    cmd: any,
    deviceId: string,
    vehicleRow: any,
    immobilized: boolean,
    logEvents = false
  ) {
    const nowIso = new Date().toISOString();
    const relayState = immobilized ? "cut" : "normal";

    await this.supabase.from("gps_vehicle_state").upsert(
      {
        vehicle_id: cmd.vehicle_id,
        organisation_id: cmd.organisation_id,
        engine_immobilized: immobilized,
        relay_output_state: relayState,
        relay_updated_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: "vehicle_id" }
    );

    await this.supabase
      .from("gps_devices")
      .update({
        engine_immobilized: immobilized,
        relay_output_state: relayState,
        relay_updated_at: nowIso,
      })
      .eq("id", deviceId);

    await this.supabase
      .from("latest_vehicle_positions")
      .update({
        engine_immobilized: immobilized,
        relay_output_state: relayState,
        relay_updated_at: nowIso,
      })
      .eq("vehicle_id", cmd.vehicle_id);

    if (logEvents) {
      const label = vehicleRow?.plate_number || vehicleRow?.name || cmd.vehicle_id;
      await this.supabase.from("gps_events").insert({
        organisation_id: cmd.organisation_id,
        vehicle_id: cmd.vehicle_id,
        device_id: deviceId,
        event_type: immobilized ? "engine_immobilized" : "engine_restored",
        title: immobilized ? `Deferred Engine Cut Executed (${label})` : `Engine Restored (${label})`,
        description: `Executed after vehicle reached safe speed (< ${SAFE_ENGINE_CUT_MAX_KMH} km/h).`,
        event_time: nowIso,
      });
      await this.supabase.from("gps_alerts").insert({
        organisation_id: cmd.organisation_id,
        vehicle_id: cmd.vehicle_id,
        device_id: deviceId,
        alert_type: immobilized ? "engine_immobilized" : "engine_restored",
        severity: immobilized ? "critical" : "info",
        title: immobilized ? `Engine Immobilized (${label})` : `Engine Restored (${label})`,
        message: `Speed-guarded immobilizer command executed cleanly on ${label}.`,
        event_time: nowIso,
      });
    }
  }
}
