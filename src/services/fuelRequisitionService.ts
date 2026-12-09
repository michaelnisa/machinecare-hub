import { supabase } from "@/integrations/supabase/client";
import { convertToTzs, DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";
import { parseCargoMeta } from "@/lib/fleet-metadata";
import { normalizeLegacyFuelStationName } from "@/services/customerService";

export type FuelRequisitionStatus =
  | "draft"
  | "pending_approval"
  | "returned"
  | "rejected"
  | "approved"
  | "pending_allocation"
  | "allocated"
  | "closed";

export const FUEL_TYPES = ["Diesel", "Petrol", "AdBlue", "Lubricants"] as const;
export type FuelTypeOption = (typeof FUEL_TYPES)[number];

export const FUEL_CURRENCIES = ["TZS", "USD", "ZMW", "KES", "ZAR", "MWK", "RWF", "UGX"] as const;

export type FuelPaymentMode =
  | "station_credit"
  | "cash"
  | "fuel_card"
  | "mobile_money"
  | "bank_transfer";

export const FUEL_PAYMENT_MODES: Array<{
  value: FuelPaymentMode;
  label: string;
  shortLabel: string;
  isCreditAccount: boolean;
  defaultPostToDailyBudget: boolean;
}> = [
  {
    value: "station_credit",
    label: "Station Credit Account (Monthly AP Bill)",
    shortLabel: "Station Credit",
    isCreditAccount: true,
    defaultPostToDailyBudget: false,
  },
  {
    value: "cash",
    label: "Cash / Petty Cash",
    shortLabel: "Cash",
    isCreditAccount: false,
    defaultPostToDailyBudget: true,
  },
  {
    value: "fuel_card",
    label: "Corporate Fuel Card / Visa",
    shortLabel: "Fuel Card",
    isCreditAccount: false,
    defaultPostToDailyBudget: true,
  },
  {
    value: "mobile_money",
    label: "Mobile Money (M-Pesa / Tigo / Airtel)",
    shortLabel: "Mobile Money",
    isCreditAccount: false,
    defaultPostToDailyBudget: true,
  },
  {
    value: "bank_transfer",
    label: "Direct Bank Transfer / EFT",
    shortLabel: "Bank Transfer",
    isCreditAccount: false,
    defaultPostToDailyBudget: true,
  },
];

export function getFuelPaymentModeMeta(mode?: string | null) {
  const normalized = String(mode || "station_credit").toLowerCase();
  return (
    FUEL_PAYMENT_MODES.find((m) => m.value === normalized) || FUEL_PAYMENT_MODES[0]
  );
}

export function isStationCreditFuelPayment(mode?: string | null): boolean {
  return getFuelPaymentModeMeta(mode).isCreditAccount;
}

export function normalizeStationName(station?: string | null): string {
  return normalizeLegacyFuelStationName(station);
}

export function hasValidFillingStation(station?: string | null): boolean {
  const cleaned = normalizeStationName(station);
  if (!cleaned) return false;
  const lowered = cleaned.toLowerCase();
  return (
    lowered !== "-" &&
    lowered !== "--" &&
    lowered !== "—" &&
    lowered !== "n/a" &&
    lowered !== "none" &&
    lowered !== "filling station" &&
    lowered !== "select fuel station"
  );
}

export function normalizeStationKey(station?: string | null): string {
  return (normalizeStationName(station) || "Filling Station").toLowerCase();
}

export interface FuelRequisitionAuditEntry {
  id: string;
  action: string;
  label: string;
  from_status: FuelRequisitionStatus | null;
  to_status: FuelRequisitionStatus;
  actor_id?: string | null;
  actor_name: string;
  actor_role?: string | null;
  note?: string | null;
  timestamp: string;
}

export interface FuelRequisitionRecord {
  id: string;
  organisation_id: string;
  requisition_number: string;
  transaction_id: string | null;
  status: FuelRequisitionStatus;

  machine_id: string;
  truck_registration: string;
  driver_id: string | null;
  driver_code: string | null;
  driver_name: string;
  driver_phone: string | null;

  fuel_type: string;
  filling_station: string;
  requested_litres: number;
  pump_price: number;
  currency: string;
  requested_amount: number;
  odometer_km: number | null;
  remarks: string | null;

  requested_trip_id: string | null;
  requested_trip_ref: string | null;

  created_by: string | null;
  created_by_name: string | null;
  submitted_at: string | null;

  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  approval_code: string | null;
  rejection_reason: string | null;

  pdf_generated_at: string | null;
  driver_pdf_sent_at: string | null;
  station_pdf_sent_at: string | null;

  issued_at: string | null;
  issued_by: string | null;
  issued_by_name: string | null;
  actual_litres: number | null;
  actual_pump_price: number | null;
  actual_amount: number | null;
  actual_amount_tzs: number | null;
  receipt_number: string | null;
  actual_odometer_km: number | null;

  payment_mode: FuelPaymentMode;
  supplier_bill_id: string | null;
  daily_budget_entry_id: string | null;
  exchange_rate_to_tzs: number | null;
  gps_odometer_km: number | null;

  fuel_log_id: string | null;
  truck_account_posted_at: string | null;

  allocated_trip_id: string | null;
  allocated_at: string | null;
  allocated_by: string | null;
  allocated_by_name: string | null;
  trip_account_updated_at: string | null;

  closed_at: string | null;
  closed_by: string | null;
  closed_by_name: string | null;

  audit_trail: FuelRequisitionAuditEntry[];
  created_at: string;
  updated_at: string;
}

export interface FuelRequisitionActor {
  userId?: string | null;
  name: string;
  role?: string | null;
}

export interface FuelRequisitionInput {
  machine_id: string;
  truck_registration: string;
  driver_id?: string | null;
  driver_code?: string | null;
  driver_name: string;
  driver_phone?: string | null;
  fuel_type: string;
  filling_station: string;
  requested_litres: number;
  pump_price: number;
  currency: string;
  odometer_km?: number | null;
  remarks?: string | null;
  requested_trip_id?: string | null;
  requested_trip_ref?: string | null;
  payment_mode?: FuelPaymentMode;
  submitForApproval?: boolean;
}

export interface ConfirmFuelIssueInput {
  actual_litres: number;
  actual_pump_price: number;
  actual_amount: number;
  receipt_number: string;
  actual_odometer_km?: number | null;
  gps_odometer_km?: number | null;
  payment_mode?: FuelPaymentMode;
  post_to_daily_budget?: boolean;
  issued_at?: string;
  trip_id?: string | null;
  close_immediately?: boolean;
  note?: string;
}

export interface AdjustFuelRequisitionInput {
  actual_litres: number;
  actual_pump_price: number;
  actual_amount: number;
  receipt_number: string;
  actual_odometer_km?: number | null;
  payment_mode?: FuelPaymentMode;
  reason: string;
}

export interface UnbilledStationCreditGroup {
  station: string;
  stationKey: string;
  count: number;
  totalLitres: number;
  totalCostTzs: number;
  requisitionIds: string[];
  fuelLogIds: string[];
  requisitions: FuelRequisitionRecord[];
}

export interface FuelRequisitionFinanceSummary {
  pendingApprovalCount: number;
  pendingApprovalTzs: number;
  committedApprovedCount: number;
  committedApprovedLitres: number;
  committedApprovedTzs: number;
  pendingAllocationCount: number;
  pendingAllocationLitres: number;
  pendingAllocationTzs: number;
  confirmedCount: number;
  confirmedLitres: number;
  confirmedCostTzs: number;
  totalLitresVariance: number;
  totalCostVarianceTzs: number;
  overBudgetCount: number;
  unbilledStationCreditCount: number;
  unbilledStationCreditTzs: number;
  unbilledByStation: UnbilledStationCreditGroup[];
  cashImmediateCount: number;
  cashImmediateTzs: number;
  postedToDailyBudgetCount: number;
}

export interface TruckFuelAccountSummary {
  machine_id: string;
  truck_registration: string;
  machine_name: string;
  transaction_count: number;
  requisition_count: number;
  pending_allocation_count: number;
  total_litres: number;
  total_cost_tzs: number;
  transactions: Array<{
    fuel_log_id: string;
    transaction_id: string | null;
    requisition_number: string | null;
    receipt_number: string | null;
    recorded_at: string;
    station: string;
    litres: number;
    cost_tzs: number;
    original_cost: number;
    currency: string;
    trip_id: string | null;
    trip_label: string | null;
    status: string;
  }>;
}

export interface TripFuelAccountSummary {
  trip_id: string;
  trip_ref: string;
  origin: string;
  destination: string;
  status: string;
  machine_id: string;
  truck_registration: string;
  client_name: string | null;
  issue_count: number;
  total_litres: number;
  total_cost_tzs: number;
  transactions: Array<{
    fuel_log_id: string;
    transaction_id: string | null;
    requisition_number: string | null;
    receipt_number: string | null;
    recorded_at: string;
    station: string;
    litres: number;
    cost_tzs: number;
  }>;
}

// ============================================================================
// Pure Workflow Control & Calculation Helpers (Unit-Tested)
// ============================================================================

export function calculateRequisitionTotal(
  litres: number,
  pumpPrice: number,
  currency = "TZS"
): number {
  const safeLitres = Number.isFinite(litres) && litres > 0 ? litres : 0;
  const safePrice = Number.isFinite(pumpPrice) && pumpPrice >= 0 ? pumpPrice : 0;
  const raw = safeLitres * safePrice;
  const cur = String(currency || "TZS").toUpperCase();
  return cur === "TZS" ? Math.round(raw) : Math.round(raw * 100) / 100;
}

/**
 * CONTROL RULE (PDF): Approved PDF ONLY!
 * Draft, Pending Approval, Returned, and Rejected requisitions can NEVER generate an authorized PDF.
 */
export function canGenerateAuthorizedPdf(status: FuelRequisitionStatus): boolean {
  return (
    status === "approved" ||
    status === "pending_allocation" ||
    status === "allocated" ||
    status === "closed"
  );
}

export function canEditRequisition(status: FuelRequisitionStatus): boolean {
  return status === "draft" || status === "returned" || status === "pending_approval";
}

export function canSubmitRequisition(status: FuelRequisitionStatus): boolean {
  return status === "draft" || status === "returned";
}

export function canSubmitRequisitionWithStation(
  req: Pick<FuelRequisitionRecord, "status" | "filling_station">
): boolean {
  return canSubmitRequisition(req.status) && hasValidFillingStation(req.filling_station);
}

export function canApproveOrReject(status: FuelRequisitionStatus): boolean {
  return status === "pending_approval";
}

export function canConfirmFuelIssued(req: Pick<FuelRequisitionRecord, "status" | "fuel_log_id">): boolean {
  return req.status === "approved" && !req.fuel_log_id;
}

export function canAllocateToTrip(
  req: Pick<FuelRequisitionRecord, "status" | "fuel_log_id" | "allocated_trip_id">
): boolean {
  return req.status === "pending_allocation" && Boolean(req.fuel_log_id) && !req.allocated_trip_id;
}

export function canCloseRequisition(
  req: Pick<FuelRequisitionRecord, "status" | "fuel_log_id" | "allocated_trip_id">
): boolean {
  return req.status === "allocated" && Boolean(req.fuel_log_id) && Boolean(req.allocated_trip_id);
}

export function canAdjustConfirmedRequisition(
  req: Pick<FuelRequisitionRecord, "status" | "fuel_log_id">
): boolean {
  return (
    Boolean(req.fuel_log_id) &&
    (req.status === "pending_allocation" || req.status === "allocated" || req.status === "closed")
  );
}

export function canReallocateRequisitionTrip(
  req: Pick<FuelRequisitionRecord, "status" | "fuel_log_id" | "allocated_trip_id">
): boolean {
  return (
    Boolean(req.fuel_log_id) &&
    Boolean(req.allocated_trip_id) &&
    (req.status === "allocated" || req.status === "closed")
  );
}

export function evaluateOdometerVariance(
  enteredKm?: number | null,
  vehicleOdoKm?: number | null,
  gpsOdoKm?: number | null
): {
  severity: "ok" | "warn" | "high";
  warning: string | null;
  diffFromVehicleKm: number | null;
  diffFromGpsKm: number | null;
} {
  if (enteredKm == null || !Number.isFinite(enteredKm) || enteredKm <= 0) {
    return { severity: "ok", warning: null, diffFromVehicleKm: null, diffFromGpsKm: null };
  }

  const diffFromVehicleKm =
    vehicleOdoKm != null && Number.isFinite(vehicleOdoKm) && vehicleOdoKm > 0
      ? Math.round(enteredKm - vehicleOdoKm)
      : null;
  const diffFromGpsKm =
    gpsOdoKm != null && Number.isFinite(gpsOdoKm) && gpsOdoKm > 0
      ? Math.round(enteredKm - gpsOdoKm)
      : null;

  if (diffFromVehicleKm != null && diffFromVehicleKm < -5) {
    return {
      severity: "high",
      warning: `Entered odometer (${enteredKm.toLocaleString()} km) is ${Math.abs(diffFromVehicleKm).toLocaleString()} km LOWER than the truck's recorded odometer (${vehicleOdoKm?.toLocaleString()} km).`,
      diffFromVehicleKm,
      diffFromGpsKm,
    };
  }

  if (diffFromGpsKm != null && Math.abs(diffFromGpsKm) > 500) {
    return {
      severity: "high",
      warning: `Entered odometer differs from live GPS odometer (${gpsOdoKm?.toLocaleString()} km) by ${Math.abs(diffFromGpsKm).toLocaleString()} km — verify dash reading.`,
      diffFromVehicleKm,
      diffFromGpsKm,
    };
  }

  if (diffFromVehicleKm != null && diffFromVehicleKm > 4000) {
    return {
      severity: "warn",
      warning: `Odometer jumped by +${diffFromVehicleKm.toLocaleString()} km since last recorded reading (${vehicleOdoKm?.toLocaleString()} km). Double-check for typos.`,
      diffFromVehicleKm,
      diffFromGpsKm,
    };
  }

  return { severity: "ok", warning: null, diffFromVehicleKm, diffFromGpsKm };
}

/**
 * Pure finance & control summary over fuel_requisitions:
 * exposes pending approvals, approved PDF commitments, unallocated fuel,
 * requested-vs-actual variance, and unbilled station credit AP batches.
 */
export function computeFuelRequisitionFinanceSummary(
  requisitions: FuelRequisitionRecord[]
): FuelRequisitionFinanceSummary {
  let pendingApprovalCount = 0;
  let pendingApprovalTzs = 0;
  let committedApprovedCount = 0;
  let committedApprovedLitres = 0;
  let committedApprovedTzs = 0;
  let pendingAllocationCount = 0;
  let pendingAllocationLitres = 0;
  let pendingAllocationTzs = 0;
  let confirmedCount = 0;
  let confirmedLitres = 0;
  let confirmedCostTzs = 0;
  let totalLitresVariance = 0;
  let totalCostVarianceTzs = 0;
  let overBudgetCount = 0;
  let unbilledStationCreditCount = 0;
  let unbilledStationCreditTzs = 0;
  let cashImmediateCount = 0;
  let cashImmediateTzs = 0;
  let postedToDailyBudgetCount = 0;

  const unbilledMap = new Map<string, UnbilledStationCreditGroup>();

  for (const r of requisitions || []) {
    const reqTzs = convertToTzs(Number(r.requested_amount || 0), r.currency);
    const actualTzs =
      r.actual_amount_tzs != null && Number(r.actual_amount_tzs) > 0
        ? Number(r.actual_amount_tzs)
        : convertToTzs(Number(r.actual_amount || 0), r.currency);

    if (r.status === "pending_approval") {
      pendingApprovalCount++;
      pendingApprovalTzs += reqTzs;
    } else if (r.status === "approved") {
      committedApprovedCount++;
      committedApprovedLitres += Number(r.requested_litres || 0);
      committedApprovedTzs += reqTzs;
    } else if (r.status === "pending_allocation") {
      pendingAllocationCount++;
      pendingAllocationLitres += Number(r.actual_litres ?? r.requested_litres ?? 0);
      pendingAllocationTzs += actualTzs || reqTzs;
    }

    if (r.fuel_log_id) {
      confirmedCount++;
      const aLitres = Number(r.actual_litres || 0);
      const rLitres = Number(r.requested_litres || 0);
      confirmedLitres += aLitres;
      confirmedCostTzs += actualTzs;

      const lVar = aLitres - rLitres;
      const cVar = actualTzs - reqTzs;
      totalLitresVariance += lVar;
      totalCostVarianceTzs += cVar;
      if (reqTzs > 0 && actualTzs > reqTzs * 1.01) {
        overBudgetCount++;
      }

      if (r.daily_budget_entry_id) {
        postedToDailyBudgetCount++;
      }

      if (isStationCreditFuelPayment(r.payment_mode)) {
        if (!r.supplier_bill_id) {
          unbilledStationCreditCount++;
          unbilledStationCreditTzs += actualTzs;
          const stName = normalizeStationName(r.filling_station) || "Filling Station";
          const stKey = normalizeStationKey(stName);
          if (!unbilledMap.has(stKey)) {
            unbilledMap.set(stKey, {
              station: stName,
              stationKey: stKey,
              count: 0,
              totalLitres: 0,
              totalCostTzs: 0,
              requisitionIds: [],
              fuelLogIds: [],
              requisitions: [],
            });
          }
          const grp = unbilledMap.get(stKey)!;
          grp.count += 1;
          grp.totalLitres = Math.round((grp.totalLitres + aLitres) * 100) / 100;
          grp.totalCostTzs = Math.round(grp.totalCostTzs + actualTzs);
          grp.requisitionIds.push(r.id);
          grp.fuelLogIds.push(r.fuel_log_id);
          grp.requisitions.push(r);
        }
      } else {
        cashImmediateCount++;
        cashImmediateTzs += actualTzs;
      }
    }
  }

  return {
    pendingApprovalCount,
    pendingApprovalTzs: Math.round(pendingApprovalTzs),
    committedApprovedCount,
    committedApprovedLitres: Math.round(committedApprovedLitres * 100) / 100,
    committedApprovedTzs: Math.round(committedApprovedTzs),
    pendingAllocationCount,
    pendingAllocationLitres: Math.round(pendingAllocationLitres * 100) / 100,
    pendingAllocationTzs: Math.round(pendingAllocationTzs),
    confirmedCount,
    confirmedLitres: Math.round(confirmedLitres * 100) / 100,
    confirmedCostTzs: Math.round(confirmedCostTzs),
    totalLitresVariance: Math.round(totalLitresVariance * 100) / 100,
    totalCostVarianceTzs: Math.round(totalCostVarianceTzs),
    overBudgetCount,
    unbilledStationCreditCount,
    unbilledStationCreditTzs: Math.round(unbilledStationCreditTzs),
    unbilledByStation: Array.from(unbilledMap.values()).sort(
      (a, b) => b.totalCostTzs - a.totalCostTzs
    ),
    cashImmediateCount,
    cashImmediateTzs: Math.round(cashImmediateTzs),
    postedToDailyBudgetCount,
  };
}

export function isTripEligibleForAllocation(
  trip?: { id?: string | null; status?: string | null } | null
): boolean {
  if (!trip || !trip.id) return false;
  const status = String(trip.status || "").toLowerCase();
  return status !== "cancelled";
}

export function generateNextSequentialCode(
  prefix: string,
  existingCodes: Array<string | null | undefined>,
  year = new Date().getFullYear()
): string {
  const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`, "i");
  let maxSeq = 0;
  for (const code of existingCodes) {
    if (!code) continue;
    const m = String(code).trim().match(pattern);
    if (m && m[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, "0")}`;
}

export function generateApprovalCode(requisitionNumber: string): string {
  const clean = requisitionNumber.replace(/[^A-Z0-9]/gi, "").slice(-6).toUpperCase();
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `AUTH-${clean}-${rnd}`;
}

/**
 * Accumulates total litres and actual fuel cost (TZS) for a trip across multiple fuel issues,
 * strictly deduplicating by `fuel_log.id` so a fuel transaction is NEVER counted twice.
 */
export function recomputeTripFuelTotals(
  logs: Array<{
    id: string;
    fuel_litres?: number | null;
    fuel_cost?: number | null;
    currency?: string | null;
  }>,
  usdToTzsRate = DEFAULT_USD_TO_TZS_RATE
): { totalLitres: number; totalCostTzs: number; issueCount: number } {
  const seen = new Set<string>();
  let totalLitres = 0;
  let totalCostTzs = 0;

  for (const log of logs) {
    if (!log?.id || seen.has(log.id)) continue;
    seen.add(log.id);
    totalLitres += Number(log.fuel_litres || 0);
    totalCostTzs += convertToTzs(Number(log.fuel_cost || 0), log.currency || "TZS", usdToTzsRate);
  }

  return {
    totalLitres: Math.round(totalLitres * 100) / 100,
    totalCostTzs: Math.round(totalCostTzs),
    issueCount: seen.size,
  };
}

export function parseFuelOrderMetaFromNotes(notes?: string | null): {
  requisitionNumber: string | null;
  transactionId: string | null;
  receiptNumber: string | null;
  tripTagId: string | null;
} {
  const txt = String(notes || "");
  const orderMatch = txt.match(/Fuel Order:\s*([A-Z0-9-]+)/i);
  const txMatch = txt.match(/Tx:\s*([A-Z0-9-]+)/i);
  const receiptMatch = txt.match(/Receipt:\s*([^|\]]+)/i);
  const tripMatch = txt.match(/\[Trip:[^\]]*#([a-f0-9]{8})\]/i);
  return {
    requisitionNumber: orderMatch?.[1]?.trim() || null,
    transactionId: txMatch?.[1]?.trim() || null,
    receiptNumber: receiptMatch?.[1]?.trim() || null,
    tripTagId: tripMatch?.[1]?.toLowerCase() || null,
  };
}

export function formatTripDisplayRef(trip: any): string {
  if (!trip) return "";
  const meta = parseCargoMeta(trip.cargo_description);
  const orderNo = meta?.order_no || trip.client_order_no;
  const ref = orderNo ? `DO-${orderNo}` : `TRIP-${String(trip.id || "").slice(0, 8).toUpperCase()}`;
  const route = `${trip.origin || "Origin"} → ${trip.destination || "Destination"}`;
  return `${ref} · ${route}`;
}

function makeAuditEntry(params: {
  action: string;
  label: string;
  from: FuelRequisitionStatus | null;
  to: FuelRequisitionStatus;
  actor: FuelRequisitionActor;
  note?: string | null;
}): FuelRequisitionAuditEntry {
  return {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    action: params.action,
    label: params.label,
    from_status: params.from,
    to_status: params.to,
    actor_id: params.actor.userId ?? null,
    actor_name: params.actor.name || "System User",
    actor_role: params.actor.role ?? null,
    note: params.note || null,
    timestamp: new Date().toISOString(),
  };
}

function normalizeRequisitionRow(row: any): FuelRequisitionRecord {
  return {
    ...row,
    requested_litres: Number(row.requested_litres || 0),
    pump_price: Number(row.pump_price || 0),
    requested_amount: Number(row.requested_amount || 0),
    odometer_km: row.odometer_km != null ? Number(row.odometer_km) : null,
    actual_litres: row.actual_litres != null ? Number(row.actual_litres) : null,
    actual_pump_price: row.actual_pump_price != null ? Number(row.actual_pump_price) : null,
    actual_amount: row.actual_amount != null ? Number(row.actual_amount) : null,
    actual_amount_tzs: row.actual_amount_tzs != null ? Number(row.actual_amount_tzs) : null,
    actual_odometer_km: row.actual_odometer_km != null ? Number(row.actual_odometer_km) : null,
    payment_mode: (row.payment_mode || "station_credit") as FuelPaymentMode,
    supplier_bill_id: row.supplier_bill_id || null,
    daily_budget_entry_id: row.daily_budget_entry_id || null,
    exchange_rate_to_tzs: row.exchange_rate_to_tzs != null ? Number(row.exchange_rate_to_tzs) : null,
    gps_odometer_km: row.gps_odometer_km != null ? Number(row.gps_odometer_km) : null,
    audit_trail: Array.isArray(row.audit_trail) ? row.audit_trail : [],
  };
}

/**
 * Allocates an atomic sequential FR-YYYY-XXXX or FTX-YYYY-XXXX code via Postgres RPC,
 * falling back cleanly to client-side scan if the RPC is unavailable.
 */
async function allocateSequentialFuelCode(
  organisationId: string,
  prefix: "FR" | "FTX"
): Promise<string> {
  const year = new Date().getFullYear();
  try {
    const { data, error } = await (supabase as any).rpc("next_fuel_requisition_code", {
      _org_id: organisationId,
      _prefix: prefix,
      _year: year,
    });
    if (!error && typeof data === "string" && data.trim()) {
      return data.trim();
    }
  } catch {
    // Fallback below if RPC unavailable
  }

  const col = prefix === "FR" ? "requisition_number" : "transaction_id";
  const query = (supabase as any)
    .from("fuel_requisitions")
    .select(col)
    .eq("organisation_id", organisationId)
    .order("created_at", { ascending: false })
    .limit(500);
  const { data: existingRows } =
    prefix === "FTX" ? await query.not("transaction_id", "is", null) : await query;

  return generateNextSequentialCode(
    prefix,
    (existingRows || []).map((r: any) => r[col]),
    year
  );
}

/**
 * Reads the vehicle's latest GPS odometer reading (if GPS tracking is active) so
 * Fuel Confirmation can alert operators on large dash vs GPS odometer discrepancies.
 */
export async function fetchLatestGpsOdometerForMachine(
  machineId: string
): Promise<{ odometer_km: number | null; recorded_at: string | null }> {
  if (!machineId) return { odometer_km: null, recorded_at: null };
  try {
    const { data } = await (supabase as any)
      .from("latest_vehicle_positions")
      .select("odometer_km, recorded_at")
      .eq("vehicle_id", machineId)
      .maybeSingle();
    if (data && data.odometer_km != null && Number(data.odometer_km) > 0) {
      return { odometer_km: Number(data.odometer_km), recorded_at: data.recorded_at || null };
    }
  } catch {
    // GPS table may not have a row for this truck
  }
  return { odometer_km: null, recorded_at: null };
}

// ============================================================================
// Database Operations (Single-Posting Guarantee + Trip Account Accumulation)
// ============================================================================

export async function listFuelRequisitions(organisationId: string): Promise<FuelRequisitionRecord[]> {
  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .select("*")
    .eq("organisation_id", organisationId)
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error) {
    throw new Error(error.message || "Failed to load fuel requisitions");
  }
  return (data || []).map(normalizeRequisitionRow);
}

export async function createFuelRequisition(
  organisationId: string,
  input: FuelRequisitionInput,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  const cleanStation = normalizeStationName(input.filling_station);
  if (input.submitForApproval && !hasValidFillingStation(cleanStation)) {
    throw new Error(
      "Fuel Station is required. Please pick or add a Fuel Station before submitting for Management Approval."
    );
  }

  const reqNumber = await allocateSequentialFuelCode(organisationId, "FR");
  const paymentMode: FuelPaymentMode = input.payment_mode || "station_credit";

  const requestedAmount = calculateRequisitionTotal(
    input.requested_litres,
    input.pump_price,
    input.currency
  );
  const now = new Date().toISOString();
  const initialStatus: FuelRequisitionStatus = input.submitForApproval
    ? "pending_approval"
    : "draft";

  const auditTrail: FuelRequisitionAuditEntry[] = [
    makeAuditEntry({
      action: "CREATE_REQUISITION",
      label: "Requisition Created by Operations",
      from: null,
      to: "draft",
      actor,
      note: `${input.requested_litres} L ${input.fuel_type} @ ${cleanStation || "Station TBD"} (${input.currency} ${requestedAmount.toLocaleString()} · ${getFuelPaymentModeMeta(paymentMode).shortLabel})`,
    }),
  ];

  if (input.submitForApproval) {
    auditTrail.push(
      makeAuditEntry({
        action: "SUBMIT_FOR_APPROVAL",
        label: "Submitted for Management Approval",
        from: "draft",
        to: "pending_approval",
        actor,
        note: input.requested_trip_ref ? `Trip Ref: ${input.requested_trip_ref}` : "No trip reference yet",
      })
    );
  }

  const payload = {
    organisation_id: organisationId,
    requisition_number: reqNumber,
    status: initialStatus,
    machine_id: input.machine_id,
    truck_registration: input.truck_registration.trim(),
    driver_id: input.driver_id || null,
    driver_code: input.driver_code?.trim() || null,
    driver_name: input.driver_name.trim(),
    driver_phone: input.driver_phone?.trim() || null,
    fuel_type: input.fuel_type || "Diesel",
    filling_station: cleanStation,
    requested_litres: Number(input.requested_litres),
    pump_price: Number(input.pump_price),
    currency: (input.currency || "TZS").toUpperCase(),
    requested_amount: requestedAmount,
    payment_mode: paymentMode,
    odometer_km: input.odometer_km != null && Number.isFinite(input.odometer_km) ? Number(input.odometer_km) : null,
    remarks: input.remarks?.trim() || null,
    requested_trip_id: input.requested_trip_id || null,
    requested_trip_ref: input.requested_trip_ref?.trim() || null,
    created_by: actor.userId ?? null,
    created_by_name: actor.name,
    submitted_at: input.submitForApproval ? now : null,
    audit_trail: auditTrail,
  };

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .insert(payload)
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message || "Failed to create fuel requisition");
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function updateFuelRequisition(
  req: FuelRequisitionRecord,
  input: FuelRequisitionInput,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (!canEditRequisition(req.status)) {
    throw new Error("Only Draft, Returned, or Pending Approval requisitions can be edited.");
  }

  const cleanStation = normalizeStationName(input.filling_station);
  const nextStatus: FuelRequisitionStatus = input.submitForApproval
    ? "pending_approval"
    : "draft";

  if (nextStatus === "pending_approval" && !hasValidFillingStation(cleanStation)) {
    throw new Error(
      "Fuel Station is required. Please pick or add a Fuel Station before submitting for Management Approval."
    );
  }

  const requestedAmount = calculateRequisitionTotal(
    input.requested_litres,
    input.pump_price,
    input.currency
  );
  const now = new Date().toISOString();

  const isPendingEdit = req.status === "pending_approval";
  const editAction =
    req.status === "returned"
      ? "CORRECT_RETURNED_REQUISITION"
      : isPendingEdit
      ? "EDIT_PENDING_REQUISITION"
      : "EDIT_DRAFT";
  const editLabel =
    req.status === "returned"
      ? "Returned Requisition Corrected"
      : isPendingEdit
      ? nextStatus === "pending_approval"
        ? "Pending Requisition Edited"
        : "Pending Requisition Moved to Draft"
      : "Draft Updated";

  const nextAudit = [...req.audit_trail];
  nextAudit.push(
    makeAuditEntry({
      action: editAction,
      label: editLabel,
      from: req.status,
      to: nextStatus,
      actor,
      note: `${input.requested_litres} L ${input.fuel_type} @ ${cleanStation || "Station TBD"} (${input.currency} ${requestedAmount.toLocaleString()})`,
    })
  );

  if (input.submitForApproval && req.status !== "pending_approval") {
    nextAudit.push(
      makeAuditEntry({
        action: "SUBMIT_FOR_APPROVAL",
        label:
          req.status === "returned"
            ? "Resubmitted for Management Approval"
            : "Submitted for Management Approval",
        from: req.status,
        to: "pending_approval",
        actor,
      })
    );
  }

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: nextStatus,
      machine_id: input.machine_id,
      truck_registration: input.truck_registration.trim(),
      driver_id: input.driver_id || null,
      driver_code: input.driver_code?.trim() || null,
      driver_name: input.driver_name.trim(),
      driver_phone: input.driver_phone?.trim() || null,
      fuel_type: input.fuel_type || "Diesel",
      filling_station: cleanStation,
      requested_litres: Number(input.requested_litres),
      pump_price: Number(input.pump_price),
      currency: (input.currency || "TZS").toUpperCase(),
      requested_amount: requestedAmount,
      payment_mode: input.payment_mode || req.payment_mode || "station_credit",
      odometer_km: input.odometer_km != null && Number.isFinite(input.odometer_km) ? Number(input.odometer_km) : null,
      remarks: input.remarks?.trim() || null,
      requested_trip_id: input.requested_trip_id || null,
      requested_trip_ref: input.requested_trip_ref?.trim() || null,
      submitted_at: input.submitForApproval ? req.submitted_at || now : req.submitted_at,
      rejection_reason: input.submitForApproval ? null : req.rejection_reason,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to update requisition");
  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function submitFuelRequisition(
  req: FuelRequisitionRecord,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (!canSubmitRequisition(req.status)) {
    throw new Error("Requisition cannot be submitted from its current status.");
  }
  if (!hasValidFillingStation(req.filling_station)) {
    throw new Error(
      "Fuel Station is required. Please edit this requisition and pick or add a Fuel Station before submitting for Management Approval."
    );
  }
  const now = new Date().toISOString();
  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: "SUBMIT_FOR_APPROVAL",
      label: "Submitted for Management Approval",
      from: req.status,
      to: "pending_approval",
      actor,
    }),
  ];

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: "pending_approval",
      submitted_at: now,
      rejection_reason: null,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to submit requisition");
  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function approveFuelRequisition(
  req: FuelRequisitionRecord,
  actor: FuelRequisitionActor,
  note?: string
): Promise<FuelRequisitionRecord> {
  if (!canApproveOrReject(req.status)) {
    throw new Error("Only requisitions pending management approval can be approved.");
  }
  if (!hasValidFillingStation(req.filling_station)) {
    throw new Error(
      "Cannot approve without a Fuel Station. Please edit or return this requisition to assign a Fuel Station first."
    );
  }

  const now = new Date().toISOString();
  const approvalCode = generateApprovalCode(req.requisition_number);
  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: "MANAGEMENT_APPROVED",
      label: "Management Approved — Authorized Fuel Order Unlocked",
      from: "pending_approval",
      to: "approved",
      actor,
      note: note?.trim() ? `${approvalCode} · ${note.trim()}` : `Authorization Code: ${approvalCode}`,
    }),
  ];

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: "approved",
      reviewed_by: actor.userId ?? null,
      reviewed_by_name: actor.name,
      reviewed_at: now,
      approval_code: approvalCode,
      rejection_reason: null,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to approve fuel requisition");
  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function rejectOrReturnFuelRequisition(
  req: FuelRequisitionRecord,
  mode: "returned" | "rejected",
  reason: string,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (!canApproveOrReject(req.status)) {
    throw new Error("Only requisitions pending management approval can be rejected or returned.");
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error("A reason is mandatory when returning or rejecting a fuel requisition.");
  }

  const now = new Date().toISOString();
  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: mode === "returned" ? "RETURNED_FOR_CORRECTION" : "MANAGEMENT_REJECTED",
      label: mode === "returned" ? "Returned to Operations for Correction" : "Rejected by Management",
      from: "pending_approval",
      to: mode,
      actor,
      note: cleanReason,
    }),
  ];

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: mode,
      reviewed_by: actor.userId ?? null,
      reviewed_by_name: actor.name,
      reviewed_at: now,
      rejection_reason: cleanReason,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to update requisition status");
  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function markAuthorizedPdfDistribution(
  req: FuelRequisitionRecord,
  target: "generated" | "driver" | "station",
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (!canGenerateAuthorizedPdf(req.status)) {
    throw new Error("Control Violation: Authorized Fuel Order PDF is strictly available for Approved requisitions only.");
  }

  const now = new Date().toISOString();
  const patch: Record<string, any> = {};
  let action = "PDF_GENERATED";
  let label = "Authorized Fuel Order PDF Generated";

  if (target === "generated") {
    patch.pdf_generated_at = req.pdf_generated_at || now;
  } else if (target === "driver") {
    patch.pdf_generated_at = req.pdf_generated_at || now;
    patch.driver_pdf_sent_at = now;
    action = "DRIVER_RECEIVED_PDF";
    label = "Driver Received Authorized Fuel Order PDF";
  } else if (target === "station") {
    patch.pdf_generated_at = req.pdf_generated_at || now;
    patch.station_pdf_sent_at = now;
    action = "STATION_RECEIVED_PDF";
    label = "Filling Station Received Authorized Fuel Order PDF";
  }

  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action,
      label,
      from: req.status,
      to: req.status,
      actor,
      note: `${req.requisition_number}${req.approval_code ? ` (${req.approval_code})` : ""}`,
    }),
  ];
  patch.audit_trail = nextAudit;

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update(patch)
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to log PDF distribution");
  return normalizeRequisitionRow(data);
}

/**
 * Recalculates & updates a Trip's accumulated Fuel Account (`trips.fuel_used_l`, `trips.cost`, `trips.fuel_log_id`)
 * from ALL canonical `fuel_logs` rows linked to that trip (deduplicated strictly by `fuel_logs.id` -> zero double posting!).
 */
export async function syncTripFuelAccount(tripId: string): Promise<{
  totalLitres: number;
  totalCostTzs: number;
  issueCount: number;
}> {
  const { data: tripRow, error: tripErr } = await (supabase as any)
    .from("trips")
    .select("id, machine_id, cargo_description")
    .eq("id", tripId)
    .maybeSingle();

  if (tripErr || !tripRow) {
    throw new Error("Target trip not found for fuel account update.");
  }

  // Always use the platform's canonical TZS conversion rate so Truck Fuel Account,
  // Trip Fuel Account, Fuel Reconciliation, and Financial Overview match 1:1.
  const rate = DEFAULT_USD_TO_TZS_RATE;
  const shortId = String(tripId).slice(0, 8).toLowerCase();

  // Pull all fuel logs directly referencing trip_id AND any legacy machine fuel logs tagged with #shortId in notes
  const [{ data: directLogs }, { data: machineLogs }] = await Promise.all([
    (supabase as any)
      .from("fuel_logs")
      .select("id, fuel_litres, fuel_cost, currency, notes, created_at")
      .eq("trip_id", tripId),
    tripRow.machine_id
      ? (supabase as any)
          .from("fuel_logs")
          .select("id, fuel_litres, fuel_cost, currency, notes, trip_id, created_at")
          .eq("machine_id", tripRow.machine_id)
          .ilike("notes", `%#${shortId}%`)
      : Promise.resolve({ data: [] }),
  ]);

  const combined = [...(directLogs || []), ...(machineLogs || [])];
  const totals = recomputeTripFuelTotals(combined, rate);

  const latestLogId =
    combined.length > 0
      ? [...combined].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0]?.id ?? null
      : null;

  const { error: updErr } = await (supabase as any)
    .from("trips")
    .update({
      fuel_used_l: totals.totalLitres > 0 ? totals.totalLitres : null,
      cost: totals.totalCostTzs > 0 ? totals.totalCostTzs : null,
      fuel_log_id: latestLogId,
    })
    .eq("id", tripId);

  if (updErr) {
    throw new Error(updErr.message || "Failed to update trip fuel account");
  }

  return totals;
}

/**
 * Step 5-8 of PDF Workflow:
 *  - Confirm fuel issued (actual litres, actual cost, receipt number)
 *  - Post confirmed litres & cost ONCE against Truck ID into `public.fuel_logs`
 *  - Check Valid Trip Reference Available?
 *      YES -> Allocate to Existing Trip + Update Trip Fuel Account (+ optional Close)
 *      NO  -> Pending Trip Allocation (hold against Truck ID until next confirmed trip)
 */
export async function confirmFuelIssued(
  req: FuelRequisitionRecord,
  input: ConfirmFuelIssueInput,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (req.fuel_log_id) {
    throw new Error("Duplicate Posting Blocked: This requisition has already been posted to the Truck Fuel Account.");
  }
  if (!canConfirmFuelIssued(req)) {
    throw new Error("Only Approved fuel requisitions can be confirmed as issued.");
  }
  if (!input.receipt_number.trim()) {
    throw new Error("Station receipt number is required to confirm fuel issuance.");
  }
  if (!(Number(input.actual_litres) > 0)) {
    throw new Error("Actual dispensed litres must be greater than zero.");
  }

  // Generate unique Transaction ID atomically via DB RPC (fallback to scan)
  const transactionId = await allocateSequentialFuelCode(req.organisation_id, "FTX");
  const paymentMode: FuelPaymentMode = input.payment_mode || req.payment_mode || "station_credit";
  const cleanStation = normalizeStationName(req.filling_station) || "Filling Station";

  // Check if a valid non-cancelled trip reference is available
  const candidateTripId = input.trip_id !== undefined ? input.trip_id : req.requested_trip_id;
  let validTrip: any = null;
  if (candidateTripId) {
    const { data: tripRow } = await (supabase as any)
      .from("trips")
      .select("id, origin, destination, status, client_order_no, cargo_description")
      .eq("id", candidateTripId)
      .eq("organisation_id", req.organisation_id)
      .maybeSingle();

    if (isTripEligibleForAllocation(tripRow)) {
      validTrip = tripRow;
    }
  }

  const actualLitres = Number(input.actual_litres);
  const actualAmount = Number(input.actual_amount);
  const actualPumpPrice =
    Number(input.actual_pump_price) > 0
      ? Number(input.actual_pump_price)
      : actualLitres > 0
      ? Math.round((actualAmount / actualLitres) * 100) / 100
      : req.pump_price;
  const actualAmountTzs = convertToTzs(actualAmount, req.currency);
  const now = new Date().toISOString();
  const recordedDate = (input.issued_at || now).slice(0, 10);

  // Resolve live GPS odometer if not passed in
  let gpsOdoKm = input.gps_odometer_km ?? null;
  if (gpsOdoKm == null) {
    const gpsInfo = await fetchLatestGpsOdometerForMachine(req.machine_id);
    gpsOdoKm = gpsInfo.odometer_km;
  }

  const tripHeader = validTrip
    ? `[Trip: ${validTrip.origin || "Origin"} to ${validTrip.destination || "Destination"} #${String(validTrip.id).slice(0, 8)}]`
    : "[Pending Trip Allocation]";

  const fuelLogNotes = `[Fuel Order: ${req.requisition_number} | Tx: ${transactionId} | Receipt: ${input.receipt_number.trim()}] ${tripHeader}${input.note?.trim() ? ` · ${input.note.trim()}` : ""}`;

  // 1. UPDATE TRUCK FUEL ACCOUNT — Post confirmed litres & cost ONCE against Truck ID
  //    Idempotent recovery: if a prior confirmation inserted fuel_logs before failing later,
  //    reuse that existing fuel_logs row instead of hitting idx_fuel_logs_requisition_unique.
  let insertedLogId: string | null = null;
  const { data: priorLog } = await (supabase as any)
    .from("fuel_logs")
    .select("id")
    .eq("requisition_id", req.id)
    .maybeSingle();

  if (priorLog?.id) {
    insertedLogId = priorLog.id;
    await (supabase as any)
      .from("fuel_logs")
      .update({
        recorded_at: recordedDate,
        fuel_litres: actualLitres,
        fuel_cost: actualAmount,
        odometer: input.actual_odometer_km ?? req.odometer_km ?? null,
        station: cleanStation,
        notes: fuelLogNotes,
        trip_id: validTrip?.id ?? null,
        receipt_number: input.receipt_number.trim(),
        payment_mode: paymentMode,
      })
      .eq("id", priorLog.id);
  } else {
    const { data: insertedLog, error: logErr } = await (supabase as any)
      .from("fuel_logs")
      .insert({
        machine_id: req.machine_id,
        recorded_at: recordedDate,
        fuel_litres: actualLitres,
        fuel_cost: actualAmount,
        currency: req.currency || "TZS",
        odometer: input.actual_odometer_km ?? req.odometer_km ?? null,
        station: cleanStation,
        notes: fuelLogNotes,
        created_by: actor.userId ?? null,
        trip_id: validTrip?.id ?? null,
        requisition_id: req.id,
        transaction_id: transactionId,
        receipt_number: input.receipt_number.trim(),
        fuel_type: req.fuel_type || "Diesel",
        driver_id: req.driver_id || null,
        payment_mode: paymentMode,
      })
      .select("id")
      .single();

    if (logErr || !insertedLog?.id) {
      throw new Error(logErr?.message || "Failed to post fuel transaction to Truck Fuel Account.");
    }
    insertedLogId = insertedLog.id;
  }
  const insertedLog = { id: insertedLogId };

  // Update vehicle odometer if provided & higher + record canonical meter_readings entry
  const finalOdo = input.actual_odometer_km ?? req.odometer_km;
  if (finalOdo != null && finalOdo > 0) {
    const { data: mach } = await (supabase as any)
      .from("machines")
      .select("current_odometer_km, current_hours")
      .eq("id", req.machine_id)
      .maybeSingle();
    const existingOdo = Number(mach?.current_odometer_km ?? mach?.current_hours ?? 0);
    if (finalOdo >= existingOdo) {
      await (supabase as any)
        .from("machines")
        .update({ current_odometer_km: finalOdo, current_hours: finalOdo })
        .eq("id", req.machine_id);
    }
    try {
      await (supabase as any).from("meter_readings").insert({
        organisation_id: req.organisation_id,
        machine_id: req.machine_id,
        reading: finalOdo,
        reading_date: recordedDate,
        notes: `Fuel Requisition ${req.requisition_number} (${transactionId} · Receipt #${input.receipt_number.trim()})`,
        recorded_by: actor.userId ?? null,
      });
    } catch {
      // Non-blocking if meter_readings table/RLS not active
    }
  }

  // 1b. Optionally post cash / card / mobile disbursements ONCE into Finance Daily Budget Ledger
  let dailyBudgetEntryId: string | null = null;
  const shouldPostDailyBudget =
    input.post_to_daily_budget !== undefined
      ? Boolean(input.post_to_daily_budget)
      : getFuelPaymentModeMeta(paymentMode).defaultPostToDailyBudget;

  if (shouldPostDailyBudget) {
    try {
      const isUsd = String(req.currency || "TZS").toUpperCase() === "USD";
      const budgetPaymentMethod =
        paymentMode === "mobile_money"
          ? "mpesa"
          : paymentMode === "bank_transfer"
          ? "bank_transfer"
          : paymentMode === "fuel_card"
          ? "card"
          : "cash";
      const nowIso = new Date().toISOString();
      const { data: budgetRow, error: budgetErr } = await (supabase as any)
        .from("finance_daily_budget_entries")
        .insert({
          organisation_id: req.organisation_id,
          budget_date: recordedDate,
          description: `Fuel ${req.fuel_type || "Diesel"} ${actualLitres}L — ${cleanStation} (${req.requisition_number} · Receipt #${input.receipt_number.trim()})`,
          expenses_for: `Truck ${req.truck_registration}${validTrip ? ` (${validTrip.origin || "Origin"} → ${validTrip.destination || "Destination"})` : ""}`,
          expenses_code: "EXP-FUEL",
          requested_by: req.created_by_name || actor.name,
          category: "Fuel & Lubricants",
          truck_no: req.truck_registration,
          vehicle_id: req.machine_id,
          trip_id: validTrip?.id ?? null,
          amount_usd: isUsd ? actualAmount : 0,
          paid_usd: isUsd ? actualAmount : 0,
          balance_usd: 0,
          amount_tzs: isUsd ? 0 : actualAmountTzs,
          paid_tzs: isUsd ? 0 : actualAmountTzs,
          balance_tzs: 0,
          received_by: req.driver_name,
          payment_method: budgetPaymentMethod,
          voucher_no: transactionId,
          fuel_requisition_id: req.id,
          fuel_log_id: insertedLog.id,
          approval_status: "approved",
          reviewed_at: req.approved_at || nowIso,
          reviewed_by: req.approved_by || actor.userId || null,
          reviewed_by_name: req.approved_by_name || actor.name,
          notes: fuelLogNotes,
          created_by: actor.userId ?? null,
        })
        .select("id")
        .maybeSingle();

      if (!budgetErr && budgetRow?.id) {
        dailyBudgetEntryId = budgetRow.id;
      }
    } catch {
      // Non-fatal if user lacks Finance Daily Budget write permission
    }
  }

  // 2. Branch on VALID TRIP REFERENCE AVAILABLE?
  const nextAudit = [...req.audit_trail];
  nextAudit.push(
    makeAuditEntry({
      action: "FUEL_ISSUED_CONFIRMED",
      label: "Fuel Issued & Confirmed at Station",
      from: "approved",
      to: validTrip ? (input.close_immediately ? "closed" : "allocated") : "pending_allocation",
      actor,
      note: `Actual: ${actualLitres} L · ${req.currency} ${actualAmount.toLocaleString()} · Receipt #${input.receipt_number.trim()} · Tx ${transactionId}`,
    })
  );
  nextAudit.push(
    makeAuditEntry({
      action: "TRUCK_FUEL_ACCOUNT_POSTED",
      label: "Posted Once to Truck Fuel Account",
      from: "approved",
      to: validTrip ? (input.close_immediately ? "closed" : "allocated") : "pending_allocation",
      actor,
      note: `Truck ${req.truck_registration} · Unique Fuel Log ${transactionId} (single posting)`,
    })
  );

  let nextStatus: FuelRequisitionStatus = "pending_allocation";
  let allocatedTripId: string | null = null;
  let allocatedAt: string | null = null;
  let tripAccountUpdatedAt: string | null = null;
  let closedAt: string | null = null;

  if (validTrip) {
    // YES -> Allocate to Existing Trip & Update Trip Fuel Account
    const tripTotals = await syncTripFuelAccount(validTrip.id);
    allocatedTripId = validTrip.id;
    allocatedAt = now;
    tripAccountUpdatedAt = now;
    nextStatus = input.close_immediately ? "closed" : "allocated";

    nextAudit.push(
      makeAuditEntry({
        action: "ALLOCATED_TO_TRIP",
        label: "Allocated to Existing Trip",
        from: "approved",
        to: "allocated",
        actor,
        note: `Linked ${transactionId} to ${formatTripDisplayRef(validTrip)} (no duplicate expense)`,
      })
    );
    nextAudit.push(
      makeAuditEntry({
        action: "TRIP_FUEL_ACCOUNT_UPDATED",
        label: "Trip Fuel Account Updated",
        from: "allocated",
        to: nextStatus,
        actor,
        note: `Trip accumulated fuel: ${tripTotals.totalLitres} L · TZS ${tripTotals.totalCostTzs.toLocaleString()} across ${tripTotals.issueCount} issue(s)`,
      })
    );

    if (input.close_immediately) {
      closedAt = now;
      nextAudit.push(
        makeAuditEntry({
          action: "REQUISITION_CLOSED",
          label: "Requisition Closed",
          from: "allocated",
          to: "closed",
          actor,
          note: "Confirmed, posted to truck, and allocated to trip.",
        })
      );
    }
  } else {
    // NO -> Hold in Pending Trip Allocation against Truck ID
    nextAudit.push(
      makeAuditEntry({
        action: "PENDING_TRIP_ALLOCATION",
        label: "Held in Pending Trip Allocation",
        from: "approved",
        to: "pending_allocation",
        actor,
        note: `No active trip reference available — held against Truck ${req.truck_registration} until assigned to next confirmed trip.`,
      })
    );
  }

  if (dailyBudgetEntryId) {
    nextAudit.push(
      makeAuditEntry({
        action: "DAILY_BUDGET_POSTED",
        label: "Synced to Finance Daily Budget Ledger",
        from: nextStatus,
        to: nextStatus,
        actor,
        note: `Posted ${getFuelPaymentModeMeta(paymentMode).shortLabel} disbursement (TZS ${actualAmountTzs.toLocaleString()}) under Fuel & Lubricants`,
      })
    );
  }

  const { data: updatedReq, error: updErr } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: nextStatus,
      transaction_id: transactionId,
      issued_at: input.issued_at || now,
      issued_by: actor.userId ?? null,
      issued_by_name: actor.name,
      actual_litres: actualLitres,
      actual_pump_price: actualPumpPrice,
      actual_amount: actualAmount,
      actual_amount_tzs: actualAmountTzs,
      receipt_number: input.receipt_number.trim(),
      actual_odometer_km: finalOdo ?? null,
      payment_mode: paymentMode,
      exchange_rate_to_tzs: DEFAULT_USD_TO_TZS_RATE,
      gps_odometer_km: gpsOdoKm,
      daily_budget_entry_id: dailyBudgetEntryId,
      fuel_log_id: insertedLog.id,
      truck_account_posted_at: now,
      allocated_trip_id: allocatedTripId,
      allocated_at: allocatedAt,
      allocated_by: allocatedTripId ? actor.userId ?? null : null,
      allocated_by_name: allocatedTripId ? actor.name : null,
      trip_account_updated_at: tripAccountUpdatedAt,
      closed_at: closedAt,
      closed_by: closedAt ? actor.userId ?? null : null,
      closed_by_name: closedAt ? actor.name : null,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (updErr) {
    throw new Error(updErr.message || "Failed to update fuel requisition after posting");
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  if (dailyBudgetEntryId) {
    window.dispatchEvent(new CustomEvent("mc_org_data_synced", { detail: { orgId: req.organisation_id } }));
  }
  return normalizeRequisitionRow(updatedReq);
}

/**
 * Deferred Allocation (from Pending Trip Allocation -> Confirmed Trip):
 * Links the ALREADY-POSTED canonical `fuel_logs` row to the chosen Trip (NO duplicate fuel_logs row!)
 * and recalculates the Trip Fuel Account.
 */
export async function allocateRequisitionToTrip(
  req: FuelRequisitionRecord,
  tripId: string,
  actor: FuelRequisitionActor,
  options?: { closeImmediately?: boolean; note?: string }
): Promise<FuelRequisitionRecord> {
  if (!canAllocateToTrip(req)) {
    throw new Error("This requisition is not awaiting trip allocation.");
  }
  if (!req.fuel_log_id) {
    throw new Error("Cannot allocate: missing confirmed Truck Fuel Account transaction.");
  }

  const { data: tripRow, error: tripErr } = await (supabase as any)
    .from("trips")
    .select("id, machine_id, origin, destination, status, client_order_no, cargo_description")
    .eq("id", tripId)
    .eq("organisation_id", req.organisation_id)
    .maybeSingle();

  if (tripErr || !isTripEligibleForAllocation(tripRow)) {
    throw new Error("Selected trip is not valid or has been cancelled.");
  }
  if (tripRow.machine_id && req.machine_id && tripRow.machine_id !== req.machine_id) {
    throw new Error("Cross-truck allocation blocked: selected trip belongs to a different vehicle.");
  }

  // Update the EXISTING fuel_logs row in-place — strictly NO duplicate posting!
  const { data: existingLog } = await (supabase as any)
    .from("fuel_logs")
    .select("id, notes")
    .eq("id", req.fuel_log_id)
    .maybeSingle();

  const tripHeader = `[Trip: ${tripRow.origin || "Origin"} to ${tripRow.destination || "Destination"} #${String(tripRow.id).slice(0, 8)}]`;
  const updatedNotes = String(existingLog?.notes || "")
    .replace(/\[Pending Trip Allocation\]/gi, tripHeader)
    .trim();
  const finalNotes = updatedNotes.includes(tripHeader)
    ? updatedNotes
    : `${updatedNotes} ${tripHeader}`.trim();

  const { error: linkErr } = await (supabase as any)
    .from("fuel_logs")
    .update({
      trip_id: tripRow.id,
      notes: finalNotes,
    })
    .eq("id", req.fuel_log_id);

  if (linkErr) {
    throw new Error(linkErr.message || "Failed to link existing fuel transaction to trip.");
  }

  // Accumulate Trip Fuel Account (all fuel issues for this trip, zero duplicate posting)
  const tripTotals = await syncTripFuelAccount(tripRow.id);

  // Keep linked Finance Daily Budget entry's trip_id synced too
  if (req.daily_budget_entry_id) {
    try {
      await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({ trip_id: tripRow.id })
        .eq("id", req.daily_budget_entry_id);
    } catch {
      // non-fatal
    }
  }
  const now = new Date().toISOString();
  const closeNow = Boolean(options?.closeImmediately);
  const nextStatus: FuelRequisitionStatus = closeNow ? "closed" : "allocated";

  const nextAudit = [...req.audit_trail];
  nextAudit.push(
    makeAuditEntry({
      action: "ALLOCATED_TO_TRIP",
      label: "Allocated from Holding Queue to Confirmed Trip",
      from: "pending_allocation",
      to: "allocated",
      actor,
      note: `Linked existing Tx ${req.transaction_id} to ${formatTripDisplayRef(tripRow)} (same truck transaction — no duplicate expense)${options?.note?.trim() ? ` · ${options.note.trim()}` : ""}`,
    })
  );
  nextAudit.push(
    makeAuditEntry({
      action: "TRIP_FUEL_ACCOUNT_UPDATED",
      label: "Trip Fuel Account Updated",
      from: "allocated",
      to: nextStatus,
      actor,
      note: `Accumulated Trip Fuel: ${tripTotals.totalLitres} L · TZS ${tripTotals.totalCostTzs.toLocaleString()} (${tripTotals.issueCount} issue(s))`,
    })
  );

  if (closeNow) {
    nextAudit.push(
      makeAuditEntry({
        action: "REQUISITION_CLOSED",
        label: "Requisition Closed",
        from: "allocated",
        to: "closed",
        actor,
        note: "Closed upon verified trip fuel allocation.",
      })
    );
  }

  const { data: updatedReq, error: updErr } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: nextStatus,
      allocated_trip_id: tripRow.id,
      allocated_at: now,
      allocated_by: actor.userId ?? null,
      allocated_by_name: actor.name,
      trip_account_updated_at: now,
      closed_at: closeNow ? now : null,
      closed_by: closeNow ? actor.userId ?? null : null,
      closed_by_name: closeNow ? actor.name : null,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (updErr) {
    throw new Error(updErr.message || "Failed to update requisition trip allocation");
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(updatedReq);
}

export async function closeFuelRequisition(
  req: FuelRequisitionRecord,
  actor: FuelRequisitionActor,
  note?: string
): Promise<FuelRequisitionRecord> {
  if (!canCloseRequisition(req)) {
    throw new Error("Only confirmed and trip-allocated requisitions can be closed.");
  }

  const now = new Date().toISOString();
  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: "REQUISITION_CLOSED",
      label: "Requisition Closed",
      from: "allocated",
      to: "closed",
      actor,
      note: note?.trim() || "Verified single truck & trip transaction complete.",
    }),
  ];

  const { data, error } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      status: "closed",
      closed_at: now,
      closed_by: actor.userId ?? null,
      closed_by_name: actor.name,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) throw new Error(error.message || "Failed to close requisition");
  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(data);
}

export async function deleteFuelRequisition(req: FuelRequisitionRecord): Promise<void> {
  if (req.fuel_log_id) {
    throw new Error("Cannot delete a requisition that has already posted to the Truck Fuel Account.");
  }
  const { error } = await (supabase as any)
    .from("fuel_requisitions")
    .delete()
    .eq("id", req.id);
  if (error) throw new Error(error.message || "Failed to delete requisition");
  window.dispatchEvent(new Event("mc_fuel_updated"));
}

/**
 * Audited post-confirmation adjustment: updates actual litres, cost, receipt #,
 * odometer, or payment mode atomically across fuel_requisitions, fuel_logs,
 * linked Trip Fuel Account, and linked Daily Budget entry (never creates a second row).
 */
export async function adjustConfirmedFuelRequisition(
  req: FuelRequisitionRecord,
  input: AdjustFuelRequisitionInput,
  actor: FuelRequisitionActor
): Promise<FuelRequisitionRecord> {
  if (!canAdjustConfirmedRequisition(req) || !req.fuel_log_id) {
    throw new Error("Only confirmed fuel requisitions can be adjusted.");
  }
  const cleanReason = input.reason.trim();
  if (!cleanReason) {
    throw new Error("An audit reason is required to adjust a confirmed fuel transaction.");
  }
  if (!input.receipt_number.trim()) {
    throw new Error("Station receipt number is required.");
  }
  if (!(Number(input.actual_litres) > 0)) {
    throw new Error("Actual litres must be greater than zero.");
  }

  const nextLitres = Number(input.actual_litres);
  const nextAmount = Number(input.actual_amount);
  const nextPumpPrice =
    Number(input.actual_pump_price) > 0
      ? Number(input.actual_pump_price)
      : nextLitres > 0
      ? Math.round((nextAmount / nextLitres) * 100) / 100
      : req.actual_pump_price ?? req.pump_price;
  const nextAmountTzs = convertToTzs(nextAmount, req.currency);
  const nextPaymentMode: FuelPaymentMode = input.payment_mode || req.payment_mode || "station_credit";
  const nextReceipt = input.receipt_number.trim();
  const nextOdo = input.actual_odometer_km ?? req.actual_odometer_km ?? null;

  // Update canonical fuel_logs row in-place
  const { data: existingLog } = await (supabase as any)
    .from("fuel_logs")
    .select("id, notes")
    .eq("id", req.fuel_log_id)
    .maybeSingle();

  const updatedNotes = String(existingLog?.notes || "").replace(
    /Receipt:\s*[^|\]]+/i,
    `Receipt: ${nextReceipt}`
  );

  const { error: logUpdErr } = await (supabase as any)
    .from("fuel_logs")
    .update({
      fuel_litres: nextLitres,
      fuel_cost: nextAmount,
      odometer: nextOdo,
      receipt_number: nextReceipt,
      payment_mode: nextPaymentMode,
      notes: updatedNotes || existingLog?.notes || null,
    })
    .eq("id", req.fuel_log_id);

  if (logUpdErr) {
    throw new Error(logUpdErr.message || "Failed to update canonical fuel log.");
  }

  // Recalculate allocated Trip Fuel Account if linked
  if (req.allocated_trip_id) {
    await syncTripFuelAccount(req.allocated_trip_id);
  }

  // Keep linked Finance Daily Budget entry synchronized (including payment mode switches)
  let nextDailyBudgetEntryId: string | null = req.daily_budget_entry_id || null;
  const modePostsToDailyBudget = getFuelPaymentModeMeta(nextPaymentMode).defaultPostToDailyBudget;
  if (req.daily_budget_entry_id && !modePostsToDailyBudget) {
    // Switched from cash/mobile to station_credit -> remove auto-posted Daily Budget entry to prevent double-counting
    try {
      await (supabase as any)
        .from("finance_daily_budget_entries")
        .delete()
        .eq("id", req.daily_budget_entry_id)
        .eq("fuel_requisition_id", req.id);
      nextDailyBudgetEntryId = null;
    } catch {
      // non-fatal
    }
  } else if (req.daily_budget_entry_id) {
    try {
      const isUsd = String(req.currency || "TZS").toUpperCase() === "USD";
      await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({
          description: `Fuel ${req.fuel_type || "Diesel"} ${nextLitres}L — ${req.filling_station} (${req.requisition_number} · Receipt #${nextReceipt})`,
          expenses_code: "EXP-FUEL",
          amount_usd: isUsd ? nextAmount : 0,
          paid_usd: isUsd ? nextAmount : 0,
          balance_usd: 0,
          amount_tzs: isUsd ? 0 : nextAmountTzs,
          paid_tzs: isUsd ? 0 : nextAmountTzs,
          balance_tzs: 0,
        })
        .eq("id", req.daily_budget_entry_id);
    } catch {
      // non-fatal
    }
  } else if (modePostsToDailyBudget && !req.supplier_bill_id) {
    // Switched from station_credit to immediate cash/mobile -> post canonical Daily Budget entry
    try {
      const isUsd = String(req.currency || "TZS").toUpperCase() === "USD";
      const budgetPaymentMethod =
        nextPaymentMode === "mobile_money"
          ? "mpesa"
          : nextPaymentMode === "bank_transfer"
          ? "bank_transfer"
          : nextPaymentMode === "fuel_card"
          ? "card"
          : "cash";
      const { data: createdBudget } = await (supabase as any)
        .from("finance_daily_budget_entries")
        .insert({
          organisation_id: req.organisation_id,
          budget_date: (req.confirmed_at || req.created_at || new Date().toISOString()).slice(0, 10),
          description: `Fuel ${req.fuel_type || "Diesel"} ${nextLitres}L — ${req.filling_station} (${req.requisition_number} · Receipt #${nextReceipt})`,
          expenses_for: `Truck ${req.truck_registration}`,
          expenses_code: "EXP-FUEL",
          requested_by: req.created_by_name || actor.name,
          category: "Fuel & Lubricants",
          truck_no: req.truck_registration,
          vehicle_id: req.machine_id,
          trip_id: req.allocated_trip_id ?? null,
          amount_usd: isUsd ? nextAmount : 0,
          paid_usd: isUsd ? nextAmount : 0,
          balance_usd: 0,
          amount_tzs: isUsd ? 0 : nextAmountTzs,
          paid_tzs: isUsd ? 0 : nextAmountTzs,
          balance_tzs: 0,
          received_by: req.driver_name,
          payment_method: budgetPaymentMethod,
          voucher_no: req.transaction_id || req.requisition_number,
          fuel_requisition_id: req.id,
          fuel_log_id: req.fuel_log_id,
          approval_status: "approved",
          reviewed_at: req.approved_at || new Date().toISOString(),
          reviewed_by: req.approved_by || actor.userId || null,
          reviewed_by_name: req.approved_by_name || actor.name,
          created_by: actor.userId ?? null,
        })
        .select("id")
        .maybeSingle();
      if (createdBudget?.id) nextDailyBudgetEntryId = createdBudget.id;
    } catch {
      // non-fatal
    }
  }

  // Keep linked Supplier AP Bill amount synchronized if this requisition was already billed
  if (req.supplier_bill_id) {
    try {
      const { data: siblingReqs } = await (supabase as any)
        .from("fuel_requisitions")
        .select("id, actual_amount, actual_amount_tzs, currency")
        .eq("supplier_bill_id", req.supplier_bill_id);
      if (Array.isArray(siblingReqs) && siblingReqs.length > 0) {
        const recalculatedBillTzs = siblingReqs.reduce((sum: number, r: any) => {
          if (r.id === req.id) return sum + nextAmountTzs;
          const tzs =
            r.actual_amount_tzs != null && Number(r.actual_amount_tzs) > 0
              ? Number(r.actual_amount_tzs)
              : convertToTzs(Number(r.actual_amount || 0), r.currency);
          return sum + tzs;
        }, 0);
        await (supabase as any)
          .from("finance_supplier_bills")
          .update({ amount: Math.round(recalculatedBillTzs), updated_at: new Date().toISOString() })
          .eq("id", req.supplier_bill_id);
      }
    } catch {
      // non-fatal
    }
  }

  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: "FUEL_ACTUALS_ADJUSTED",
      label: "Confirmed Fuel Transaction Adjusted (Audited)",
      from: req.status,
      to: req.status,
      actor,
      note: `${req.actual_litres ?? 0}L→${nextLitres}L · ${req.currency} ${(req.actual_amount ?? 0).toLocaleString()}→${nextAmount.toLocaleString()} · Receipt #${req.receipt_number || "—"}→#${nextReceipt} · Mode: ${getFuelPaymentModeMeta(nextPaymentMode).shortLabel} · Reason: ${cleanReason}`,
    }),
  ];

  const { data: updatedReq, error: reqErr } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      actual_litres: nextLitres,
      actual_pump_price: nextPumpPrice,
      actual_amount: nextAmount,
      actual_amount_tzs: nextAmountTzs,
      receipt_number: nextReceipt,
      actual_odometer_km: nextOdo,
      payment_mode: nextPaymentMode,
      daily_budget_entry_id: nextDailyBudgetEntryId,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (reqErr) {
    throw new Error(reqErr.message || "Failed to save fuel adjustment.");
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  window.dispatchEvent(new CustomEvent("mc_org_data_synced", { detail: { orgId: req.organisation_id } }));
  return normalizeRequisitionRow(updatedReq);
}

/**
 * Audited Trip Reallocation: moves a confirmed fuel transaction from its current trip
 * to a new valid trip and recalculates BOTH old & new Trip Fuel Accounts cleanly.
 */
export async function reallocateRequisitionTrip(
  req: FuelRequisitionRecord,
  newTripId: string,
  actor: FuelRequisitionActor,
  reason: string
): Promise<FuelRequisitionRecord> {
  if (!canReallocateRequisitionTrip(req) || !req.fuel_log_id) {
    throw new Error("Only confirmed and allocated requisitions can be reallocated to another trip.");
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error("An audit reason is required when reallocating fuel to a different trip.");
  }
  if (!newTripId || newTripId === req.allocated_trip_id) {
    throw new Error("Please select a different confirmed trip for reallocation.");
  }

  const { data: newTrip, error: tripErr } = await (supabase as any)
    .from("trips")
    .select("id, machine_id, origin, destination, status, client_order_no, cargo_description")
    .eq("id", newTripId)
    .eq("organisation_id", req.organisation_id)
    .maybeSingle();

  if (tripErr || !isTripEligibleForAllocation(newTrip)) {
    throw new Error("Target trip is invalid or has been cancelled.");
  }
  if (newTrip.machine_id && req.machine_id && newTrip.machine_id !== req.machine_id) {
    throw new Error("Cross-truck reallocation blocked: selected trip belongs to a different vehicle.");
  }

  const oldTripId = req.allocated_trip_id;
  const { data: existingLog } = await (supabase as any)
    .from("fuel_logs")
    .select("id, notes")
    .eq("id", req.fuel_log_id)
    .maybeSingle();

  const newTripHeader = `[Trip: ${newTrip.origin || "Origin"} to ${newTrip.destination || "Destination"} #${String(newTrip.id).slice(0, 8)}]`;
  const cleanedNotes = String(existingLog?.notes || "")
    .replace(/\[Trip:[^\]]+\]/gi, "")
    .replace(/\[Pending Trip Allocation\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const finalNotes = `${cleanedNotes} ${newTripHeader}`.trim();

  const { error: logErr } = await (supabase as any)
    .from("fuel_logs")
    .update({ trip_id: newTrip.id, notes: finalNotes })
    .eq("id", req.fuel_log_id);

  if (logErr) {
    throw new Error(logErr.message || "Failed to update fuel transaction trip link.");
  }

  // Recalculate BOTH old and new trips so neither holds stale fuel costs
  if (oldTripId) {
    await syncTripFuelAccount(oldTripId).catch(() => undefined);
  }
  const newTripTotals = await syncTripFuelAccount(newTrip.id);

  if (req.daily_budget_entry_id) {
    try {
      await (supabase as any)
        .from("finance_daily_budget_entries")
        .update({ trip_id: newTrip.id })
        .eq("id", req.daily_budget_entry_id);
    } catch {
      // non-fatal
    }
  }

  const now = new Date().toISOString();
  const nextAudit = [
    ...req.audit_trail,
    makeAuditEntry({
      action: "TRIP_REALLOCATED",
      label: "Reallocated Fuel Transaction to Different Trip",
      from: req.status,
      to: req.status,
      actor,
      note: `Moved ${req.transaction_id} to ${formatTripDisplayRef(newTrip)} (New trip total: ${newTripTotals.totalLitres} L · TZS ${newTripTotals.totalCostTzs.toLocaleString()}) · Reason: ${cleanReason}`,
    }),
  ];

  const { data: updatedReq, error: updErr } = await (supabase as any)
    .from("fuel_requisitions")
    .update({
      allocated_trip_id: newTrip.id,
      allocated_at: now,
      allocated_by: actor.userId ?? null,
      allocated_by_name: actor.name,
      trip_account_updated_at: now,
      audit_trail: nextAudit,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (updErr) {
    throw new Error(updErr.message || "Failed to save trip reallocation.");
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  return normalizeRequisitionRow(updatedReq);
}

/**
 * Generates a linked Fuel Station Supplier AP Bill (`finance_supplier_bills`) from
 * confirmed unbilled `station_credit` Fuel Requisitions for a filling station.
 * Stamps `supplier_bill_id` back onto fuel_requisitions & fuel_logs so OpEx and
 * Cash Flow never double-count fuel spend.
 */
export async function createStationApBillFromRequisitions(
  organisationId: string,
  params: {
    stationName: string;
    requisitions: FuelRequisitionRecord[];
    billNumber: string;
    billDate?: string;
    dueDate?: string;
    notes?: string;
  },
  actor: FuelRequisitionActor
): Promise<{ billId: string; totalAmountTzs: number; count: number }> {
  const eligible = (params.requisitions || []).filter(
    (r) =>
      Boolean(r.fuel_log_id) &&
      !r.supplier_bill_id &&
      isStationCreditFuelPayment(r.payment_mode)
  );
  if (eligible.length === 0) {
    throw new Error("No unbilled station-credit fuel requisitions found for this station.");
  }

  const totalAmountTzs = Math.round(
    eligible.reduce(
      (sum, r) =>
        sum +
        (r.actual_amount_tzs != null && Number(r.actual_amount_tzs) > 0
          ? Number(r.actual_amount_tzs)
          : convertToTzs(Number(r.actual_amount || 0), r.currency)),
      0
    )
  );
  const totalLitres = Math.round(
    eligible.reduce((sum, r) => sum + Number(r.actual_litres || 0), 0) * 100
  ) / 100;
  const reqIds = eligible.map((r) => r.id);
  const logIds = eligible.map((r) => r.fuel_log_id!).filter(Boolean);
  const txList = eligible.map((r) => r.transaction_id || r.requisition_number).join(", ");
  const cleanStation = normalizeStationName(params.stationName) || "Filling Station";
  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultDueIso = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const billNotes = [
    `Consolidated Station Credit Fuel Statement (${eligible.length} transactions · ${totalLitres.toLocaleString()} L)`,
    `Ref: ${txList}`,
    params.notes?.trim() || "",
  ]
    .filter(Boolean)
    .join(" | ");

  const { data: bill, error: billErr } = await (supabase as any)
    .from("finance_supplier_bills")
    .insert({
      organisation_id: organisationId,
      bill_number: params.billNumber.trim(),
      supplier_name: cleanStation,
      category: "fuel",
      amount: totalAmountTzs,
      currency: "TZS",
      bill_date: params.billDate || todayIso,
      due_date: params.dueDate || defaultDueIso,
      paid_amount: 0,
      status: "pending",
      machine_id: eligible.length === 1 ? eligible[0].machine_id : null,
      trip_id: eligible.length === 1 ? eligible[0].allocated_trip_id : null,
      notes: billNotes,
      source_fuel_log_ids: logIds,
      source_requisition_ids: reqIds,
      created_by: actor.userId ?? null,
    })
    .select("id")
    .single();

  if (billErr || !bill?.id) {
    throw new Error(billErr?.message || "Failed to create Fuel Station AP bill.");
  }

  // Stamp supplier_bill_id onto canonical fuel_logs rows (fail loudly if stamping fails)
  if (logIds.length > 0) {
    const { error: logStampErr } = await (supabase as any)
      .from("fuel_logs")
      .update({ supplier_bill_id: bill.id })
      .in("id", logIds);
    if (logStampErr) {
      await (supabase as any).from("finance_supplier_bills").delete().eq("id", bill.id);
      throw new Error(`Failed to link fuel logs to AP bill: ${logStampErr.message}`);
    }
  }

  // Stamp supplier_bill_id & append audit trail on each linked requisition
  const stampErrors: string[] = [];
  await Promise.all(
    eligible.map(async (r) => {
      const nextAudit = [
        ...r.audit_trail,
        makeAuditEntry({
          action: "LINKED_TO_SUPPLIER_AP_BILL",
          label: "Billed to Station Accounts Payable (AP)",
          from: r.status,
          to: r.status,
          actor,
          note: `Linked to Supplier Bill #${params.billNumber.trim()} (${cleanStation} · TZS ${totalAmountTzs.toLocaleString()})`,
        }),
      ];
      const { error: reqStampErr } = await (supabase as any)
        .from("fuel_requisitions")
        .update({ supplier_bill_id: bill.id, audit_trail: nextAudit })
        .eq("id", r.id);
      if (reqStampErr) stampErrors.push(reqStampErr.message);
    })
  );
  if (stampErrors.length > 0) {
    throw new Error(`AP bill created, but linking requisitions failed: ${stampErrors[0]}`);
  }

  window.dispatchEvent(new Event("mc_fuel_updated"));
  return { billId: bill.id, totalAmountTzs, count: eligible.length };
}

/**
 * Unlinks fuel_requisitions & fuel_logs when a Fuel Station AP bill is rejected/voided
 * so those station credit orders can be re-billed cleanly.
 */
export async function unlinkFuelRecordsFromRejectedApBill(billId: string): Promise<void> {
  if (!billId) return;
  await Promise.all([
    (supabase as any)
      .from("fuel_requisitions")
      .update({ supplier_bill_id: null })
      .eq("supplier_bill_id", billId),
    (supabase as any)
      .from("fuel_logs")
      .update({ supplier_bill_id: null })
      .eq("supplier_bill_id", billId),
  ]);
  window.dispatchEvent(new Event("mc_fuel_updated"));
}

/**
 * Builds unified Truck Fuel Account & Trip Fuel Account views referencing the EXACT SAME
 * single `fuel_logs` transactions (zero double counting between Truck & Trip ledgers).
 */
export function buildUnifiedFuelAccountViews(params: {
  machines: Array<{ id: string; name: string; plate_number?: string | null }>;
  trips: any[];
  fuelLogs: any[];
  requisitions: FuelRequisitionRecord[];
}): {
  truckAccounts: TruckFuelAccountSummary[];
  tripAccounts: TripFuelAccountSummary[];
} {
  const { machines, trips, fuelLogs, requisitions } = params;
  const machineById = new Map(machines.map((m) => [m.id, m]));
  const tripById = new Map(trips.map((t) => [t.id, t]));
  const tripByShortId = new Map(trips.map((t) => [String(t.id).slice(0, 8).toLowerCase(), t]));
  const reqByFuelLogId = new Map<string, FuelRequisitionRecord>();
  requisitions.forEach((r) => {
    if (r.fuel_log_id) reqByFuelLogId.set(r.fuel_log_id, r);
  });

  const truckMap = new Map<string, TruckFuelAccountSummary>();
  const tripMap = new Map<string, TripFuelAccountSummary>();

  const ensureTruck = (machineId: string): TruckFuelAccountSummary => {
    if (!truckMap.has(machineId)) {
      const m = machineById.get(machineId);
      truckMap.set(machineId, {
        machine_id: machineId,
        truck_registration: m?.plate_number || m?.name || "Fleet Truck",
        machine_name: m?.name || "Vehicle",
        transaction_count: 0,
        requisition_count: 0,
        pending_allocation_count: 0,
        total_litres: 0,
        total_cost_tzs: 0,
        transactions: [],
      });
    }
    return truckMap.get(machineId)!;
  };

  const ensureTrip = (trip: any): TripFuelAccountSummary => {
    if (!tripMap.has(trip.id)) {
      const m = machineById.get(trip.machine_id);
      const meta = parseCargoMeta(trip.cargo_description);
      tripMap.set(trip.id, {
        trip_id: trip.id,
        trip_ref: formatTripDisplayRef(trip),
        origin: trip.origin || "Origin",
        destination: trip.destination || "Destination",
        status: trip.status || "planned",
        machine_id: trip.machine_id,
        truck_registration: m?.plate_number || m?.name || "Fleet Truck",
        client_name: meta?.client || trip.client_name || null,
        issue_count: 0,
        total_litres: 0,
        total_cost_tzs: 0,
        transactions: [],
      });
    }
    return tripMap.get(trip.id)!;
  };

  // Deduplicate strictly by fuel_logs.id
  const seenLogIds = new Set<string>();
  for (const log of fuelLogs) {
    if (!log?.id || seenLogIds.has(log.id)) continue;
    seenLogIds.add(log.id);

    const linkedReq = reqByFuelLogId.get(log.id);
    const parsedNotes = parseFuelOrderMetaFromNotes(log.notes);
    const resolvedTripId =
      linkedReq?.allocated_trip_id ||
      log.trip_id ||
      (parsedNotes.tripTagId ? tripByShortId.get(parsedNotes.tripTagId)?.id : null) ||
      null;
    const resolvedTrip = resolvedTripId ? tripById.get(resolvedTripId) : null;

    const litres = Number(log.fuel_litres || 0);
    const costTzs = convertToTzs(Number(log.fuel_cost || 0), log.currency || "TZS");
    const txId = linkedReq?.transaction_id || log.transaction_id || parsedNotes.transactionId || `LOG-${String(log.id).slice(0, 8).toUpperCase()}`;
    const reqNum = linkedReq?.requisition_number || parsedNotes.requisitionNumber || null;
    const receiptNo = linkedReq?.receipt_number || log.receipt_number || parsedNotes.receiptNumber || null;

    if (log.machine_id) {
      const truckAcc = ensureTruck(log.machine_id);
      truckAcc.transaction_count += 1;
      if (linkedReq) truckAcc.requisition_count += 1;
      if (linkedReq?.status === "pending_allocation") truckAcc.pending_allocation_count += 1;
      truckAcc.total_litres = Math.round((truckAcc.total_litres + litres) * 100) / 100;
      truckAcc.total_cost_tzs = Math.round(truckAcc.total_cost_tzs + costTzs);
      truckAcc.transactions.push({
        fuel_log_id: log.id,
        transaction_id: txId,
        requisition_number: reqNum,
        receipt_number: receiptNo,
        recorded_at: log.recorded_at || log.created_at,
        station: log.station || "Filling Station",
        litres,
        cost_tzs: costTzs,
        original_cost: Number(log.fuel_cost || 0),
        currency: log.currency || "TZS",
        trip_id: resolvedTrip?.id || null,
        trip_label: resolvedTrip ? formatTripDisplayRef(resolvedTrip) : null,
        status: linkedReq ? linkedReq.status : resolvedTrip ? "allocated" : "direct_log",
      });
    }

    if (resolvedTrip) {
      const tripAcc = ensureTrip(resolvedTrip);
      tripAcc.issue_count += 1;
      tripAcc.total_litres = Math.round((tripAcc.total_litres + litres) * 100) / 100;
      tripAcc.total_cost_tzs = Math.round(tripAcc.total_cost_tzs + costTzs);
      tripAcc.transactions.push({
        fuel_log_id: log.id,
        transaction_id: txId,
        requisition_number: reqNum,
        receipt_number: receiptNo,
        recorded_at: log.recorded_at || log.created_at,
        station: log.station || "Filling Station",
        litres,
        cost_tzs: costTzs,
      });
    }
  }

  return {
    truckAccounts: Array.from(truckMap.values()).sort((a, b) => b.total_cost_tzs - a.total_cost_tzs),
    tripAccounts: Array.from(tripMap.values()).sort((a, b) => b.total_cost_tzs - a.total_cost_tzs),
  };
}
