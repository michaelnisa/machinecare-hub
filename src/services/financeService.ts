/**
-- ============================================================================
-- MachineCare Platform - Finance & Commercial Services
-- Bridges freight billing, trip costs, fuel audits, supplier bills, and unit economics.
-- ============================================================================
*/

import { supabase } from "@/integrations/supabase/client";
import { parseCargoMeta } from "@/lib/fleet-metadata";
import { convertToTzs } from "@/services/crossBorderCorridors";

export type InvoiceStatus = "draft" | "sent" | "partially_paid" | "paid" | "overdue" | "cancelled";
export type BillStatus = "pending" | "approved" | "paid" | "partially_paid" | "overdue" | "rejected";
export type BillCategory = "fuel" | "spare_parts" | "tyres" | "maintenance" | "insurance_permits" | "facility" | "other";

export interface FinanceInvoiceItem {
  id?: string;
  invoice_id?: string;
  description: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
}

export interface FinanceInvoice {
  id: string;
  organisation_id: string;
  invoice_number: string;
  invoice_year: number;
  client_name: string;
  client_email?: string | null;
  client_phone?: string | null;
  trip_id?: string | null;
  machine_id?: string | null;
  currency: string;
  subtotal: number;
  tax_rate_percent: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
  paid_amount: number;
  status: InvoiceStatus;
  issued_at: string;
  due_date: string;
  paid_at?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  created_at?: string;
  items?: FinanceInvoiceItem[];
  machine?: { id: string; name: string; plate_number: string | null } | null;
  trip?: { id: string; origin: string; destination: string; cargo_description: string | null } | null;
}

export interface FinanceSupplierBill {
  id: string;
  organisation_id: string;
  bill_number: string;
  supplier_name: string;
  category: BillCategory;
  amount: number;
  currency: string;
  bill_date: string;
  due_date: string;
  paid_amount: number;
  status: BillStatus;
  machine_id?: string | null;
  trip_id?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  attachment_url?: string | null;
  notes?: string | null;
  approved_by?: string | null;
  source_fuel_log_ids?: string[] | null;
  source_requisition_ids?: string[] | null;
  created_at?: string;
  machine?: { id: string; name: string; plate_number: string | null } | null;
}

/**
 * Identifies whether a Supplier AP bill settles already-posted `fuel_logs`
 * (e.g. generated from Station Credit Fuel Requisitions) so OpEx / P&L never
 * double-counts fuel spend across both `fuel_logs` and `finance_supplier_bills`.
 */
export function isFuelBillLinkedToFuelLogs(
  bill?: Pick<FinanceSupplierBill, "category" | "source_fuel_log_ids" | "source_requisition_ids"> | null
): boolean {
  if (!bill) return false;
  return (
    (Array.isArray(bill.source_fuel_log_ids) && bill.source_fuel_log_ids.length > 0) ||
    (Array.isArray(bill.source_requisition_ids) && bill.source_requisition_ids.length > 0)
  );
}

/**
 * Determines whether a `fuel_logs` row represents an immediate cash/card/mobile outflow
 * (counted in Cash Flow immediately) versus a Station Credit Account fill (settled via
 * Supplier AP Bill payments in Cash Flow so the outflow is counted once when paid).
 */
export function isImmediateCashFuelLog(log: {
  payment_mode?: string | null;
  supplier_bill_id?: string | null;
  requisition_id?: string | null;
}): boolean {
  if (log.supplier_bill_id) return false;
  const mode = String(log.payment_mode || "").toLowerCase();
  if (mode === "station_credit") {
    // Direct /fuel logs (explicitly requisition_id === null) have no Station Credit AP
    // billing pipeline; treat them as immediate cash outflows so pre-Dec-8 and direct
    // fuel logs are never hidden from Cash Flow.
    if ("requisition_id" in log && log.requisition_id === null) return true;
    return false;
  }
  return true;
}

/**
 * Safely computes a trip's estimated commercial freight value without multiplying
 * TZS fallback costs by a USD exchange rate.
 */
export function computeTripBillingEstimate(trip?: {
  cargo_description?: string | null;
  cost?: number | null;
} | null): {
  amount: number;
  currency: "USD" | "TZS";
  amountTzs: number;
  exchangeRate: number;
} {
  const meta = parseCargoMeta(trip?.cargo_description);
  const rate = Number(meta?.exchange_rate) || 2600;
  const explicitBilling = Number(meta?.client_billing_amount || 0);
  if (explicitBilling > 0) {
    const cur: "USD" | "TZS" =
      String(meta?.billing_currency || meta?.currency || "TZS").toUpperCase() === "USD"
        ? "USD"
        : "TZS";
    const amountTzs = cur === "USD" ? Math.round(explicitBilling * rate) : Math.round(explicitBilling);
    return { amount: explicitBilling, currency: cur, amountTzs, exchangeRate: rate };
  }
  // Fallback derived from operational trip cost or baseline is ALWAYS in TZS
  const fallbackTzs = Math.round(Number(trip?.cost || 0) * 1.35) || 1500000;
  return { amount: fallbackTzs, currency: "TZS", amountTzs: fallbackTzs, exchangeRate: rate };
}

/**
 * Checks whether a trip is truly invoiced against live (non-cancelled) finance_invoices.
 * Prevents stale meta.invoice_id tags from deleted/reset invoices from locking trips out.
 */
export function isTripLinkedToActiveInvoice(
  trip: { id?: string | null; cargo_description?: string | null },
  invoices: Array<{ id?: string | null; invoice_number?: string | null; trip_id?: string | null; notes?: string | null; status?: string | null }>
): boolean {
  const activeInvoices = (invoices || []).filter((inv) => inv && inv.status !== "cancelled");
  const invoicedTripIds = new Set<string>();
  const activeInvoiceIds = new Set<string>();
  const activeInvoiceNumbers = new Set<string>();

  for (const inv of activeInvoices) {
    if (inv.id) activeInvoiceIds.add(String(inv.id));
    if (inv.invoice_number) activeInvoiceNumbers.add(String(inv.invoice_number).trim().toUpperCase());
    if (inv.trip_id) invoicedTripIds.add(String(inv.trip_id));
    if (inv.notes?.includes("[CONSOLIDATED_TRIPS:")) {
      try {
        const match = inv.notes.match(/\[CONSOLIDATED_TRIPS:(.*?)\]/);
        if (match && match[1]) {
          const ids = JSON.parse(match[1]);
          if (Array.isArray(ids)) ids.forEach((id: string) => invoicedTripIds.add(String(id)));
        }
      } catch {
        // ignore malformed consolidated trip metadata
      }
    }
  }

  if (trip?.id && invoicedTripIds.has(String(trip.id))) return true;
  const meta = parseCargoMeta(trip?.cargo_description);
  if (meta?.invoice_id && activeInvoiceIds.has(String(meta.invoice_id))) return true;
  if (meta?.invoice_number && activeInvoiceNumbers.has(String(meta.invoice_number).trim().toUpperCase())) return true;
  return false;
}

export interface FinancialOverviewMetrics {
  totalRevenue: number;
  totalExpenses: number;
  netProfit: number;
  operatingMarginPct: number;
  netCashFlow: number;
  arOutstanding: number; // Accounts Receivable
  apOutstanding: number; // Accounts Payable
  fuelTotalCost: number;
  maintenanceTotalCost: number;
  tripExpensesTotal: number;
  uninvoicedTripsCount?: number;
  uninvoicedFreightAmount?: number;
  committedFuelOrdersCount?: number;
  committedFuelOrdersTzs?: number;
  unallocatedFuelCount?: number;
  unallocatedFuelTzs?: number;
  unbilledStationCreditCount?: number;
  unbilledStationCreditTzs?: number;
  monthlyTrend: {
    month: string;
    revenue: number;
    expenses: number;
    profit: number;
  }[];
  expenseCategoryBreakdown: {
    category: string;
    amount: number;
    percentage: number;
  }[];
}

export interface VehicleProfitability {
  machineId: string;
  plateNumber: string;
  machineName: string;
  revenue: number;
  fuelCost: number;
  maintenanceCost: number;
  tripExpenses: number;
  totalCost: number;
  netProfit: number;
  marginPct: number;
  kmDriven: number;
  costPerKm: number;
  revenuePerKm: number;
}

export interface ApArAging {
  receivables: {
    current: number; // 0 - 30 days
    days31to60: number;
    days61to90: number;
    days90Plus: number;
    total: number;
    invoices: FinanceInvoice[];
  };
  payables: {
    current: number;
    days31to60: number;
    days61to90: number;
    days90Plus: number;
    total: number;
    bills: FinanceSupplierBill[];
  };
}

export interface FuelFinanceStats {
  totalSpend: number;
  totalLitres: number;
  avgCostPerLitre: number;
  totalKm: number;
  avgCostPerKm: number;
  byStation: { station: string; spend: number; litres: number }[];
  byVehicle: { plate: string; machineName: string; spend: number; litres: number; km: number; cpk: number }[];
}

/**
 * Generate next sequential invoice number per organisation.
 */
export async function getNextFinanceInvoiceNumber(organisationId: string): Promise<string> {
  const currentYear = new Date().getFullYear();
  try {
    const { data: counter } = await (supabase as any)
      .from("org_finance_invoice_counters")
      .select("last_number")
      .eq("organisation_id", organisationId)
      .eq("year", currentYear)
      .maybeSingle();

    const nextNum = (counter?.last_number || 0) + 1;
    await (supabase as any).from("org_finance_invoice_counters").upsert({
      organisation_id: organisationId,
      year: currentYear,
      last_number: nextNum,
    });

    return `INV-${currentYear}-${String(nextNum).padStart(4, "0")}`;
  } catch {
    return `INV-${currentYear}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  }
}

/**
 * Loads executive financial metrics across all tables:
 * - Revenue from finance_invoices & trips
 * - Expenses from fuel_logs, accountant_receipts, trip_expenses, finance_supplier_bills
 */
export async function getFinancialOverview(organisationId: string): Promise<FinancialOverviewMetrics> {
  // Query organisation machines first to accurately scope fuel logs (since fuel_logs links by machine_id)
  const { data: orgMachines } = await (supabase as any)
    .from("machines")
    .select("id")
    .eq("organisation_id", organisationId);
  const machineIds = (orgMachines || []).map((m: any) => m.id);

  let fuelPromise: Promise<any> = Promise.resolve({ data: [] });
  if (machineIds.length > 0) {
    fuelPromise = (supabase as any)
      .from("fuel_logs")
      .select("fuel_cost, fuel_litres, currency, recorded_at, machine_id")
      .in("machine_id", machineIds);
  }

  const [
    { data: invoices },
    { data: bills },
    { data: fuelLogs },
    { data: receipts },
    { data: tripExps },
    { data: trips },
    { data: fuelReqs },
  ] = await Promise.all([
    (supabase as any).from("finance_invoices").select("*").eq("organisation_id", organisationId),
    (supabase as any).from("finance_supplier_bills").select("*").eq("organisation_id", organisationId),
    fuelPromise,
    (supabase as any).from("accountant_receipts").select("amount, currency, category, receipt_type, payment_date, status").eq("organisation_id", organisationId),
    (supabase as any).from("trip_expenses").select("amount, expense_type, currency, occurred_at").eq("organisation_id", organisationId),
    (supabase as any).from("trips").select("id, cost, cargo_description, start_at, status").eq("organisation_id", organisationId),
    (supabase as any)
      .from("fuel_requisitions")
      .select("id, status, requested_amount, actual_amount, actual_amount_tzs, currency, payment_mode, fuel_log_id, supplier_bill_id")
      .eq("organisation_id", organisationId)
      .then((res: any) => (res?.error ? { data: [] } : res))
      .catch(() => ({ data: [] })),
  ]);

  // 1. Revenue: Collected Invoices + Accrued Uninvoiced Freight
  const allInvoices: FinanceInvoice[] = invoices || [];
  let invoiceRevenue = 0;
  let arOutstanding = 0;
  const invoicedTripIds = new Set<string>();

  for (const inv of allInvoices) {
    if (inv.status === "cancelled") continue;
    if (inv.trip_id) invoicedTripIds.add(inv.trip_id);
    if (inv.notes?.includes("[CONSOLIDATED_TRIPS:")) {
      try {
        const match = inv.notes.match(/\[CONSOLIDATED_TRIPS:(.*?)\]/);
        if (match && match[1]) {
          const ids = JSON.parse(match[1]);
          if (Array.isArray(ids)) ids.forEach((id: string) => invoicedTripIds.add(id));
        }
      } catch {
        // Ignore malformed consolidated trip metadata
      }
    }
    const totTzs = convertToTzs(Number(inv.total_amount || 0), inv.currency);
    const paidTzs = convertToTzs(Number(inv.paid_amount || 0), inv.currency);
    if (inv.status === "paid") {
      invoiceRevenue += totTzs;
    } else {
      invoiceRevenue += paidTzs;
      arOutstanding += Math.max(totTzs - paidTzs, 0);
    }
  }

  // Calculate uninvoiced non-cancelled trips with explicit contracted freight billing amounts
  let uninvoicedTripsCount = 0;
  let uninvoicedFreightAmount = 0;

  (trips || []).forEach((t: any) => {
    if (t.status === "cancelled") return;
    if (!invoicedTripIds.has(t.id)) {
      uninvoicedTripsCount++;
      const meta = parseCargoMeta(t.cargo_description);
      let freight = Number(meta?.client_billing_amount || 0);
      if (freight > 0) {
        const cur = meta?.billing_currency || meta?.currency || "TZS";
        freight = convertToTzs(freight, cur, Number(meta?.exchange_rate) || 2600);
      }
      uninvoicedFreightAmount += freight;
    }
  });

  const totalRevenue = invoiceRevenue > 0 ? invoiceRevenue : Math.round(uninvoicedFreightAmount);

  // 2. Expenses by category (normalized to TZS across currencies)
  let fuelTotalCost = 0;
  (fuelLogs || []).forEach((f: any) => {
    fuelTotalCost += convertToTzs(Number(f.fuel_cost || 0), f.currency);
  });

  let maintenanceTotalCost = 0;
  (receipts || []).forEach((r: any) => {
    if (r.status === "cancelled") return;
    maintenanceTotalCost += convertToTzs(Number(r.amount || 0), r.currency);
  });

  let tripExpensesTotal = 0;
  (tripExps || []).forEach((e: any) => {
    tripExpensesTotal += convertToTzs(Number(e.amount || 0), e.currency);
  });

  let supplierBillsPaid = 0;
  let apOutstanding = 0;
  const allBills: FinanceSupplierBill[] = bills || [];
  for (const b of allBills) {
    const billAmtTzs = convertToTzs(Number(b.amount || 0), b.currency);
    const billPaidTzs = convertToTzs(Number(b.paid_amount || 0), b.currency);
    // Bills linked to canonical fuel_logs are ALREADY recognized in fuelTotalCost —
    // include their unpaid balance in AP Outstanding, but do NOT double-count in OpEx!
    const linkedToFuelLogs = isFuelBillLinkedToFuelLogs(b);

    if (b.status === "paid") {
      if (!linkedToFuelLogs) {
        supplierBillsPaid += billAmtTzs;
      }
    } else if (b.status !== "rejected") {
      if (!linkedToFuelLogs) {
        supplierBillsPaid += billPaidTzs;
      }
      apOutstanding += Math.max(billAmtTzs - billPaidTzs, 0);
    }
  }

  // Fuel Requisition pipeline visibility for Finance (Commitments, Pending Allocation, Unbilled Station Credit)
  let committedFuelOrdersCount = 0;
  let committedFuelOrdersTzs = 0;
  let unallocatedFuelCount = 0;
  let unallocatedFuelTzs = 0;
  let unbilledStationCreditCount = 0;
  let unbilledStationCreditTzs = 0;

  (fuelReqs || []).forEach((fr: any) => {
    const reqTzs = convertToTzs(Number(fr.requested_amount || 0), fr.currency);
    const actTzs =
      fr.actual_amount_tzs != null && Number(fr.actual_amount_tzs) > 0
        ? Number(fr.actual_amount_tzs)
        : convertToTzs(Number(fr.actual_amount || 0), fr.currency);

    if (fr.status === "approved") {
      committedFuelOrdersCount++;
      committedFuelOrdersTzs += reqTzs;
    } else if (fr.status === "pending_allocation") {
      unallocatedFuelCount++;
      unallocatedFuelTzs += actTzs || reqTzs;
    }
    if (
      fr.fuel_log_id &&
      !fr.supplier_bill_id &&
      String(fr.payment_mode || "station_credit").toLowerCase() === "station_credit"
    ) {
      unbilledStationCreditCount++;
      unbilledStationCreditTzs += actTzs;
    }
  });

  const totalExpenses = fuelTotalCost + maintenanceTotalCost + tripExpensesTotal + supplierBillsPaid;
  const netProfit = totalRevenue - totalExpenses;
  const operatingMarginPct = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;
  const netCashFlow = totalRevenue - totalExpenses;

  // 3. Category Breakdown
  const totalExpenseSum = Math.max(totalExpenses, 1);
  const expenseCategoryBreakdown = [
    { category: "Fuel & Lubricants", amount: fuelTotalCost, percentage: Math.round((fuelTotalCost / totalExpenseSum) * 100) },
    { category: "Spare Parts & Maintenance", amount: maintenanceTotalCost, percentage: Math.round((maintenanceTotalCost / totalExpenseSum) * 100) },
    { category: "Trip & Driver Expenses", amount: tripExpensesTotal, percentage: Math.round((tripExpensesTotal / totalExpenseSum) * 100) },
    { category: "Supplier & Vendor Bills", amount: supplierBillsPaid, percentage: Math.round((supplierBillsPaid / totalExpenseSum) * 100) },
  ];

  // 4. Monthly Trend (last 6 months)
  const monthMap = new Map<string, { revenue: number; expenses: number }>();
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
    monthMap.set(mKey, { revenue: 0, expenses: 0 });
  }

  // Aggregate invoice revenue into months (normalized to TZS, excluding cancelled)
  allInvoices.forEach((inv) => {
    if (inv.status === "cancelled") return;
    if (inv.issued_at) {
      const d = new Date(inv.issued_at);
      const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
      if (monthMap.has(mKey)) {
        const entry = monthMap.get(mKey)!;
        const revRaw = inv.status === "paid" ? Number(inv.total_amount || 0) : Number(inv.paid_amount || 0);
        entry.revenue += convertToTzs(revRaw, inv.currency);
      }
    }
  });

  // Aggregate fuel costs into months (converted to TZS)
  (fuelLogs || []).forEach((f: any) => {
    if (f.recorded_at) {
      const d = new Date(f.recorded_at);
      const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
      if (monthMap.has(mKey)) {
        monthMap.get(mKey)!.expenses += convertToTzs(Number(f.fuel_cost || 0), f.currency);
      }
    }
  });

  // Aggregate trip road & Posho expenses into months (converted to TZS)
  (tripExps || []).forEach((e: any) => {
    if (e.occurred_at) {
      const d = new Date(e.occurred_at);
      const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
      if (monthMap.has(mKey)) {
        monthMap.get(mKey)!.expenses += convertToTzs(Number(e.amount || 0), e.currency);
      }
    }
  });

  // Aggregate maintenance into months (excluding cancelled receipts)
  (receipts || []).forEach((r: any) => {
    if (r.status === "cancelled") return;
    if (r.payment_date) {
      const d = new Date(r.payment_date);
      const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
      if (monthMap.has(mKey)) {
        monthMap.get(mKey)!.expenses += convertToTzs(Number(r.amount || 0), r.currency);
      }
    }
  });

  // Aggregate non-fuel-linked paid supplier bills into months so chart matches Total OpEx KPI
  allBills.forEach((b) => {
    if (b.status === "rejected" || isFuelBillLinkedToFuelLogs(b)) return;
    const paidTzs =
      b.status === "paid"
        ? convertToTzs(Number(b.amount || 0), b.currency)
        : convertToTzs(Number(b.paid_amount || 0), b.currency);
    if (paidTzs <= 0) return;
    const dateStr = b.bill_date || b.created_at;
    if (dateStr) {
      const d = new Date(dateStr);
      const mKey = d.toLocaleString("default", { month: "short", year: "2-digit" });
      if (monthMap.has(mKey)) {
        monthMap.get(mKey)!.expenses += paidTzs;
      }
    }
  });

  const monthlyTrend = Array.from(monthMap.entries()).map(([month, data]) => ({
    month,
    revenue: Math.round(data.revenue),
    expenses: Math.round(data.expenses),
    profit: Math.round(data.revenue - data.expenses),
  }));

  return {
    totalRevenue,
    totalExpenses,
    netProfit,
    operatingMarginPct,
    netCashFlow,
    arOutstanding,
    apOutstanding,
    fuelTotalCost,
    maintenanceTotalCost,
    tripExpensesTotal,
    uninvoicedTripsCount,
    uninvoicedFreightAmount: Math.round(uninvoicedFreightAmount),
    committedFuelOrdersCount,
    committedFuelOrdersTzs: Math.round(committedFuelOrdersTzs),
    unallocatedFuelCount,
    unallocatedFuelTzs: Math.round(unallocatedFuelTzs),
    unbilledStationCreditCount,
    unbilledStationCreditTzs: Math.round(unbilledStationCreditTzs),
    monthlyTrend,
    expenseCategoryBreakdown,
  };
}

/**
 * Loads all customer invoices with line items and relations.
 */
export async function getFinanceInvoices(
  organisationId: string,
  options?: { status?: string; limit?: number }
): Promise<FinanceInvoice[]> {
  let query = (supabase as any)
    .from("finance_invoices")
    .select(`
      *,
      items:finance_invoice_items(*),
      machine:machines(id, name, plate_number),
      trip:trips(id, origin, destination, cargo_description)
    `)
    .eq("organisation_id", organisationId)
    .order("issued_at", { ascending: false });

  if (options?.status && options.status !== "all") {
    query = query.eq("status", options.status);
  }
  if (options?.limit) {
    query = query.limit(options.limit);
  }

  const { data, error } = await query;
  if (error) {
    console.error("Failed to load invoices:", error);
    return [];
  }
  return data || [];
}

/**
 * Creates a new finance invoice with child line items in Supabase.
 */
export async function createFinanceInvoice(
  organisationId: string,
  payload: {
    client_name: string;
    client_email?: string;
    client_phone?: string;
    trip_id?: string;
    machine_id?: string;
    issued_at?: string;
    due_date?: string;
    tax_rate_percent?: number;
    discount_amount?: number;
    notes?: string;
    items: { description: string; quantity: number; unit_price: number }[];
  }
): Promise<{ success: boolean; invoice?: FinanceInvoice; error?: string }> {
  try {
    const invoiceNumber = await getNextFinanceInvoiceNumber(organisationId);
    const subtotal = (payload.items || []).reduce((sum, item) => sum + (Number(item.quantity || 1) * Number(item.unit_price || 0)), 0);
    const taxRate = Number(payload.tax_rate_percent || 0);
    const taxAmount = Math.round((subtotal * taxRate) / 100);
    const discount = Number(payload.discount_amount || 0);
    const totalAmount = Math.max(subtotal + taxAmount - discount, 0);

    const { data: inv, error: invErr } = await (supabase as any)
      .from("finance_invoices")
      .insert({
        organisation_id: organisationId,
        invoice_number: invoiceNumber,
        client_name: payload.client_name.trim(),
        client_email: payload.client_email?.trim() || null,
        client_phone: payload.client_phone?.trim() || null,
        trip_id: payload.trip_id || null,
        machine_id: payload.machine_id || null,
        subtotal,
        tax_rate_percent: taxRate,
        tax_amount: taxAmount,
        discount_amount: discount,
        total_amount: totalAmount,
        paid_amount: 0,
        currency: payload.currency || "TZS",
        status: "sent",
        issued_at: payload.issued_at || new Date().toISOString().slice(0, 10),
        due_date: payload.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        notes: payload.notes || null,
      })
      .select()
      .single();

    if (invErr) throw invErr;

    if (payload.items?.length > 0) {
      const lineItems = payload.items.map((it) => ({
        invoice_id: inv.id,
        description: it.description,
        quantity: Number(it.quantity || 1),
        unit_price: Number(it.unit_price || 0),
        total_amount: Number(it.quantity || 1) * Number(it.unit_price || 0),
      }));
      await (supabase as any).from("finance_invoice_items").insert(lineItems);
    }

    return { success: true, invoice: inv };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create invoice" };
  }
}

/**
 * Locks an array of trip records with the master invoice ID and number to prevent double-billing.
 */
export async function lockTripsToInvoice(tripIds: string[], invoiceId: string, invoiceNumber: string): Promise<void> {
  if (!tripIds || tripIds.length === 0) return;

  const now = new Date().toISOString();
  await Promise.all(
    tripIds.map(async (tId) => {
      try {
        const { data: trip } = await (supabase as any)
          .from("trips")
          .select("id, cargo_description")
          .eq("id", tId)
          .maybeSingle();

        if (trip) {
          const currentMeta = parseCargoMeta(trip.cargo_description) || {};
          currentMeta.invoice_id = invoiceId;
          currentMeta.invoice_number = invoiceNumber;
          currentMeta.invoiced_at = now;

          await (supabase as any)
            .from("trips")
            .update({ cargo_description: JSON.stringify(currentMeta) })
            .eq("id", tId);
        }
      } catch (err) {
        console.warn(`Could not tag trip ${tId} with invoice ${invoiceNumber}:`, err);
      }
    })
  );
}

/**
 * Creates a consolidated commercial freight invoice containing multiple trips,
 * and automatically locks all included trips with the master invoice ID and number.
 */
export async function createConsolidatedFinanceInvoice(
  organisationId: string,
  payload: {
    client_name: string;
    client_email?: string;
    client_phone?: string;
    trip_ids: string[];
    currency?: "USD" | "TZS";
    issued_at?: string;
    due_date?: string;
    tax_rate_percent?: number;
    discount_amount?: number;
    notes?: string;
    items: {
      description: string;
      quantity: number;
      unit_price: number;
    }[];
  }
): Promise<{ success: boolean; invoice?: FinanceInvoice; error?: string }> {
  try {
    const invoiceNumber = await getNextFinanceInvoiceNumber(organisationId);
    const subtotal = (payload.items || []).reduce(
      (sum, item) => sum + Number(item.quantity || 1) * Number(item.unit_price || 0),
      0
    );
    const taxRate = Number(payload.tax_rate_percent || 0);
    const taxAmount = Math.round((subtotal * taxRate) / 100);
    const discount = Number(payload.discount_amount || 0);
    const totalAmount = Math.max(subtotal + taxAmount - discount, 0);

    // Embed structured trip IDs in notes so consolidated trips can always be recalled & audited
    const tripMetadataTag = `[CONSOLIDATED_TRIPS:${JSON.stringify(payload.trip_ids || [])}]`;
    const finalNotes = payload.notes
      ? `${payload.notes.trim()}\n\n${tripMetadataTag}`
      : tripMetadataTag;

    const { data: inv, error: invErr } = await (supabase as any)
      .from("finance_invoices")
      .insert({
        organisation_id: organisationId,
        invoice_number: invoiceNumber,
        client_name: payload.client_name.trim(),
        client_email: payload.client_email?.trim() || null,
        client_phone: payload.client_phone?.trim() || null,
        trip_id: payload.trip_ids?.[0] || null,
        subtotal,
        tax_rate_percent: taxRate,
        tax_amount: taxAmount,
        discount_amount: discount,
        total_amount: totalAmount,
        paid_amount: 0,
        currency: payload.currency || "TZS",
        status: "sent",
        issued_at: payload.issued_at || new Date().toISOString().slice(0, 10),
        due_date:
          payload.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        notes: finalNotes,
      })
      .select()
      .single();

    if (invErr) throw invErr;

    // Insert line items
    if (payload.items?.length > 0) {
      const lineItems = payload.items.map((it) => ({
        invoice_id: inv.id,
        description: it.description,
        quantity: Number(it.quantity || 1),
        unit_price: Number(it.unit_price || 0),
        total_amount: Number(it.quantity || 1) * Number(it.unit_price || 0),
      }));
      await (supabase as any).from("finance_invoice_items").insert(lineItems);
    }

    // Automatically tag & lock all consolidated trips to prevent double-billing
    if (payload.trip_ids && payload.trip_ids.length > 0) {
      await lockTripsToInvoice(payload.trip_ids, inv.id, invoiceNumber);
    }

    return { success: true, invoice: inv };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create consolidated invoice" };
  }
}

/**
 * Updates an invoice's payment status or registers payments.
 */
export async function updateFinanceInvoicePayment(
  invoiceId: string,
  payment: {
    paid_amount: number;
    payment_method: string;
    payment_reference?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: current } = await (supabase as any)
      .from("finance_invoices")
      .select("total_amount, paid_amount")
      .eq("id", invoiceId)
      .single();

    if (!current) throw new Error("Invoice not found");

    const newPaidTotal = Number(current.paid_amount || 0) + Number(payment.paid_amount);
    const isFullyPaid = newPaidTotal >= Number(current.total_amount);

    const { error } = await (supabase as any)
      .from("finance_invoices")
      .update({
        paid_amount: newPaidTotal,
        status: isFullyPaid ? "paid" : "partially_paid",
        paid_at: isFullyPaid ? new Date().toISOString() : null,
        payment_method: payment.payment_method,
        payment_reference: payment.payment_reference || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", invoiceId);

    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || "Payment update failed" };
  }
}

/**
 * Loads supplier / vendor bills.
 */
export async function getSupplierBills(
  organisationId: string,
  options?: { status?: string; category?: string }
): Promise<FinanceSupplierBill[]> {
  let query = (supabase as any)
    .from("finance_supplier_bills")
    .select(`
      *,
      machine:machines(id, name, plate_number)
    `)
    .eq("organisation_id", organisationId)
    .order("bill_date", { ascending: false });

  if (options?.status && options.status !== "all") query = query.eq("status", options.status);
  if (options?.category && options.category !== "all") query = query.eq("category", options.category);

  const { data, error } = await query;
  if (error) {
    console.error("Failed to load supplier bills:", error);
    return [];
  }
  return data || [];
}

/**
 * Creates a new supplier bill.
 */
export async function createSupplierBill(
  organisationId: string,
  payload: {
    bill_number: string;
    supplier_name: string;
    category: BillCategory;
    amount: number;
    currency?: string;
    bill_date?: string;
    due_date?: string;
    machine_id?: string;
    trip_id?: string;
    notes?: string;
    attachment_url?: string;
  }
): Promise<{ success: boolean; bill?: FinanceSupplierBill; error?: string }> {
  try {
    const { data, error } = await (supabase as any)
      .from("finance_supplier_bills")
      .insert({
        organisation_id: organisationId,
        bill_number: payload.bill_number.trim(),
        supplier_name: payload.supplier_name.trim(),
        category: payload.category,
        amount: Number(payload.amount || 0),
        currency: payload.currency || "TZS",
        bill_date: payload.bill_date || new Date().toISOString().slice(0, 10),
        due_date: payload.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        paid_amount: 0,
        status: "pending",
        machine_id: payload.machine_id || null,
        trip_id: payload.trip_id || null,
        notes: payload.notes || null,
        attachment_url: payload.attachment_url || null,
      })
      .select()
      .single();

    if (error) throw error;
    return { success: true, bill: data };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create supplier bill" };
  }
}

/**
 * Computes individual vehicle profitability and unit economics (Cost Per Kilometer).
 */
export async function getVehicleProfitability(organisationId: string): Promise<VehicleProfitability[]> {
  const { data: machines } = await (supabase as any)
    .from("machines")
    .select("id, name, plate_number, current_odometer_km")
    .eq("organisation_id", organisationId);

  const machineIds = (machines || []).map((m: any) => m.id);

  let fuelPromise: Promise<any> = Promise.resolve({ data: [] });
  if (machineIds.length > 0) {
    fuelPromise = (supabase as any)
      .from("fuel_logs")
      .select("machine_id, fuel_cost, fuel_litres, currency")
      .in("machine_id", machineIds);
  }

  const [
    { data: invoices },
    { data: fuelLogs },
    { data: receipts },
    { data: tripExps },
    { data: trips },
    { data: supplierBills },
  ] = await Promise.all([
    (supabase as any)
      .from("finance_invoices")
      .select("machine_id, trip_id, total_amount, paid_amount, currency, status, notes")
      .eq("organisation_id", organisationId),
    fuelPromise,
    (supabase as any)
      .from("accountant_receipts")
      .select("machine_id, amount, currency, status")
      .eq("organisation_id", organisationId),
    (supabase as any)
      .from("trip_expenses")
      .select("machine_id, amount, currency")
      .eq("organisation_id", organisationId),
    (supabase as any)
      .from("trips")
      .select("id, machine_id, start_odo, end_odo, cost, cargo_description")
      .eq("organisation_id", organisationId),
    (supabase as any)
      .from("finance_supplier_bills")
      .select("machine_id, amount, currency, status, category, source_fuel_log_ids, source_requisition_ids")
      .eq("organisation_id", organisationId),
  ]);

  const map = new Map<string, VehicleProfitability>();
  const tripKmMap = new Map<string, number>();
  const tripMetaExpenseMap = new Map<string, number>();
  const tripToMachineMap = new Map<string, string>();

  // Calculate actual km driven and extract fallback cargo_description expenses
  (trips || []).forEach((tr: any) => {
    if (tr.id && tr.machine_id) {
      tripToMachineMap.set(tr.id, tr.machine_id);
    }
    if (tr.machine_id) {
      if (tr.end_odo && tr.start_odo && Number(tr.end_odo) > Number(tr.start_odo)) {
        const diff = Number(tr.end_odo) - Number(tr.start_odo);
        tripKmMap.set(tr.machine_id, (tripKmMap.get(tr.machine_id) || 0) + diff);
      }

      // Check for safari_float or expenses in cargo_description
      if (tr.cargo_description && typeof tr.cargo_description === "string" && tr.cargo_description.trim().startsWith("{")) {
        try {
          const meta = JSON.parse(tr.cargo_description);
          const sFloat = meta?.safari_float;
          if (sFloat) {
            const receipts = sFloat.verified_receipts || sFloat.receipts || [];
            let floatTotal = 0;
            if (Array.isArray(receipts) && receipts.length > 0) {
              floatTotal = receipts.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
            } else if (Number(sFloat.dispatched_amount) > 0) {
              floatTotal = Number(sFloat.dispatched_amount);
            }
            if (floatTotal > 0) {
              tripMetaExpenseMap.set(tr.machine_id, (tripMetaExpenseMap.get(tr.machine_id) || 0) + floatTotal);
            }
          }
        } catch {
          // ignore
        }
      }
    }
  });

  (machines || []).forEach((m: any) => {
    const actualTripKm = tripKmMap.get(m.id) || 0;
    map.set(m.id, {
      machineId: m.id,
      plateNumber: m.plate_number || m.name,
      machineName: m.name,
      revenue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      tripExpenses: 0,
      totalCost: 0,
      netProfit: 0,
      marginPct: 0,
      kmDriven: actualTripKm,
      costPerKm: 0,
      revenuePerKm: 0,
    });
  });

  // Aggregate invoice revenue (normalized to TZS, excluding cancelled, supporting consolidated invoices)
  (invoices || []).forEach((inv: any) => {
    if (inv.status === "cancelled") return;
    const revTzs = convertToTzs(Number(inv.total_amount || 0), inv.currency);
    if (revTzs <= 0) return;

    // Consolidated multi-trip invoice: distribute revenue across each trip's truck
    if (inv.notes?.includes("[CONSOLIDATED_TRIPS:")) {
      try {
        const match = inv.notes.match(/\[CONSOLIDATED_TRIPS:(.*?)\]/);
        if (match && match[1]) {
          const tripIds = JSON.parse(match[1]);
          if (Array.isArray(tripIds) && tripIds.length > 0) {
            const matchedMachineIds = tripIds
              .map((tid: string) => tripToMachineMap.get(tid))
              .filter((mid): mid is string => Boolean(mid && map.has(mid)));
            if (matchedMachineIds.length > 0) {
              const share = revTzs / matchedMachineIds.length;
              matchedMachineIds.forEach((mid) => {
                map.get(mid)!.revenue += Math.round(share);
              });
              return;
            }
          }
        }
      } catch {
        // fallback to machine_id / trip_id below
      }
    }

    const resolvedMachineId = inv.machine_id || (inv.trip_id ? tripToMachineMap.get(inv.trip_id) : null);
    if (resolvedMachineId && map.has(resolvedMachineId)) {
      map.get(resolvedMachineId)!.revenue += revTzs;
    }
  });

  // Aggregate fuel (normalized to TZS)
  (fuelLogs || []).forEach((f: any) => {
    if (f.machine_id && map.has(f.machine_id)) {
      map.get(f.machine_id)!.fuelCost += convertToTzs(Number(f.fuel_cost || 0), f.currency);
    }
  });

  // Aggregate maintenance receipts (normalized to TZS, excluding cancelled)
  (receipts || []).forEach((r: any) => {
    if (r.status === "cancelled") return;
    if (r.machine_id && map.has(r.machine_id)) {
      map.get(r.machine_id)!.maintenanceCost += convertToTzs(Number(r.amount || 0), r.currency);
    }
  });

  // Aggregate non-fuel-linked supplier bills tied to a truck (excluding rejected)
  (supplierBills || []).forEach((b: any) => {
    if (b.status === "rejected" || isFuelBillLinkedToFuelLogs(b)) return;
    if (b.machine_id && map.has(b.machine_id)) {
      map.get(b.machine_id)!.maintenanceCost += convertToTzs(Number(b.amount || 0), b.currency);
    }
  });

  // Aggregate trip expenses (normalized to TZS)
  (tripExps || []).forEach((t: any) => {
    if (t.machine_id && map.has(t.machine_id)) {
      map.get(t.machine_id)!.tripExpenses += convertToTzs(Number(t.amount || 0), t.currency);
    }
  });

  // If trip_expenses table was empty, fallback to metadata trip expenses
  map.forEach((vp, mId) => {
    if (vp.tripExpenses === 0 && tripMetaExpenseMap.has(mId)) {
      vp.tripExpenses += tripMetaExpenseMap.get(mId) || 0;
    }
  });

  // Compute final profit, CPK and margins
  const results: VehicleProfitability[] = [];
  map.forEach((vp) => {
    vp.totalCost = vp.fuelCost + vp.maintenanceCost + vp.tripExpenses;
    vp.netProfit = vp.revenue - vp.totalCost;
    vp.marginPct = vp.revenue > 0 ? Math.round((vp.netProfit / vp.revenue) * 100) : vp.totalCost > 0 ? -100 : 0;
    vp.costPerKm = vp.kmDriven > 0 ? Math.round(vp.totalCost / vp.kmDriven) : 0;
    vp.revenuePerKm = vp.kmDriven > 0 ? Math.round(vp.revenue / vp.kmDriven) : 0;
    results.push(vp);
  });

  // Sort by highest net profit first
  return results.sort((a, b) => b.netProfit - a.netProfit);
}

/**
 * Computes Accounts Payable (AP) and Accounts Receivable (AR) aging schedules.
 */
export async function getApArAging(organisationId: string): Promise<ApArAging> {
  const [
    { data: invoices },
    { data: bills },
  ] = await Promise.all([
    (supabase as any).from("finance_invoices").select("*").eq("organisation_id", organisationId).not("status", "in", '("paid","cancelled")'),
    (supabase as any).from("finance_supplier_bills").select("*").eq("organisation_id", organisationId).not("status", "in", '("paid","rejected")'),
  ]);

  const now = Date.now();
  const ar = { current: 0, days31to60: 0, days61to90: 0, days90Plus: 0, total: 0, invoices: (invoices || []) as FinanceInvoice[] };
  const ap = { current: 0, days31to60: 0, days61to90: 0, days90Plus: 0, total: 0, bills: (bills || []) as FinanceSupplierBill[] };

  ar.invoices.forEach((inv) => {
    const totTzs = convertToTzs(Number(inv.total_amount || 0), inv.currency);
    const paidTzs = convertToTzs(Number(inv.paid_amount || 0), inv.currency);
    const balance = Math.max(totTzs - paidTzs, 0);
    const dueDate = new Date(inv.due_date).getTime();
    const overdueDays = Number.isFinite(dueDate) ? Math.floor((now - dueDate) / 86400000) : 0;

    ar.total += balance;
    if (overdueDays <= 30) ar.current += balance;
    else if (overdueDays <= 60) ar.days31to60 += balance;
    else if (overdueDays <= 90) ar.days61to90 += balance;
    else ar.days90Plus += balance;
  });

  ap.bills.forEach((b) => {
    const amtTzs = convertToTzs(Number(b.amount || 0), b.currency);
    const paidTzs = convertToTzs(Number(b.paid_amount || 0), b.currency);
    const balance = Math.max(amtTzs - paidTzs, 0);
    const dueDate = new Date(b.due_date).getTime();
    const overdueDays = Number.isFinite(dueDate) ? Math.floor((now - dueDate) / 86400000) : 0;

    ap.total += balance;
    if (overdueDays <= 30) ap.current += balance;
    else if (overdueDays <= 60) ap.days31to60 += balance;
    else if (overdueDays <= 90) ap.days61to90 += balance;
    else ap.days90Plus += balance;
  });

  return { receivables: ar, payables: ap };
}

export interface OrganisationFuelLedger {
  machines: { id: string; name: string; plate_number?: string | null; current_odometer_km?: number | null }[];
  logs: any[];
  stats: FuelFinanceStats;
}

/**
 * Computes consistent actual KM driven per vehicle from Trip odometer deltas
 * (matching Chassis P&L), falling back to fuel-log odometer span (max - min)
 * rather than lifetime odometer readings so Fuel Cost / KM (CPK) is accurate.
 */
export function computeActualVehicleKmMap(params: {
  trips: Array<{ machine_id?: string | null; start_odo?: number | null; end_odo?: number | null }>;
  fuelLogs: Array<{ machine_id?: string | null; odometer?: number | null }>;
}): Map<string, number> {
  const tripKmMap = new Map<string, number>();
  for (const t of params.trips || []) {
    if (t?.machine_id && t.end_odo != null && t.start_odo != null) {
      const diff = Number(t.end_odo) - Number(t.start_odo);
      if (diff > 0) {
        tripKmMap.set(t.machine_id, (tripKmMap.get(t.machine_id) || 0) + diff);
      }
    }
  }

  // Fallback for trucks with fuel odometer readings but no closed trips yet: max(odo) - min(odo)
  const odoBounds = new Map<string, { min: number; max: number }>();
  for (const f of params.fuelLogs || []) {
    const odo = Number(f?.odometer || 0);
    if (!f?.machine_id || odo <= 0) continue;
    const prev = odoBounds.get(f.machine_id);
    if (!prev) {
      odoBounds.set(f.machine_id, { min: odo, max: odo });
    } else {
      if (odo < prev.min) prev.min = odo;
      if (odo > prev.max) prev.max = odo;
    }
  }

  odoBounds.forEach((bounds, machineId) => {
    if (!tripKmMap.has(machineId) || (tripKmMap.get(machineId) || 0) === 0) {
      const span = bounds.max - bounds.min;
      if (span > 0) tripKmMap.set(machineId, span);
    }
  });

  return tripKmMap;
}

/**
 * Single canonical fuel ledger loader shared by Fleet Operations (/fuel),
 * Truck & Trip Fuel Accounts (/fleet/fuel-accounts), Expense Vouchers, and Finance (/finance/fuel)
 * so all views display identical fill-ups, litres, stations, CPK, and multi-currency TZS totals.
 */
export async function getOrganisationFuelLedger(organisationId: string): Promise<OrganisationFuelLedger> {
  const [{ data: machinesData }, { data: tripOdoRows }] = await Promise.all([
    (supabase as any)
      .from("machines")
      .select("id, name, plate_number, current_odometer_km")
      .eq("organisation_id", organisationId)
      .order("name"),
    (supabase as any)
      .from("trips")
      .select("machine_id, start_odo, end_odo")
      .eq("organisation_id", organisationId)
      .not("end_odo", "is", null),
  ]);

  const machines: { id: string; name: string; plate_number?: string | null; current_odometer_km?: number | null }[] =
    machinesData || [];
  const machineIds = machines.map((m) => m.id);
  const machineById = new Map(machines.map((m) => [m.id, m]));

  let fuelLogs: any[] = [];
  if (machineIds.length > 0) {
    const { data } = await (supabase as any)
      .from("fuel_logs")
      .select("id, machine_id, fuel_cost, fuel_litres, currency, station, odometer, recorded_at, notes, created_at, created_by, trip_id, requisition_id, transaction_id, receipt_number, fuel_type, payment_mode, supplier_bill_id")
      .in("machine_id", machineIds)
      .order("recorded_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5000);
    fuelLogs = (data || []).map((row: any) => {
      const m = machineById.get(row.machine_id);
      return {
        ...row,
        machines: m ? { name: m.name, plate_number: m.plate_number ?? null } : null,
      };
    });
  }

  const actualKmMap = computeActualVehicleKmMap({
    trips: tripOdoRows || [],
    fuelLogs,
  });

  let totalSpend = 0;
  let totalLitres = 0;
  let totalKm = 0;

  const stationMap = new Map<string, { label: string; spend: number; litres: number }>();
  const vehicleMap = new Map<string, { plate: string; machineName: string; spend: number; litres: number; km: number; cpk: number }>();

  machines.forEach((m) => {
    const kmDriven = actualKmMap.get(m.id) || 0;
    vehicleMap.set(m.id, {
      plate: m.plate_number || m.name,
      machineName: m.name,
      spend: 0,
      litres: 0,
      km: kmDriven,
      cpk: 0,
    });
    totalKm += kmDriven;
  });

  fuelLogs.forEach((f: any) => {
    const cost = convertToTzs(Number(f.fuel_cost || 0), f.currency);
    const litres = Number(f.fuel_litres || 0);
    const stationLabel = String(f.station || "").replace(/\s+/g, " ").trim() || "Local Station";
    const stationKey = stationLabel.toLowerCase();

    totalSpend += cost;
    totalLitres += litres;

    if (!stationMap.has(stationKey)) stationMap.set(stationKey, { label: stationLabel, spend: 0, litres: 0 });
    const s = stationMap.get(stationKey)!;
    s.spend += cost;
    s.litres += litres;

    if (f.machine_id && vehicleMap.has(f.machine_id)) {
      const v = vehicleMap.get(f.machine_id)!;
      v.spend += cost;
      v.litres += litres;
    }
  });

  vehicleMap.forEach((v) => {
    v.cpk = v.km > 0 ? Math.round(v.spend / v.km) : 0;
  });

  const avgCostPerLitre = totalLitres > 0 ? Math.round(totalSpend / totalLitres) : 0;
  const avgCostPerKm = totalKm > 0 ? Math.round(totalSpend / totalKm) : 0;

  const byStation = Array.from(stationMap.values())
    .map((s) => ({ station: s.label, spend: s.spend, litres: s.litres }))
    .sort((a, b) => b.spend - a.spend);

  const byVehicle = Array.from(vehicleMap.values())
    .sort((a, b) => b.spend - a.spend);

  return {
    machines,
    logs: fuelLogs,
    stats: {
      totalSpend,
      totalLitres,
      avgCostPerLitre,
      totalKm,
      avgCostPerKm,
      byStation,
      byVehicle,
    },
  };
}

/**
 * Fuel finance, efficiency, and vendor station analysis.
 */
export async function getFuelFinanceStats(organisationId: string): Promise<FuelFinanceStats> {
  const { stats } = await getOrganisationFuelLedger(organisationId);
  return stats;
}
