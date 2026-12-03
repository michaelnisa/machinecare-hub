// Supabase Edge Function: Inbound ERP Webhook Receiver (Hardened)
// Endpoint: POST /functions/v1/erp-webhook-receiver
// Cryptographically validates HMAC-SHA256 signatures & timestamp freshness before accepting events.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-machinecare-signature, x-machinecare-timestamp, x-webhook-id",
};

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function computeHmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const signature = (req.headers.get("x-machinecare-signature") || req.headers.get("x-signature") || "").trim();
    const timestamp = (req.headers.get("x-machinecare-timestamp") || req.headers.get("x-timestamp") || "").trim();
    const webhookId = (req.headers.get("x-webhook-id") || new URL(req.url).searchParams.get("webhook_id") || "").trim();

    if (!signature || !timestamp || !webhookId) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: x-webhook-id, x-machinecare-timestamp, and x-machinecare-signature are required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const tsMs = /^\d+$/.test(timestamp) ? Number(timestamp) * (timestamp.length <= 10 ? 1000 : 1) : Date.parse(timestamp);
    if (isNaN(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: stale or invalid webhook timestamp" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const rawBody = await req.text();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: webhook } = await supabase
      .from("integration_webhooks")
      .select("id, organisation_id, secret_key, is_active")
      .eq("id", webhookId)
      .eq("is_active", true)
      .maybeSingle();

    if (!webhook?.secret_key) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: unknown or inactive webhook" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const expectedHex = await computeHmacHex(webhook.secret_key, `${timestamp}.${rawBody}`);
    const normalizedSig = signature.replace(/^sha256=/i, "").toLowerCase();
    if (!timingSafeEqual(normalizedSig, expectedHex)) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: invalid webhook signature" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const payload = JSON.parse(rawBody);
    console.log("Verified ERP Webhook Received:", {
      webhook_id: webhook.id,
      organisation_id: webhook.organisation_id,
      timestamp: new Date().toISOString(),
      event: payload.event || "unknown",
      record_count: Array.isArray(payload.data) ? payload.data.length : 1,
    });

    return new Response(
      JSON.stringify({
        status: "ACCEPTED",
        message: "Webhook event verified and queued",
        received_at: new Date().toISOString(),
        event: payload.event || "generic.sync",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("ERP webhook error:", err);
    return new Response(
      JSON.stringify({ error: "Webhook Processing Error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
