import { supabase } from "@/integrations/supabase/client";
import { createAccountantReceipt } from "@/services/accountantService";

export type DriverMoneyCategory =
  | "trip_float"
  | "emergency_breakdown"
  | "fuel_cash"
  | "border_toll"
  | "tyre_repair"
  | "allowance"
  | "other";

export type DriverMoneyPriority = "low" | "standard" | "urgent" | "emergency";
export type DriverMoneyPaymentMethod = "mobile_money" | "cash" | "bank_transfer";
export type DriverMoneyStatus = "pending" | "approved" | "rejected" | "disbursed";

export interface DriverMoneyRequest {
  id: string;
  organisation_id: string;
  machine_id: string;
  trip_id?: string | null;
  driver_id?: string | null;
  request_number: string;
  vehicle_name?: string | null;
  vehicle_plate?: string | null;
  driver_name: string;
  driver_phone: string;
  category: DriverMoneyCategory;
  priority: DriverMoneyPriority;
  amount: number;
  currency: "TZS" | "USD";
  payment_method: DriverMoneyPaymentMethod;
  payment_phone?: string | null;
  phone_verified?: boolean;
  reason: string;
  gps_location?: string | null;
  status: DriverMoneyStatus;
  reviewed_by?: string | null;
  reviewer_name?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  disbursed_by?: string | null;
  disburser_name?: string | null;
  disbursed_at?: string | null;
  disbursement_method?: string | null;
  disbursement_reference?: string | null;
  disbursement_note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DriverMoneyRequestReceiptStub {
  id: string;
  request_number: string;
  machine_id: string;
  amount: number;
  currency: "TZS" | "USD";
  category: DriverMoneyCategory;
  priority: DriverMoneyPriority;
  status: DriverMoneyStatus;
  review_note?: string | null;
  reviewed_at?: string | null;
  disbursement_method?: string | null;
  disbursement_reference?: string | null;
  disbursed_at?: string | null;
  created_at: string;
}

export const DRIVER_MONEY_CATEGORIES: Array<{
  value: DriverMoneyCategory;
  labelEn: string;
  labelSw: string;
  receiptCategory: string;
}> = [
  {
    value: "trip_float",
    labelEn: "Trip Float / Safari Posho",
    labelSw: "Posho / Fedha ya Safari",
    receiptCategory: "Safari Allowance",
  },
  {
    value: "emergency_breakdown",
    labelEn: "Emergency Road Breakdown / Repair",
    labelSw: "Dharura / Matengenezo Barabarani",
    receiptCategory: "Maintenance & Repairs",
  },
  {
    value: "fuel_cash",
    labelEn: "Fuel Cash Top-Up",
    labelSw: "Fedha ya Mafuta",
    receiptCategory: "Fuel & Lubricants",
  },
  {
    value: "border_toll",
    labelEn: "Border / Toll / Weighbridge Fee",
    labelSw: "Mpaka / Ushuru / Mizani",
    receiptCategory: "Border & Toll Fees",
  },
  {
    value: "tyre_repair",
    labelEn: "Tyre / Puncture Repair",
    labelSw: "Tairi / Panja",
    receiptCategory: "Tyres",
  },
  {
    value: "allowance",
    labelEn: "Driver Meals / Lodging Allowance",
    labelSw: "Chakula / Malazi ya Dereva",
    receiptCategory: "Safari Allowance",
  },
  {
    value: "other",
    labelEn: "Other Road Expense",
    labelSw: "Gharama Nyingine ya Barabarani",
    receiptCategory: "Road Operations",
  },
];

export function getDriverMoneyCategoryLabel(
  category: string,
  lang: "en" | "sw" = "en",
): string {
  const found = DRIVER_MONEY_CATEGORIES.find((c) => c.value === category);
  if (!found) return category || "Road Expense";
  return lang === "sw" ? found.labelSw : found.labelEn;
}

const LOCAL_STUB_KEY_PREFIX = "mc_qr_money_requests_";

export function getSavedQrMoneyStubs(machineId: string): DriverMoneyRequestReceiptStub[] {
  if (typeof window === "undefined" || !machineId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_STUB_KEY_PREFIX}${machineId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function saveQrMoneyStub(
  machineId: string,
  stub: DriverMoneyRequestReceiptStub,
): DriverMoneyRequestReceiptStub[] {
  const existing = getSavedQrMoneyStubs(machineId).filter((s) => s.id !== stub.id);
  const next = [stub, ...existing].slice(0, 10);
  try {
    localStorage.setItem(`${LOCAL_STUB_KEY_PREFIX}${machineId}`, JSON.stringify(next));
  } catch {
    // non-fatal storage error
  }
  return next;
}

export interface SubmitQrMoneyRequestInput {
  machineId: string;
  driverName: string;
  driverPhone: string;
  amount: number;
  currency: "TZS" | "USD";
  category: DriverMoneyCategory;
  priority: DriverMoneyPriority;
  paymentMethod: DriverMoneyPaymentMethod;
  paymentPhone?: string | null;
  reason: string;
  gpsLocation?: string | null;
  driverId?: string | null;
  tripId?: string | null;
}

/**
 * Submit a driver money request from the vehicle QR page (/m/:id) or Driver Portal.
 * Works for both anonymous QR scans (via rate-limited SECURITY DEFINER RPC) and authenticated staff.
 */
export async function submitDriverMoneyRequestPublic(
  input: SubmitQrMoneyRequestInput,
): Promise<{
  id: string;
  request_number: string;
  status: DriverMoneyStatus;
  created_at: string;
  vehicle_name?: string | null;
  vehicle_plate?: string | null;
}> {
  const cleanAmount = Number(input.amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error("Please enter a valid amount greater than 0.");
  }
  if (!input.driverName.trim() || !input.driverPhone.trim() || !input.reason.trim()) {
    throw new Error("Please enter your name, phone number, and reason for the money request.");
  }

  const { data, error } = await (supabase as any).rpc("submit_driver_money_request_public", {
    _machine_id: input.machineId,
    _driver_name: input.driverName.trim(),
    _driver_phone: input.driverPhone.trim(),
    _amount: cleanAmount,
    _currency: input.currency || "TZS",
    _category: input.category || "trip_float",
    _priority: input.priority || "standard",
    _payment_method: input.paymentMethod || "mobile_money",
    _payment_phone: input.paymentPhone?.trim() || input.driverPhone.trim(),
    _reason: input.reason.trim(),
    _gps_location: input.gpsLocation?.trim() || null,
    _driver_id: input.driverId || null,
    _trip_id: input.tripId || null,
  });

  if (error) {
    throw new Error(error.message || "Failed to send money request");
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    throw new Error("Money request did not return a confirmation reference.");
  }

  saveQrMoneyStub(input.machineId, {
    id: row.id,
    request_number: row.request_number,
    machine_id: input.machineId,
    amount: cleanAmount,
    currency: input.currency || "TZS",
    category: input.category || "trip_float",
    priority: input.priority || "standard",
    status: (row.status || "pending") as DriverMoneyStatus,
    created_at: row.created_at || new Date().toISOString(),
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("mc_driver_money_updated"));
  }

  return row;
}

/**
 * Refresh live status for requests previously submitted from this device for a specific vehicle.
 */
export async function refreshQrMoneyStubsStatus(
  machineId: string,
): Promise<DriverMoneyRequestReceiptStub[]> {
  const stubs = getSavedQrMoneyStubs(machineId);
  if (!stubs.length) return [];

  const updated = await Promise.all(
    stubs.map(async (stub) => {
      try {
        const { data, error } = await (supabase as any).rpc(
          "get_driver_money_request_status_public",
          {
            _request_id: stub.id,
            _machine_id: machineId,
          },
        );
        const row = Array.isArray(data) ? data[0] : data;
        if (!error && row?.id) {
          return {
            ...stub,
            status: row.status as DriverMoneyStatus,
            review_note: row.review_note ?? null,
            reviewed_at: row.reviewed_at ?? null,
            disbursement_method: row.disbursement_method ?? null,
            disbursement_reference: row.disbursement_reference ?? null,
            disbursed_at: row.disbursed_at ?? null,
          };
        }
      } catch {
        // retain local stub if offline
      }
      return stub;
    }),
  );

  try {
    localStorage.setItem(`${LOCAL_STUB_KEY_PREFIX}${machineId}`, JSON.stringify(updated));
  } catch {
    // ignore storage errors
  }
  return updated;
}

/**
 * Authenticated org view: list all driver QR money requests for Approvals Hub.
 */
export async function listDriverMoneyRequests(
  orgId: string,
): Promise<DriverMoneyRequest[]> {
  if (!orgId) return [];
  const { data, error } = await (supabase as any)
    .from("driver_money_requests")
    .select("*")
    .eq("organisation_id", orgId)
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    console.warn("Could not load driver_money_requests:", error.message);
    return [];
  }
  return Array.isArray(data) ? (data as DriverMoneyRequest[]) : [];
}

/**
 * Approve or reject a driver money request (Management / Fleet Manager).
 */
export async function reviewDriverMoneyRequest(
  requestId: string,
  decision: "approved" | "rejected",
  reviewer: { id: string; name: string },
  note?: string,
): Promise<DriverMoneyRequest> {
  const trimmedNote = (note || "").trim();
  if (decision === "rejected" && !trimmedNote) {
    throw new Error("Please provide a reason for rejecting this money request.");
  }

  const now = new Date().toISOString();
  const { data, error } = await (supabase as any)
    .from("driver_money_requests")
    .update({
      status: decision,
      reviewed_by: reviewer.id,
      reviewer_name: reviewer.name,
      reviewed_at: now,
      review_note: trimmedNote || null,
      updated_at: now,
    })
    .eq("id", requestId)
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message || "Failed to update driver money request");
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("mc_driver_money_updated"));
  }
  return data as DriverMoneyRequest;
}

/**
 * Disburse an approved driver money request (Accountant / Management) and auto-record
 * a paid expense receipt in Finance & Accounts.
 */
export async function disburseDriverMoneyRequest(
  req: DriverMoneyRequest,
  disburser: { id: string; name: string },
  disbursement: { method: DriverMoneyPaymentMethod; reference: string; note?: string },
): Promise<DriverMoneyRequest> {
  const ref = disbursement.reference.trim();
  if (!ref) {
    throw new Error("Please enter a payment/transaction reference before disbursing.");
  }

  const now = new Date().toISOString();
  const { data, error } = await (supabase as any)
    .from("driver_money_requests")
    .update({
      status: "disbursed",
      disbursed_by: disburser.id,
      disburser_name: disburser.name,
      disbursed_at: now,
      disbursement_method: disbursement.method,
      disbursement_reference: ref,
      disbursement_note: disbursement.note?.trim() || null,
      updated_at: now,
    })
    .eq("id", req.id)
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message || "Failed to disburse driver money request");
  }

  // Register paid expense voucher in Finance & Accounts
  try {
    const catMeta = DRIVER_MONEY_CATEGORIES.find((c) => c.value === req.category);
    await createAccountantReceipt({
      organisation_id: req.organisation_id,
      receipt_type: "other_service",
      category: catMeta?.receiptCategory || "Safari Allowance",
      title: `Driver Money Request (${req.request_number}) — ${req.vehicle_plate || req.vehicle_name || "Vehicle"}`,
      payee_name: req.driver_name,
      amount: Number(req.amount),
      currency: req.currency || "TZS",
      payment_method: disbursement.method,
      payment_reference: ref,
      payment_date: now.slice(0, 10),
      paid_by_name: disburser.name,
      received_by_name: req.driver_name,
      status: "paid",
      machine_id: req.machine_id || null,
      notes: `QR Money Request #${req.request_number} for ${req.vehicle_plate || req.vehicle_name || "Vehicle"}. Payee phone: ${req.payment_phone || req.driver_phone}. Ref: ${ref}. Reason: ${req.reason}${disbursement.note?.trim() ? ` | Note: ${disbursement.note.trim()}` : ""}`,
    });
  } catch (receiptErr) {
    console.warn("Could not auto-create Finance receipt for driver money disbursement:", receiptErr);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("mc_driver_money_updated"));
  }
  return data as DriverMoneyRequest;
}
