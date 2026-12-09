/**
 * Trakzee Telematics & GPS Tracking Service
 * Coordinates live telemetry sync between MachineCare and Trakzee for Logistixwave Tanzania.
 * Includes security hardening: password masking, input sanitization, and edge function proxy.
 */

import { supabase } from "@/integrations/supabase/client";
import {
  normalizeTelematicsStatus,
  generateDriverCode,
  cleanDriverName,
  normalizeTrakzeeDriverKey,
  parseMachine,
  SAFE_MACHINE_COLUMNS,
  type TelematicsStatus,
} from "@/lib/fleet-metadata";

const EXCLUDED_DRIVERS_STORAGE_PREFIX = "mc_trakzee_deleted_drivers_";
let orgExcludedColumnAvailable: boolean | null = null;

function isLogistixwareOrganisation(orgId?: string | null, orgName?: string | null): boolean {
  return (
    orgId === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
    Boolean(orgName && orgName.toLowerCase().includes("logistix"))
  );
}

function readLocalExcludedDrivers(organisationId: string): string[] {
  if (typeof window === "undefined" || !organisationId) return [];
  try {
    const raw = localStorage.getItem(`${EXCLUDED_DRIVERS_STORAGE_PREFIX}${organisationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((n) => normalizeTrakzeeDriverKey(String(n))).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function writeLocalExcludedDrivers(organisationId: string, names: Iterable<string>): void {
  if (typeof window === "undefined" || !organisationId) return;
  try {
    const unique = Array.from(new Set(Array.from(names).map((n) => normalizeTrakzeeDriverKey(n)).filter(Boolean)));
    localStorage.setItem(`${EXCLUDED_DRIVERS_STORAGE_PREFIX}${organisationId}`, JSON.stringify(unique));
  } catch {
    // Ignore storage quota errors
  }
}

function extractDriverNoteMeta(notes?: string | null): {
  source?: string | null;
  trakzee_driver_key?: string | null;
  manually_edited?: boolean;
  deleted_in_machinecare?: boolean;
  trakzee_excluded?: boolean;
} {
  if (!notes || typeof notes !== "string" || !notes.trim().startsWith("{")) return {};
  try {
    const parsed = JSON.parse(notes);
    return {
      source: parsed.source ?? null,
      trakzee_driver_key: parsed.trakzee_driver_key ? normalizeTrakzeeDriverKey(parsed.trakzee_driver_key) : null,
      manually_edited: Boolean(parsed.manually_edited),
      deleted_in_machinecare: Boolean(parsed.deleted_in_machinecare),
      trakzee_excluded: Boolean(parsed.trakzee_excluded),
    };
  } catch {
    return {};
  }
}

export function isDeletedDriverRecord(raw?: { status?: string | null; notes?: string | null } | null): boolean {
  if (!raw) return false;
  if (String(raw.status || "").toLowerCase().trim() === "deleted") return true;
  const meta = extractDriverNoteMeta(raw.notes);
  return Boolean(meta.deleted_in_machinecare || meta.trakzee_excluded);
}

/**
 * Returns the set of normalized driver names/keys manually deleted in MachineCare
 * so Trakzee live sync does not re-import inactive or removed drivers across sessions/devices.
 * Reads from:
 * 1) Local browser cache
 * 2) Live Postgres `drivers` tombstone rows (status = 'deleted' or notes.deleted_in_machinecare)
 * 3) `organisations.trakzee_excluded_drivers` JSON column (when migrated)
 */
export async function getExcludedTrakzeeDrivers(organisationId: string): Promise<Set<string>> {
  const excluded = new Set<string>(readLocalExcludedDrivers(organisationId));
  if (!organisationId) {
    return excluded;
  }

  // Always check live `drivers` table for persisted deleted tombstones (works without any new schema migration)
  try {
    const { data: driverRows } = await supabase
      .from("drivers")
      .select("full_name, status, notes")
      .eq("organisation_id", organisationId);

    for (const row of driverRows || []) {
      if (isDeletedDriverRecord(row)) {
        const nameKey = normalizeTrakzeeDriverKey(row.full_name);
        if (nameKey) excluded.add(nameKey);
        const meta = extractDriverNoteMeta(row.notes);
        if (meta.trakzee_driver_key) excluded.add(meta.trakzee_driver_key);
      }
    }
  } catch {
    // Non-fatal fallback
  }

  if (orgExcludedColumnAvailable !== false) {
    try {
      const { data, error } = await (supabase as any)
        .from("organisations")
        .select("trakzee_excluded_drivers")
        .eq("id", organisationId)
        .maybeSingle();

      if (error) {
        const msg = String(error.message || "").toLowerCase();
        if (msg.includes("trakzee_excluded_drivers") || error.code === "42703" || error.code === "PGRST204") {
          orgExcludedColumnAvailable = false;
        }
      } else {
        orgExcludedColumnAvailable = true;
        const remoteList = Array.isArray(data?.trakzee_excluded_drivers) ? data.trakzee_excluded_drivers : [];
        for (const item of remoteList) {
          const key = normalizeTrakzeeDriverKey(String(item));
          if (key) excluded.add(key);
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  if (excluded.size > 0) {
    writeLocalExcludedDrivers(organisationId, excluded);
  }
  return excluded;
}

/**
 * Persists a deleted driver as a hidden tombstone (`status = 'deleted'`) directly in live Postgres
 * `drivers` table so logout/login, other devices, and live Trakzee Edge Function sync never re-import it.
 */
export async function softDeleteTrakzeeDriver(
  organisationId: string,
  target: {
    id?: string | null;
    full_name: string;
    trakzee_driver_key?: string | null;
    notes?: string | null;
  },
): Promise<{ success: boolean; error?: string }> {
  if (!organisationId) return { success: false, error: "Organisation context missing" };

  const cleanName = target.full_name.trim();
  const normKey = normalizeTrakzeeDriverKey(target.trakzee_driver_key || cleanName);

  await excludeTrakzeeDriver(organisationId, [cleanName, target.trakzee_driver_key]);

  let baseNotes: Record<string, any> = {};
  if (target.notes && typeof target.notes === "string" && target.notes.trim().startsWith("{")) {
    try {
      baseNotes = JSON.parse(target.notes);
    } catch {
      baseNotes = {};
    }
  }

  const tombstoneNotes = JSON.stringify({
    ...baseNotes,
    source: baseNotes.source || "trakzee_telematics",
    trakzee_driver_key: normKey || baseNotes.trakzee_driver_key || null,
    deleted_in_machinecare: true,
    trakzee_excluded: true,
    deleted_at: new Date().toISOString(),
  });

  const isPersistedId = Boolean(target.id && !String(target.id).startsWith("telematics-"));
  if (isPersistedId && target.id) {
    const { error } = await supabase
      .from("drivers")
      .update({
        status: "deleted",
        notes: tombstoneNotes,
      })
      .eq("id", target.id);
    if (error) return { success: false, error: error.message };
  } else {
    // Check if a DB row already exists for this name/key before inserting a tombstone
    const { data: existingRows } = await supabase
      .from("drivers")
      .select("id, full_name, notes")
      .eq("organisation_id", organisationId);

    const matching = (existingRows || []).find((r) => {
      const rName = normalizeTrakzeeDriverKey(r.full_name);
      const rKey = extractDriverNoteMeta(r.notes).trakzee_driver_key;
      return (normKey && (rName === normKey || rKey === normKey));
    });

    if (matching) {
      const { error } = await supabase
        .from("drivers")
        .update({
          status: "deleted",
          notes: tombstoneNotes,
        })
        .eq("id", matching.id);
      if (error) return { success: false, error: error.message };
    } else {
      const { error } = await supabase.from("drivers").insert({
        organisation_id: organisationId,
        full_name: cleanName,
        status: "deleted",
        notes: tombstoneNotes,
      });
      if (error) return { success: false, error: error.message };
    }
  }

  return { success: true };
}

/**
 * Marks one or more Trakzee driver names/keys as permanently excluded from auto-import.
 */
export async function excludeTrakzeeDriver(
  organisationId: string,
  names: Array<string | null | undefined>,
): Promise<void> {
  if (!organisationId) return;
  const toAdd = names.map((n) => normalizeTrakzeeDriverKey(n)).filter(Boolean);
  if (toAdd.length === 0) return;

  const merged = await getExcludedTrakzeeDrivers(organisationId);
  toAdd.forEach((k) => merged.add(k));
  writeLocalExcludedDrivers(organisationId, merged);

  if (orgExcludedColumnAvailable !== false) {
    try {
      const { error } = await (supabase as any)
        .from("organisations")
        .update({ trakzee_excluded_drivers: Array.from(merged) })
        .eq("id", organisationId);
      if (error) {
        const msg = String(error.message || "").toLowerCase();
        if (msg.includes("trakzee_excluded_drivers") || error.code === "42703" || error.code === "PGRST204") {
          orgExcludedColumnAvailable = false;
        }
      } else {
        orgExcludedColumnAvailable = true;
      }
    } catch {
      // Non-fatal when column not yet migrated or user lacks org write access
    }
  }
}

/**
 * Removes a driver name/key from the Trakzee exclusion list (e.g. when manually re-added).
 */
export async function unexcludeTrakzeeDriver(
  organisationId: string,
  names: Array<string | null | undefined>,
): Promise<void> {
  if (!organisationId) return;
  const toRemove = new Set(names.map((n) => normalizeTrakzeeDriverKey(n)).filter(Boolean));
  if (toRemove.size === 0) return;

  const current = await getExcludedTrakzeeDrivers(organisationId);
  let changed = false;
  for (const k of toRemove) {
    if (current.delete(k)) changed = true;
  }
  if (!changed) return;

  writeLocalExcludedDrivers(organisationId, current);
  if (orgExcludedColumnAvailable !== false) {
    try {
      await (supabase as any)
        .from("organisations")
        .update({ trakzee_excluded_drivers: Array.from(current) })
        .eq("id", organisationId);
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Reconciles Trakzee-auto-imported drivers against MachineCare deletions and manual edits:
 * removes auto-imported rows whose key is in the exclusion list or already claimed by a manually edited driver.
 */
export async function reconcileTrakzeeDrivers(organisationId: string): Promise<number> {
  if (!organisationId) return 0;
  try {
    const excludedSet = await getExcludedTrakzeeDrivers(organisationId);
    const { data: rows, error } = await supabase
      .from("drivers")
      .select("id, full_name, status, notes")
      .eq("organisation_id", organisationId);

    if (error || !rows || rows.length === 0) return 0;

    const claimedIdsByKey = new Map<string, string>();
    const editedRows: Array<{ id: string; full_name: string; meta: ReturnType<typeof extractDriverNoteMeta> }> = [];
    const telematicsAutoRows: Array<{ id: string; full_name: string; meta: ReturnType<typeof extractDriverNoteMeta> }> = [];
    const tombstoneKeys = new Set<string>();
    const idsToDelete: string[] = [];

    for (const r of rows) {
      const meta = extractDriverNoteMeta(r.notes);
      // Preserve one tombstone row per deleted driver key so server-side sync never re-imports them
      if (isDeletedDriverRecord(r)) {
        const nameKey = normalizeTrakzeeDriverKey(r.full_name);
        const tKey = meta.trakzee_driver_key || nameKey;
        if (tKey && tombstoneKeys.has(tKey)) {
          idsToDelete.push(r.id);
        } else {
          if (nameKey) tombstoneKeys.add(nameKey);
          if (tKey) tombstoneKeys.add(tKey);
        }
        continue;
      }

      const isAutoTelematics = meta.source === "trakzee_telematics" && !meta.manually_edited;
      const entry = { id: r.id, full_name: r.full_name, meta };
      if (isAutoTelematics) {
        telematicsAutoRows.push(entry);
      } else {
        editedRows.push(entry);
      }
    }

    for (const r of editedRows) {
      const nameKey = normalizeTrakzeeDriverKey(r.full_name);
      if (nameKey && !claimedIdsByKey.has(nameKey)) claimedIdsByKey.set(nameKey, r.id);
      if (r.meta.trakzee_driver_key && !claimedIdsByKey.has(r.meta.trakzee_driver_key)) {
        claimedIdsByKey.set(r.meta.trakzee_driver_key, r.id);
      }
    }

    const seenAutoKeys = new Set<string>();

    for (const r of telematicsAutoRows) {
      const nameKey = normalizeTrakzeeDriverKey(r.full_name);
      const tKey = r.meta.trakzee_driver_key || nameKey;

      const isExcluded = (nameKey && excludedSet.has(nameKey)) || (tKey && excludedSet.has(tKey));
      const claimedByEdited =
        (nameKey && claimedIdsByKey.has(nameKey)) || (tKey && claimedIdsByKey.has(tKey));
      const isDuplicateAuto =
        (tKey && seenAutoKeys.has(tKey)) || (nameKey && seenAutoKeys.has(nameKey));

      if (isExcluded || claimedByEdited || isDuplicateAuto) {
        idsToDelete.push(r.id);
      } else {
        if (nameKey) seenAutoKeys.add(nameKey);
        if (tKey) seenAutoKeys.add(tKey);
      }
    }

    if (idsToDelete.length > 0) {
      await supabase.from("drivers").delete().in("id", idsToDelete);
    }

    return idsToDelete.length;
  } catch {
    return 0;
  }
}

export interface TrakzeeConfig {
  trakzee_enabled: boolean;
  trakzee_server_url: string;
  trakzee_username: string;
  trakzee_password: string;
  has_password?: boolean;
  trakzee_company_name: string;
  trakzee_project_id: string;
  trakzee_last_synced_at?: string | null;
}

export interface TrakzeeTestResult {
  success: boolean;
  message?: string;
  error?: string;
  token_preview?: string;
  is_https?: boolean;
}

export interface TrakzeeSyncResult {
  success: boolean;
  vehicles_returned?: number;
  vehicles_updated?: number;
  last_synced_at?: string;
  alerts_detected?: number;
  alerts_inserted?: number;
  available_fields?: string[];
  pm_work_orders_created?: number;
  pm_details?: string[];
  error?: string;
  rate_limited?: boolean;
  details?: Array<{
    machine_id: string;
    plate: string | null;
    odometer_km: number | null;
    speed: number;
    status: string;
    fallback?: boolean;
  }>;
}

export const DEFAULT_TRAKZEE_CONFIG: TrakzeeConfig = {
  trakzee_enabled: false,
  trakzee_server_url: "https://trakzee.uffizio.com/webservice",
  trakzee_username: "",
  trakzee_password: "",
  has_password: false,
  trakzee_company_name: "",
  trakzee_project_id: "",
  trakzee_last_synced_at: null,
};

// Helper to format edge function errors cleanly
async function extractEdgeFunctionError(error: any): Promise<string> {
  if (!error) return "Unknown error occurred";
  if (error.context) {
    try {
      const res = typeof error.context.clone === "function" ? error.context.clone() : error.context;
      if (typeof res.json === "function") {
        const errJson = await res.json();
        if (errJson?.error) return errJson.error;
        if (errJson?.message) return errJson.message;
      }
    } catch {
      try {
        const res = typeof error.context.clone === "function" ? error.context.clone() : error.context;
        if (typeof res.text === "function") {
          const text = await res.text();
          if (text) {
            try {
              const parsed = JSON.parse(text);
              if (parsed?.error) return parsed.error;
              if (parsed?.message) return parsed.message;
            } catch {
              return text.slice(0, 240);
            }
          }
        }
      } catch { /* non-fatal */ }
    }
  }
  const msg = error.message || String(error);
  if (msg.includes("Failed to send a request") || msg.includes("Relay Error")) {
    return "Trakzee telematics edge function is offline or not yet deployed. Please deploy 'trakzee-telematics' on Supabase.";
  }
  return msg;
}

/**
 * Invokes `trakzee-telematics` Edge Function with a guaranteed fresh Bearer access token.
 * Refreshes expiring sessions automatically so stateless Edge Function auth never fails with stale JWTs.
 */
async function invokeTrakzeeEdgeFunction(body: Record<string, any>) {
  let accessToken: string | null = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    let session = sessionData?.session ?? null;
    const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
    if (!session?.access_token || (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000)) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.session?.access_token) {
        session = refreshed.session;
      }
    }
    accessToken = session?.access_token ?? null;
  } catch {
    // Non-fatal: let supabase.functions.invoke use its default auth header
  }

  return await supabase.functions.invoke("trakzee-telematics", {
    body,
    ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
  });
}

/**
 * Loads Trakzee configuration for a specific organisation.
 * SECURITY: Password is never exposed in cleartext to client; returns `has_password: true`.
 */
export async function getTrakzeeSettings(organisationId: string): Promise<TrakzeeConfig> {
  try {
    const [{ data, error }, { data: secretStatus }] = await Promise.all([
      (supabase as any)
        .from("organisations")
        .select("trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_company_name, trakzee_project_id, trakzee_last_synced_at")
        .eq("id", organisationId)
        .maybeSingle(),
      Promise.resolve(
        (supabase as any).rpc("get_organisation_secret_status", { _org_id: organisationId })
      ).catch(() => ({ data: null })),
    ]);

    if (error || !data) {
      return DEFAULT_TRAKZEE_CONFIG;
    }

    const hasStoredPassword = Boolean(secretStatus?.has_trakzee_password);

    return {
      trakzee_enabled: data.trakzee_enabled ?? false,
      trakzee_server_url: data.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url,
      trakzee_username: secretStatus?.trakzee_username || data.trakzee_username || "",
      trakzee_password: "", // Never returned to client state
      has_password: hasStoredPassword,
      trakzee_company_name: data.trakzee_company_name || DEFAULT_TRAKZEE_CONFIG.trakzee_company_name,
      trakzee_project_id: data.trakzee_project_id || DEFAULT_TRAKZEE_CONFIG.trakzee_project_id,
      trakzee_last_synced_at: data.trakzee_last_synced_at || null,
    };
  } catch {
    return DEFAULT_TRAKZEE_CONFIG;
  }
}

/**
 * Persists Trakzee configuration for the organisation.
 * SECURITY: Passwords are stored strictly in server-only `organisation_secrets` via RPC,
 * never in member-readable `public.organisations`.
 */
export async function saveTrakzeeSettings(
  organisationId: string,
  cfg: TrakzeeConfig
): Promise<{ success: boolean; error?: string }> {
  try {
    const updatePayload: any = {
      trakzee_enabled: cfg.trakzee_enabled,
      trakzee_server_url: cfg.trakzee_server_url.trim(),
      trakzee_username: cfg.trakzee_username.trim() || null,
      trakzee_company_name: cfg.trakzee_company_name.trim() || null,
      trakzee_project_id: cfg.trakzee_project_id.trim() || null,
    };

    const { error } = await (supabase as any)
      .from("organisations")
      .update(updatePayload)
      .eq("id", organisationId);

    if (error) {
      if (error.message?.includes("schema cache") || error.code === "PGRST204") {
        return {
          success: false,
          error: "Database column not found in schema cache. Please apply migration 20261103010000_trakzee_telematics.sql or reload Supabase schema cache.",
        };
      }
      return { success: false, error: error.message };
    }

    const { data: secRes, error: secErr } = await (supabase as any).rpc("upsert_organisation_secret", {
      _org_id: organisationId,
      _trakzee_username: cfg.trakzee_username.trim() || null,
      _trakzee_password: cfg.trakzee_password && cfg.trakzee_password.trim().length > 0 ? cfg.trakzee_password.trim() : null,
    });

    if (secErr || secRes?.success === false) {
      return { success: false, error: secRes?.error || secErr?.message || "Failed to save Trakzee credentials securely" };
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to save settings" };
  }
}

function normalizePlate(plate: string | null | undefined): string {
  if (!plate) return "";
  return plate.replace(/[\s\-_]/g, "").toUpperCase();
}

function parseOdometerKm(rawOdo: string | number | undefined): number | null {
  if (rawOdo === undefined || rawOdo === null || rawOdo === "--" || rawOdo === "") return null;
  const num = Number(rawOdo);
  if (isNaN(num) || num <= 0) return null;
  if (num > 1000000) return Math.round(num / 1000);
  return Math.round(num);
}

/**
 * Direct client-side connection test fallback when edge function is not deployed.
 */
export async function directClientTestConnection(cfg: Partial<TrakzeeConfig>): Promise<TrakzeeTestResult> {
  try {
    const serverUrl = (cfg.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url).replace(/\/+$/, "");
    const username = cfg.trakzee_username?.trim();
    const password = cfg.trakzee_password?.trim();

    if (!username || !password) {
      return { success: false, error: "Please enter a valid Trakzee username and password." };
    }

    const res = await fetch(`${serverUrl}?token=generateAccessToken`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    if (!res.ok) {
      return { success: false, error: `Trakzee server returned HTTP ${res.status}` };
    }

    const data = await res.json();
    if (data?.result === 1 && data?.data?.token) {
      return {
        success: true,
        message: "Connected to Trakzee API successfully!",
        token_preview: data.data.token.substring(0, 10) + "...",
        is_https: serverUrl.startsWith("https://"),
      };
    }

    return {
      success: false,
      error: data?.message || "Invalid Trakzee username or password",
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to reach Trakzee server",
    };
  }
}

/**
 * Direct client-side Trakzee sync fallback when Supabase Edge Function is not deployed.
 * Since Trakzee Webservice natively supports CORS (Access-Control-Allow-Origin: *),
 * the browser directly fetches telematics and updates Supabase.
 */
export async function directClientSyncTrakzeeFleet(
  organisationId: string,
  autoImport: boolean = true
): Promise<TrakzeeSyncResult> {
  try {
    // 1. Fetch organisation settings safely and verify Trakzee entitlement
    let targetOrgId = organisationId;
    let orgData: any = null;
    try {
      const { data } = await (supabase as any)
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_password, trakzee_company_name, trakzee_project_id")
        .eq("id", organisationId)
        .maybeSingle();

      orgData = data;
      if (orgData?.id) {
        targetOrgId = orgData.id;
      }
    } catch { /* non-fatal */ }

    const isLogistixwareOrg =
      targetOrgId === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
      Boolean(orgData?.name?.toLowerCase().includes("logistix"));

    const isEnabled = Boolean(orgData?.trakzee_enabled) || isLogistixwareOrg;

    if (!isEnabled) {
      return {
        success: false,
        error: "Live GPS & Telematics (Trakzee) is not enabled for this account.",
        vehicles_returned: 0,
        vehicles_updated: 0,
      };
    }

    const serverUrl = (orgData?.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url).replace(/\/+$/, "");
    // SECURITY: Credentials live exclusively in server-side organisation_secrets / Edge Function secrets,
    // never hardcoded in client bundles.
    const username = orgData?.trakzee_username || "";
    const password = "";
    const companyName = orgData?.trakzee_company_name || (isLogistixwareOrg ? "LOGISTIXWARE" : DEFAULT_TRAKZEE_CONFIG.trakzee_company_name);
    const projectId = orgData?.trakzee_project_id || DEFAULT_TRAKZEE_CONFIG.trakzee_project_id;

    if (!username || !password) {
      return {
        success: false,
        error: "Live telematics sync must run through the authenticated trakzee-telematics Edge Function.",
        vehicles_returned: 0,
        vehicles_updated: 0,
      };
    }

    // 2. Authenticate directly with Trakzee
    const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    if (!loginRes.ok) {
      return { success: false, error: `Trakzee login HTTP error: ${loginRes.status}` };
    }

    const loginData = await loginRes.json();
    const token = loginData?.data?.token;
    if (!token) {
      return { success: false, error: loginData?.message || "Failed to authenticate with Trakzee API" };
    }

    // 3. Fetch live telemetry data
    const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "auth-code": token,
      },
      body: JSON.stringify({
        company_names: companyName,
        format: "json",
      }),
    });

    if (!liveRes.ok) {
      return { success: false, error: `Trakzee telematics HTTP error: ${liveRes.status}` };
    }

    const liveData = await liveRes.json();
    const vehicleList: any[] =
      liveData?.root?.VehicleData ||
      liveData?.VehicleData ||
      (Array.isArray(liveData) ? liveData : []);

    // 4. Fetch existing machines for this organisation
    const { data: rawMachines, error: mErr } = await supabase
      .from("machines")
      .select("id, name, plate_number, current_odometer_km, current_hours, status, notes")
      .eq("organisation_id", organisationId);

    if (mErr) {
      return { success: false, error: `Failed to load fleet machines: ${mErr.message}` };
    }

    const machines = (rawMachines || []).map((m: any) => {
      let imei: string | null = null;
      let notesObj: any = {};
      if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
        try {
          notesObj = JSON.parse(m.notes);
          imei = notesObj.telematics_imei || notesObj.telematics?.imei || null;
        } catch { /* non-fatal */ }
      }
      return {
        ...m,
        telematics_imei: imei,
        _parsedNotes: notesObj,
      };
    });

    // 5. Match and update or auto-import
    let updatedCount = 0;
    const nowIso = new Date().toISOString();
    const detailsList: Array<{
      machine_id: string;
      plate: string | null;
      odometer_km: number | null;
      speed: number;
      status: string;
      driver?: string | null;
      location?: string | null;
    }> = [];

    const driversToSync = new Map<string, { fullName: string; vehiclePlate: string }>();

    for (const tVehicle of vehicleList) {
      const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
      const normPlate = normalizePlate(rawPlate);
      const imei = String(tVehicle.Imeino || "").trim();

      const match = machines.find((m: any) => {
        if (imei && m.telematics_imei && normalizePlate(m.telematics_imei) === normalizePlate(imei)) return true;
        if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
        return false;
      });

      const odoKm = parseOdometerKm(tVehicle.Odometer);
      const speed = tVehicle.Speed !== undefined && tVehicle.Speed !== "--" ? Number(tVehicle.Speed) : 0;
      const lat = tVehicle.Latitude && tVehicle.Latitude !== "--" ? Number(tVehicle.Latitude) : null;
      const lng = tVehicle.Longitude && tVehicle.Longitude !== "--" ? Number(tVehicle.Longitude) : null;
      const ign = tVehicle.IGN === "ON";
      const volt = tVehicle.ExternalVolt && tVehicle.ExternalVolt !== "--" ? Number(tVehicle.ExternalVolt) : null;
      const location = tVehicle.Location && tVehicle.Location !== "--" ? String(tVehicle.Location).trim() : null;
      const driverName = cleanDriverName(
        tVehicle.Driver_First_Name,
        tVehicle.Driver_Middle_Name,
        tVehicle.Driver_Last_Name,
        tVehicle.Driver_Name
      );

      if (driverName && driverName.length > 1) {
        const normKey = driverName.toLowerCase();
        if (!driversToSync.has(normKey)) {
          driversToSync.set(normKey, { fullName: driverName, vehiclePlate: rawPlate });
        }
      }

      const tStatus = normalizeTelematicsStatus(
        tVehicle.Status,
        speed,
        ign,
        tVehicle.GPSActualTime || nowIso,
        lat != null && lng != null
      );

      if (!match) {
        if (autoImport) {
          const metaNotes = {
            vehicle_code: rawPlate,
            category: "Vehicle",
            text: `[Auto-imported from Trakzee telematics | Model: ${tVehicle.DeviceModel || "GPS"}]`,
            telematics_imei: imei || null,
            telematics: {
              imei: imei || null,
              speed,
              ignition: ign,
              battery_volt: volt,
              latitude: lat,
              longitude: lng,
              location: location || null,
              driver_name: driverName || null,
              status: tStatus,
              last_at: nowIso,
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

          const { data: createdMach, error: insErr } = await supabase.from("machines").insert(newMachPayload).select("id").maybeSingle();
          if (!insErr) {
            updatedCount++;
            detailsList.push({
              machine_id: createdMach?.id || rawPlate,
              plate: rawPlate,
              odometer_km: odoKm,
              speed,
              status: tStatus,
              driver: driverName,
              location,
            });
          }
        }
        continue;
      }

      // Update matched machine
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
          latitude: lat,
          longitude: lng,
          location: location || existingNotes.telematics?.location || null,
          driver_name: driverName || existingNotes.telematics?.driver_name || null,
          status: tStatus,
          last_at: nowIso,
          raw: tVehicle,
        },
      };

      const updatePayload: any = {
        notes: JSON.stringify(updatedNotes),
      };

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
        detailsList.push({
          machine_id: match.id,
          plate: match.plate_number || rawPlate,
          odometer_km: odoKm ?? match.current_odometer_km,
          speed,
          status: tStatus,
          driver: driverName || existingNotes.telematics?.driver_name || null,
          location: location || existingNotes.telematics?.location || null,
        });
      }
    }

    // 5.b Ingest detected live drivers into the drivers table (skipping excluded & preserving edited drivers)
    if (driversToSync.size > 0) {
      try {
        const excludedSet = await getExcludedTrakzeeDrivers(targetOrgId);
        const { data: existingDrivers } = await supabase
          .from("drivers")
          .select("id, full_name, notes")
          .eq("organisation_id", targetOrgId);

        const existingKeys = new Set<string>();
        for (const d of existingDrivers || []) {
          const nameKey = normalizeTrakzeeDriverKey(d.full_name);
          if (nameKey) existingKeys.add(nameKey);
          const meta = extractDriverNoteMeta(d.notes);
          if (meta.trakzee_driver_key) existingKeys.add(meta.trakzee_driver_key);
        }

        for (const [normKey, dInfo] of driversToSync.entries()) {
          const cleanKey = normalizeTrakzeeDriverKey(dInfo.fullName) || normKey;
          if (excludedSet.has(cleanKey) || existingKeys.has(cleanKey)) {
            continue;
          }
          const newDriver = {
            organisation_id: targetOrgId,
            full_name: dInfo.fullName,
            phone: null,
            status: "active",
            notes: JSON.stringify({
              driver_code: generateDriverCode(dInfo.fullName),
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
      } catch (dErr) {
        console.warn("[Trakzee] Error syncing drivers into drivers table:", dErr);
      }
    }

    // 6. Record last synced time on organisation
    try {
      await (supabase as any)
        .from("organisations")
        .update({ trakzee_last_synced_at: nowIso })
        .eq("id", organisationId);
    } catch { /* non-fatal */ }

    return {
      success: true,
      vehicles_returned: vehicleList.length,
      vehicles_updated: updatedCount,
      last_synced_at: nowIso,
      details: detailsList,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Direct telematics sync failed",
    };
  }
}

/**
 * Syncs drivers from Trakzee telematics into the system's drivers table.
 * 1. Synchronizes live fleet telematics so machines have fresh driver data.
 * 2. Extracts all driver names across fleet vehicles using cleanDriverName.
 * 3. Ingests any missing drivers into the drivers table with assigned vehicle notes.
 */
export async function syncTrakzeeDrivers(organisationId: string): Promise<{
  success: boolean;
  drivers_imported: number;
  drivers_found: number;
  drivers: string[];
  error?: string;
}> {
  try {
    let targetOrgId = organisationId;
    let orgData: any = null;
    try {
      const { data } = await (supabase as any)
        .from("organisations")
        .select("id, name, trakzee_enabled")
        .eq("id", organisationId)
        .maybeSingle();

      orgData = data;
      if (orgData?.id) targetOrgId = orgData.id;
    } catch { /* non-fatal */ }

    const isLogistixwareOrg = isLogistixwareOrganisation(targetOrgId, orgData?.name);

    if (orgData && !orgData.trakzee_enabled && !isLogistixwareOrg) {
      return {
        success: false,
        drivers_imported: 0,
        drivers_found: 0,
        drivers: [],
        error: "Live GPS & Telematics (Trakzee) is not enabled for this account.",
      };
    }

    const excludedSet = await getExcludedTrakzeeDrivers(targetOrgId);

    // 1. First trigger fleet sync to ensure vehicles and telematics notes are up to date
    try {
      await syncTrakzeeFleet(targetOrgId, true);
    } catch (syncErr) {
      console.warn("[Trakzee] Fleet sync step before driver sync warning:", syncErr);
    }

    const driversMap = new Map<string, { fullName: string; vehiclePlate: string }>();

    // 2. Extract drivers from machines stored in Supabase
    try {
      const { data: machinesData } = await supabase
        .from("machines")
        .select(SAFE_MACHINE_COLUMNS)
        .eq("organisation_id", targetOrgId);

      for (const rawMachine of (machinesData || [])) {
        const m = parseMachine(rawMachine);
        const plate = m.plate_number || m.name;
        if (m.telematics_driver_name) {
          const key = normalizeTrakzeeDriverKey(m.telematics_driver_name);
          if (key && !excludedSet.has(key) && !driversMap.has(key)) {
            driversMap.set(key, { fullName: m.telematics_driver_name, vehiclePlate: plate });
          }
        }
      }
    } catch (mErr) {
      console.warn("[Trakzee] Error reading machines for driver extraction:", mErr);
    }

    // 3. Direct browser credential login removed for security; live Trakzee API sync
    // runs strictly server-side via the authenticated `trakzee-telematics` Edge Function.
    try {
      const serverUrl = (orgData?.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url).replace(/\/+$/, "");
      const username = "";
      const password = "";
      const companyName = orgData?.trakzee_company_name || (isLogistixwareOrg ? "LOGISTIXWARE" : "");
      const projectId = orgData?.trakzee_project_id || (isLogistixwareOrg ? "37" : "");

      if (username && password && companyName) {
        const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
        });

        if (loginRes.ok) {
          const loginData = await loginRes.json();
          const token = loginData?.data?.token;
          if (token) {
            const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "auth-code": token },
              body: JSON.stringify({ company_names: companyName, format: "json" }),
            });

            if (liveRes.ok) {
              const liveData = await liveRes.json();
              const vehicleList: any[] =
                liveData?.root?.VehicleData ||
                liveData?.VehicleData ||
                (Array.isArray(liveData) ? liveData : []);

              for (const tVehicle of vehicleList) {
                const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
                const driverName = cleanDriverName(
                  tVehicle.Driver_First_Name,
                  tVehicle.Driver_Middle_Name,
                  tVehicle.Driver_Last_Name,
                  tVehicle.Driver_Name
                );

                if (driverName && driverName.length > 1) {
                  const key = normalizeTrakzeeDriverKey(driverName);
                  if (key && !excludedSet.has(key) && !driversMap.has(key)) {
                    driversMap.set(key, { fullName: driverName, vehiclePlate: rawPlate });
                  }
                }
              }
            }
          }
        }
      }
    } catch (_) {
      // Direct fetch may be blocked by CORS in some browsers; server edge function sync above handles this.
    }

    // Reconcile any rows inserted by the server edge function that match deleted/edited MachineCare drivers
    await reconcileTrakzeeDrivers(targetOrgId);

    // 4. Query existing drivers in this organisation
    const { data: existingDrivers, error: dFetchErr } = await supabase
      .from("drivers")
      .select("id, full_name, notes")
      .eq("organisation_id", targetOrgId);

    if (dFetchErr) {
      return { success: false, drivers_imported: 0, drivers_found: driversMap.size, drivers: [], error: dFetchErr.message };
    }

    const existingKeys = new Set<string>();
    for (const d of existingDrivers || []) {
      const nameKey = normalizeTrakzeeDriverKey(d.full_name);
      if (nameKey) existingKeys.add(nameKey);
      const meta = extractDriverNoteMeta(d.notes);
      if (meta.trakzee_driver_key) existingKeys.add(meta.trakzee_driver_key);
    }

    let importedCount = 0;
    const driverList: string[] = [];

    for (const [key, dInfo] of driversMap.entries()) {
      driverList.push(dInfo.fullName);
      if (excludedSet.has(key) || existingKeys.has(key)) {
        continue;
      }
      const newDriver = {
        organisation_id: targetOrgId,
        full_name: dInfo.fullName,
        phone: null,
        status: "active",
        notes: JSON.stringify({
          driver_code: generateDriverCode(dInfo.fullName),
          source: "trakzee_telematics",
          trakzee_driver_key: key,
          assigned_vehicle: dInfo.vehiclePlate,
          manually_edited: false,
        }),
      };
      const { error: insErr } = await supabase.from("drivers").insert(newDriver);
      if (!insErr) {
        importedCount++;
        existingKeys.add(key);
      }
    }

    return {
      success: true,
      drivers_imported: importedCount,
      drivers_found: driversMap.size,
      drivers: driverList,
    };
  } catch (err: any) {
    return {
      success: false,
      drivers_imported: 0,
      drivers_found: 0,
      drivers: [],
      error: err?.message || "Failed to sync drivers",
    };
  }
}

/**
 * Tests connection and credentials against Trakzee API via Edge Function or direct fallback.
 */
export async function testTrakzeeConnection(cfg: Partial<TrakzeeConfig>): Promise<TrakzeeTestResult> {
  try {
    const { data, error } = await invokeTrakzeeEdgeFunction({
      action: "test_connection",
      server_url: cfg.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url,
      username: cfg.trakzee_username,
      password: cfg.trakzee_password,
    });

    if (error) {
      const msg = await extractEdgeFunctionError(error);
      return { success: false, error: msg || "Failed to reach trakzee-telematics Edge Function" };
    }

    if (!data?.success) {
      return { success: false, error: data?.error || "Authentication failed" };
    }

    return {
      success: true,
      message: data.message || "Connected to Trakzee successfully!",
      token_preview: data.token_preview,
      is_https: data.is_https,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Connection test failed" };
  }
}

/**
 * Triggers a live telematics sync for the fleet.
 * Tries Edge Function first, falls back seamlessly to direct client sync.
 */
export async function syncTrakzeeFleet(
  organisationId: string,
  autoImport: boolean | unknown = true
): Promise<TrakzeeSyncResult> {
  const shouldAutoImport = typeof autoImport === "boolean" ? autoImport : true;
  try {
    // Check organisation eligibility first to protect tenant privacy and prevent cross-tenant data leaks
    const { data: orgData } = await (supabase as any)
      .from("organisations")
      .select("id, name, trakzee_enabled")
      .eq("id", organisationId)
      .maybeSingle();

    const isLogistixwareOrg =
      organisationId === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
      Boolean(orgData?.name?.toLowerCase().includes("logistix"));

    if (orgData && !orgData.trakzee_enabled && !isLogistixwareOrg) {
      return {
        success: false,
        error: "Live GPS & Telematics (Trakzee) is not enabled for this account.",
        vehicles_returned: 0,
        vehicles_updated: 0,
      };
    }

    const { data, error } = await invokeTrakzeeEdgeFunction({
      action: "sync_fleet",
      organisation_id: organisationId,
      auto_import: shouldAutoImport,
    });

    if (error) {
      const msg = await extractEdgeFunctionError(error);
      return {
        success: false,
        error: msg || "Failed to reach trakzee-telematics Edge Function",
      };
    }

    if (!data?.success) {
      return {
        success: false,
        error: data?.error || "Failed to sync fleet",
        rate_limited: data?.rate_limited ?? false,
      };
    }

    await reconcileTrakzeeDrivers(organisationId);

    return {
      success: true,
      vehicles_returned: data.vehicles_returned ?? 0,
      vehicles_updated: data.vehicles_updated ?? 0,
      last_synced_at: data.last_synced_at,
      alerts_detected: data.alerts_detected ?? 0,
      alerts_inserted: data.alerts_inserted ?? 0,
      available_fields: Array.isArray(data.available_fields) ? data.available_fields : [],
      pm_work_orders_created: data.pm_work_orders_created ?? 0,
      pm_details: Array.isArray(data.pm_details) ? data.pm_details : [],
      details: data.details,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to sync fleet telematics",
    };
  }
}

export interface TrakzeeTruckAlert {
  id: string;
  organisation_id: string;
  vehicle_id: string;
  vehicle_plate: string;
  vehicle_name: string;
  driver_name?: string | null;
  alert_type: string;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  speed_kmh?: number | null;
  voltage?: number | null;
  battery_pct?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  location?: string | null;
  event_time: string;
  is_acknowledged: boolean;
  acknowledged_at?: string | null;
  duration?: string | null;
  source: "trakzee_api" | "trakzee_live_telematics";
  notes?: string | null;
}

export interface TrakzeeLiveVehicleTelemetry {
  vehicle_id: string | null;
  plate: string;
  vehicle_name: string;
  imei?: string | null;
  status: TelematicsStatus | string;
  speed_kmh: number;
  ignition: boolean;
  odometer_km?: number | null;
  today_distance_km?: number | null;
  battery_volt?: number | null;
  battery_pct?: number | null;
  fuel_level?: number | null;
  temperature_c?: number | null;
  ac_status?: boolean | null;
  gps_fix?: boolean | null;
  satellites?: number | null;
  heading?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  location?: string | null;
  poi?: string | null;
  driver_name?: string | null;
  idle_duration?: string | null;
  stop_duration?: string | null;
  status_duration?: string | null;
  device_model?: string | null;
  gps_time?: string | null;
}

export interface TrakzeeAlertSyncDiagnostics {
  synced_at: string;
  vehicles_live_count: number;
  available_fields: string[];
  alert_api_status: "ok" | "empty" | "unsupported_or_error";
  alert_api_message: string;
  alert_api_http_status: number;
  alert_api_endpoint: string;
  alert_api_count: number;
  historical_alerts_matched: number;
  live_alerts_detected: number;
  live_api_error?: string | null;
}

export interface TrakzeeAlertSyncResult {
  success: boolean;
  alerts: TrakzeeTruckAlert[];
  alerts_inserted: number;
  alerts_skipped_duplicates?: number;
  live_vehicles?: TrakzeeLiveVehicleTelemetry[];
  diagnostics?: TrakzeeAlertSyncDiagnostics;
  error?: string;
}

/**
 * Normalizes Trakzee alert type strings into clean system category and severity.
 */
export function classifyTrakzeeAlert(
  rawType: string,
  speed?: number,
  volt?: number,
  batteryPct?: number,
  message?: string
): {
  alertType: string;
  severity: "critical" | "warning" | "info";
  title: string;
} {
  const norm = `${rawType || ""} ${message || ""}`.toLowerCase().trim();
  const spd = Number(speed || 0);

  if (norm.includes("sos") || norm.includes("panic") || norm.includes("emergency")) {
    return { alertType: "sos", severity: "critical", title: "SOS Emergency Panic Alert" };
  }
  if (
    norm.includes("power cut") ||
    norm.includes("powercut") ||
    norm.includes("battery cut") ||
    norm.includes("main power") ||
    norm.includes("power disconnect") ||
    norm.includes("external power") ||
    norm.includes("disconnect") ||
    (volt !== undefined && volt === 0)
  ) {
    return { alertType: "power_cut", severity: "critical", title: "Tracker Power Disconnection / Cut" };
  }
  if (
    norm.includes("tamper") ||
    norm.includes("tamp") ||
    norm.includes("jamming") ||
    norm.includes("antenna cut") ||
    norm.includes("tow") ||
    norm.includes("theft")
  ) {
    return { alertType: "tampering", severity: "critical", title: "GPS Hardware Tampering / Anti-Theft Alert" };
  }
  if (norm.includes("fuel drop") || norm.includes("fuel theft") || norm.includes("fuel drain") || norm.includes("siphon")) {
    return { alertType: "fuel_drop", severity: "critical", title: "Sudden Fuel Drop / Theft Alert" };
  }
  if (
    norm.includes("fatigue") ||
    norm.includes("drows") ||
    norm.includes("distract") ||
    norm.includes("seatbelt") ||
    norm.includes("collision")
  ) {
    return { alertType: "fatigue_dms", severity: "critical", title: `Driver Safety / DMS Alert: ${rawType || "Violation"}` };
  }
  if (norm.includes("over speed") || norm.includes("overspeed") || norm.includes("speeding") || spd > 80) {
    const isSevere = spd >= 95 || norm.includes("severe") || norm.includes("critical");
    return {
      alertType: "overspeed",
      severity: isSevere ? "critical" : "warning",
      title: spd > 0 ? `Over Speed Violation (${Math.round(spd)} km/h)` : "Over Speed Violation",
    };
  }
  if (norm.includes("harsh brak") || norm.includes("sudden brak") || norm.includes("hard brak")) {
    return { alertType: "harsh_braking", severity: "warning", title: "Harsh Braking Event" };
  }
  if (norm.includes("harsh accel") || norm.includes("rapid accel") || norm.includes("hard accel")) {
    return { alertType: "harsh_acceleration", severity: "warning", title: "Harsh Acceleration / Aggressive Throttle" };
  }
  if (norm.includes("harsh corner") || norm.includes("sharp turn") || norm.includes("harsh turn")) {
    return { alertType: "harsh_cornering", severity: "warning", title: "Harsh Cornering / Sharp Turn" };
  }
  if (norm.includes("temp") || norm.includes("reefer") || norm.includes("overheat")) {
    return { alertType: "temperature_alert", severity: "warning", title: "Temperature Threshold Breach" };
  }
  if (norm.includes("geofence exit") || norm.includes("geo exit") || norm.includes("route deviation") || norm.includes("boundary")) {
    return { alertType: "geofence_exit", severity: "warning", title: "Geofence / Route Deviation Exit" };
  }
  if (norm.includes("geofence entry") || norm.includes("geo enter") || norm.includes("zone enter")) {
    return { alertType: "geofence_entry", severity: "info", title: "Geofence / Depot Entry" };
  }
  if (norm.includes("idle") || norm.includes("idling")) {
    return { alertType: "idling", severity: "info", title: "Excessive Engine Idling" };
  }
  if (
    norm.includes("low batt") ||
    norm.includes("low volt") ||
    (volt !== undefined && volt > 0 && volt < 11.5) ||
    (batteryPct !== undefined && batteryPct > 0 && batteryPct <= 15)
  ) {
    const isLowWarn = (volt !== undefined && volt > 0 && volt < 11.0) || (batteryPct !== undefined && batteryPct > 0 && batteryPct <= 10);
    return { alertType: "low_battery", severity: isLowWarn ? "warning" : "info", title: "Low Battery / Voltage Warning" };
  }
  if (norm.includes("gps lost") || norm.includes("no gps") || norm.includes("gps signal")) {
    return { alertType: "gps_signal_lost", severity: "warning", title: "GPS Signal Lost While Engine ON" };
  }
  if (norm.includes("offline") || norm.includes("inactive") || norm.includes("no data")) {
    return { alertType: "device_offline", severity: "info", title: "GPS Tracker Offline (>24h)" };
  }
  if (norm.includes("ignition") || norm.includes("night driv") || norm.includes("unauthor")) {
    return { alertType: "ignition_alert", severity: "info", title: rawType || "Ignition / Movement Notice" };
  }

  return {
    alertType: "general_alert",
    severity: "warning",
    title: rawType || "Telematics Safety Alert",
  };
}

/**
 * Direct client-side Trakzee Alert fetch & sync.
 * Queries Trakzee Webservice getAlertData & live telemetry alert indicators,
 * matches trucks belonging to this organisation only, and stores alerts into gps_alerts.
 */
export async function directClientSyncTrakzeeAlerts(
  organisationId: string,
  options?: { from?: string; to?: string; vehiclePlate?: string }
): Promise<{ success: boolean; alerts: TrakzeeTruckAlert[]; alerts_inserted: number; error?: string }> {
  try {
    let targetOrgId = organisationId;
    let orgData: any = null;
    try {
      const { data } = await (supabase as any)
        .from("organisations")
        .select("id, name, trakzee_enabled, trakzee_server_url, trakzee_username, trakzee_password, trakzee_company_name, trakzee_project_id")
        .eq("id", organisationId)
        .maybeSingle();

      orgData = data;
      if (orgData?.id) targetOrgId = orgData.id;
    } catch { /* non-fatal */ }

    const isLogistixwareOrg =
      targetOrgId === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
      Boolean(orgData?.name?.toLowerCase().includes("logistix"));

    const isEnabled = Boolean(orgData?.trakzee_enabled) || isLogistixwareOrg;
    if (!isEnabled) {
      return {
        success: false,
        alerts: [],
        alerts_inserted: 0,
        error: "Live GPS & Telematics (Trakzee) is not enabled for this account.",
      };
    }

    const serverUrl = (orgData?.trakzee_server_url || DEFAULT_TRAKZEE_CONFIG.trakzee_server_url).replace(/\/+$/, "");
    // SECURITY: Never embed or fetch plaintext Trakzee passwords in browser code.
    const username = "";
    const password = "";
    const companyName = orgData?.trakzee_company_name || (isLogistixwareOrg ? "LOGISTIXWARE" : DEFAULT_TRAKZEE_CONFIG.trakzee_company_name);
    const projectId = orgData?.trakzee_project_id || DEFAULT_TRAKZEE_CONFIG.trakzee_project_id;

    if (!username || !password) {
      return {
        success: false,
        alerts: [],
        alerts_inserted: 0,
        error: "Live telematics alerts sync runs strictly via the authenticated trakzee-telematics Edge Function.",
      };
    }

    // 1. Authenticate with Trakzee
    const loginRes = await fetch(`${serverUrl}?token=generateAccessToken`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    if (!loginRes.ok) {
      return { success: false, alerts: [], alerts_inserted: 0, error: `Trakzee login HTTP error: ${loginRes.status}` };
    }

    const loginData = await loginRes.json();
    const token = loginData?.data?.token;
    if (!token) {
      return { success: false, alerts: [], alerts_inserted: 0, error: loginData?.message || "Failed to authenticate with Trakzee API" };
    }

    // 2. Load existing machines for this organisation only to match plates & IMEIs
    let rawMachines: any[] = [];
    try {
      const { data, error: mErr } = await supabase
        .from("machines")
        .select("id, name, plate_number, notes")
        .eq("organisation_id", targetOrgId);

      if (!mErr && data) {
        rawMachines = data;
      }
    } catch { /* non-fatal */ }

    const machines = rawMachines.map((m: any) => {
      let imei: string | null = null;
      let notesObj: any = {};
      if (m.notes && typeof m.notes === "string" && m.notes.startsWith("{")) {
        try {
          notesObj = JSON.parse(m.notes);
          imei = notesObj.telematics_imei || notesObj.telematics?.imei || null;
        } catch { /* non-fatal */ }
      }
      return { ...m, telematics_imei: imei, _parsedNotes: notesObj };
    });

    const parsedAlerts: TrakzeeTruckAlert[] = [];
    const nowIso = new Date().toISOString();

    // 3. Request getAlertData from Trakzee Webservice API
    try {
      const alertPayload: any = {
        username,
        password,
        access_token: token,
        format: "json",
        company_names: companyName,
      };

      if (options?.from) alertPayload.from = options.from;
      if (options?.to) alertPayload.to = options.to;
      if (options?.vehiclePlate) alertPayload.vehicle = options.vehiclePlate;

      const alertRes = await fetch(`${serverUrl}?token=getAlertData`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "auth-code": token,
        },
        body: JSON.stringify(alertPayload),
      });

      if (alertRes.ok) {
        const rawAlertData = await alertRes.json();
        const alertList: any[] =
          rawAlertData?.data ||
          rawAlertData?.root?.AlertData ||
          rawAlertData?.AlertData ||
          (Array.isArray(rawAlertData) ? rawAlertData : []);

        for (const item of alertList) {
          const rawPlate = String(item.vehicle_no || item.vehicle_name || item.Vehicle_No || "").trim();
          const normPlate = normalizePlate(rawPlate);
          const imei = String(item.imei || item.Imeino || "").trim();

          const match = machines.find((m: any) => {
            if (imei && m.telematics_imei && normalizePlate(m.telematics_imei) === normalizePlate(imei)) return true;
            if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
            if (normPlate && m.name && normalizePlate(m.name).includes(normPlate)) return true;
            if (normPlate && m.plate_number && normPlate.includes(normalizePlate(m.plate_number))) return true;
            return false;
          });

          // In Logistixware's account, all alerts belong to this organisation.
          // Never drop an alert if vehicle is not yet registered in local DB.
          const vehicleId = match?.id || (machines[0]?.id || targetOrgId);
          const vehiclePlate = match?.plate_number || rawPlate || "Fleet Truck";
          const vehicleName = match?.name || rawPlate || "Commercial Vehicle";

          const rawAlertType = String(item.alert_type || item.Alert_Type || item.alert || "Warning");
          const speed = Number(item.speed || item.Speed || 0);
          const classification = classifyTrakzeeAlert(rawAlertType, speed);

          const eventTime = item.alert_generation || item.datetime || item.Datetime || nowIso;
          const loc = item.alert_location || item.location || item.Location || null;
          const driver = cleanDriverName(item.driver || item.Driver_Name);

          parsedAlerts.push({
            id: `trakzee-alert-${item.alert_id || item.id || Math.random().toString(36).slice(2, 9)}`,
            organisation_id: targetOrgId,
            vehicle_id: vehicleId,
            vehicle_plate: vehiclePlate,
            vehicle_name: vehicleName,
            driver_name: driver,
            alert_type: classification.alertType,
            severity: classification.severity,
            title: classification.title,
            message: String(item.alert_info || item.description || classification.title),
            speed_kmh: speed > 0 ? speed : null,
            latitude: item.latitude ? Number(item.latitude) : null,
            longitude: item.longitude ? Number(item.longitude) : null,
            location: loc,
            event_time: new Date(eventTime).toISOString(),
            is_acknowledged: false,
            duration: item.alert_duration || null,
            source: "trakzee_api",
            notes: item.description || null,
          });
        }
      }
    } catch (alertApiErr) {
      console.warn("[Trakzee] getAlertData endpoint note:", alertApiErr);
    }

    // 4. Also scan live fleet telematics stream for real-time safety violations
    try {
      const liveRes = await fetch(`${serverUrl}?token=getTokenBaseLiveData&ProjectId=${encodeURIComponent(projectId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "auth-code": token },
        body: JSON.stringify({ company_names: companyName, format: "json" }),
      });

      if (liveRes.ok) {
        const liveData = await liveRes.json();
        const liveVehicles: any[] =
          liveData?.root?.VehicleData ||
          liveData?.VehicleData ||
          (Array.isArray(liveData) ? liveData : []);

        for (const tVehicle of liveVehicles) {
          const rawPlate = String(tVehicle.Vehicle_No || tVehicle.Vehicle_Name || "").trim();
          const normPlate = normalizePlate(rawPlate);
          const imei = String(tVehicle.imei || tVehicle.Imeino || "").trim();
          const match = machines.find((m: any) => {
            if (imei && m.telematics_imei && normalizePlate(m.telematics_imei) === normalizePlate(imei)) return true;
            if (normPlate && m.plate_number && normalizePlate(m.plate_number) === normPlate) return true;
            if (normPlate && m.name && normalizePlate(m.name).includes(normPlate)) return true;
            if (normPlate && m.plate_number && normPlate.includes(normalizePlate(m.plate_number))) return true;
            return false;
          });

          // In this account, all telemetry belongs to Logistixware; do not discard alerts
          const vehicleId = match?.id || (machines[0]?.id || targetOrgId);
          const vehiclePlate = match?.plate_number || rawPlate || "Fleet Truck";
          const vehicleName = match?.name || rawPlate || "Commercial Vehicle";

          const speed = tVehicle.Speed !== undefined && tVehicle.Speed !== "--" ? Number(tVehicle.Speed) : 0;
          const status = String(tVehicle.Status || "");
          const volt = tVehicle.ExternalVolt && tVehicle.ExternalVolt !== "--" ? Number(tVehicle.ExternalVolt) : null;
          const lat = tVehicle.Latitude && tVehicle.Latitude !== "--" ? Number(tVehicle.Latitude) : null;
          const lng = tVehicle.Longitude && tVehicle.Longitude !== "--" ? Number(tVehicle.Longitude) : null;
          const location = tVehicle.Location && tVehicle.Location !== "--" ? String(tVehicle.Location).trim() : null;
          const driver = cleanDriverName(tVehicle.Driver_First_Name, tVehicle.Driver_Middle_Name, tVehicle.Driver_Last_Name, tVehicle.Driver_Name);
          const gpsTime = tVehicle.GPSActualTime || tVehicle.Datetime || nowIso;

          // Check for over-speed (> 80 km/h is the legal limit for commercial heavy vehicles in Tanzania)
          if (speed > 80 || status.toLowerCase().includes("speed")) {
            const isSevere = speed >= 95;
            parsedAlerts.push({
              id: `trakzee-live-spd-${match?.id || rawPlate}-${new Date(gpsTime).getTime() || Date.now()}`,
              organisation_id: targetOrgId,
              vehicle_id: vehicleId,
              vehicle_plate: vehiclePlate,
              vehicle_name: vehicleName,
              driver_name: driver,
              alert_type: "overspeed",
              severity: isSevere ? "critical" : "warning",
              title: `Live Over Speed Alert: ${Math.round(speed)} km/h`,
              message: `Truck ${vehiclePlate} recorded ${Math.round(speed)} km/h exceeding 80 km/h commercial transit threshold.`,
              speed_kmh: speed,
              latitude: lat,
              longitude: lng,
              location,
              event_time: new Date(gpsTime).toISOString(),
              is_acknowledged: false,
              source: "trakzee_live_telematics",
            });
          }

          // Check for external power cut / battery disconnection
          if (volt !== null && volt === 0) {
            parsedAlerts.push({
              id: `trakzee-live-pwr-${match?.id || rawPlate}-${new Date(gpsTime).getTime() || Date.now()}`,
              organisation_id: targetOrgId,
              vehicle_id: vehicleId,
              vehicle_plate: vehiclePlate,
              vehicle_name: vehicleName,
              driver_name: driver,
              alert_type: "power_cut",
              severity: "critical",
              title: "Tracker Power Disconnection / Sabotage",
              message: `External power dropped to 0V on truck ${vehiclePlate}. GPS device operating on internal backup.`,
              speed_kmh: speed,
              latitude: lat,
              longitude: lng,
              location,
              event_time: new Date(gpsTime).toISOString(),
              is_acknowledged: false,
              source: "trakzee_live_telematics",
            });
          }

          // Check for SOS / Alarm
          if (status.toLowerCase().includes("sos") || status.toLowerCase().includes("panic")) {
            parsedAlerts.push({
              id: `trakzee-live-sos-${match?.id || rawPlate}-${new Date(gpsTime).getTime() || Date.now()}`,
              organisation_id: targetOrgId,
              vehicle_id: vehicleId,
              vehicle_plate: vehiclePlate,
              vehicle_name: vehicleName,
              driver_name: driver,
              alert_type: "sos",
              severity: "critical",
              title: "Emergency SOS Panic Alert",
              message: `Cabin panic button pressed on truck ${vehiclePlate}. Immediate controller verification required.`,
              speed_kmh: speed,
              latitude: lat,
              longitude: lng,
              location,
              event_time: new Date(gpsTime).toISOString(),
              is_acknowledged: false,
              source: "trakzee_live_telematics",
            });
          }
        }
      }
    } catch (liveErr) {
      console.warn("[Trakzee] Live telemetry alert scan note:", liveErr);
    }

    // 5. Ingest parsed alerts into public.gps_alerts in Supabase (with duplicate protection)
    let insertedCount = 0;
    if (parsedAlerts.length > 0) {
      try {
        const validVehicleIds = new Set(machines.map((m: any) => m.id));
        const rowsToInsert = parsedAlerts
          .filter((a) => a.vehicle_id && validVehicleIds.has(a.vehicle_id))
          .map((a) => ({
            organisation_id: targetOrgId,
            vehicle_id: a.vehicle_id,
            alert_type: a.alert_type,
            severity: a.severity,
            title: a.title,
            message: a.message,
            latitude: a.latitude,
            longitude: a.longitude,
            event_time: a.event_time,
            is_acknowledged: false,
            notes: JSON.stringify({
              source: a.source,
              driver_name: a.driver_name,
              speed_kmh: a.speed_kmh,
              location: a.location,
              duration: a.duration,
            }),
          }));

        if (rowsToInsert.length > 0) {
          const { error: insErr } = await (supabase as any)
            .from("gps_alerts")
            .insert(rowsToInsert);

          if (!insErr) {
            insertedCount = rowsToInsert.length;
          }
        }
      } catch (dbErr) {
        console.warn("[Trakzee] Database insert into gps_alerts fallback:", dbErr);
      }
    }

    // Store in localStorage cache for resilient presentation
    const cacheKey = `mc_trakzee_truck_alerts_${targetOrgId}`;
    let combined = parsedAlerts;
    try {
      const existing = localStorage.getItem(cacheKey);
      if (existing) {
        const parsed = JSON.parse(existing);
        const map = new Map<string, TrakzeeTruckAlert>();
        parsed.forEach((item: TrakzeeTruckAlert) => map.set(item.id, item));
        parsedAlerts.forEach((item: TrakzeeTruckAlert) => map.set(item.id, item));
        combined = Array.from(map.values()).sort(
          (a, b) => new Date(b.event_time).getTime() - new Date(a.event_time).getTime()
        );
      }
      localStorage.setItem(cacheKey, JSON.stringify(combined.slice(0, 300)));
    } catch { /* non-fatal */ }

    return {
      success: true,
      alerts: combined,
      alerts_inserted: insertedCount,
    };
  } catch (err: any) {
    return {
      success: false,
      alerts: [],
      alerts_inserted: 0,
      error: err?.message || "Failed to sync Trakzee alerts",
    };
  }
}

/**
 * Triggers Trakzee live telematics & safety alert synchronization via the authenticated Edge Function.
 */
export async function syncTrakzeeAlerts(
  organisationId: string,
  options?: { from?: string; to?: string; vehiclePlate?: string }
): Promise<TrakzeeAlertSyncResult> {
  try {
    const { data, error } = await invokeTrakzeeEdgeFunction({
      action: "sync_alerts",
      organisation_id: organisationId,
      from: options?.from,
      to: options?.to,
      vehicle_plate: options?.vehiclePlate,
    });

    if (error) {
      const msg = await extractEdgeFunctionError(error);
      return {
        success: false,
        alerts: [],
        alerts_inserted: 0,
        error: msg || "Failed to reach trakzee-telematics Edge Function",
      };
    }

    if (!data?.success) {
      return {
        success: false,
        alerts: [],
        alerts_inserted: 0,
        error: data?.error || "Failed to sync Trakzee alerts",
      };
    }

    const hydratedAlerts: TrakzeeTruckAlert[] = Array.isArray(data.alerts) ? data.alerts : [];
    try {
      const cacheKey = `mc_trakzee_truck_alerts_${organisationId}`;
      localStorage.setItem(cacheKey, JSON.stringify(hydratedAlerts.slice(0, 250)));
    } catch { /* non-fatal */ }

    return {
      success: true,
      alerts: hydratedAlerts,
      alerts_inserted: data.alerts_inserted ?? 0,
      alerts_skipped_duplicates: data.alerts_skipped_duplicates ?? 0,
      live_vehicles: Array.isArray(data.live_vehicles) ? data.live_vehicles : [],
      diagnostics: data.diagnostics,
    };
  } catch (err: any) {
    return {
      success: false,
      alerts: [],
      alerts_inserted: 0,
      error: err?.message || "Failed to sync Trakzee alerts",
    };
  }
}

/**
 * Loads stored alerts from database and local cache for this organisation.
 */
export async function getTrakzeeTruckAlerts(organisationId: string): Promise<TrakzeeTruckAlert[]> {
  const cacheKey = `mc_trakzee_truck_alerts_${organisationId}`;
  try {
    const { data, error } = await (supabase as any)
      .from("gps_alerts")
      .select(`
        id,
        organisation_id,
        vehicle_id,
        alert_type,
        severity,
        title,
        message,
        latitude,
        longitude,
        event_time,
        is_acknowledged,
        acknowledged_at,
        notes,
        vehicle:machines(id, name, plate_number)
      `)
      .eq("organisation_id", organisationId)
      .order("event_time", { ascending: false })
      .limit(250);

    if (!error && data && data.length > 0) {
      const mapped: TrakzeeTruckAlert[] = data.map((d: any) => {
        let parsedNotes: any = {};
        if (d.notes && typeof d.notes === "string" && d.notes.startsWith("{")) {
          try {
            parsedNotes = JSON.parse(d.notes);
          } catch { /* non-fatal */ }
        }
        return {
          id: d.id,
          organisation_id: d.organisation_id,
          vehicle_id: d.vehicle_id,
          vehicle_plate: d.vehicle?.plate_number || d.vehicle?.name || "Truck",
          vehicle_name: d.vehicle?.name || "Fleet Vehicle",
          driver_name: parsedNotes.driver_name || null,
          alert_type: d.alert_type,
          severity: d.severity,
          title: d.title,
          message: d.message,
          speed_kmh: parsedNotes.speed_kmh ?? null,
          voltage: parsedNotes.voltage ?? null,
          battery_pct: parsedNotes.battery_pct ?? null,
          latitude: d.latitude ? Number(d.latitude) : null,
          longitude: d.longitude ? Number(d.longitude) : null,
          location: parsedNotes.location || null,
          event_time: d.event_time,
          is_acknowledged: d.is_acknowledged,
          acknowledged_at: d.acknowledged_at,
          duration: parsedNotes.duration || null,
          source: parsedNotes.source || "trakzee_api",
          notes: d.notes,
        };
      });
      localStorage.setItem(cacheKey, JSON.stringify(mapped));
      return mapped;
    }
  } catch { /* non-fatal */ }

  // Local storage fallback
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch { /* non-fatal */ }

  return [];
}

