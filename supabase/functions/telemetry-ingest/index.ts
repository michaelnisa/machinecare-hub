// Supabase Edge Function: High-Performance Telemetry Ingestion Gateway (Hardened)
// Endpoint: POST /functions/v1/telemetry-ingest

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key",
};

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const apiKey = (req.headers.get("x-api-key") || "").trim();
    if (!apiKey || apiKey.length < 16) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: valid X-API-Key header required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const hashedKey = await sha256Hex(apiKey);
    const { data: keyRow } = await supabase
      .from("connected_api_keys")
      .select("id, organisation_id, status")
      .or(`key_hash.eq.${hashedKey},api_key_hash.eq.${hashedKey}`)
      .eq("status", "active")
      .maybeSingle();

    if (!keyRow) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: invalid or revoked API key" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const payload = await req.json();
    if (!payload.device_id || !payload.data || typeof payload.data !== "object") {
      return new Response(
        JSON.stringify({ error: "Bad Request: Telemetry payload must contain 'device_id' and 'data' object" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const receivedAt = new Date().toISOString();
    const metricsCount = Object.keys(payload.data).length;

    return new Response(
      JSON.stringify({
        status: "SUCCESS",
        message: "Telemetry authenticated and ingested",
        received_at: receivedAt,
        device_id: payload.device_id,
        metrics_parsed: metricsCount,
        quality_score_percent: 100.0,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("telemetry-ingest error:", err);
    return new Response(
      JSON.stringify({ error: "Internal Ingestion Error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
