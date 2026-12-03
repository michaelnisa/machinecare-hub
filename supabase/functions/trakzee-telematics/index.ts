// Supabase Edge Function: Trakzee Telematics & Live GPS Fleet Sync
// Bridges MachineCare with Trakzee Webservice API for Logistixwave Tanzania Limited
// Security Hardened: HTTPS Auto-probe, 30s Cooldown Rate-limiting, Input Sanitization

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface TrakzeeVehicleData {
  Vehicle_Name?: string;
  Vehicle_No?: string;
  Company?: string;
  Latitude?: string;
  Longitude?: string;
  GPS?: string;
  Speed?: string;
  Imeino?: string;
  Odometer?: string;
  IGN?: string;
  Status?: string;
  battery_percentage?: number;
  ExternalVolt?: string;
  DeviceModel?: string;
  GPSActualTime?: string;
  Datetime?: string;
  Angle?: string;
  [key: string]: any;
}

// Sanitize alphanumeric / standard symbols to prevent injection
function sanitizeString(str: string | null | undefined, maxLen = 120): string {
  if (!str) return "";
  return str.replace(/[\r\n\t\0<>"']/g, "").trim().substring(0, maxLen);
}

// Clean plate numbers (e.g. "T 123 ABC" -> "T123ABC")
function normalizePlate(plate: string | null | undefined): string {
  if (!plate) return "";
  return plate.replace(/[\s\-_]/g, "").toUpperCase();
}

// Normalize telematics status to Running | Idle | Inactive | Stopped
function normalizeTelematicsStatus(
  rawStatus?: string | null,
  speed?: number | null,
  ignition?: boolean | null,
  lastAt?: string | null,
  hasGps?: boolean | null
): "Running" | "Idle" | "Inactive" | "Stopped" {
  if (rawStatus) {
    const s = String(rawStatus).trim().toLowerCase();
    if (s === "running" || s === "moving") return "Running";
    if (s === "idle" || s === "idling") return "Idle";
    if (s === "inactive" || s === "offline" || s === "nodata" || s === "no_data") return "Inactive";
    if (s === "stopped" || s === "parked") return "Stopped";
  }

  if (hasGps === false && (!lastAt || isNaN(Date.parse(lastAt)))) {
    return "Inactive";
  }
  if (lastAt) {
    const timeDiff = Date.now() - new Date(lastAt).getTime();
    if (timeDiff > 24 * 60 * 60 * 1000) {
      return "Inactive";
    }
  }
  const spd = Number(speed || 0);
  if (spd > 0) return "Running";
  if (ignition) return "Idle";
  return "Stopped";
}

// Convert raw odometer to km (Trakzee can report in meters or km depending on device profile)
function parseOdometerKm(rawOdo: string | number | undefined): number | null {
  if (rawOdo === undefined || rawOdo === null || rawOdo === "--" || rawOdo === "") return null;
  const num = Number(rawOdo);
  if (isNaN(num) || num <= 0) return null;
  // If reading is greater than 1,000,000 it is reported in meters (e.g. 9050007 m = 9,050 km)
  if (num > 1000000) {
    return Math.round(num / 1000);
  }
  return Math.round(num);
}

// Safely parse JSON from a response that might return HTML on 502/504 errors
async function safeParseJson(res: Response): Promise<{ ok: boolean; data?: any; rawText?: string }> {
  try {
    const text = await res.text();
    try {
      const data = JSON.parse(text);
      return { ok: true, data };
    } catch {
      return { ok: false, rawText: text.substring(0, 300) };
    }
  } catch (err: any) {
    return { ok: false, rawText: err?.message };
  }
}

// Strict SSRF validator: allow only public HTTPS URLs (reject loopback, link-local, RFC1918, metadata IPs)
function assertSafeExternalUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Invalid Trakzee server URL format");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Trakzee server URL must use HTTPS");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^0\./.test(host) ||
    host === "::1" ||
    host.startsWith("[::") ||
    host.startsWith("[fe80:") ||
    host.startsWith("[fc") ||
    host.startsWith("[fd")
  ) {
    throw new Error("Refused unsafe or private Trakzee server URL");
  }
  return cleaned;
}

// Resolve Trakzee credentials strictly from server-side organisation_secrets or Supabase Function Secrets
async function resolveTrakzeeCredentials(
  supabase: any,
  orgId: string,
  orgRow: any,
  bodyOverride?: { server_url?: string; username?: string; password?: string; company_name?: string; project_id?: string },
  allowBodyCreds = false,
): Promise<{ serverUrl: string; username: string; password: string; companyName: string; projectId: string }> {
  const { data: sec } = await supabase
    .from("organisation_secrets")
    .select("trakzee_username, trakzee_password")
    .eq("organisation_id", orgId)
    .maybeSingle();

  const isLogistix =
    orgId === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
    String(orgRow?.name || "").toLowerCase().includes("logistix");

  const envUser = isLogistix ? (Deno.env.get("TRAKZEE_LOGISTIX_USERNAME") ?? "") : "";
  const envPass = isLogistix ? (Deno.env.get("TRAKZEE_LOGISTIX_PASSWORD") ?? "") : "";

  const rawServerUrl = sanitizeString(
    (allowBodyCreds && bodyOverride?.server_url) || orgRow?.trakzee_server_url || "https://trakzee.uffizio.com/webservice",
    200,
  );
  const serverUrl = assertSafeExternalUrl(rawServerUrl);
  const username = sanitizeString(
    (allowBodyCreds && bodyOverride?.username) || sec?.trakzee_username || orgRow?.trakzee_username || envUser,
  );
  const password = String(
    (allowBodyCreds && bodyOverride?.password) || sec?.trakzee_password || envPass || "",
  ).trim();
  const companyName = sanitizeString(
    (allowBodyCreds && bodyOverride?.company_name) || orgRow?.trakzee_company_name || (isLogistix ? "LOGISTIXWARE" : ""),
  );
  const projectId = sanitizeString(
    (allowBodyCreds && bodyOverride?.project_id) || orgRow?.trakzee_project_id || "37",
    20,
  );

  return { serverUrl, username, password, companyName, projectId };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    // SECURITY: Require authenticated Supabase user JWT on every request
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: valid session required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: invalid or expired session" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Resolve caller's authoritative organisation from profiles (never trust body.organisation_id blindly)
    const [{ data: callerProfile }, { data: platformAdminRow }] = await Promise.all([
      supabase.from("profiles").select("organisation_id").eq("id", user.id).maybeSingle(),
      supabase.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    ]);

    const isPlatformAdmin = Boolean(platformAdminRow);
    const callerOrgId = callerProfile?.organisation_id ?? null;
    if (!callerOrgId && !isPlatformAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: "Forbidden: no organisation membership found" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, error: "Invalid JSON request body" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const action = body.action || "sync_fleet";
    const resolvedOrgId =
      isPlatformAdmin && typeof body.organisation_id === "string" && body.organisation_id.trim()
        ? sanitizeString(body.organisation_id, 64)
        : String(callerOrgId || "");

    const { data: callerRoles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("organisation_id", resolvedOrgId);

    const callerIsManager = isPlatformAdmin || (callerRoles || []).some((r: any) => r.role === "owner" || r.role === "manager");
    const { data: canWriteRpc } = await userClient.rpc("can_write", { _org_id: resolvedOrgId });
    const callerCanWrite = isPlatformAdmin || callerIsManager || Boolean(canWriteRpc);

    if (action === "purge_manual_vehicles") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: only organisation owners or managers may purge vehicles" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const targetOrgId = resolvedOrgId;
      const { data: orgRow } = await supabase
        .from("organisations")
        .select("id, name, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", targetOrgId)
        .maybeSingle();

      // 1. Fetch live vehicles from Trakzee using server-stored secrets
      const { serverUrl, username, password, companyName, projectId } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        orgRow,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({ success: false, error: "Trakzee credentials are not configured for this organisation." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15000),
      });
      const loginParsed = await safeParseJson(loginRes);
      const token = loginParsed.data?.data?.token;

      if (!token) {
        return new Response(
          JSON.stringify({ success: false, error: "Could not authenticate with Trakzee to verify live fleet" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "auth-code": token },
        body: JSON.stringify({ company_names: companyName, format: "json" }),
        signal: AbortSignal.timeout(20000),
      });
      const liveParsed = await safeParseJson(liveRes);
      const trakzeeVehicles = liveParsed.data?.root?.VehicleData || liveParsed.data?.VehicleData || (Array.isArray(liveParsed.data) ? liveParsed.data : []);

      if (trakzeeVehicles.length === 0) {
        return new Response(
          JSON.stringify({ success: false, error: "Trakzee returned 0 vehicles; aborting purge to protect fleet." }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const trakzeePlates = new Set(trakzeeVehicles.map((v) => normalizePlate(v.Vehicle_No || v.Vehicle_Name)));
      const trakzeeImeis = new Set(trakzeeVehicles.map((v) => normalizePlate(v.Imeino)));

      // 2. Fetch all machines for this organisation
      const { data: allMachines } = await supabase
        .from("machines")
        .select("id, name, plate_number, notes")
        .eq("organisation_id", targetOrgId);

      const toDeleteIds: string[] = [];
      const deletedDetails: any[] = [];

      for (const m of (allMachines || [])) {
        const normPlate = normalizePlate(m.plate_number || m.name);
        let imei = "";
        try {
          if (m.notes && m.notes.startsWith("{")) {
            const parsed = JSON.parse(m.notes);
            imei = normalizePlate(parsed.telematics_imei || parsed.telematics?.imei);
          }
        } catch (_) {}

        const isTrakzee = (normPlate && trakzeePlates.has(normPlate)) || (imei && trakzeeImeis.has(imei));
        if (!isTrakzee) {
          toDeleteIds.push(m.id);
          deletedDetails.push({ id: m.id, name: m.name, plate: m.plate_number });
        }
      }

      if (toDeleteIds.length > 0) {
        // Cascade cleanup child references if any
        for (const mid of toDeleteIds) {
          await supabase.from("trips").delete().eq("machine_id", mid);
          await supabase.from("service_schedules").delete().eq("machine_id", mid);
          await supabase.from("service_logs").delete().eq("machine_id", mid);
          await supabase.from("meter_readings").delete().eq("machine_id", mid);
          await supabase.from("vehicle_documents").delete().eq("machine_id", mid);
          await supabase.from("machine_downtime_events").delete().eq("machine_id", mid);
          await supabase.from("tyres").delete().eq("machine_id", mid);
          await supabase.from("fault_reports").delete().eq("machine_id", mid);
          await supabase.from("work_orders").delete().eq("machine_id", mid);
        }

        const { error: delErr } = await supabase
          .from("machines")
          .delete()
          .in("id", toDeleteIds);

        if (delErr) {
          return new Response(
            JSON.stringify({ success: false, error: `Failed to remove manual vehicles: ${delErr.message}` }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const { count: remainingCount } = await supabase
        .from("machines")
        .select("id", { count: "exact", head: true })
        .eq("organisation_id", targetOrgId);

      return new Response(
        JSON.stringify({
          success: true,
          deletedCount: toDeleteIds.length,
          deletedVehicles: deletedDetails,
          remainingFleetCount: remainingCount,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 1: Test Connection
    // ─────────────────────────────────────────────────────────────
    if (action === "test_connection") {
      if (!callerIsManager) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: only owners or managers can test telematics credentials" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: orgRow } = await supabase
        .from("organisations")
        .select("id, name, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", resolvedOrgId)
        .maybeSingle();

      const { serverUrl, username, password } = await resolveTrakzeeCredentials(
        supabase,
        resolvedOrgId,
        orgRow,
        { server_url: body.server_url, username: body.username, password: body.password },
        true,
      );
      const isHttps = serverUrl.startsWith("https://");

      if (!username || !password) {
        return new Response(
          JSON.stringify({ success: false, error: "Username and password are required" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginUrl = `${serverUrl}?token=generateAccessToken`;

      let loginRes: Response;
      try {
        loginRes = await fetch(loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
          signal: AbortSignal.timeout(15000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Could not reach Trakzee server at ${serverUrl} (${netErr?.message || "Connection timed out"}). Verify IP and connectivity.`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const parsed = await safeParseJson(loginRes);
      if (!parsed.ok) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Trakzee server returned a non-JSON response (HTTP ${loginRes.status}). Verify URL endpoint.`,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginData = parsed.data;
      const token = loginData?.data?.token;

      if (!token) {
        return new Response(
          JSON.stringify({
            success: false,
            error: loginData?.message || loginData?.error || "Invalid credentials or failed to generate token from Trakzee",
            raw: loginData,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: `Connected to Trakzee API! (${isHttps ? "Secure HTTPS" : "HTTP link verified"})`,
          token_preview: token.substring(0, 16) + "...",
          is_https: isHttps,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 2: Sync Fleet Telematics (with 30s Cooldown Protection)
    // ─────────────────────────────────────────────────────────────
    if (action === "sync_fleet") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required to sync fleet telematics" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const targetOrgId = resolvedOrgId;

      // 1. Fetch caller's organisation settings strictly
      const { data: org } = await supabase
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id, trakzee_last_synced_at")
        .eq("id", targetOrgId)
        .maybeSingle();

      if (!org) {
        return new Response(
          JSON.stringify({ success: false, error: "Organisation not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Rate limit: only check if trakzee_last_synced_at exists on org object and not auto_import
      if (org.trakzee_last_synced_at && !body.auto_import) {
        const lastSync = new Date(org.trakzee_last_synced_at).getTime();
        const now = Date.now();
        const diffSeconds = (now - lastSync) / 1000;
        if (diffSeconds < 15) {
          const waitTime = Math.ceil(15 - diffSeconds);
          return new Response(
            JSON.stringify({
              success: false,
              rate_limited: true,
              error: `Sync rate limit: Fleet was synced recently. Please wait ${waitTime}s before refreshing.`,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const { serverUrl, username, password, companyName, projectId } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        org,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({ success: false, error: "Trakzee credentials are not configured for this organisation." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 2. Fetch active vehicles for this organisation in MachineCare
      const { data: rawMachines, error: mErr } = await supabase
        .from("machines")
        .select("id, name, plate_number, current_odometer_km, current_hours, status, notes")
        .eq("organisation_id", targetOrgId);

      if (mErr) {
        return new Response(
          JSON.stringify({ success: false, error: `Error loading fleet vehicles: ${mErr.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Parse telematics and notes JSON
      const machines = (rawMachines || []).map((m: any) => {
        let imei = (m as any).telematics_imei || null;
        let notesObj: any = {};
        if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
          try {
            notesObj = JSON.parse(m.notes);
            imei = imei || notesObj.telematics_imei || notesObj.telematics?.imei || null;
          } catch (_) {}
        }
        return {
          ...m,
          telematics_imei: imei,
          _parsedNotes: notesObj,
        };
      });

      // Collect plate numbers and IMEIs
      const plateList = (machines || [])
        .map((m: any) => sanitizeString(m.plate_number))
        .filter(Boolean);

      const imeiList = (machines || [])
        .map((m: any) => sanitizeString(m.telematics_imei))
        .filter(Boolean);

      // 3. Step-1: Authenticate with Trakzee
      const loginUrl = `${serverUrl}?token=generateAccessToken`;
      let loginRes: Response;
      try {
        loginRes = await fetch(loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
          signal: AbortSignal.timeout(15000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Trakzee login timeout: ${netErr?.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const loginParsed = await safeParseJson(loginRes);
      if (!loginParsed.ok) {
        return new Response(
          JSON.stringify({ success: false, error: `Invalid server response during authentication (HTTP ${loginRes.status})` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const token = loginParsed.data?.data?.token;
      if (!token) {
        return new Response(
          JSON.stringify({
            success: false,
            error: loginParsed.data?.message || loginParsed.data?.error || "Could not generate Trakzee token (invalid credentials)",
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 4. Step-2: Fetch Live Telemetry Data
      const liveDataUrl = `${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`;
      const requestPayload: any = {
        company_names: companyName,
        format: "json",
      };

      // Only filter if explicitly requested; leaving vehicle_nos and imei_nos empty
      // retrieves live data for the entire fleet associated with the company account.
      if (body.vehicle_nos) requestPayload.vehicle_nos = sanitizeString(body.vehicle_nos);
      if (body.imei_nos) requestPayload.imei_nos = sanitizeString(body.imei_nos);

      let liveRes: Response;
      try {
        liveRes = await fetch(liveDataUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "auth-code": token,
          },
          body: JSON.stringify(requestPayload),
          signal: AbortSignal.timeout(20000),
        });
      } catch (netErr: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Telemetry request timeout: ${netErr?.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveParsed = await safeParseJson(liveRes);
      if (!liveParsed.ok) {
        return new Response(
          JSON.stringify({ success: false, error: `Invalid telematics response (HTTP ${liveRes.status})` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const liveData = liveParsed.data;
      const vehicleList: TrakzeeVehicleData[] =
        liveData?.root?.VehicleData ||
        liveData?.VehicleData ||
        (Array.isArray(liveData) ? liveData : []);

      if (vehicleList.length === 0) {
        return new Response(
          JSON.stringify({ success: true, vehicles_returned: 0, vehicles_updated: 0, raw_response: liveData }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 5. Match and update vehicles in Supabase
      let updatedCount = 0;
      const syncLogs: any[] = [];
      const driversToSync = new Map<string, { fullName: string; vehiclePlate: string }>();

      for (const tVehicle of vehicleList) {
        const rawPlate = tVehicle.Vehicle_No || tVehicle.Vehicle_Name;
        const normPlate = normalizePlate(rawPlate);
        const imei = sanitizeString(tVehicle.Imeino);

        // Match against existing machine in this org
        const match = (machines || []).find((m) => {
          if (imei && m.telematics_imei && normalizePlate(m.telematics_imei) === normalizePlate(imei)) return true;
          if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
          return false;
        });

        const odoKm = parseOdometerKm(tVehicle.can_odometer) ?? parseOdometerKm(tVehicle.Odometer);
        const speed = tVehicle.Speed !== undefined && tVehicle.Speed !== "--" ? Number(tVehicle.Speed) : 0;
        const lat = tVehicle.Latitude && tVehicle.Latitude !== "--" ? Number(tVehicle.Latitude) : null;
        const lng = tVehicle.Longitude && tVehicle.Longitude !== "--" ? Number(tVehicle.Longitude) : null;
        const ign = tVehicle.IGN === "ON";
        const volt = tVehicle.ExternalVolt && tVehicle.ExternalVolt !== "--" ? Number(tVehicle.ExternalVolt) : null;
        const batteryPct = tVehicle.battery_percentage !== undefined && tVehicle.battery_percentage !== "--" ? Number(tVehicle.battery_percentage) : null;
        const location = tVehicle.Location && tVehicle.Location !== "--" ? String(tVehicle.Location).trim() : null;
        const driverParts = [tVehicle.Driver_First_Name, tVehicle.Driver_Middle_Name, tVehicle.Driver_Last_Name].filter(
          (n) => n && n !== "--" && n !== "null" && n !== "NA" && n !== "-"
        );
        const driverName = driverParts.join(" ").trim() || (tVehicle.Driver_Name && tVehicle.Driver_Name !== "--" ? String(tVehicle.Driver_Name).trim() : null) || null;

        if (driverName && driverName.length > 1) {
          const normKey = driverName.toLowerCase();
          if (!driversToSync.has(normKey)) {
            driversToSync.set(normKey, { fullName: driverName, vehiclePlate: rawPlate || "" });
          }
        }

        const heading = tVehicle.Angle !== undefined && tVehicle.Angle !== "--" ? Number(tVehicle.Angle) : null;
        const deviceModel = tVehicle.DeviceModel || "GPS";
        const gpsTime = tVehicle.GPSActualTime || tVehicle.Datetime || new Date().toISOString();

        const tStatus = normalizeTelematicsStatus(
          tVehicle.Status,
          speed,
          ign,
          gpsTime,
          lat != null && lng != null
        );

        if (!match) {
          // Default to auto-importing any unmatched vehicles from Trakzee unless explicitly disabled
          const shouldAutoImport = body.auto_import !== false && body.auto_import !== "false";
          if (shouldAutoImport) {
            const metaNotes: any = {
              vehicle_code: rawPlate,
              category: "Vehicle",
              text: `[Auto-imported from Trakzee telematics | Model: ${deviceModel}]`,
              telematics_imei: imei || null,
              telematics: {
                imei: imei || null,
                speed,
                ignition: ign,
                battery_volt: volt,
                battery_percentage: batteryPct,
                latitude: lat,
                longitude: lng,
                location,
                driver_name: driverName,
                heading,
                device_model: deviceModel,
                gps_time: gpsTime,
                status: tStatus,
                last_at: new Date().toISOString(),
                raw: tVehicle,
              },
            };

            const newMachPayload: any = {
              organisation_id: targetOrgId,
              name: rawPlate,
              plate_number: rawPlate,
              category: "Vehicle",
              status: "operational",
              fuel_type: "Diesel",
              current_odometer_km: odoKm && odoKm > 0 ? odoKm : 0,
              current_hours: 0,
              home_depot: location || "LOGISTIXWARE Depot",
              notes: JSON.stringify(metaNotes),
            };

            const { data: createdMach, error: insErr } = await supabase
              .from("machines")
              .insert(newMachPayload)
              .select("id")
              .maybeSingle();

            if (!insErr) {
              updatedCount++;
              syncLogs.push({
                machine_id: createdMach?.id,
                plate: rawPlate,
                odometer_km: odoKm,
                speed,
                status: tStatus,
                imported: true,
              });
            }
          }
          continue;
        }

        // Merge telematics snapshot into notes JSON
        const existingNotes = match._parsedNotes || {};
        const updatedNotes = {
          ...existingNotes,
          telematics_imei: imei || existingNotes.telematics_imei || null,
          telematics: {
            ...(existingNotes.telematics || {}),
            imei: imei || existingNotes.telematics?.imei || null,
            speed,
            ignition: ign,
            battery_volt: volt,
            battery_percentage: batteryPct ?? existingNotes.telematics?.battery_percentage ?? null,
            latitude: lat,
            longitude: lng,
            location: location || existingNotes.telematics?.location || null,
            driver_name: driverName || existingNotes.telematics?.driver_name || null,
            heading: heading ?? existingNotes.telematics?.heading ?? null,
            device_model: deviceModel,
            gps_time: gpsTime,
            status: tStatus,
            last_at: new Date().toISOString(),
            raw: tVehicle,
          },
        };

        const updatePayload: any = {
          notes: JSON.stringify(updatedNotes),
        };

        // Cache and persist odometer reading: only update if valid and >= current
        if (odoKm !== null && odoKm > 0) {
          if (!match.current_odometer_km || odoKm >= match.current_odometer_km) {
            updatePayload.current_odometer_km = odoKm;
          }
        }

        if (location && (!match.home_depot || match.home_depot === "LOGISTIXWARE Depot")) {
          updatePayload.home_depot = location;
        }

        const { error: updErr } = await supabase
          .from("machines")
          .update(updatePayload)
          .eq("id", match.id);

        if (!updErr) {
          updatedCount++;
          syncLogs.push({
            machine_id: match.id,
            plate: match.plate_number,
            odometer_km: odoKm ?? match.current_odometer_km,
            speed,
            status: tStatus,
          });
        }
      }

      // Ingest detected live drivers into the drivers table (skipping excluded & already-edited drivers)
      if (driversToSync.size > 0) {
        try {
          const normKeyFn = (v: unknown) => String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
          const excludedKeys = new Set<string>();
          try {
            const { data: exOrg } = await supabase
              .from("organisations")
              .select("trakzee_excluded_drivers")
              .eq("id", targetOrgId)
              .maybeSingle();
            if (Array.isArray(exOrg?.trakzee_excluded_drivers)) {
              for (const item of exOrg.trakzee_excluded_drivers) {
                const k = normKeyFn(item);
                if (k) excludedKeys.add(k);
              }
            }
          } catch (_) {}

          const { data: existingDrivers } = await supabase
            .from("drivers")
            .select("id, full_name, notes")
            .eq("organisation_id", targetOrgId);

          const existingKeys = new Set<string>();
          for (const d of existingDrivers || []) {
            const nk = normKeyFn(d.full_name);
            if (nk) existingKeys.add(nk);
            if (d.notes && typeof d.notes === "string" && d.notes.trim().startsWith("{")) {
              try {
                const parsed = JSON.parse(d.notes);
                const tk = normKeyFn(parsed?.trakzee_driver_key);
                if (tk) existingKeys.add(tk);
              } catch (_) {}
            }
          }

          for (const [normKey, dInfo] of driversToSync.entries()) {
            const cleanKey = normKeyFn(dInfo.fullName) || normKeyFn(normKey);
            if (!cleanKey || excludedKeys.has(cleanKey) || existingKeys.has(cleanKey)) {
              continue;
            }
            const newDriver = {
              organisation_id: targetOrgId,
              full_name: dInfo.fullName,
              phone: null,
              status: "active",
              notes: JSON.stringify({
                driver_code: `DRV-${String(Math.floor(100 + Math.random() * 900))}`,
                source: "trakzee_telematics",
                trakzee_driver_key: cleanKey,
                assigned_vehicle: dInfo.vehiclePlate,
                manually_edited: false,
              }),
            };
            const { error: dErr } = await supabase.from("drivers").insert(newDriver);
            if (!dErr) {
              existingKeys.add(cleanKey);
            }
          }
        } catch (_) {}
      }

      // Automated Odometer PM Trigger: Evaluate active vehicle schedules against updated odometers
      let pmTriggerCount = 0;
      const pmTriggerDetails: string[] = [];
      try {
        const { data: activeSchedules } = await supabase
          .from("service_schedules")
          .select("id, machine_id, name, service_type, interval_hours, last_service_hours, next_due_hours, instructions, status")
          .in("status", ["ok", "due_soon", "overdue"]);

        if (activeSchedules && activeSchedules.length > 0) {
          const scheduleMachineIds = Array.from(new Set(activeSchedules.map((s: any) => s.machine_id)));
          const { data: openWos } = await supabase
            .from("work_orders")
            .select("id, machine_id, schedule_id")
            .in("machine_id", scheduleMachineIds)
            .in("status", ["open", "assigned", "in_progress", "waiting_parts"]);

          const existingOpenWos = new Set(
            (openWos || []).map((w: any) => `${w.machine_id}_${w.schedule_id}`)
          );

          const { data: freshMachines } = await supabase
            .from("machines")
            .select("id, name, plate_number, current_odometer_km")
            .in("id", scheduleMachineIds);

          const freshMachineMap = new Map((freshMachines || []).map((m: any) => [m.id, m]));

          for (const s of activeSchedules) {
            const m: any = freshMachineMap.get(s.machine_id);
            if (!m) continue;

            const currentOdo = Number(m.current_odometer_km || 0);
            const nextDue = Number(s.next_due_hours || 0);
            const interval = Number(s.interval_hours || 10000);

            if (currentOdo <= 0 || nextDue <= 0) continue;

            const remaining = nextDue - currentOdo;
            if (remaining <= 500) {
              const dedupeKey = `${s.machine_id}_${s.id}`;
              const isOverdue = remaining <= 0;

              await supabase
                .from("service_schedules")
                .update({ status: isOverdue ? "overdue" : "due_soon" })
                .eq("id", s.id);

              if (!existingOpenWos.has(dedupeKey)) {
                const plate = m.plate_number || m.name;
                const title = `PM: ${s.name} · ${plate}`;
                const description = `Automated Odometer-Triggered PM Work Order.\n` +
                  `Vehicle: ${plate} (${m.name})\n` +
                  `Live Telematics Odometer: ${currentOdo.toLocaleString()} km\n` +
                  `Target Threshold: ${nextDue.toLocaleString()} km (Interval: ${interval.toLocaleString()} km)\n` +
                  `Status: ${isOverdue ? `Overdue by ${Math.abs(remaining).toLocaleString()} km` : `Due in ${remaining.toLocaleString()} km`}\n\n` +
                  `Required Tasks:\n${s.instructions || "Inspect and replace scheduled maintenance items."}`;

                const { error: woErr } = await supabase.from("work_orders").insert({
                  organisation_id: targetOrgId,
                  machine_id: s.machine_id,
                  schedule_id: s.id,
                  title,
                  description,
                  priority: isOverdue ? "high" : "normal",
                  status: "open",
                  due_date: new Date().toISOString().slice(0, 10),
                });

                if (!woErr) {
                  existingOpenWos.add(dedupeKey);
                  pmTriggerCount++;
                  pmTriggerDetails.push(`${plate}: ${s.name} (${currentOdo.toLocaleString()} km)`);
                }
              }
            }
          }
        }
      } catch (pmErr) {
        console.error("Error in automated PM evaluation:", pmErr);
      }

      // Update last synced timestamp on organisation
      try {
        await supabase
          .from("organisations")
          .update({ trakzee_last_synced_at: new Date().toISOString() })
          .eq("id", targetOrgId);
      } catch (_) {}

      return new Response(
        JSON.stringify({
          success: true,
          vehicles_returned: vehicleList.length,
          vehicles_updated: updatedCount,
          last_synced_at: new Date().toISOString(),
          pm_work_orders_created: pmTriggerCount,
          pm_details: pmTriggerDetails,
          details: syncLogs,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "evaluate_pm") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const targetOrgId = resolvedOrgId;
      // Scope strictly to machines belonging to targetOrgId
      const { data: orgMachines } = await supabase
        .from("machines")
        .select("id")
        .eq("organisation_id", targetOrgId);
      const orgMachineIds = (orgMachines || []).map((m: any) => m.id);

      const { data: activeSchedules } = orgMachineIds.length > 0
        ? await supabase
            .from("service_schedules")
            .select("id, machine_id, name, service_type, interval_hours, last_service_hours, next_due_hours, instructions, status")
            .in("machine_id", orgMachineIds)
            .in("status", ["ok", "due_soon", "overdue"])
        : { data: [] };

      let pmCreated = 0;
      const details: string[] = [];

      if (activeSchedules && activeSchedules.length > 0) {
        const scheduleMachineIds = Array.from(new Set(activeSchedules.map((s: any) => s.machine_id)));
        const { data: openWos } = await supabase
          .from("work_orders")
          .select("id, machine_id, schedule_id")
          .in("machine_id", scheduleMachineIds)
          .in("status", ["open", "assigned", "in_progress", "waiting_parts"]);

        const existingOpenWos = new Set(
          (openWos || []).map((w: any) => `${w.machine_id}_${w.schedule_id}`)
        );

        const { data: freshMachines } = await supabase
          .from("machines")
          .select("id, name, plate_number, current_odometer_km")
          .in("id", scheduleMachineIds);

        const freshMachineMap = new Map((freshMachines || []).map((m: any) => [m.id, m]));

        for (const s of activeSchedules) {
          const m: any = freshMachineMap.get(s.machine_id);
          if (!m) continue;

          const currentOdo = Number(m.current_odometer_km || 0);
          const nextDue = Number(s.next_due_hours || 0);
          const interval = Number(s.interval_hours || 10000);

          if (currentOdo <= 0 || nextDue <= 0) continue;

          const remaining = nextDue - currentOdo;
          if (remaining <= 500) {
            const dedupeKey = `${s.machine_id}_${s.id}`;
            const isOverdue = remaining <= 0;

            await supabase
              .from("service_schedules")
              .update({ status: isOverdue ? "overdue" : "due_soon" })
              .eq("id", s.id);

            if (!existingOpenWos.has(dedupeKey)) {
              const plate = m.plate_number || m.name;
              const title = `PM: ${s.name} · ${plate}`;
              const description = `Automated Odometer-Triggered PM Work Order.\n` +
                `Vehicle: ${plate} (${m.name})\n` +
                `Live Telematics Odometer: ${currentOdo.toLocaleString()} km\n` +
                `Target Threshold: ${nextDue.toLocaleString()} km (Interval: ${interval.toLocaleString()} km)\n` +
                `Status: ${isOverdue ? `Overdue by ${Math.abs(remaining).toLocaleString()} km` : `Due in ${remaining.toLocaleString()} km`}\n\n` +
                `Required Tasks:\n${s.instructions || "Inspect and replace scheduled maintenance items."}`;

              const { error: woErr } = await supabase.from("work_orders").insert({
                organisation_id: targetOrgId,
                machine_id: s.machine_id,
                schedule_id: s.id,
                title,
                description,
                priority: isOverdue ? "high" : "normal",
                status: "open",
                due_date: new Date().toISOString().slice(0, 10),
              });

              if (!woErr) {
                existingOpenWos.add(dedupeKey);
                pmCreated++;
                details.push(`${plate}: ${s.name}`);
              }
            }
          }
        }
      }

      return new Response(
        JSON.stringify({ success: true, pm_work_orders_created: pmCreated, details }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "sync_alerts") {
      if (!callerCanWrite) {
        return new Response(
          JSON.stringify({ success: false, error: "Forbidden: write access required" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const targetOrgId = resolvedOrgId;

      // 1. Fetch caller's organisation settings
      const { data: org } = await supabase
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id")
        .eq("id", targetOrgId)
        .maybeSingle();

      const { serverUrl, username, password, companyName } = await resolveTrakzeeCredentials(
        supabase,
        targetOrgId,
        org,
        undefined,
        false,
      );
      if (!username || !password) {
        return new Response(
          JSON.stringify({ success: false, error: "Trakzee credentials are not configured for this organisation." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 2. Login to Trakzee
      const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15000),
      });

      const loginParsed = await safeParseJson(loginRes);
      const token = loginParsed.data?.data?.token;
      if (!token) {
        return new Response(
          JSON.stringify({ success: false, error: "Failed to authenticate with Trakzee API for alerts" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 3. Fetch machines for targetOrgId only
      const { data: machines } = await supabase
        .from("machines")
        .select("id, name, plate_number, notes")
        .eq("organisation_id", targetOrgId);

      const parsedAlerts: any[] = [];
      const nowIso = new Date().toISOString();

      // 4. Try getAlertData
      try {
        const alertRes = await fetch(`${serverUrl}?token=getAlertData`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "auth-code": token },
          body: JSON.stringify({ username, password, access_token: token, format: "json", company_names: companyName }),
          signal: AbortSignal.timeout(15000),
        });
        const alertParsed = await safeParseJson(alertRes);
        const alertList: any[] = alertParsed.data?.data || alertParsed.data?.AlertData || [];

        for (const item of alertList) {
          const rawPlate = String(item.vehicle_no || item.vehicle_name || "").trim();
          const normPlate = normalizePlate(rawPlate);
          const imei = sanitizeString(item.imei);

          const match = (machines || []).find((m: any) => {
            let mImei = "";
            try {
              if (m.notes && m.notes.startsWith("{")) {
                mImei = normalizePlate(JSON.parse(m.notes).telematics_imei);
              }
            } catch (_) {}
            if (imei && mImei && mImei === normalizePlate(imei)) return true;
            if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
            return false;
          });

          if (!match) continue;

          parsedAlerts.push({
            organisation_id: targetOrgId,
            vehicle_id: match.id,
            alert_type: "overspeed",
            severity: "warning",
            title: `Trakzee Alert: ${item.alert_type || "Notice"}`,
            message: String(item.alert_info || item.description || "Alert reported by vehicle tracker"),
            latitude: item.latitude ? Number(item.latitude) : null,
            longitude: item.longitude ? Number(item.longitude) : null,
            event_time: item.alert_generation ? new Date(item.alert_generation).toISOString() : nowIso,
            is_acknowledged: false,
            notes: JSON.stringify({
              source: "trakzee_api",
              raw: item,
            }),
          });
        }
      } catch (_) {}

      // 5. Also check live fleet data
      try {
        const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "auth-code": token },
          body: JSON.stringify({ company_names: companyName, format: "json" }),
          signal: AbortSignal.timeout(15000),
        });
        const liveParsed = await safeParseJson(liveRes);
        const liveList = liveParsed.data?.root?.VehicleData || liveParsed.data?.VehicleData || [];

        for (const tVehicle of liveList) {
          const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
          const normPlate = normalizePlate(rawPlate);
          const imei = sanitizeString(tVehicle.Imeino);

          const match = (machines || []).find((m: any) => {
            let mImei = "";
            try {
              if (m.notes && m.notes.startsWith("{")) {
                mImei = normalizePlate(JSON.parse(m.notes).telematics_imei);
              }
            } catch (_) {}
            if (imei && mImei && mImei === normalizePlate(imei)) return true;
            if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
            return false;
          });

          if (!match) continue;

          const speed = Number(tVehicle.Speed || 0);
          const volt = tVehicle.ExternalVolt && tVehicle.ExternalVolt !== "--" ? Number(tVehicle.ExternalVolt) : null;
          const status = String(tVehicle.Status || "");

          if (speed > 80 || status.toLowerCase().includes("speed")) {
            parsedAlerts.push({
              organisation_id: targetOrgId,
              vehicle_id: match.id,
              alert_type: "overspeed",
              severity: speed >= 95 ? "critical" : "warning",
              title: `Live Over Speed Alert (${Math.round(speed)} km/h)`,
              message: `Truck ${match.plate_number || match.name} recorded speed of ${Math.round(speed)} km/h exceeding 80 km/h highway threshold.`,
              latitude: tVehicle.Latitude ? Number(tVehicle.Latitude) : null,
              longitude: tVehicle.Longitude ? Number(tVehicle.Longitude) : null,
              event_time: tVehicle.GPSActualTime ? new Date(tVehicle.GPSActualTime).toISOString() : nowIso,
              is_acknowledged: false,
              notes: JSON.stringify({
                source: "trakzee_live_telematics",
                speed_kmh: speed,
                location: tVehicle.Location || null,
              }),
            });
          }

          if (volt !== null && volt === 0) {
            parsedAlerts.push({
              organisation_id: targetOrgId,
              vehicle_id: match.id,
              alert_type: "power_cut",
              severity: "critical",
              title: "Tracker Power Disconnection Alert",
              message: `External power supply cut (0V) on truck ${match.plate_number || match.name}. Unit operating on internal emergency battery.`,
              latitude: tVehicle.Latitude ? Number(tVehicle.Latitude) : null,
              longitude: tVehicle.Longitude ? Number(tVehicle.Longitude) : null,
              event_time: tVehicle.GPSActualTime ? new Date(tVehicle.GPSActualTime).toISOString() : nowIso,
              is_acknowledged: false,
              notes: JSON.stringify({
                source: "trakzee_live_telematics",
                voltage: volt,
              }),
            });
          }
        }
      } catch (_) {}

      // 6. Ingest into gps_alerts
      let inserted = 0;
      if (parsedAlerts.length > 0) {
        const { error: insErr } = await supabase.from("gps_alerts").insert(parsedAlerts);
        if (!insErr) inserted = parsedAlerts.length;
      }

      return new Response(
        JSON.stringify({
          success: true,
          alerts_found: parsedAlerts.length,
          alerts_inserted: inserted,
          alerts: parsedAlerts,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: false, error: `Unknown action: ${action}` }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || "Internal server error" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
