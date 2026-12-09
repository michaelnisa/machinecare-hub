// Supabase Edge Function: Traccar 2-Way Hardware Command Dispatcher & Device Sync
// Endpoint: POST /functions/v1/gps-command-dispatch
// Actions:
//  1) dispatch_command: Queues & dispatches real Traccar commands (engineStop, engineResume,
//     positionSingle, rebootDevice, custom) with mandatory >10 km/h speed safety guard.
//  2) sync_device: Ensures a gps_devices record exists in Traccar and persists traccar_device_id.
// Zero Trakzee dependency — 100% Traccar + Satellite native.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SAFE_ENGINE_CUT_MAX_KMH = 10;

function traccarAuthHeader(user: string, password: string): string {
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

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    // Authenticate caller via Bearer JWT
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
      const canDispatch = roles.some((r) => ["owner", "admin", "manager", "supervisor", "engineer"].includes(r));
      if (!canDispatch) {
        return { ok: false, isOwner: false, error: "Forbidden: Only Fleet Managers, Owners, or Engineers may dispatch GPS hardware commands." };
      }
      return { ok: true, isOwner };
    }

    const body = await req.json();
    const action = String(body?.action || "dispatch_command");
    const orgId = String(body?.organisation_id || profile?.organisation_id || "");

    const traccarUrl = (Deno.env.get("TRACCAR_API_URL") || "").replace(/\/+$/, "");
    const traccarUser = (Deno.env.get("TRACCAR_ADMIN_USER") || "").trim();
    const traccarPass = (Deno.env.get("TRACCAR_ADMIN_PASSWORD") || "").trim();
    const hasDirectTraccar = Boolean(traccarUrl && traccarUser && traccarPass);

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
              "Device saved in MachineCare. Your VPS Traccar Bridge daemon will automatically provision its Traccar Device ID on the next sync cycle.",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const authHeader = traccarAuthHeader(traccarUser, traccarPass);
      const traccarDeviceId = await ensureTraccarDevice(
        traccarUrl,
        authHeader,
        device.imei,
        device.name
      );

      await supabase
        .from("gps_devices")
        .update({ traccar_device_id: traccarDeviceId, updated_at: new Date().toISOString() })
        .eq("id", device.id);

      return new Response(
        JSON.stringify({
          success: true,
          mode: "direct_traccar",
          traccar_device_id: traccarDeviceId,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =========================================================================
    // ACTION 2: DISPATCH 2-WAY HARDWARE COMMAND (engineStop / engineResume / etc.)
    // =========================================================================
    const vehicleId = String(body?.vehicle_id || "");
    const commandType = String(body?.command_type || "");
    const safetyOverride = Boolean(body?.safety_override);
    const customData = typeof body?.custom_data === "string" ? body.custom_data.trim() : "";

    if (!vehicleId || !["engineStop", "engineResume", "positionSingle", "rebootDevice", "custom"].includes(commandType)) {
      return new Response(
        JSON.stringify({ error: "Valid vehicle_id and command_type are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: vehicle } = await supabase
      .from("machines")
      .select("id, name, plate_number, organisation_id")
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
        JSON.stringify({ error: "Forbidden: Only the Organisation Owner or Platform Admin may use safety_override on remote engine cut-off." }),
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
        .select("device_id, organisation_id, gps_devices:device_id (id, organisation_id, imei, name, traccar_device_id, connectivity_mode)")
        .eq("vehicle_id", vehicleId)
        .eq("organisation_id", targetOrgId)
        .eq("status", "active")
        .maybeSingle(),
    ]);
    const rawDev = (activeAssign as any)?.gps_devices || null;
    const dev = rawDev && String(rawDev.organisation_id || "") === targetOrgId ? rawDev : null;
    const currentSpeed = Number(pos?.speed_kmh || 0);
    const channel = dev?.connectivity_mode === "satellite" ? "satellite" : "traccar";

    // Mandatory Highway Speed Safety Guard for engineStop
    const isUnsafeSpeed =
      commandType === "engineStop" && currentSpeed > SAFE_ENGINE_CUT_MAX_KMH && !safetyOverride;

    const initialStatus = isUnsafeSpeed ? "deferred_speed_guard" : "queued";
    const guardMsg = isUnsafeSpeed
      ? `Safety Guard: Vehicle is currently moving at ${Math.round(currentSpeed)} km/h (>${SAFE_ENGINE_CUT_MAX_KMH} km/h). Command deferred until vehicle slows to a safe stop.`
      : "Queued for Traccar hardware dispatch.";

    const { data: cmdRow, error: insertErr } = await supabase
      .from("gps_commands")
      .insert({
        organisation_id: targetOrgId,
        vehicle_id: vehicleId,
        device_id: dev?.id || pos?.device_id || null,
        traccar_device_id: dev?.traccar_device_id || null,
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

    // If blocked by speed safety guard, stop here (VPS bridge will auto-execute once speed <= 10 km/h)
    if (isUnsafeSpeed) {
      return new Response(
        JSON.stringify({
          success: true,
          deferred: true,
          command: cmdRow,
          message: guardMsg,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let finalCommand = cmdRow;
    const nowIso = new Date().toISOString();

    // Direct Traccar dispatch if Traccar credentials are configured on Edge Function
    if (hasDirectTraccar && dev?.imei) {
      try {
        const authHeader = traccarAuthHeader(traccarUser, traccarPass);
        let traccarDeviceId = dev.traccar_device_id ? Number(dev.traccar_device_id) : null;
        if (!traccarDeviceId) {
          traccarDeviceId = await ensureTraccarDevice(traccarUrl, authHeader, dev.imei, dev.name);
          await supabase
            .from("gps_devices")
            .update({ traccar_device_id: traccarDeviceId })
            .eq("id", dev.id);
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
            type: commandType,
            attributes: customData ? { data: customData } : {},
          }),
        });

        if (!traccarCmdRes.ok) {
          const errBody = await traccarCmdRes.text().catch(() => "");
          throw new Error(`Traccar rejected command [${traccarCmdRes.status}]: ${errBody}`);
        }

        const traccarAck = await traccarCmdRes.json().catch(() => ({}));
        const { data: updatedCmd } = await supabase
          .from("gps_commands")
          .update({
            traccar_device_id: traccarDeviceId,
            status: "sent",
            traccar_command_id: traccarAck?.id ? String(traccarAck.id) : null,
            response_message: "Transmitted directly to tracker via Traccar Gateway.",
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

    // Update vehicle relay state & audit trail for engineStop / engineResume
    if (commandType === "engineStop" || commandType === "engineResume") {
      const immobilize = commandType === "engineStop";
      const updatedRaw = {
        ...(pos?.raw_attributes || {}),
        engine_immobilized: immobilize,
        relay_output: immobilize,
        relay_command_id: finalCommand.id,
        relay_command_status: finalCommand.status,
        relay_command_at: nowIso,
      };

      if (pos) {
        await supabase
          .from("latest_vehicle_positions")
          .update({ raw_attributes: updatedRaw })
          .eq("vehicle_id", vehicleId);
      }

      await supabase
        .from("machines")
        .update({ telematics_raw: updatedRaw })
        .eq("id", vehicleId);

      await supabase.from("gps_events").insert({
        organisation_id: targetOrgId,
        vehicle_id: vehicleId,
        device_id: dev?.id || pos?.device_id || null,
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
          device_id: dev?.id || pos?.device_id || null,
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
        message:
          finalCommand.status === "sent"
            ? "Command transmitted live to GPS tracker via Traccar."
            : "Command queued for your VPS Traccar Bridge daemon (executes within seconds).",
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
