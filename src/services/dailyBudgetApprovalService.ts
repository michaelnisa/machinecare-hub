import { supabase } from "@/integrations/supabase/client";
import {
  normalizeBudgetApprovalStatus,
  suggestExpenseCode,
  validateBudgetRejectionReason,
  type DailyBudgetApprovalStatus,
  type DailyBudgetEntryLike,
} from "@/lib/dailyBudgetUtils";
import { pushOrgSharedStoreKey } from "@/services/orgCloudSyncService";

export interface BudgetApprovalActor {
  userId?: string | null;
  name: string;
  role?: string | null;
}

export interface ManagedBudgetEntry extends DailyBudgetEntryLike {
  organisation_id?: string;
  truck_no: string;
  expenses_for: string;
  expenses_code: string;
  requested_by: string;
  category: string;
  amount_tzs: number;
  paid_tzs: number;
  balance_tzs: number;
  amount_usd: number;
  paid_usd: number;
  balance_usd: number;
  received_by: string;
  payment_method?: string;
  voucher_no?: string;
  notes?: string;
  created_at?: string;
  approval_status: DailyBudgetApprovalStatus;
  submitted_for_approval_at?: string | null;
  submitted_by?: string | null;
  submitted_by_name?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  rejection_reason?: string | null;
}

function isLocalBudgetId(id: string): boolean {
  return (
    !id ||
    id.startsWith("sample-") ||
    id.startsWith("local-") ||
    id.startsWith("corridor-") ||
    id.startsWith("excel-")
  );
}

/**
 * Determines whether the signed-in user is Management (Owner / GM / Manager / Admin / Director)
 * authorized to Accept ("Approve to Pay") or Reject ("Do Not Pay") Accountant budget items.
 */
export function canManageBudgetApprovals(params: {
  isOwner?: boolean;
  isManager?: boolean;
  isAdmin?: boolean;
  role?: string | null;
  departmentScope?: string | null;
  position?: string | null;
}): boolean {
  if (params.isOwner || params.isManager || params.isAdmin) return true;
  const r = String(params.role || "").toLowerCase();
  if (r === "owner" || r === "manager") return true;
  if (params.departmentScope === "executive" || params.departmentScope === "fleet_manager") {
    return true;
  }
  const pos = String(params.position || "").toLowerCase();
  return /\b(general manager|managing director|director|ceo|fleet manager|operations manager|finance director)\b/.test(
    pos
  );
}

function mapRawBudgetRow(d: any): ManagedBudgetEntry {
  const amtTzs = Number(d.amount_tzs || 0);
  const paidTzs = Number(d.paid_tzs || 0);
  const amtUsd = Number(d.amount_usd || 0);
  const paidUsd = Number(d.paid_usd || 0);
  return {
    id: String(d.id),
    organisation_id: d.organisation_id,
    budget_date: String(d.budget_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    description: d.description || "",
    expenses_for: d.expenses_for || "",
    expenses_code: d.expenses_code || suggestExpenseCode(d.category),
    requested_by: d.requested_by || "",
    category: d.category || "Contingency / Other",
    truck_no: d.truck_no || "--",
    amount_tzs: amtTzs,
    paid_tzs: paidTzs,
    balance_tzs: Number(d.balance_tzs ?? amtTzs - paidTzs),
    amount_usd: amtUsd,
    paid_usd: paidUsd,
    balance_usd: Number(d.balance_usd ?? amtUsd - paidUsd),
    received_by: d.received_by || "",
    payment_method: d.payment_method || "cash",
    voucher_no: d.voucher_no || "",
    notes: d.notes || "",
    created_at: d.created_at,
    approval_status: normalizeBudgetApprovalStatus(d.approval_status),
    submitted_for_approval_at: d.submitted_for_approval_at || null,
    submitted_by: d.submitted_by || null,
    submitted_by_name: d.submitted_by_name || null,
    reviewed_at: d.reviewed_at || null,
    reviewed_by: d.reviewed_by || null,
    reviewed_by_name: d.reviewed_by_name || null,
    rejection_reason: d.rejection_reason || null,
  };
}

function patchLocalStorageBudgetEntries(
  orgId: string,
  updatesById: Map<string, Partial<ManagedBudgetEntry>>
): void {
  if (typeof localStorage === "undefined" || updatesById.size === 0) return;
  const prefix = `mc_daily_budget_${orgId || "default"}_`;
  const touchedDates: string[] = [];

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(prefix)) continue;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) continue;
      let changed = false;
      const next = arr.map((row: any) => {
        const patch = row?.id ? updatesById.get(String(row.id)) : undefined;
        if (!patch) return row;
        changed = true;
        return { ...row, ...patch };
      });
      if (changed) {
        localStorage.setItem(key, JSON.stringify(next));
        touchedDates.push(key.slice(prefix.length));
        pushOrgSharedStoreKey(orgId, `daily_budget:${key.slice(prefix.length)}`, next);
      }
    } catch {
      // ignore malformed cache
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("mc_budget_approval_updated", { detail: { dates: touchedDates } })
    );
  }
}

/**
 * Loads all submitted & reviewed Daily Budget entries for an organization (up to 1,500 recent rows)
 * from Supabase and merges any localStorage unsynced submissions so Management Approvals is always live.
 */
export async function listOrgBudgetEntriesForApproval(
  orgId: string
): Promise<ManagedBudgetEntry[]> {
  if (!orgId) return [];
  const byId = new Map<string, ManagedBudgetEntry>();

  try {
    const { data, error } = await (supabase as any)
      .from("finance_daily_budget_entries")
      .select("*")
      .eq("organisation_id", orgId)
      .in("approval_status", ["pending_approval", "approved", "rejected"])
      .order("budget_date", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1500);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const mapped = mapRawBudgetRow(row);
        byId.set(mapped.id, mapped);
      }
    }
  } catch (err) {
    console.warn("Could not load budget approval queue from Supabase:", err);
  }

  // Merge any localStorage entries that have been submitted/reviewed
  if (typeof localStorage !== "undefined") {
    const prefix = `mc_daily_budget_${orgId}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      try {
        const arr = JSON.parse(localStorage.getItem(k) || "[]");
        if (!Array.isArray(arr)) continue;
        for (const item of arr) {
          if (!item?.id || String(item.id).startsWith("sample-")) continue;
          const mapped = mapRawBudgetRow({
            ...item,
            budget_date: item.budget_date || k.slice(prefix.length),
          });
          if (mapped.approval_status !== "draft" && !byId.has(mapped.id)) {
            byId.set(mapped.id, mapped);
          }
        }
      } catch {
        // ignore malformed cache
      }
    }
  }

  return Array.from(byId.values());
}

function chunkIds(ids: readonly string[], size = 100): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Accountant sends one or many Daily Budget line items to Management for payment approval.
 */
export async function submitBudgetEntriesForApproval(
  orgId: string,
  entries: readonly Pick<DailyBudgetEntryLike, "id" | "budget_date">[],
  actor: BudgetApprovalActor
): Promise<{ submittedCount: number }> {
  if (!entries.length) {
    throw new Error("Select at least one budget line to send to Management Approval.");
  }
  const now = new Date().toISOString();
  const patch: Partial<ManagedBudgetEntry> = {
    approval_status: "pending_approval",
    submitted_for_approval_at: now,
    submitted_by: actor.userId ?? null,
    submitted_by_name: actor.name,
    rejection_reason: null,
  };

  const remoteIds = entries.map((e) => e.id).filter((id) => !isLocalBudgetId(id));
  if (orgId && remoteIds.length > 0) {
    for (const idBatch of chunkIds(remoteIds)) {
      const { error } = await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({
          approval_status: "pending_approval",
          submitted_for_approval_at: now,
          submitted_by: actor.userId ?? null,
          submitted_by_name: actor.name,
          rejection_reason: null,
          updated_at: now,
        })
        .eq("organisation_id", orgId)
        .in("id", idBatch);

      if (error) {
        throw new Error(error.message || "Failed to send budget lines for Management Approval");
      }
    }
  }

  const updates = new Map<string, Partial<ManagedBudgetEntry>>();
  entries.forEach((e) => updates.set(e.id, patch));
  patchLocalStorageBudgetEntries(orgId, updates);

  return { submittedCount: entries.length };
}

/**
 * Management accepts ("Approves to Pay") one or multiple budget items.
 */
export async function approveBudgetEntriesToPay(
  orgId: string,
  entries: readonly Pick<DailyBudgetEntryLike, "id" | "budget_date">[],
  actor: BudgetApprovalActor
): Promise<{ approvedCount: number }> {
  if (!entries.length) {
    throw new Error("Select at least one budget item to approve for payment.");
  }
  const now = new Date().toISOString();
  const patch: Partial<ManagedBudgetEntry> = {
    approval_status: "approved",
    reviewed_at: now,
    reviewed_by: actor.userId ?? null,
    reviewed_by_name: actor.name,
    rejection_reason: null,
  };

  const remoteIds = entries.map((e) => e.id).filter((id) => !isLocalBudgetId(id));
  if (orgId && remoteIds.length > 0) {
    for (const idBatch of chunkIds(remoteIds)) {
      const { error } = await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({
          approval_status: "approved",
          reviewed_at: now,
          reviewed_by: actor.userId ?? null,
          reviewed_by_name: actor.name,
          rejection_reason: null,
          updated_at: now,
        })
        .eq("organisation_id", orgId)
        .in("id", idBatch);

      if (error) {
        throw new Error(error.message || "Failed to approve budget items");
      }
    }
  }

  const updates = new Map<string, Partial<ManagedBudgetEntry>>();
  entries.forEach((e) => updates.set(e.id, patch));
  patchLocalStorageBudgetEntries(orgId, updates);

  return { approvedCount: entries.length };
}

/**
 * Management rejects ("Do Not Pay") one or multiple budget items with a mandatory reason.
 */
export async function rejectBudgetEntriesNotToPay(
  orgId: string,
  entries: readonly Pick<DailyBudgetEntryLike, "id" | "budget_date">[],
  reason: string,
  actor: BudgetApprovalActor
): Promise<{ rejectedCount: number; reason: string }> {
  if (!entries.length) {
    throw new Error("Select at least one budget item to reject.");
  }
  const cleanReason = validateBudgetRejectionReason(reason);
  const now = new Date().toISOString();
  const patch: Partial<ManagedBudgetEntry> = {
    approval_status: "rejected",
    reviewed_at: now,
    reviewed_by: actor.userId ?? null,
    reviewed_by_name: actor.name,
    rejection_reason: cleanReason,
  };

  const remoteIds = entries.map((e) => e.id).filter((id) => !isLocalBudgetId(id));
  if (orgId && remoteIds.length > 0) {
    for (const idBatch of chunkIds(remoteIds)) {
      const { error } = await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({
          approval_status: "rejected",
          reviewed_at: now,
          reviewed_by: actor.userId ?? null,
          reviewed_by_name: actor.name,
          rejection_reason: cleanReason,
          updated_at: now,
        })
        .eq("organisation_id", orgId)
        .in("id", idBatch);

      if (error) {
        throw new Error(error.message || "Failed to reject budget items");
      }
    }
  }

  const updates = new Map<string, Partial<ManagedBudgetEntry>>();
  entries.forEach((e) => updates.set(e.id, patch));
  patchLocalStorageBudgetEntries(orgId, updates);

  return { rejectedCount: entries.length, reason: cleanReason };
}

/**
 * Submits an entire batch of staged Management decisions (both Accepted items and Rejected items
 * sharing a common rejection reason or optional item-specific overrides) in a single submission.
 */
export async function submitBulkBudgetDecisions(
  orgId: string,
  params: {
    toApprove: readonly Pick<DailyBudgetEntryLike, "id" | "budget_date">[];
    toReject: readonly {
      entry: Pick<DailyBudgetEntryLike, "id" | "budget_date">;
      reason?: string | null;
    }[];
    sharedRejectReason?: string;
  },
  actor: BudgetApprovalActor
): Promise<{ approvedCount: number; rejectedCount: number }> {
  const { toApprove, toReject, sharedRejectReason } = params;
  if (toApprove.length === 0 && toReject.length === 0) {
    throw new Error("Mark at least one budget item to Accept or Reject before submitting.");
  }

  // Group rejections by validated reason so items sharing one reason update in a single bulk query
  const rejectGroups = new Map<string, Pick<DailyBudgetEntryLike, "id" | "budget_date">[]>();
  for (const item of toReject) {
    const candidateReason = (item.reason || "").trim() || (sharedRejectReason || "").trim();
    const validReason = validateBudgetRejectionReason(candidateReason);
    const bucket = rejectGroups.get(validReason) || [];
    bucket.push(item.entry);
    rejectGroups.set(validReason, bucket);
  }

  let approvedCount = 0;
  let rejectedCount = 0;

  if (toApprove.length > 0) {
    const res = await approveBudgetEntriesToPay(orgId, toApprove, actor);
    approvedCount += res.approvedCount;
  }

  for (const [reasonText, groupEntries] of rejectGroups.entries()) {
    const res = await rejectBudgetEntriesNotToPay(orgId, groupEntries, reasonText, actor);
    rejectedCount += res.rejectedCount;
  }

  return { approvedCount, rejectedCount };
}
