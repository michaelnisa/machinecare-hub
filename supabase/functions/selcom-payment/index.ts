// Supabase Edge Function: Selcom Payment Gateway (Hardened)
// Handles: Mobile Money USSD Push (C2B), Checkout Orders, Status Polling, and Verified Webhooks
// Base API: https://apigw.selcommobile.com/v1

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, digest, timestamp",
};

function formatTanzaniaPhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("255") && digits.length === 12) return digits;
  if (digits.startsWith("0") && digits.length === 10) return "255" + digits.slice(1);
  if (digits.length === 9) return "255" + digits;
  return digits;
}

export function detectCarrier(phone: string): "mpesa" | "tigopesa" | "airtel" | "halopesa" | "selcom_mobile" {
  const p = formatTanzaniaPhone(phone);
  if (!p.startsWith("255")) return "selcom_mobile";
  const prefix = p.substring(3, 5);
  if (["74", "75", "76"].includes(prefix)) return "mpesa";
  if (["71", "65", "67", "77"].includes(prefix)) return "tigopesa";
  if (["78", "79", "68", "69"].includes(prefix)) return "airtel";
  if (["62", "61"].includes(prefix)) return "halopesa";
  return "selcom_mobile";
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function computeSelcomDigest(dataStr: string, apiSecret: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(dataStr));
  const bytes = new Uint8Array(signature);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

async function resolveSelcomOrgConfig(supabase: any, orgId: string) {
  const [{ data: org }, { data: sec }] = await Promise.all([
    supabase
      .from("organisations")
      .select("id, selcom_enabled, selcom_vendor_id, selcom_is_sandbox")
      .eq("id", orgId)
      .maybeSingle(),
    supabase
      .from("organisation_secrets")
      .select("selcom_vendor_id, selcom_api_key, selcom_api_secret")
      .eq("organisation_id", orgId)
      .maybeSingle(),
  ]);
  if (!org) return null;
  return {
    id: org.id,
    selcom_enabled: Boolean(org.selcom_enabled),
    selcom_is_sandbox: Boolean(org.selcom_is_sandbox),
    selcom_vendor_id: sec?.selcom_vendor_id || org.selcom_vendor_id || "",
    selcom_api_key: sec?.selcom_api_key || "",
    selcom_api_secret: sec?.selcom_api_secret || "",
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseKey);

    const rawBodyText = await req.text();
    let body: any = {};
    try {
      body = rawBodyText ? JSON.parse(rawBodyText) : {};
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: "Invalid JSON payload" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const url = new URL(req.url);
    const action = body.action || url.searchParams.get("action");
    const order_id = body.order_id;

    // -------------------------------------------------------------------------
    // WEBHOOK CALLBACK RECEIVER (IPN) — requires valid Selcom HMAC-SHA256 Digest
    // -------------------------------------------------------------------------
    if (action === "webhook") {
      const webhookOrderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
      const providedDigest = (req.headers.get("Digest") || req.headers.get("digest") || "").trim();
      const providedTimestamp = (req.headers.get("Timestamp") || req.headers.get("timestamp") || "").trim();

      if (!webhookOrderId || !providedDigest || !providedTimestamp) {
        return new Response(
          JSON.stringify({ result: "FAIL", message: "Missing webhook signature headers or order_id" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // Reject stale timestamps (> 5 minutes skew) to prevent replay attacks
      const tsMs = Date.parse(providedTimestamp);
      if (isNaN(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
        return new Response(
          JSON.stringify({ result: "FAIL", message: "Stale or invalid webhook timestamp" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: txn } = await supabase
        .from("garage_payment_transactions")
        .select("id, organisation_id, status")
        .eq("order_id", webhookOrderId)
        .maybeSingle();

      if (!txn) {
        return new Response(
          JSON.stringify({ result: "FAIL", message: "Unknown order" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const orgCfg = await resolveSelcomOrgConfig(supabase, txn.organisation_id);
      if (!orgCfg?.selcom_api_secret) {
        return new Response(
          JSON.stringify({ result: "FAIL", message: "Gateway secret not configured" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // Verify HMAC-SHA256 over canonical Selcom signing string OR raw body payload
      const signedFieldsHeader = (req.headers.get("Signed-Fields") || "").trim();
      let canonicalToSign = `timestamp=${providedTimestamp}`;
      if (signedFieldsHeader) {
        const parts = [`timestamp=${providedTimestamp}`];
        for (const f of signedFieldsHeader.split(",").map((s) => s.trim()).filter(Boolean)) {
          parts.push(`${f}=${body[f] ?? ""}`);
        }
        canonicalToSign = parts.join("&");
      }

      const [expectedCanonical, expectedRaw] = await Promise.all([
        computeSelcomDigest(canonicalToSign, orgCfg.selcom_api_secret),
        computeSelcomDigest(rawBodyText, orgCfg.selcom_api_secret),
      ]);

      const sigValid =
        timingSafeEqual(providedDigest, expectedCanonical) ||
        timingSafeEqual(providedDigest, expectedRaw);

      if (!sigValid) {
        return new Response(
          JSON.stringify({ result: "FAIL", message: "Invalid webhook signature" }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const transId = body.transid || body.reference || null;
      const resultCode = body.resultcode;

      if (resultCode === "000" || body.result === "SUCCESS") {
        await supabase.rpc("complete_selcom_payment", {
          p_order_id: webhookOrderId,
          p_trans_id: transId,
          p_reference: body.reference || null,
          p_notes: `Selcom verified IPN confirmation: ${resultCode || "SUCCESS"}`,
        });

        return new Response(
          JSON.stringify({ result: "SUCCESS", message: "Webhook verified and processed" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({ result: "RECEIVED", message: "Webhook verified" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // -------------------------------------------------------------------------
    // ALL OTHER ACTIONS REQUIRE AN AUTHENTICATED ORG MEMBER JWT
    // -------------------------------------------------------------------------
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ success: false, message: "Unauthorized: authentication required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return new Response(
        JSON.stringify({ success: false, message: "Unauthorized: invalid session" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: callerProfile } = await supabase
      .from("profiles")
      .select("organisation_id")
      .eq("id", user.id)
      .maybeSingle();

    const callerOrgId = callerProfile?.organisation_id;
    if (!callerOrgId) {
      return new Response(
        JSON.stringify({ success: false, message: "Forbidden: no organisation found" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: callerRoles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("organisation_id", callerOrgId);
    const callerIsManager = (callerRoles || []).some((r: any) => r.role === "owner" || r.role === "manager");
    const { data: canWriteRpc } = await userClient.rpc("can_write", { _org_id: callerOrgId });
    const callerCanWrite = callerIsManager || Boolean(canWriteRpc);

    // 1. TEST CONNECTION (managers only)
    if (action === "test_connection") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, message: "Forbidden: only managers can test payment gateway settings" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const stored = await resolveSelcomOrgConfig(supabase, callerOrgId);
      const vendor_id = body.vendor_id || stored?.selcom_vendor_id || "";
      const api_key = body.api_key || stored?.selcom_api_key || "";
      const api_secret = body.api_secret || stored?.selcom_api_secret || "";
      const is_sandbox = body.is_sandbox ?? stored?.selcom_is_sandbox ?? true;

      if (!vendor_id || !api_key || !api_secret) {
        return new Response(
          JSON.stringify({ success: false, message: "Vendor ID, API Key, and API Secret are required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      if (is_sandbox && (api_key.includes("test") || api_key.includes("demo") || vendor_id.includes("test"))) {
        return new Response(
          JSON.stringify({ success: true, message: "Selcom Sandbox Gateway connected successfully (Simulation Mode active)" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      try {
        const timestamp = new Date().toISOString();
        const authHdr = `SELCOM ${btoa(api_key)}`;
        const digest = await computeSelcomDigest(`timestamp=${timestamp}`, api_secret);

        const res = await fetch("https://apigw.selcommobile.com/v1/checkout/order-status?order_id=test-ping", {
          method: "GET",
          headers: {
            "Authorization": authHdr,
            "Digest-Method": "HS256",
            "Digest": digest,
            "Timestamp": timestamp,
            "Accept": "application/json",
          },
        });

        if (res.status === 401 || res.status === 403) {
          return new Response(
            JSON.stringify({ success: false, message: "Selcom Authentication Failed. Check your Vendor ID, API Key, or Secret." }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        return new Response(
          JSON.stringify({ success: true, message: "Selcom Gateway credentials verified successfully!" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      } catch (err: any) {
        return new Response(
          JSON.stringify({ success: false, message: "Connection error: " + err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // 2. CREATE PAYMENT ORDER (authenticated org writers only; org derived from session)
    if (action === "create_order") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, message: "Forbidden: write access required" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { invoice_id, job_id, amount, phone_number, customer_name, customer_email, notes } = body;
      const numericAmount = Number(amount);
      if (!numericAmount || isNaN(numericAmount) || numericAmount <= 0 || !phone_number) {
        return new Response(
          JSON.stringify({ success: false, message: "Valid positive amount and phone_number are required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const org = await resolveSelcomOrgConfig(supabase, callerOrgId);
      if (!org) {
        return new Response(
          JSON.stringify({ success: false, message: "Organisation not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const formattedPhone = formatTanzaniaPhone(phone_number);
      const carrier = detectCarrier(formattedPhone);
      const orderId = `MC-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

      const { data: txn, error: txnErr } = await supabase
        .from("garage_payment_transactions")
        .insert({
          organisation_id: callerOrgId,
          invoice_id: invoice_id || null,
          job_id: job_id || null,
          gateway: "selcom",
          order_id: orderId,
          phone_number: formattedPhone,
          channel: "ussd_push",
          payment_method: carrier,
          amount: numericAmount,
          currency: "TZS",
          status: "pending",
          initiated_by: user.id,
          raw_request: { phone: formattedPhone, amount: numericAmount, customer_name, customer_email, notes },
        })
        .select()
        .single();

      if (txnErr) {
        return new Response(
          JSON.stringify({ success: false, message: "Failed to create transaction record" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const isDemoMode = org.selcom_is_sandbox || !org.selcom_api_key || org.selcom_api_key.includes("test");
      if (isDemoMode) {
        return new Response(
          JSON.stringify({
            success: true,
            order_id: orderId,
            status: "pending",
            carrier,
            phone_number: formattedPhone,
            is_simulation: true,
            message: `USSD PIN prompt sent to ${formattedPhone} (${carrier.toUpperCase()}). Please enter PIN on phone.`,
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      try {
        const timestamp = new Date().toISOString();
        const payload = {
          vendor: org.selcom_vendor_id,
          order_id: orderId,
          buyer_email: customer_email || "billing@machinecare.co.tz",
          buyer_name: customer_name || "Valued Customer",
          buyer_phone: formattedPhone,
          amount: numericAmount,
          currency: "TZS",
          no_of_items: 1,
          webhook: `${supabaseUrl}/functions/v1/selcom-payment?action=webhook`,
        };

        const payloadStr = JSON.stringify(payload);
        const authHdr = `SELCOM ${btoa(org.selcom_api_key)}`;
        const digest = await computeSelcomDigest(payloadStr, org.selcom_api_secret);

        const selcomRes = await fetch("https://apigw.selcommobile.com/v1/checkout/create-order-minimal", {
          method: "POST",
          headers: {
            "Authorization": authHdr,
            "Digest-Method": "HS256",
            "Digest": digest,
            "Timestamp": timestamp,
            "Content-Type": "application/json",
            "Accept": "application/json",
          },
          body: payloadStr,
        });

        const selcomData = await selcomRes.json();

        await supabase
          .from("garage_payment_transactions")
          .update({
            raw_response: selcomData,
            trans_id: selcomData?.reference || selcomData?.transid || null,
            result_code: selcomData?.resultcode || String(selcomRes.status),
            result_message: selcomData?.message || null,
            status: selcomRes.ok && selcomData?.result === "SUCCESS" ? "pending" : "failed",
          })
          .eq("id", txn.id);

        return new Response(
          JSON.stringify({
            success: selcomRes.ok,
            order_id: orderId,
            carrier,
            phone_number: formattedPhone,
            message: `USSD PIN prompt dispatched to ${formattedPhone}`,
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      } catch (selcomErr: any) {
        await supabase
          .from("garage_payment_transactions")
          .update({ status: "failed", result_message: selcomErr.message })
          .eq("id", txn.id);

        return new Response(
          JSON.stringify({ success: false, message: "Selcom Gateway request failed" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // 3. CHECK ORDER STATUS (scoped strictly to caller's organisation)
    if (action === "check_status") {
      if (!order_id) {
        return new Response(
          JSON.stringify({ success: false, message: "order_id is required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: txn, error: txnErr } = await supabase
        .from("garage_payment_transactions")
        .select("id, organisation_id, order_id, status, amount, currency, payment_method, phone_number, trans_id, reference, created_at, updated_at")
        .eq("order_id", order_id)
        .eq("organisation_id", callerOrgId)
        .maybeSingle();

      if (txnErr || !txn) {
        return new Response(
          JSON.stringify({ success: false, message: "Transaction not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      if (txn.status === "completed") {
        return new Response(
          JSON.stringify({ success: true, status: "completed", order_id, transaction: txn }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const org = await resolveSelcomOrgConfig(supabase, callerOrgId);
      if (org && !org.selcom_is_sandbox && org.selcom_api_key && org.selcom_api_secret) {
        try {
          const timestamp = new Date().toISOString();
          const authHdr = `SELCOM ${btoa(org.selcom_api_key)}`;
          const digest = await computeSelcomDigest(`order_id=${order_id}`, org.selcom_api_secret);

          const res = await fetch(`https://apigw.selcommobile.com/v1/checkout/order-status?order_id=${encodeURIComponent(order_id)}`, {
            method: "GET",
            headers: {
              "Authorization": authHdr,
              "Digest-Method": "HS256",
              "Digest": digest,
              "Timestamp": timestamp,
              "Accept": "application/json",
            },
          });

          const data = await res.json();
          if (data?.data?.[0]?.payment_status === "COMPLETED" || data?.result === "SUCCESS") {
            const { data: rpcRes } = await supabase.rpc("complete_selcom_payment", {
              p_order_id: order_id,
              p_trans_id: data.data?.[0]?.transid || null,
              p_reference: data.data?.[0]?.reference || null,
              p_notes: `Selcom verification: ${data.data?.[0]?.payment_status || "COMPLETED"}`,
            });

            return new Response(
              JSON.stringify({ success: true, status: "completed", rpc: rpcRes }),
              { headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
        } catch (e) {
          console.error("Selcom order status polling failed:", e);
        }
      }

      return new Response(
        JSON.stringify({ success: true, status: txn.status, order_id }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // 4. SIMULATE APPROVAL (SANDBOX MODE + ORG MANAGERS ONLY)
    if (action === "simulate_approval") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, message: "Forbidden: only organisation managers can simulate sandbox approvals" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      if (!order_id) {
        return new Response(
          JSON.stringify({ success: false, message: "order_id is required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const org = await resolveSelcomOrgConfig(supabase, callerOrgId);
      if (!org?.selcom_is_sandbox) {
        return new Response(
          JSON.stringify({ success: false, message: "Forbidden: payment simulation is only permitted in sandbox mode" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: txn } = await supabase
        .from("garage_payment_transactions")
        .select("id")
        .eq("order_id", order_id)
        .eq("organisation_id", callerOrgId)
        .maybeSingle();

      if (!txn) {
        return new Response(
          JSON.stringify({ success: false, message: "Transaction not found in your organisation" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const mockTransId = `SELCOM-TX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const mockRef = `MPESA-REF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("complete_selcom_payment", {
        p_order_id: order_id,
        p_trans_id: mockTransId,
        p_reference: mockRef,
        p_notes: "Simulated Sandbox Mobile Money PIN Approval",
      });

      if (rpcErr) {
        return new Response(
          JSON.stringify({ success: false, message: rpcErr.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({ success: true, status: "completed", rpc: rpcRes, mockTransId, mockRef }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({ error: "Unknown action" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("selcom-payment error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
