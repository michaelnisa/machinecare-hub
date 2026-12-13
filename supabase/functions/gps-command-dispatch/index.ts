// Supabase Edge Function: Traccar 2-Way Hardware Command Dispatcher, Device Sync & Live Health
// Endpoint: POST /functions/v1/gps-command-dispatch
// Actions:
//  1) dispatch_command: Atomic-claimed Traccar/Teltonika/SMS commands with >10 km/h speed guard
//  2) sync_device: Provision device in Traccar and persist traccar_device_id
//  3) toggle_device: Enable or disable a device in Traccar (keeps Suspend synced with hardware)
//  4) health: Returns live Traccar server reachability + VPS bridge heartbeat status

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SAFE_ENGINE_CUT_MAX_KMH = 10;

function buildTraccarAuth(user: string, password: string, token: string): string {
  if (token) return `Bearer ${token}`;
  return `Basic ${btoa(`${user}:${password}`)}`;
}

async function ensureTraccarDevice(
  traccarUrl: string,
  authHeader: string,
  imei: string,
  name: string
): Promise<number> {
  const listRes = await fetch(`${traccarUrl}/devices`, {
    headers: { Authorization: authHeader, Accept: "application/json" },
  });
  if (!listRes.ok) {
    throw new Error(`Traccar GET /devices failed [${listRes.status}]`);
  }
  const devices = (await listRes.json()) as any[];
  const existing = devices.find((d) => String(d.uniqueId || "").trim() === imei.trim());
  if (existing?.id) return Number(existing.id);

  const createRes = await fetch(`${traccarUrl}/devices`, {
    method: "POST",
    headers: {
      Authorization: authHeader,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, uniqueId: imei.trim() }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Traccar POST /devices failed [${createRes.status}]: ${errText}`);
  }
  const created = await createRes.json();
  return Number(created.id);
}

function buildTeltonikaSmsText(commandType: string, customData: string): string {
  const prefix = "  "; // Teltonika default blank SMS login + password
  if (commandType === "engineStop") return `${prefix}setdigout 1`;
  if (commandType === "engineResume") return `${prefix}setdigout 0`;
  if (commandType === "rebootDevice") return `${prefix}cpureset`;
  if (commandType === "positionSingle") return `${prefix}getgps`;
  if (commandType === "custom" && customData) return `${prefix}${customData}`;
  return `${prefix}getinfo`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const authToken = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!authToken) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: Bearer token required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: userData, error: userErr } = await supabase.auth.getUser(authToken);
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: Invalid or expired session" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const caller = userData.user;
    const { data: profile } = await supabase
      .from("profiles")
      .select("id, full_name, organisation_id, role")
      .eq("id", caller.id)
      .maybeSingle();

    const { data: platformAdminRow } = await supabase
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", caller.id)
      .maybeSingle();
    const isPlatformAdmin = Boolean(platformAdminRow?.user_id);

    async function assertOrgManagerAccess(targetOrganisationId: string): Promise<{ ok: boolean; isOwner: boolean; error?: string }> {
      if (isPlatformAdmin) return { ok: true, isOwner: true };
      if (!targetOrganisationId) return { ok: false, isOwner: false, error: "Forbidden: Target organisation could not be verified." };

      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", caller.id)
        .eq("organisation_id", targetOrganisationId);

      const roles = (Array.isArray(roleRows) ? roleRows : [])
        .map((r: any) => String(r?.role || "").toLowerCase())
        .filter(Boolean);

      if (roles.length === 0 && profile?.organisation_id === targetOrganisationId && profile?.role) {
        roles.push(String(profile.role).toLowerCase());
      }

      if (roles.length === 0) {
        return { ok: false, isOwner: false, error: "Forbidden: You do not belong to this vehicle's organisation." };
      }

      const isOwner = roles.includes("owner") || roles.includes("admin");
      // Strictly aligned with DB `can_manage` RLS on gps_commands (Owner / Manager / Admin)
      const canManage = roles.some((r) => ["owner", "admin", "manager"].includes(r));
      if (!canManage) {
        return {
          ok: false,
          isOwner: false,
          error: "Forbidden: Only Fleet Managers or Organisation Owners may dispatch GPS hardware commands.",
        };
      }
      return { ok: true, isOwner };
    }

    const body = await req.json();
    const action = String(body?.action || "dispatch_command");

    const traccarUrl = (Deno.env.get("TRACCAR_API_URL") || "").replace(/\/+$/, "");
    const traccarUser = (Deno.env.get("TRACCAR_ADMIN_USER") || "").trim();
    const traccarPass = (Deno.env.get("TRACCAR_ADMIN_PASSWORD") || "").trim();
    const traccarToken = (Deno.env.get("TRACCAR_API_TOKEN") || "").trim();
    const hasDirectTraccar = Boolean(traccarUrl && (traccarToken || (traccarUser && traccarPass)));

    // =========================================================================
    // ACTION 0: LIVE TRACCAR & BRIDGE HEALTH CHECK
    // =========================================================================
    if (action === "health") {
      let traccarReachable = false;
      let traccarVersion: string | null = null;
      let traccarError: string | null = null;

      if (traccarUrl) {
        try {
          const srvRes = await fetch(`${traccarUrl}/server`, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(5000),
          });
          if (srvRes.ok) {
            const srv = await srvRes.json().catch(() => ({}));
            traccarReachable = true;
            traccarVersion = srv?.version || "6.x";
          } else {
            traccarError = `HTTP ${srvRes.status}`;
          }
        } catch (err: any) {
          traccarError = err?.message || "Connection timeout";
        }
      } else {
        traccarError = "TRACCAR_API_URL secret not yet configured";
      }

      const { data: heartbeats } = await supabase
        .from("gps_bridge_heartbeats")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(3);

      const latestHb = Array.isArray(heartbeats) && heartbeats.length > 0 ? heartbeats[0] : null;
      const bridgeOnline =
        latestHb?.updated_at != null &&
        Date.now() - new Date(latestHb.updated_at).getTime() < 2 * 60 * 1000;

      return new Response(
        JSON.stringify({
          traccar_configured: hasDirectTraccar,
          traccar_reachable: traccarReachable,
          traccar_version: traccarVersion,
          traccar_error: traccarError,
          ingest_secret_configured: Boolean((Deno.env.get("TELEMETRY_INGEST_SECRET") || "").trim()),
          bridge_online: bridgeOnline,
          bridge_ws_connected: Boolean(bridgeOnline && latestHb?.ws_connected),
          bridge_heartbeat: latestHb,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =========================================================================
    // ACTION 1: SYNC DEVICE WITH TRACCAR
    // =========================================================================
    if (action === "sync_device") {
      const deviceId = String(body?.device_id || "");
      if (!deviceId) {
        return new Response(JSON.stringify({ error: "device_id is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: device } = await supabase
        .from("gps_devices")
        .select("id, organisation_id, imei, name, traccar_device_id")
        .eq("id", deviceId)
        .maybeSingle();

      if (!device) {
        return new Response(JSON.stringify({ error: "GPS device not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const deviceAuth = await assertOrgManagerAccess(String(device.organisation_id || ""));
      if (!deviceAuth.ok) {
        return new Response(JSON.stringify({ error: deviceAuth.error }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!hasDirectTraccar) {
        return new Response(
          JSON.stringify({
            success: true,
            mode: "bridge_deferred",
            message:
              "Device saved in MachineCare. Once Traccar credentials are linked, its Traccar Device ID will provision automatically.",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const authHeader = buildTraccarAuth(traccarUser, traccarPass, traccarToken);
      const traccarDeviceId = await ensureTraccarDevice(traccarUrl, authHeader, device.imei, device.name);

      await supabase
        .from("gps_devices")
        .update({ traccar_device_id: traccarDeviceId, updated_at: new Date().toISOString() })
        .eq("id", device.id);

      return new Response(
        JSON.stringify({ success: true, mode: "direct_traccar", traccar_device_id: traccarDeviceId }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =========================================================================
    // ACTION 2: TOGGLE DEVICE ENABLE / DISABLE IN TRACCAR (SUSPEND SYNC)
    // =========================================================================
    if (action === "toggle_device") {
      const deviceId = String(body?.device_id || "");
      const disabled = Boolean(body?.disabled);
      if (!deviceId) {
        return new Response(JSON.stringify({ error: "device_id is required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: device } = await supabase
        .from("gps_devices")
        .select("id, organisation_id, imei, name, traccar_device_id")
        .eq("id", deviceId)
        .maybeSingle();

      if (!device) {
        return new Response(JSON.stringify({ error: "GPS device not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const deviceAuth = await assertOrgManagerAccess(String(device.organisation_id || ""));
      if (!deviceAuth.ok) {
        return new Response(JSON.stringify({ error: deviceAuth.error }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      let traccarSynced = false;
      if (hasDirectTraccar && device.traccar_device_id) {
        try {
          const authHeader = buildTraccarAuth(traccarUser, traccarPass, traccarToken);
          const listRes = await fetch(`${traccarUrl}/devices`, {
            headers: { Authorization: authHeader, Accept: "application/json" },
          });
          if (listRes.ok) {
            const list = (await listRes.json()) as any[];
            const existing = list.find((d) => Number(d.id) === Number(device.traccar_device_id));
            if (existing) {
              const putRes = await fetch(`${traccarUrl}/devices/${existing.id}`, {
                method: "PUT",
                headers: {
                  Authorization: authHeader,
                  Accept: "application/json",
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ ...existing, disabled }),
              });
              traccarSynced = putRes.ok;
            }
          }
        } catch (err) {
          console.warn("Traccar toggle_device warning:", err);
        }
      }

      return new Response(
        JSON.stringify({ success: true, disabled, traccar_synced: traccarSynced }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =========================================================================
    // ACTION 3: DISPATCH 2-WAY HARDWARE COMMAND (engineStop / engineResume / etc.)
    // =========================================================================
    const vehicleId = String(body?.vehicle_id || "");
    const commandType = String(body?.command_type || "");
    const safetyOverride = Boolean(body?.safety_override);
    const customData = typeof body?.custom_data === "string" ? body.custom_data.trim() : "";
    const requestedChannel = typeof body?.channel === "string" ? body.channel.trim() : "";

    if (!vehicleId || !["engineStop", "engineResume", "positionSingle", "rebootDevice", "custom"].includes(commandType)) {
      return new Response(
        JSON.stringify({ error: "Valid vehicle_id and command_type are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: vehicle } = await supabase
      .from("machines")
      .select("id, name, plate_number, organisation_id, telematics_raw")
      .eq("id", vehicleId)
      .maybeSingle();

    if (!vehicle) {
      return new Response(JSON.stringify({ error: "Vehicle not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const targetOrgId = String(vehicle.organisation_id || "");
    const cmdAuth = await assertOrgManagerAccess(targetOrgId);
    if (!cmdAuth.ok) {
      return new Response(JSON.stringify({ error: cmdAuth.error }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (safetyOverride && !cmdAuth.isOwner && !isPlatformAdmin) {
      return new Response(
        JSON.stringify({
          error: "Forbidden: Only the Organisation Owner or Platform Admin may use safety_override on remote engine cut-off.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const [{ data: pos }, { data: activeAssign }] = await Promise.all([
      supabase
        .from("latest_vehicle_positions")
        .select("*")
        .eq("vehicle_id", vehicleId)
        .eq("organisation_id", targetOrgId)
        .maybeSingle(),
      supabase
        .from("vehicle_gps_assignments")
        .select("device_id, organisation_id, gps_devices:device_id (id, organisation_id, imei, name, protocol, sim_phone_number, traccar_device_id, connectivity_mode, status, engine_cut_relay_installed)")
        .eq("vehicle_id", vehicleId)
        .eq("organisation_id", targetOrgId)
        .eq("status", "active")
        .maybeSingle(),
    ]);

    const rawDev = (activeAssign as any)?.gps_devices || null;
    const dev = rawDev && String(rawDev.organisation_id || "") === targetOrgId ? rawDev : null;

    // CRITICAL FIX: Never return fake 200 OK or mark immobilized when NO tracker is assigned!
    if (!dev) {
      return new Response(
        JSON.stringify({
          error: "No active GPS hardware tracker is assigned to this vehicle. Assign a Teltonika/GPS device in /gps/devices first.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (dev.status === "suspended" || dev.status === "decommissioned") {
      return new Response(
        JSON.stringify({ error: `Cannot send command: GPS tracker "${dev.name}" is currently ${dev.status}.` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const currentSpeed = Number(pos?.speed_kmh || 0);
    const channel =
      requestedChannel === "sms"
        ? "sms"
        : dev.connectivity_mode === "satellite"
        ? "satellite"
        : "traccar";

    // Mandatory Highway Speed Safety Guard for engineStop
    const isUnsafeSpeed =
      commandType === "engineStop" && currentSpeed > SAFE_ENGINE_CUT_MAX_KMH && !safetyOverride;

    // ATOMIC CLAIM STRATEGY:
    // If Edge Function will dispatch directly right now (Traccar or SMS), insert with status = 'dispatching'
    // so VPS CommandDispatcher's Realtime listener NEVER double-dispatches the same command!
    const willDispatchDirectly = !isUnsafeSpeed && (channel === "sms" || hasDirectTraccar);
    const initialStatus = isUnsafeSpeed
      ? "deferred_speed_guard"
      : willDispatchDirectly
      ? "dispatching"
      : "queued";

    const guardMsg = isUnsafeSpeed
      ? `Safety Guard: Vehicle moving at ${Math.round(currentSpeed)} km/h (>${SAFE_ENGINE_CUT_MAX_KMH} km/h). Deferred until safe stop.`
      : willDispatchDirectly
      ? "Dispatching directly to hardware tracker..."
      : "Queued for VPS Traccar Bridge daemon.";

    const { data: cmdRow, error: insertErr } = await supabase
      .from("gps_commands")
      .insert({
        organisation_id: targetOrgId,
        vehicle_id: vehicleId,
        device_id: dev.id,
        traccar_device_id: dev.traccar_device_id || null,
        command_type: commandType,
        payload: customData ? { data: customData } : {},
        channel,
        status: initialStatus,
        speed_at_request_kmh: currentSpeed,
        safety_override: safetyOverride,
        response_message: guardMsg,
        requested_by: caller.id,
        requested_by_name: profile?.full_name || caller.email || "Fleet Controller",
      })
      .select("*")
      .single();

    if (insertErr || !cmdRow) {
      throw new Error(insertErr?.message || "Failed to insert gps_commands row");
    }

    if (isUnsafeSpeed) {
      return new Response(
        JSON.stringify({ success: true, deferred: true, command: cmdRow, message: guardMsg }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let finalCommand = cmdRow;
    const nowIso = new Date().toISOString();

    // Direct SMS Channel Dispatch (Teltonika SMS command fallback)
    if (channel === "sms") {
      try {
        if (!dev.sim_phone_number) {
          throw new Error("Tracker SIM phone number is not configured on this GPS device.");
        }
        const smsText = buildTeltonikaSmsText(commandType, customData);
        const smsRes = await fetch(`${supabaseUrl}/functions/v1/send-sms`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ to: dev.sim_phone_number, message: smsText, organisation_id: targetOrgId }),
        });
        if (!smsRes.ok) {
          const txt = await smsRes.text().catch(() => "");
          throw new Error(`SMS gateway error [${smsRes.status}]: ${txt}`);
        }
        const { data: updatedCmd } = await supabase
          .from("gps_commands")
          .update({
            status: "sent",
            response_message: `SMS command transmitted to tracker SIM ${dev.sim_phone_number}.`,
            sent_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", cmdRow.id)
          .select("*")
          .single();
        if (updatedCmd) finalCommand = updatedCmd;
      } catch (smsErr: any) {
        const { data: failedCmd } = await supabase
          .from("gps_commands")
          .update({
            status: "failed",
            response_message: smsErr?.message || "SMS command dispatch failed",
            updated_at: nowIso,
          })
          .eq("id", cmdRow.id)
          .select("*")
          .single();
        if (failedCmd) finalCommand = failedCmd;
        return new Response(
          JSON.stringify({ success: false, error: smsErr?.message, command: finalCommand }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else if (hasDirectTraccar && dev.imei) {
      // Direct Traccar Gateway Dispatch
      try {
        const authHeader = buildTraccarAuth(traccarUser, traccarPass, traccarToken);
        let traccarDeviceId = dev.traccar_device_id ? Number(dev.traccar_device_id) : null;
        if (!traccarDeviceId) {
          traccarDeviceId = await ensureTraccarDevice(traccarUrl, authHeader, dev.imei, dev.name);
          await supabase.from("gps_devices").update({ traccar_device_id: traccarDeviceId }).eq("id", dev.id);
        }

        // Optimize Teltonika Codec 12 GPRS commands
        const isTeltonika = String(dev.protocol || "").toLowerCase().includes("teltonika");
        let resolvedType = commandType;
        let resolvedAttrs: Record<string, any> = customData ? { data: customData } : {};
        if (isTeltonika && commandType === "rebootDevice") {
          resolvedType = "custom";
          resolvedAttrs = { data: "cpureset" };
        } else if (isTeltonika && commandType === "positionSingle" && !customData) {
          resolvedType = "custom";
          resolvedAttrs = { data: "getgps" };
        }

        const traccarCmdRes = await fetch(`${traccarUrl}/commands/send`, {
          method: "POST",
          headers: {
            Authorization: authHeader,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            deviceId: traccarDeviceId,
            type: resolvedType,
            attributes: resolvedAttrs,
          }),
        });

        if (!traccarCmdRes.ok) {
          const errBody = await traccarCmdRes.text().catch(() => "");
          throw new Error(`Traccar rejected command [${traccarCmdRes.status}]: ${errBody}`);
        }

        const traccarAck = await traccarCmdRes.json().catch(() => ({}));
        // Distinguish HTTP 202 (offline RAM queue in Traccar) vs HTTP 200 (transmitted to live socket)
        const queuedOffline = traccarCmdRes.status === 202;
        const nextStatus = queuedOffline ? "queued_offline" : "sent";
        const respMsg = queuedOffline
          ? "Tracker is currently offline — queued in Traccar (HTTP 202) and will transmit upon reconnect."
          : "Transmitted directly to live tracker via Traccar Gateway.";

        const { data: updatedCmd } = await supabase
          .from("gps_commands")
          .update({
            traccar_device_id: traccarDeviceId,
            status: nextStatus,
            traccar_command_id: traccarAck?.id ? String(traccarAck.id) : null,
            response_message: respMsg,
            sent_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", cmdRow.id)
          .select("*")
          .single();

        if (updatedCmd) finalCommand = updatedCmd;
      } catch (traccarErr: any) {
        const { data: failedCmd } = await supabase
          .from("gps_commands")
          .update({
            status: "failed",
            response_message: traccarErr?.message || "Direct Traccar transmission failed",
            updated_at: nowIso,
          })
          .eq("id", cmdRow.id)
          .select("*")
          .single();
        if (failedCmd) finalCommand = failedCmd;
        return new Response(
          JSON.stringify({
            success: false,
            error: traccarErr?.message || "Traccar command transmission failed",
            command: finalCommand,
          }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Persist durable relay state in dedicated columns (NEVER wiped by next GPS ping!)
    // and preserve existing `machines.telematics_raw` fields!
    if (commandType === "engineStop" || commandType === "engineResume") {
      const immobilize = commandType === "engineStop";
      const relayState = immobilize ? "cut" : "normal";

      await Promise.all([
        supabase.from("gps_vehicle_state").upsert(
          {
            vehicle_id: vehicleId,
            organisation_id: targetOrgId,
            engine_immobilized: immobilize,
            relay_output_state: relayState,
            relay_updated_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: "vehicle_id" }
        ),
        supabase
          .from("gps_devices")
          .update({
            engine_immobilized: immobilize,
            relay_output_state: relayState,
            relay_updated_at: nowIso,
          })
          .eq("id", dev.id),
        pos
          ? supabase
              .from("latest_vehicle_positions")
              .update({
                engine_immobilized: immobilize,
                relay_output_state: relayState,
                relay_updated_at: nowIso,
                raw_attributes: {
                  ...(pos.raw_attributes || {}),
                  engine_immobilized: immobilize,
                  relay_output: relayState,
                  relay_command_id: finalCommand.id,
                  relay_command_status: finalCommand.status,
                  relay_command_at: nowIso,
                },
              })
              .eq("vehicle_id", vehicleId)
          : Promise.resolve(),
        supabase
          .from("machines")
          .update({
            telematics_raw: {
              ...((vehicle.telematics_raw as Record<string, any>) || {}),
              engine_immobilized: immobilize,
              relay_output: relayState,
              relay_command_id: finalCommand.id,
              relay_command_status: finalCommand.status,
              relay_command_at: nowIso,
            },
          })
          .eq("id", vehicleId),
      ]);

      await supabase.from("gps_events").insert({
        organisation_id: targetOrgId,
        vehicle_id: vehicleId,
        device_id: dev.id,
        event_type: immobilize ? "engine_immobilized" : "engine_restored",
        title: immobilize
          ? `Engine Cut Command (${finalCommand.status.toUpperCase()}): ${vehicle.plate_number || vehicle.name}`
          : `Engine Restore Command (${finalCommand.status.toUpperCase()}): ${vehicle.plate_number || vehicle.name}`,
        description: `${finalCommand.requested_by_name} issued ${commandType} via ${channel}. ${finalCommand.response_message}`,
        event_time: nowIso,
        latitude: pos?.latitude || null,
        longitude: pos?.longitude || null,
        speed_kmh: currentSpeed,
      });

      if (immobilize) {
        await supabase.from("gps_alerts").insert({
          organisation_id: targetOrgId,
          vehicle_id: vehicleId,
          device_id: dev.id,
          alert_type: "engine_immobilized",
          severity: "critical",
          title: `Engine Immobilizer Issued (${vehicle.plate_number || vehicle.name})`,
          message: `Command ${commandType} status: ${finalCommand.status}. ${finalCommand.response_message}`,
          latitude: pos?.latitude || null,
          longitude: pos?.longitude || null,
          event_time: nowIso,
        });
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        command: finalCommand,
        message: finalCommand.response_message,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("gps-command-dispatch error:", err);
    return new Response(
      JSON.stringify({ error: err?.message || "Command dispatch failed" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
