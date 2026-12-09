// Supabase Edge Function: Secure Public Customer Live Tracking
// Endpoint: GET /functions/v1/gps-public-track?token=<SIGNED_TOKEN>
// Allows unauthenticated customers to view ONLY the single shared vehicle
// while the token is active (not expired, not revoked), keeping RLS strict.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const url = new URL(req.url);
    let token = (url.searchParams.get("token") || "").trim();
    if (!token && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      token = String(body?.token || "").trim();
    }

    if (!token || token.length < 12) {
      return new Response(
        JSON.stringify({ error: "Missing or invalid live tracking token." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: shareLink, error: linkErr } = await supabase
      .from("gps_share_links")
      .select("id, organisation_id, vehicle_id, label, recipient_name, expires_at, revoked_at, access_count")
      .eq("token", token)
      .maybeSingle();

    if (linkErr || !shareLink) {
      return new Response(
        JSON.stringify({ error: "Tracking link not found." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (shareLink.revoked_at) {
      return new Response(
        JSON.stringify({ error: "This live tracking link has been revoked by the fleet operator.", code: "REVOKED" }),
        { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (new Date(shareLink.expires_at).getTime() < Date.now()) {
      return new Response(
        JSON.stringify({ error: "This live tracking link has expired.", code: "EXPIRED" }),
        { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Increment access audit counter (fire-and-forget)
    supabase
      .from("gps_share_links")
      .update({
        access_count: Number(shareLink.access_count || 0) + 1,
        last_accessed_at: new Date().toISOString(),
      })
      .eq("id", shareLink.id)
      .then(() => {})
      .catch(() => {});

    const [{ data: org }, { data: machine }, { data: position }, { data: trailRows }] =
      await Promise.all([
        supabase
          .from("organisations")
          .select("name, logo_url")
          .eq("id", shareLink.organisation_id)
          .maybeSingle(),
        supabase
          .from("machines")
          .select(
            "id, name, plate_number, make, model, status, current_odometer_km, telematics_latitude, telematics_longitude, telematics_speed, telematics_ignition, telematics_battery_volt, telematics_last_at"
          )
          .eq("id", shareLink.vehicle_id)
          .eq("organisation_id", shareLink.organisation_id)
          .maybeSingle(),
        supabase
          .from("latest_vehicle_positions")
          .select(
            "latitude, longitude, speed_kmh, heading, altitude, ignition, battery_voltage, motion_status, satellite_count, accuracy_m, odometer_km, address, connection_mode, satellite_provider, temperature_c, recorded_at"
          )
          .eq("vehicle_id", shareLink.vehicle_id)
          .eq("organisation_id", shareLink.organisation_id)
          .maybeSingle(),
        supabase
          .from("vehicle_positions")
          .select("latitude, longitude, recorded_at")
          .eq("vehicle_id", shareLink.vehicle_id)
          .eq("organisation_id", shareLink.organisation_id)
          .not("latitude", "is", null)
          .not("longitude", "is", null)
          .order("recorded_at", { ascending: false })
          .limit(60),
      ]);

    if (!machine) {
      return new Response(
        JSON.stringify({ error: "Vehicle no longer exists." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const lat =
      position?.latitude != null
        ? Number(position.latitude)
        : machine.telematics_latitude != null
        ? Number(machine.telematics_latitude)
        : null;
    const lng =
      position?.longitude != null
        ? Number(position.longitude)
        : machine.telematics_longitude != null
        ? Number(machine.telematics_longitude)
        : null;
    const speed =
      position?.speed_kmh != null
        ? Number(position.speed_kmh)
        : Number(machine.telematics_speed || 0);
    const ignition =
      position?.ignition != null
        ? Boolean(position.ignition)
        : Boolean(machine.telematics_ignition);
    const recordedAt = position?.recorded_at || machine.telematics_last_at || null;
    const isRecent =
      recordedAt != null && Date.now() - new Date(recordedAt).getTime() < 24 * 3600 * 1000;

    let motionStatus: "moving" | "idling" | "stopped" | "offline" = "offline";
    if (!isRecent || lat == null || lng == null) {
      motionStatus = "offline";
    } else if (speed > 3) {
      motionStatus = "moving";
    } else if (ignition) {
      motionStatus = "idling";
    } else {
      motionStatus = "stopped";
    }

    const trail: [number, number][] = (trailRows || [])
      .filter((p: any) => Number(p.latitude) !== 0 && Number(p.longitude) !== 0)
      .map((p: any) => [Number(p.latitude), Number(p.longitude)] as [number, number])
      .reverse();

    return new Response(
      JSON.stringify({
        share: {
          label: shareLink.label,
          recipientName: shareLink.recipient_name,
          expiresAt: shareLink.expires_at,
          organisationName: org?.name || "MachineCare GPS Tracking",
        },
        vehicle: {
          vehicleId: machine.id,
          name: machine.name,
          plateNumber: machine.plate_number,
          make: machine.make,
          model: machine.model,
          status: machine.status,
          currentOdometerKm: position?.odometer_km ?? machine.current_odometer_km ?? null,
          latitude: lat,
          longitude: lng,
          speedKmh: Math.round(speed),
          heading: Number(position?.heading || 0),
          altitude: Number(position?.altitude || 0),
          ignition,
          batteryVoltage:
            position?.battery_voltage != null
              ? Number(position.battery_voltage)
              : machine.telematics_battery_volt != null
              ? Number(machine.telematics_battery_volt)
              : null,
          motionStatus,
          satelliteCount: Number(position?.satellite_count || 0),
          accuracyM: position?.accuracy_m != null ? Number(position.accuracy_m) : null,
          address: position?.address || null,
          connectionMode: position?.connection_mode || "cellular",
          satelliteProvider: position?.satellite_provider || null,
          temperatureC: position?.temperature_c != null ? Number(position.temperature_c) : null,
          recordedAt,
        },
        trail,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("gps-public-track error:", err);
    return new Response(
      JSON.stringify({ error: "Failed to load shared tracking telemetry." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
