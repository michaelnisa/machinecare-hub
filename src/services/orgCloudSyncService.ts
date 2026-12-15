import { supabase } from "@/integrations/supabase/client";
import { syncHrDataFromCloud } from "@/services/hrService";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let activeSyncOrgId: string | null = null;

export function setActiveCloudSyncOrgId(orgId?: string | null): void {
  activeSyncOrgId = orgId && UUID_RE.test(orgId.trim()) ? orgId.trim() : null;
}

export function getActiveCloudSyncOrgId(): string | null {
  return activeSyncOrgId;
}

function isUuid(val?: string | null): val is string {
  return Boolean(val && UUID_RE.test(val.trim()));
}

function isNonEmptyPayload(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val as Record<string, unknown>).length > 0;
  return true;
}

/**
 * Persists a single organisation-scoped dataset to public.org_shared_store so
 * GM and every invited member (HR, Finance, Dispatch, Workshop, Stores, Safety)
 * see identical live data across browsers and devices.
 */
export function pushOrgSharedStoreKey(
  orgId: string | null | undefined,
  storeKey: string,
  payload: unknown,
): void {
  const targetOrgId = isUuid(orgId) ? orgId : activeSyncOrgId;
  if (!targetOrgId || !storeKey) return;

  (supabase as any)
    .from("org_shared_store")
    .upsert(
      {
        organisation_id: targetOrgId,
        store_key: storeKey,
        payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organisation_id,store_key" },
    )
    .then(({ error }: any) => {
      if (error) {
        console.warn(`org_shared_store upsert (${storeKey}) notice:`, error.message);
      }
    })
    .catch((err: any) => {
      console.warn(`org_shared_store upsert (${storeKey}) notice:`, err);
    });
}

interface StoreBinding {
  storeKey: string;
  localKey: string;
  legacyLocalKeys?: string[];
}

function getStandardBindings(orgId: string): StoreBinding[] {
  return [
    {
      storeKey: "fleet_approvals",
      localKey: `machinecare_fleet_approvals_v1_${orgId}`,
      legacyLocalKeys: [`mc_fleet_approvals_${orgId}`],
    },
    {
      storeKey: "custom_customers",
      localKey: `mc_custom_registered_customers_${orgId}`,
      legacyLocalKeys: ["mc_custom_registered_customers", "machinecare_custom_customers_v1"],
    },
    {
      storeKey: "custom_fuel_companies",
      localKey: `mc_custom_fuel_companies_v1_${orgId}`,
      legacyLocalKeys: ["mc_custom_fuel_companies_v1"],
    },
    {
      storeKey: "custom_fuel_stations",
      localKey: `mc_custom_fuel_stations_v1_${orgId}`,
      legacyLocalKeys: ["mc_custom_fuel_stations_v1"],
    },
    {
      storeKey: "smart_parts_catalog",
      localKey: `mc_smart_spares_catalog_${orgId}`,
      legacyLocalKeys: [`smart_parts_catalog_${orgId}`],
    },
    {
      storeKey: "smart_parts_issuance",
      localKey: `mc_parts_issuance_history_${orgId}`,
      legacyLocalKeys: [`smart_parts_issuance_${orgId}`],
    },
    {
      storeKey: "driver_complaints",
      localKey: `mc_driver_complaints_v1_${orgId}`,
      legacyLocalKeys: [`machinecare_driver_complaints_${orgId}`],
    },
    {
      storeKey: "custom_corridors",
      localKey: `mc_custom_cross_border_corridors_${orgId}`,
      legacyLocalKeys: ["mc_custom_cross_border_corridors", "fleet_custom_corridors_v1"],
    },
    {
      storeKey: "corridor_exchange_rates",
      localKey: `mc_corridor_exchange_rates_${orgId}`,
      legacyLocalKeys: ["mc_corridor_exchange_rates"],
    },
    { storeKey: "company_budgets", localKey: `company_budgets_${orgId}` },
    { storeKey: "staff_workers_cache", localKey: `mc_staff_workers_${orgId}` },
    { storeKey: "staff_overtime_cache", localKey: `mc_staff_overtime_${orgId}` },
    {
      storeKey: "bank_settings",
      localKey: `fleet_corridor_bank_settings_${orgId}`,
      legacyLocalKeys: ["fleet_corridor_bank_settings"],
    },
    {
      storeKey: "receipt_payment_settings",
      localKey: `trip_receipt_payment_settings_${orgId}`,
      legacyLocalKeys: ["trip_receipt_payment_settings"],
    },
  ];
}

function resolveDynamicLocalKey(orgId: string, storeKey: string): string | null {
  if (storeKey.startsWith("daily_budget:")) {
    return `mc_daily_budget_${orgId}_${storeKey.slice("daily_budget:".length)}`;
  }
  if (storeKey.startsWith("payroll_deductions:")) {
    return `mc_payroll_deductions_${orgId}_${storeKey.slice("payroll_deductions:".length)}`;
  }
  return null;
}

/**
 * Full-account cloud synchronization run automatically in AppLayout on login,
 * focus, and Realtime changes.
 *
 * - Syncs all 5 HR datasets via public.hr_records (syncHrDataFromCloud)
 * - Syncs all org-scoped operational stores via public.org_shared_store
 * - When cloud has data, hydrates localStorage so invited accounts see GM's exact data
 * - When cloud is empty for a key and the current browser has real data (e.g. GM's browser),
 *   automatically uploads it to cloud so every team member immediately receives it.
 */
export async function syncAllOrgDataFromCloud(orgId: string): Promise<boolean> {
  if (typeof window === "undefined" || !isUuid(orgId)) return false;
  setActiveCloudSyncOrgId(orgId);

  try {
    // 1. Sync HR cloud records in parallel with org_shared_store
    const hrSyncPromise = syncHrDataFromCloud(orgId).catch(() => false);
    const storePromise = (supabase as any)
      .from("org_shared_store")
      .select("store_key, payload, updated_at")
      .eq("organisation_id", orgId);

    const [, storeRes] = await Promise.all([hrSyncPromise, storePromise]);
    if (storeRes?.error || !Array.isArray(storeRes?.data)) {
      return false;
    }

    const cloudMap = new Map<string, unknown>();
    for (const row of storeRes.data) {
      if (row?.store_key) {
        cloudMap.set(String(row.store_key), row.payload);
      }
    }

    // Honor one-time Finance & Accounts reset epoch published in org_shared_store
    // so browsers with older Finance localStorage caches purge stale rows once
    // without touching any non-Finance module data or re-uploading deleted rows.
    const financeResetPayload = cloudMap.get("finance_module_reset_epoch") as
      | { version?: string }
      | string
      | null
      | undefined;
    const financeResetVersion =
      typeof financeResetPayload === "string"
        ? financeResetPayload.trim()
        : typeof financeResetPayload?.version === "string"
          ? financeResetPayload.version.trim()
          : "";

    if (financeResetVersion) {
      const appliedKey = `mc_finance_reset_applied_${orgId}`;
      let alreadyApplied = false;
      try {
        alreadyApplied = localStorage.getItem(appliedKey) === financeResetVersion;
      } catch {
        alreadyApplied = false;
      }

      if (!alreadyApplied) {
        const financeDailyPrefix = `mc_daily_budget_${orgId}_`;
        const financeDeductPrefix = `mc_payroll_deductions_${orgId}_`;
        const keysToRemove: string[] = [];
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k) continue;
            if (k.startsWith(financeDailyPrefix) || k.startsWith(financeDeductPrefix)) {
              keysToRemove.push(k);
            }
          }
          for (const k of keysToRemove) {
            localStorage.removeItem(k);
          }
          localStorage.setItem(`company_budgets_${orgId}`, "[]");
          localStorage.setItem(`mc_staff_workers_${orgId}`, "[]");
          localStorage.setItem(`mc_staff_overtime_${orgId}`, "[]");
          // Mark payroll cloud-initialized so FinancePayroll does not re-seed or re-upload old local workers
          localStorage.setItem(`mc_payroll_workers_seeded_${orgId}`, "1");
          localStorage.setItem(`mc_payroll_overtime_seeded_${orgId}`, "1");
          localStorage.setItem(appliedKey, financeResetVersion);
        } catch {
          // ignore storage quota errors
        }
      }
    }

    const bindings = getStandardBindings(orgId);
    const localKeyToStoreKey = new Map<string, string>();
    for (const b of bindings) {
      localKeyToStoreKey.set(b.localKey, b.storeKey);
    }

    // Include dynamic monthly budget and payroll deduction keys present locally
    const dailyPrefix = `mc_daily_budget_${orgId}_`;
    const deductPrefix = `mc_payroll_deductions_${orgId}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith(dailyPrefix)) {
        const suffix = k.slice(dailyPrefix.length);
        const sk = `daily_budget:${suffix}`;
        if (!localKeyToStoreKey.has(k)) {
          bindings.push({ storeKey: sk, localKey: k });
          localKeyToStoreKey.set(k, sk);
        }
      } else if (k.startsWith(deductPrefix)) {
        const suffix = k.slice(deductPrefix.length);
        const sk = `payroll_deductions:${suffix}`;
        if (!localKeyToStoreKey.has(k)) {
          bindings.push({ storeKey: sk, localKey: k });
          localKeyToStoreKey.set(k, sk);
        }
      }
    }

    // Also hydrate any dynamic keys present in cloud that aren't in localStorage yet
    for (const [sk] of cloudMap.entries()) {
      const dynLocal = resolveDynamicLocalKey(orgId, sk);
      if (dynLocal && !localKeyToStoreKey.has(dynLocal)) {
        bindings.push({ storeKey: sk, localKey: dynLocal });
        localKeyToStoreKey.set(dynLocal, sk);
      }
    }

    const seededKey = `mc_org_store_seeded_${orgId}`;
    const alreadySyncedBefore = localStorage.getItem(seededKey) === "1";
    const toUpload: { organisation_id: string; store_key: string; payload: unknown; updated_at: string }[] = [];

    for (const { storeKey, localKey, legacyLocalKeys } of bindings) {
      const hasCloud = cloudMap.has(storeKey);
      const cloudVal = cloudMap.get(storeKey);

      if (hasCloud && (isNonEmptyPayload(cloudVal) || alreadySyncedBefore)) {
        try {
          localStorage.setItem(localKey, JSON.stringify(cloudVal));
        } catch {
          // ignore storage quota errors
        }
      } else {
        // Non-destructive migration: read from canonical org-scoped key (or legacy key if never uploaded yet)
        try {
          let rawLocal = localStorage.getItem(localKey);
          if (!rawLocal && Array.isArray(legacyLocalKeys) && !alreadySyncedBefore) {
            for (const legacyKey of legacyLocalKeys) {
              const candidate = localStorage.getItem(legacyKey);
              if (candidate) {
                rawLocal = candidate;
                break;
              }
            }
          }
          if (rawLocal) {
            const parsed = JSON.parse(rawLocal);
            if (isNonEmptyPayload(parsed)) {
              localStorage.setItem(localKey, JSON.stringify(parsed));
              if (!hasCloud || !isNonEmptyPayload(cloudVal)) {
                toUpload.push({
                  organisation_id: orgId,
                  store_key: storeKey,
                  payload: parsed,
                  updated_at: new Date().toISOString(),
                });
              }
            }
          }
        } catch {
          // ignore malformed local JSON
        }
      }
    }

    if (toUpload.length > 0) {
      await (supabase as any)
        .from("org_shared_store")
        .upsert(toUpload, { onConflict: "organisation_id,store_key" });
    }
    try {
      localStorage.setItem(seededKey, "1");
    } catch {
      // ignore storage errors
    }

    // Notify listening pages to re-read synced data
    try {
      window.dispatchEvent(new CustomEvent("mc_org_data_synced", { detail: { orgId } }));
      window.dispatchEvent(new CustomEvent("mc_hr_updated"));
      window.dispatchEvent(new CustomEvent("mc_customers_updated"));
    } catch {
      // ignore event dispatch errors
    }

    return true;
  } catch (err) {
    console.warn("syncAllOrgDataFromCloud notice:", err);
    return false;
  }
}
