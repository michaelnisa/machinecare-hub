import { supabase } from "@/integrations/supabase/client";
import { convertToTzs, DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";
import { parseCargoMeta } from "@/lib/fleet-metadata";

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
  submitForApproval?: boolean;
}

export interface ConfirmFuelIssueInput {
  actual_litres: number;
  actual_pump_price: number;
  actual_amount: number;
  receipt_number: string;
  actual_odometer_km?: number | null;
  issued_at?: string;
  trip_id?: string | null;
  close_immediately?: boolean;
  note?: string;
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
  return status === "draft" || status === "returned";
}

export function canSubmitRequisition(status: FuelRequisitionStatus): boolean {
  return status === "draft" || status === "returned";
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
    audit_trail: Array.isArray(row.audit_trail) ? row.audit_trail : [],
  };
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
  const { data: existingNums } = await (supabase as any)
    .from("fuel_requisitions")
    .select("requisition_number")
    .eq("organisation_id", organisationId)
    .order("created_at", { ascending: false })
    .limit(500);

  const reqNumber = generateNextSequentialCode(
    "FR",
    (existingNums || []).map((r: any) => r.requisition_number)
  );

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
      note: `${input.requested_litres} L ${input.fuel_type} @ ${input.filling_station} (${input.currency} ${requestedAmount.toLocaleString()})`,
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
    filling_station: input.filling_station.trim(),
    requested_litres: Number(input.requested_litres),
    pump_price: Number(input.pump_price),
    currency: (input.currency || "TZS").toUpperCase(),
    requested_amount: requestedAmount,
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
    throw new Error("Only Draft or Returned requisitions can be edited.");
  }

  const requestedAmount = calculateRequisitionTotal(
    input.requested_litres,
    input.pump_price,
    input.currency
  );
  const now = new Date().toISOString();
  const nextStatus: FuelRequisitionStatus = input.submitForApproval
    ? "pending_approval"
    : "draft";

  const nextAudit = [...req.audit_trail];
  nextAudit.push(
    makeAuditEntry({
      action: req.status === "returned" ? "CORRECT_RETURNED_REQUISITION" : "EDIT_DRAFT",
      label: req.status === "returned" ? "Returned Requisition Corrected" : "Draft Updated",
      from: req.status,
      to: nextStatus,
      actor,
      note: `${input.requested_litres} L ${input.fuel_type} @ ${input.filling_station} (${input.currency} ${requestedAmount.toLocaleString()})`,
    })
  );

  if (input.submitForApproval) {
    nextAudit.push(
      makeAuditEntry({
        action: "SUBMIT_FOR_APPROVAL",
        label: "Resubmitted for Management Approval",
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
      filling_station: input.filling_station.trim(),
      requested_litres: Number(input.requested_litres),
      pump_price: Number(input.pump_price),
      currency: (input.currency || "TZS").toUpperCase(),
      requested_amount: requestedAmount,
      odometer_km: input.odometer_km != null && Number.isFinite(input.odometer_km) ? Number(input.odometer_km) : null,
      remarks: input.remarks?.trim() || null,
      requested_trip_id: input.requested_trip_id || null,
      requested_trip_ref: input.requested_trip_ref?.trim() || null,
      submitted_at: input.submitForApproval ? now : req.submitted_at,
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

  const meta = parseCargoMeta(tripRow.cargo_description);
  const rate = Number(meta?.exchange_rate) || DEFAULT_USD_TO_TZS_RATE;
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

  // Generate unique Transaction ID
  const { data: existingTxRows } = await (supabase as any)
    .from("fuel_requisitions")
    .select("transaction_id")
    .eq("organisation_id", req.organisation_id)
    .not("transaction_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(500);

  const transactionId = generateNextSequentialCode(
    "FTX",
    (existingTxRows || []).map((r: any) => r.transaction_id)
  );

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

  const tripHeader = validTrip
    ? `[Trip: ${validTrip.origin || "Origin"} to ${validTrip.destination || "Destination"} #${String(validTrip.id).slice(0, 8)}]`
    : "[Pending Trip Allocation]";

  const fuelLogNotes = `[Fuel Order: ${req.requisition_number} | Tx: ${transactionId} | Receipt: ${input.receipt_number.trim()}] ${tripHeader}${input.note?.trim() ? ` · ${input.note.trim()}` : ""}`;

  // 1. UPDATE TRUCK FUEL ACCOUNT — Post confirmed litres & cost ONCE against Truck ID
  const { data: insertedLog, error: logErr } = await (supabase as any)
    .from("fuel_logs")
    .insert({
      machine_id: req.machine_id,
      recorded_at: recordedDate,
      fuel_litres: actualLitres,
      fuel_cost: actualAmount,
      currency: req.currency || "TZS",
      odometer: input.actual_odometer_km ?? req.odometer_km ?? null,
      station: req.filling_station,
      notes: fuelLogNotes,
      created_by: actor.userId ?? null,
      trip_id: validTrip?.id ?? null,
      requisition_id: req.id,
      transaction_id: transactionId,
      receipt_number: input.receipt_number.trim(),
      fuel_type: req.fuel_type || "Diesel",
      driver_id: req.driver_id || null,
    })
    .select("id")
    .single();

  if (logErr || !insertedLog?.id) {
    throw new Error(logErr?.message || "Failed to post fuel transaction to Truck Fuel Account.");
  }

  // Update vehicle odometer if provided & higher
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
    .select("id, origin, destination, status, client_order_no, cargo_description")
    .eq("id", tripId)
    .eq("organisation_id", req.organisation_id)
    .maybeSingle();

  if (tripErr || !isTripEligibleForAllocation(tripRow)) {
    throw new Error("Selected trip is not valid or has been cancelled.");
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
