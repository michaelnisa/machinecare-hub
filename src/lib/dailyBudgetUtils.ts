import { createRichXlsxWorkbook } from "@/lib/spreadsheetParser";
import {
  STANDARD_EXPENSE_CATEGORIES,
  normalizeExpensesCode,
} from "@/lib/expenseCategories";

export interface ExpenseCodePreset {
  code: string;
  label: string;
  categoryMatch: string;
}

export const EXPENSE_CODE_PRESETS: ExpenseCodePreset[] = [
  // Direct / Cost of Sales
  { code: "EXP-AGG", label: "Aggregate purchases & cement", categoryMatch: "Aggregate purchases & cement" },
  { code: "EXP-FUEL", label: "Fuel", categoryMatch: "Fuel" },
  { code: "EXP-TRANSIT", label: "Transit & Transport charges", categoryMatch: "Transit & Transport charges" },
  // Operating Activities
  { code: "EXP-SAL", label: "Salaries and Wages", categoryMatch: "Salaries and Wages" },
  { code: "EXP-SDL", label: "SDL", categoryMatch: "SDL" },
  { code: "EXP-WCF", label: "WCF", categoryMatch: "WCF" },
  { code: "EXP-NSSF", label: "NSSF", categoryMatch: "NSSF" },
  { code: "EXP-NHIF", label: "NHIF", categoryMatch: "NHIF" },
  { code: "EXP-MINERAL", label: "Mineral levy", categoryMatch: "Mineral levy" },
  { code: "EXP-PARTS", label: "Spare parts", categoryMatch: "Spare parts" },
  { code: "EXP-MAINT", label: "Labour charge-maintenance", categoryMatch: "Labour charge-maintenance" },
  { code: "EXP-INS", label: "Insurance & other compliances", categoryMatch: "Insurance & other compliances" },
  { code: "EXP-LUBE", label: "Oil and lubricants", categoryMatch: "Oil and lubricants" },
  { code: "EXP-TEL", label: "Telephone and internet", categoryMatch: "Telephone and internet" },
  { code: "EXP-STAT", label: "Printing and Stationary", categoryMatch: "Printing and Stationary" },
  { code: "EXP-ELEC", label: "Electricity bills", categoryMatch: "Electricity bills" },
  { code: "EXP-LOCAL", label: "Local transport", categoryMatch: "Local transport" },
  { code: "EXP-GPS", label: "Vehicle tracking system", categoryMatch: "Vehicle tracking system" },
  { code: "EXP-RENT", label: "Office & Yard Rent", categoryMatch: "Office & Yard Rent" },
  { code: "EXP-STAMP", label: "Stamp duty", categoryMatch: "Stamp duty" },
  { code: "EXP-PARK", label: "Parking Charges", categoryMatch: "Parking Charges" },
  { code: "EXP-OFFICE", label: "General Office Expenses", categoryMatch: "General Office Expenses" },
  { code: "EXP-WATER", label: "Water Bill", categoryMatch: "Water Bill" },
  { code: "EXP-AUDIT", label: "Auditing fee", categoryMatch: "Auditing fee" },
  // Fleet & Corridor Operations (legacy / corridor templates)
  { code: "EXP-POSHO", label: "Driver & Turnboy Posho", categoryMatch: "Driver & Turnboy Posho" },
  { code: "EXP-TOLL", label: "Tolls & Weighbridges", categoryMatch: "Tolls & Weighbridges" },
  { code: "EXP-BORDER", label: "Border Clearance & Transit", categoryMatch: "Border Clearance & Transit" },
  { code: "EXP-PERMIT", label: "COMESA & Road Permits", categoryMatch: "COMESA & Regional Road Permits" },
  { code: "EXP-CUSTOMS", label: "Customs Bonds & Clearing", categoryMatch: "Customs Bonds & Clearing Fees" },
  { code: "EXP-PORT", label: "Port Demurrage & Parking", categoryMatch: "Port Demurrage & Yard Parking" },
  { code: "EXP-REP", label: "Workshop & Repairs", categoryMatch: "Workshop & Repairs" },
  { code: "EXP-TYRE", label: "Tyres & Tubes", categoryMatch: "Tyres & Tubes" },
  { code: "EXP-RESCUE", label: "Roadside Field Rescue", categoryMatch: "Emergency Roadside Field Rescue" },
  { code: "EXP-LABOUR", label: "Stevedoring / Kibarua", categoryMatch: "Casual Stevedoring & Offloading (Kibarua)" },
  { code: "EXP-ESCORT", label: "Escort & Convoy Security", categoryMatch: "Escort & Convoy Security" },
  { code: "EXP-TAX", label: "Withholding Tax / Levies", categoryMatch: "Withholding Tax (WHT) Remittances" },
  { code: "EXP-ADM", label: "Office & Admin Overhead", categoryMatch: "Overhead & Admin" },
  { code: "EXP-OTHER", label: "Contingency / Other", categoryMatch: "Contingency / Other" },
];

export function suggestExpenseCode(category?: string | null): string {
  const cat = String(category || "").trim().toLowerCase();
  if (!cat) return "EXP-OTHER";
  const exact = EXPENSE_CODE_PRESETS.find((p) => p.categoryMatch.toLowerCase() === cat);
  if (exact) return exact.code;
  if (cat.includes("aggregate") || cat.includes("cement")) return "EXP-AGG";
  if (cat.includes("fuel") || cat.includes("diesel")) return "EXP-FUEL";
  if (cat.includes("posho") || cat.includes("driver")) return "EXP-POSHO";
  if (cat.includes("salar") || cat.includes("wage") || cat.includes("payroll")) return "EXP-SAL";
  if (cat === "sdl" || cat.includes("skills development")) return "EXP-SDL";
  if (cat === "wcf" || cat.includes("workers compensation")) return "EXP-WCF";
  if (cat === "nssf" || cat.includes("social security")) return "EXP-NSSF";
  if (cat === "nhif" || cat.includes("health insurance")) return "EXP-NHIF";
  if (cat.includes("mineral")) return "EXP-MINERAL";
  if (cat.includes("spare")) return "EXP-PARTS";
  if (cat.includes("labour charge") || cat.includes("maintenance")) return "EXP-MAINT";
  if (cat.includes("oil") || cat.includes("lubricant") || cat.includes("adblue")) return "EXP-LUBE";
  if (cat.includes("telephone") || cat.includes("internet") || cat.includes("airtime")) return "EXP-TEL";
  if (cat.includes("printing") || cat.includes("stationar")) return "EXP-STAT";
  if (cat.includes("electricity") || cat.includes("luku") || cat.includes("tanesco")) return "EXP-ELEC";
  if (cat.includes("local transport")) return "EXP-LOCAL";
  if (cat.includes("tracking") || cat.includes("gps") || cat.includes("telematics")) return "EXP-GPS";
  if (cat.includes("stamp")) return "EXP-STAMP";
  if (cat.includes("water")) return "EXP-WATER";
  if (cat.includes("audit")) return "EXP-AUDIT";
  if (cat.includes("general office")) return "EXP-OFFICE";
  if (cat.includes("toll") || cat.includes("weigh")) return "EXP-TOLL";
  if (cat.includes("border")) return "EXP-BORDER";
  if (cat.includes("transit") || cat.includes("transport charge")) return "EXP-TRANSIT";
  if (cat.includes("permit") || cat.includes("comesa")) return "EXP-PERMIT";
  if (cat.includes("customs") || cat.includes("bond")) return "EXP-CUSTOMS";
  if (cat.includes("parking")) return "EXP-PARK";
  if (cat.includes("port") || cat.includes("demurrage")) return "EXP-PORT";
  if (cat.includes("tyre") || cat.includes("tire")) return "EXP-TYRE";
  if (cat.includes("repair") || cat.includes("workshop")) return "EXP-REP";
  if (cat.includes("rescue")) return "EXP-RESCUE";
  if (cat.includes("rent")) return "EXP-RENT";
  if (cat.includes("insur") || cat.includes("compliance")) return "EXP-INS";
  if (cat.includes("admin") || cat.includes("overhead")) return "EXP-ADM";
  return "EXP-OTHER";
}

export type DailyBudgetPaidStatus = "paid" | "partial" | "unpaid";

export interface DualCurrencySettlement {
  amountTzs: number;
  paidTzs: number;
  balanceTzs: number;
  amountUsd: number;
  paidUsd: number;
  balanceUsd: number;
  paidStatus: DailyBudgetPaidStatus;
}

export function computeDailyBudgetSettlement(input: {
  amount_tzs?: number | null;
  paid_tzs?: number | null;
  amount_usd?: number | null;
  paid_usd?: number | null;
}): DualCurrencySettlement {
  const amountTzs = Math.max(0, Number(input.amount_tzs) || 0);
  const paidTzs = Math.max(0, Number(input.paid_tzs) || 0);
  const balanceTzs = Math.round(amountTzs - paidTzs);

  const amountUsd = Math.max(0, Number(input.amount_usd) || 0);
  const paidUsd = Math.max(0, Number(input.paid_usd) || 0);
  const balanceUsd = Number((amountUsd - paidUsd).toFixed(2));

  const hasAnyAmount = amountTzs > 0 || amountUsd > 0;
  const hasAnyPaid = paidTzs > 0 || paidUsd > 0;
  const isTzsSettled = amountTzs === 0 || balanceTzs <= 0;
  const isUsdSettled = amountUsd === 0 || balanceUsd <= 0.005;

  let paidStatus: DailyBudgetPaidStatus = "unpaid";
  if (hasAnyAmount && isTzsSettled && isUsdSettled) {
    paidStatus = "paid";
  } else if (hasAnyPaid) {
    paidStatus = "partial";
  }

  return {
    amountTzs: Math.round(amountTzs),
    paidTzs: Math.round(paidTzs),
    balanceTzs,
    amountUsd: Number(amountUsd.toFixed(2)),
    paidUsd: Number(paidUsd.toFixed(2)),
    balanceUsd,
    paidStatus,
  };
}

export type DailyBudgetReportPeriod = "weekly" | "monthly" | "yearly";

export type DailyBudgetApprovalStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "rejected";

export const BUDGET_REJECTION_REASON_PRESETS = [
  "Over budget / amount exceeds approved rate",
  "Missing supporting receipt or quotation",
  "Duplicate expense already paid",
  "Not authorized for this truck / trip",
  "Defer payment to next week's budget",
  "Needs revised quotation before payment",
] as const;

export interface DailyBudgetEntryLike {
  id: string;
  budget_date: string;
  description: string;
  expenses_for?: string | null;
  expenses_code?: string | null;
  requested_by?: string | null;
  category?: string | null;
  truck_no?: string | null;
  amount_tzs?: number | null;
  paid_tzs?: number | null;
  balance_tzs?: number | null;
  amount_usd?: number | null;
  paid_usd?: number | null;
  balance_usd?: number | null;
  received_by?: string | null;
  approval_status?: DailyBudgetApprovalStatus | string | null;
  submitted_for_approval_at?: string | null;
  submitted_by?: string | null;
  submitted_by_name?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  rejection_reason?: string | null;
}

export function normalizeBudgetApprovalStatus(
  status?: string | null
): DailyBudgetApprovalStatus {
  const s = String(status || "").trim().toLowerCase();
  if (s === "pending_approval" || s === "pending") return "pending_approval";
  if (s === "approved" || s === "accepted") return "approved";
  if (s === "rejected" || s === "do_not_pay" || s === "declined") return "rejected";
  return "draft";
}

export function getBudgetApprovalLabel(status?: string | null): string {
  switch (normalizeBudgetApprovalStatus(status)) {
    case "pending_approval":
      return "Pending Mgmt Approval";
    case "approved":
      return "Approved to Pay";
    case "rejected":
      return "Rejected (Do Not Pay)";
    default:
      return "Draft";
  }
}

export function validateBudgetRejectionReason(reason?: string | null): string {
  const cleaned = String(reason || "").replace(/\s+/g, " ").trim();
  if (cleaned.length < 3) {
    throw new Error("Please enter a clear reason why this budget item should not be paid.");
  }
  return cleaned;
}

/**
 * Payment safeguard: items explicitly rejected by Management ("Do Not Pay")
 * cannot be marked as paid until revised and resubmitted/approved.
 */
export function canPayBudgetEntry(
  entry?: Pick<DailyBudgetEntryLike, "approval_status"> | null
): boolean {
  if (!entry) return false;
  return normalizeBudgetApprovalStatus(entry.approval_status) !== "rejected";
}

export interface BudgetApprovalSummary {
  totalCount: number;
  draftCount: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  draftTzs: number;
  draftUsd: number;
  pendingTzs: number;
  pendingUsd: number;
  approvedTzs: number;
  approvedUsd: number;
  rejectedTzs: number;
  rejectedUsd: number;
}

export function computeBudgetApprovalSummary(
  entries: readonly DailyBudgetEntryLike[]
): BudgetApprovalSummary {
  const acc: BudgetApprovalSummary = {
    totalCount: 0,
    draftCount: 0,
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    draftTzs: 0,
    draftUsd: 0,
    pendingTzs: 0,
    pendingUsd: 0,
    approvedTzs: 0,
    approvedUsd: 0,
    rejectedTzs: 0,
    rejectedUsd: 0,
  };

  for (const e of entries) {
    if (!e) continue;
    acc.totalCount += 1;
    const tzs = Math.max(0, Number(e.amount_tzs) || 0);
    const usd = Math.max(0, Number(e.amount_usd) || 0);
    const st = normalizeBudgetApprovalStatus(e.approval_status);
    if (st === "pending_approval") {
      acc.pendingCount += 1;
      acc.pendingTzs += tzs;
      acc.pendingUsd += usd;
    } else if (st === "approved") {
      acc.approvedCount += 1;
      acc.approvedTzs += tzs;
      acc.approvedUsd += usd;
    } else if (st === "rejected") {
      acc.rejectedCount += 1;
      acc.rejectedTzs += tzs;
      acc.rejectedUsd += usd;
    } else {
      acc.draftCount += 1;
      acc.draftTzs += tzs;
      acc.draftUsd += usd;
    }
  }

  acc.draftTzs = Math.round(acc.draftTzs);
  acc.pendingTzs = Math.round(acc.pendingTzs);
  acc.approvedTzs = Math.round(acc.approvedTzs);
  acc.rejectedTzs = Math.round(acc.rejectedTzs);
  acc.draftUsd = Number(acc.draftUsd.toFixed(2));
  acc.pendingUsd = Number(acc.pendingUsd.toFixed(2));
  acc.approvedUsd = Number(acc.approvedUsd.toFixed(2));
  acc.rejectedUsd = Number(acc.rejectedUsd.toFixed(2));
  return acc;
}

export interface DailyBudgetApprovalBatch<T extends DailyBudgetEntryLike = DailyBudgetEntryLike> {
  budgetDate: string;
  entries: T[];
  summary: BudgetApprovalSummary;
  totalTzs: number;
  totalUsd: number;
  submittedByName: string;
  latestSubmittedAt: string | null;
  overallStatus: "pending_approval" | "partially_approved" | "approved" | "rejected";
}

/**
 * Groups submitted/reviewed daily budget entries by date so Management can review
 * an entire day's budget sheet and selectively accept or reject individual lines to pay.
 */
export function groupDailyBudgetsForApproval<T extends DailyBudgetEntryLike>(
  entries: readonly T[]
): DailyBudgetApprovalBatch<T>[] {
  const byDate = new Map<string, T[]>();

  for (const e of entries) {
    if (!e || !e.budget_date) continue;
    const st = normalizeBudgetApprovalStatus(e.approval_status);
    if (st === "draft") continue; // Drafts not yet sent to Management stay private in Finance
    const dayKey = String(e.budget_date).slice(0, 10);
    if (!byDate.has(dayKey)) byDate.set(dayKey, []);
    byDate.get(dayKey)!.push(e);
  }

  const batches: DailyBudgetApprovalBatch<T>[] = [];
  for (const [budgetDate, rows] of byDate.entries()) {
    const summary = computeBudgetApprovalSummary(rows);
    const totalTzs = Math.round(
      rows.reduce((s, r) => s + Math.max(0, Number(r.amount_tzs) || 0), 0)
    );
    const totalUsd = Number(
      rows.reduce((s, r) => s + Math.max(0, Number(r.amount_usd) || 0), 0).toFixed(2)
    );

    let latestSubmittedAt: string | null = null;
    let submittedByName = "Accountant";
    for (const r of rows) {
      if (r.submitted_by_name && submittedByName === "Accountant") {
        submittedByName = r.submitted_by_name;
      }
      if (r.submitted_for_approval_at) {
        if (!latestSubmittedAt || r.submitted_for_approval_at > latestSubmittedAt) {
          latestSubmittedAt = r.submitted_for_approval_at;
          if (r.submitted_by_name) submittedByName = r.submitted_by_name;
        }
      }
    }

    let overallStatus: DailyBudgetApprovalBatch["overallStatus"] = "pending_approval";
    if (summary.pendingCount > 0) {
      overallStatus = "pending_approval";
    } else if (summary.approvedCount > 0 && summary.rejectedCount > 0) {
      overallStatus = "partially_approved";
    } else if (summary.approvedCount > 0) {
      overallStatus = "approved";
    } else {
      overallStatus = "rejected";
    }

    batches.push({
      budgetDate,
      entries: rows,
      summary,
      totalTzs,
      totalUsd,
      submittedByName,
      latestSubmittedAt,
      overallStatus,
    });
  }

  // Pending batches first, then newest budget dates first
  return batches.sort((a, b) => {
    const aPend = a.summary.pendingCount > 0 ? 1 : 0;
    const bPend = b.summary.pendingCount > 0 ? 1 : 0;
    if (aPend !== bPend) return bPend - aPend;
    return b.budgetDate.localeCompare(a.budgetDate);
  });
}

export interface BudgetTotalsBucket {
  key: string;
  label: string;
  count: number;
  amountTzs: number;
  paidTzs: number;
  balanceTzs: number;
  amountUsd: number;
  paidUsd: number;
  balanceUsd: number;
}

export interface DailyBudgetPeriodSummary {
  period: DailyBudgetReportPeriod;
  startDate: string;
  endDate: string;
  periodLabel: string;
  fileSlug: string;
  entryCount: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  totals: {
    amountTzs: number;
    paidTzs: number;
    balanceTzs: number;
    amountUsd: number;
    paidUsd: number;
    balanceUsd: number;
  };
  byTimeBucket: BudgetTotalsBucket[]; // 7 Days (Mon-Sun) for weekly, Days for monthly, Months (Jan-Dec) for yearly
  byWeekBucket?: BudgetTotalsBucket[]; // Week 1..5 rollup inside monthly reports
  byExpenseCode: BudgetTotalsBucket[];
  entries: DailyBudgetEntryLike[];
}

const REPORT_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const SHORT_MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const SHORT_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseIsoDateUtc(dateStr?: string): Date {
  const clean = String(dateStr || "").slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

function formatShortUtcDate(d: Date): string {
  return `${SHORT_MONTH_NAMES[d.getUTCMonth()]} ${pad2(d.getUTCDate())}`;
}

export function getDailyBudgetReportRange(
  period: DailyBudgetReportPeriod,
  reference: { weekDate?: string; monthValue?: string; yearValue?: string }
): { startDate: string; endDate: string; periodLabel: string; fileSlug: string } {
  const now = new Date();

  if (period === "weekly") {
    const dt = parseIsoDateUtc(reference.weekDate);
    const dow = dt.getUTCDay(); // 0=Sun, 1=Mon..6=Sat
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    const monday = new Date(dt.getTime() + mondayOffset * 86400000);
    const sunday = new Date(monday.getTime() + 6 * 86400000);
    const startDate = monday.toISOString().slice(0, 10);
    const endDate = sunday.toISOString().slice(0, 10);
    return {
      startDate,
      endDate,
      periodLabel: `Week: ${formatShortUtcDate(monday)} – ${formatShortUtcDate(sunday)}, ${sunday.getUTCFullYear()}`,
      fileSlug: `weekly_${startDate}_to_${endDate}`,
    };
  }

  if (period === "monthly") {
    const raw = (reference.monthValue || `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`).slice(0, 7);
    const [yStr, mStr] = raw.split("-");
    const year = Number(yStr) || now.getFullYear();
    const month = Math.min(12, Math.max(1, Number(mStr) || now.getMonth() + 1));
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      startDate: `${year}-${pad2(month)}-01`,
      endDate: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      periodLabel: `${REPORT_MONTH_NAMES[month - 1]} ${year}`,
      fileSlug: `monthly_${year}-${pad2(month)}`,
    };
  }

  const year = Number(reference.yearValue) || now.getFullYear();
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    periodLabel: `Annual ${year} (Jan – Dec ${year})`,
    fileSlug: `yearly_${year}`,
  };
}

/**
 * Aggregates Daily Budget rows into Weekly (Mon–Sun daily totals), Monthly (daily + weekly rollup),
 * or Yearly (Jan–Dec monthly rollup) summaries in both Tsh and USD.
 */
export function buildDailyBudgetPeriodSummary(
  allEntries: DailyBudgetEntryLike[],
  options: {
    period: DailyBudgetReportPeriod;
    weekDate?: string;
    monthValue?: string;
    yearValue?: string;
  }
): DailyBudgetPeriodSummary {
  const range = getDailyBudgetReportRange(options.period, options);
  const filtered = (allEntries || [])
    .filter((e) => {
      if (String(e.approval_status || "").toLowerCase() === "rejected") return false;
      const d = String(e.budget_date || "").slice(0, 10);
      return Boolean(d) && d >= range.startDate && d <= range.endDate;
    })
    .sort((a, b) => String(a.budget_date || "").localeCompare(String(b.budget_date || "")));

  const totals = {
    amountTzs: 0,
    paidTzs: 0,
    balanceTzs: 0,
    amountUsd: 0,
    paidUsd: 0,
    balanceUsd: 0,
  };

  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  const timeMap = new Map<string, BudgetTotalsBucket>();
  const weekMap = new Map<string, BudgetTotalsBucket>();
  const codeMap = new Map<string, BudgetTotalsBucket>();

  // Pre-seed all 7 days (Mon – Sun) for weekly report so every day's daily budget is visible
  if (options.period === "weekly") {
    const startDt = parseIsoDateUtc(range.startDate);
    for (let i = 0; i < 7; i++) {
      const d = new Date(startDt.getTime() + i * 86400000);
      const dKey = d.toISOString().slice(0, 10);
      timeMap.set(dKey, {
        key: dKey,
        label: `${SHORT_DAY_NAMES[d.getUTCDay()]}, ${formatShortUtcDate(d)}`,
        count: 0,
        amountTzs: 0,
        paidTzs: 0,
        balanceTzs: 0,
        amountUsd: 0,
        paidUsd: 0,
        balanceUsd: 0,
      });
    }
  }

  // Pre-seed all 12 months for yearly report so full Jan–Dec table is always neat
  if (options.period === "yearly") {
    const yearStr = range.startDate.slice(0, 4);
    for (let m = 1; m <= 12; m++) {
      const mKey = `${yearStr}-${pad2(m)}`;
      timeMap.set(mKey, {
        key: mKey,
        label: `${REPORT_MONTH_NAMES[m - 1]} ${yearStr}`,
        count: 0,
        amountTzs: 0,
        paidTzs: 0,
        balanceTzs: 0,
        amountUsd: 0,
        paidUsd: 0,
        balanceUsd: 0,
      });
    }
  }

  for (const row of filtered) {
    const s = computeDailyBudgetSettlement(row);
    totals.amountTzs += s.amountTzs;
    totals.paidTzs += s.paidTzs;
    totals.balanceTzs += s.balanceTzs;
    totals.amountUsd = Number((totals.amountUsd + s.amountUsd).toFixed(2));
    totals.paidUsd = Number((totals.paidUsd + s.paidUsd).toFixed(2));
    totals.balanceUsd = Number((totals.balanceUsd + s.balanceUsd).toFixed(2));

    if (s.paidStatus === "paid") paidCount += 1;
    else if (s.paidStatus === "partial") partialCount += 1;
    else unpaidCount += 1;

    const dateStr = String(row.budget_date || "").slice(0, 10);
    const tKey = options.period === "yearly" ? dateStr.slice(0, 7) : dateStr;
    if (!timeMap.has(tKey)) {
      timeMap.set(tKey, {
        key: tKey,
        label: tKey,
        count: 0,
        amountTzs: 0,
        paidTzs: 0,
        balanceTzs: 0,
        amountUsd: 0,
        paidUsd: 0,
        balanceUsd: 0,
      });
    }
    const tb = timeMap.get(tKey)!;
    tb.count += 1;
    tb.amountTzs += s.amountTzs;
    tb.paidTzs += s.paidTzs;
    tb.balanceTzs += s.balanceTzs;
    tb.amountUsd = Number((tb.amountUsd + s.amountUsd).toFixed(2));
    tb.paidUsd = Number((tb.paidUsd + s.paidUsd).toFixed(2));
    tb.balanceUsd = Number((tb.balanceUsd + s.balanceUsd).toFixed(2));

    // For Monthly reports, also compute Week 1..5 rollup buckets from Daily Budgets
    if (options.period === "monthly") {
      const wkRange = getDailyBudgetReportRange("weekly", { weekDate: dateStr });
      const wKey = wkRange.startDate;
      if (!weekMap.has(wKey)) {
        weekMap.set(wKey, {
          key: wKey,
          label: wkRange.periodLabel,
          count: 0,
          amountTzs: 0,
          paidTzs: 0,
          balanceTzs: 0,
          amountUsd: 0,
          paidUsd: 0,
          balanceUsd: 0,
        });
      }
      const wb = weekMap.get(wKey)!;
      wb.count += 1;
      wb.amountTzs += s.amountTzs;
      wb.paidTzs += s.paidTzs;
      wb.balanceTzs += s.balanceTzs;
      wb.amountUsd = Number((wb.amountUsd + s.amountUsd).toFixed(2));
      wb.paidUsd = Number((wb.paidUsd + s.paidUsd).toFixed(2));
      wb.balanceUsd = Number((wb.balanceUsd + s.balanceUsd).toFixed(2));
    }

    const normalizedCode =
      normalizeExpensesCode(row.expenses_code) || suggestExpenseCode(row.category);
    const codeKey = normalizedCode.toLowerCase();
    if (!codeMap.has(codeKey)) {
      const stdMatch = STANDARD_EXPENSE_CATEGORIES.find(
        (c) => c.label.toLowerCase() === codeKey
      );
      const preset = !stdMatch
        ? EXPENSE_CODE_PRESETS.find((p) => p.code.toLowerCase() === codeKey)
        : undefined;
      codeMap.set(codeKey, {
        key: normalizedCode,
        label: stdMatch
          ? stdMatch.label
          : preset
          ? `${preset.code} — ${preset.label}`
          : normalizedCode,
        count: 0,
        amountTzs: 0,
        paidTzs: 0,
        balanceTzs: 0,
        amountUsd: 0,
        paidUsd: 0,
        balanceUsd: 0,
      });
    }
    const cb = codeMap.get(codeKey)!;
    cb.count += 1;
    cb.amountTzs += s.amountTzs;
    cb.paidTzs += s.paidTzs;
    cb.balanceTzs += s.balanceTzs;
    cb.amountUsd = Number((cb.amountUsd + s.amountUsd).toFixed(2));
    cb.paidUsd = Number((cb.paidUsd + s.paidUsd).toFixed(2));
    cb.balanceUsd = Number((cb.balanceUsd + s.balanceUsd).toFixed(2));
  }

  const byTimeBucket = Array.from(timeMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  const byWeekBucket =
    options.period === "monthly"
      ? Array.from(weekMap.values()).sort((a, b) => a.key.localeCompare(b.key))
      : undefined;
  const byExpenseCode = Array.from(codeMap.values()).sort(
    (a, b) => b.amountTzs + b.amountUsd * 2600 - (a.amountTzs + a.amountUsd * 2600)
  );

  return {
    period: options.period,
    ...range,
    entryCount: filtered.length,
    paidCount,
    partialCount,
    unpaidCount,
    totals,
    byTimeBucket,
    byWeekBucket,
    byExpenseCode,
    entries: filtered,
  };
}

export interface BudgetRollupCardStats {
  title: string;
  rangeLabel: string;
  startDate: string;
  endDate: string;
  entryCount: number;
  activeDaysCount: number;
  amountTzs: number;
  paidTzs: number;
  balanceTzs: number;
  amountUsd: number;
  paidUsd: number;
  balanceUsd: number;
}

export interface BudgetRollupOverview {
  daily: BudgetRollupCardStats;
  weekly: BudgetRollupCardStats;
  monthly: BudgetRollupCardStats;
  yearly: BudgetRollupCardStats;
}

/**
 * Computes live Daily -> Weekly -> Monthly -> Yearly spend rollups from Daily Budget entries
 * anchored to the selected date.
 */
export function computeBudgetRollupOverview(
  allYearEntries: DailyBudgetEntryLike[],
  selectedDate: string
): BudgetRollupOverview {
  const safeDate = String(selectedDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const dt = parseIsoDateUtc(safeDate);
  const monthVal = safeDate.slice(0, 7);
  const yearVal = safeDate.slice(0, 4);

  const weekSummary = buildDailyBudgetPeriodSummary(allYearEntries, {
    period: "weekly",
    weekDate: safeDate,
  });
  const monthSummary = buildDailyBudgetPeriodSummary(allYearEntries, {
    period: "monthly",
    monthValue: monthVal,
  });
  const yearSummary = buildDailyBudgetPeriodSummary(allYearEntries, {
    period: "yearly",
    yearValue: yearVal,
  });

  // Daily stats for exact selectedDate (excluding Management-rejected "Do Not Pay" lines)
  const dayRows = (allYearEntries || []).filter(
    (e) =>
      String(e.approval_status || "").toLowerCase() !== "rejected" &&
      String(e.budget_date || "").slice(0, 10) === safeDate
  );
  let dAmtTzs = 0, dPaidTzs = 0, dBalTzs = 0;
  let dAmtUsd = 0, dPaidUsd = 0, dBalUsd = 0;
  for (const r of dayRows) {
    const s = computeDailyBudgetSettlement(r);
    dAmtTzs += s.amountTzs;
    dPaidTzs += s.paidTzs;
    dBalTzs += s.balanceTzs;
    dAmtUsd = Number((dAmtUsd + s.amountUsd).toFixed(2));
    dPaidUsd = Number((dPaidUsd + s.paidUsd).toFixed(2));
    dBalUsd = Number((dBalUsd + s.balanceUsd).toFixed(2));
  }

  const countUniqueDays = (rows: DailyBudgetEntryLike[]) =>
    new Set(rows.map((r) => String(r.budget_date || "").slice(0, 10)).filter(Boolean)).size;

  return {
    daily: {
      title: "Daily Budget",
      rangeLabel: `${SHORT_DAY_NAMES[dt.getUTCDay()]}, ${formatShortUtcDate(dt)}, ${dt.getUTCFullYear()}`,
      startDate: safeDate,
      endDate: safeDate,
      entryCount: dayRows.length,
      activeDaysCount: dayRows.length > 0 ? 1 : 0,
      amountTzs: dAmtTzs,
      paidTzs: dPaidTzs,
      balanceTzs: dBalTzs,
      amountUsd: dAmtUsd,
      paidUsd: dPaidUsd,
      balanceUsd: dBalUsd,
    },
    weekly: {
      title: "Weekly Spend",
      rangeLabel: weekSummary.periodLabel.replace(/^Week:\s*/i, ""),
      startDate: weekSummary.startDate,
      endDate: weekSummary.endDate,
      entryCount: weekSummary.entryCount,
      activeDaysCount: countUniqueDays(weekSummary.entries),
      amountTzs: weekSummary.totals.amountTzs,
      paidTzs: weekSummary.totals.paidTzs,
      balanceTzs: weekSummary.totals.balanceTzs,
      amountUsd: weekSummary.totals.amountUsd,
      paidUsd: weekSummary.totals.paidUsd,
      balanceUsd: weekSummary.totals.balanceUsd,
    },
    monthly: {
      title: "Monthly Spend",
      rangeLabel: monthSummary.periodLabel,
      startDate: monthSummary.startDate,
      endDate: monthSummary.endDate,
      entryCount: monthSummary.entryCount,
      activeDaysCount: countUniqueDays(monthSummary.entries),
      amountTzs: monthSummary.totals.amountTzs,
      paidTzs: monthSummary.totals.paidTzs,
      balanceTzs: monthSummary.totals.balanceTzs,
      amountUsd: monthSummary.totals.amountUsd,
      paidUsd: monthSummary.totals.paidUsd,
      balanceUsd: monthSummary.totals.balanceUsd,
    },
    yearly: {
      title: "Yearly Spend",
      rangeLabel: `Year ${yearVal} (Jan – Dec)`,
      startDate: yearSummary.startDate,
      endDate: yearSummary.endDate,
      entryCount: yearSummary.entryCount,
      activeDaysCount: countUniqueDays(yearSummary.entries),
      amountTzs: yearSummary.totals.amountTzs,
      paidTzs: yearSummary.totals.paidTzs,
      balanceTzs: yearSummary.totals.balanceTzs,
      amountUsd: yearSummary.totals.amountUsd,
      paidUsd: yearSummary.totals.paidUsd,
      balanceUsd: yearSummary.totals.balanceUsd,
    },
  };
}

/**
 * Generates a real Microsoft Excel (.xlsx) report for Weekly, Monthly, or Yearly Budget Rollups
 * compiled from Daily Budget entries.
 */
export function buildBudgetPeriodSummaryXlsx(
  summary: DailyBudgetPeriodSummary,
  organisationName?: string
): Uint8Array {
  const rows: Array<Array<string | number>> = [];
  const periodTitle =
    summary.period === "weekly"
      ? "WEEKLY BUDGET SPEND REPORT (FROM DAILY BUDGETS)"
      : summary.period === "monthly"
      ? "MONTHLY BUDGET SPEND REPORT (FROM DAILY BUDGETS)"
      : "YEARLY BUDGET SPEND REPORT (FROM DAILY BUDGETS)";

  rows.push([
    organisationName || "MachineCare Fleet",
    periodTitle,
    summary.periodLabel,
    `${summary.startDate} to ${summary.endDate}`,
  ]);
  rows.push([]);

  // Section 1: Time Breakdown (Days for Weekly/Monthly, Months for Yearly)
  rows.push([
    summary.period === "yearly" ? "MONTH" : "DAILY BUDGET DATE",
    "ITEMS",
    "AMOUNT (TSH)",
    "AMOUNT PAID (TSH)",
    "BALANCE (TSH)",
    "AMOUNT (USD)",
    "AMOUNT PAID (USD)",
    "BALANCE (USD)",
  ]);
  for (const b of summary.byTimeBucket) {
    rows.push([
      b.label,
      b.count,
      b.amountTzs,
      b.paidTzs,
      b.balanceTzs,
      b.amountUsd,
      b.paidUsd,
      b.balanceUsd,
    ]);
  }
  rows.push([
    `GRAND TOTAL (${summary.periodLabel})`,
    summary.entryCount,
    summary.totals.amountTzs,
    summary.totals.paidTzs,
    summary.totals.balanceTzs,
    summary.totals.amountUsd,
    summary.totals.paidUsd,
    summary.totals.balanceUsd,
  ]);

  // Section 2: Weekly Rollup inside Monthly report
  if (summary.byWeekBucket && summary.byWeekBucket.length > 0) {
    rows.push([]);
    rows.push([
      "WEEKLY ROLLUP",
      "ITEMS",
      "AMOUNT (TSH)",
      "AMOUNT PAID (TSH)",
      "BALANCE (TSH)",
      "AMOUNT (USD)",
      "AMOUNT PAID (USD)",
      "BALANCE (USD)",
    ]);
    for (const w of summary.byWeekBucket) {
      rows.push([
        w.label,
        w.count,
        w.amountTzs,
        w.paidTzs,
        w.balanceTzs,
        w.amountUsd,
        w.paidUsd,
        w.balanceUsd,
      ]);
    }
  }

  // Section 3: Expenses Code Summary
  rows.push([]);
  rows.push([
    "EXPENSES CODE",
    "ITEMS",
    "AMOUNT (TSH)",
    "AMOUNT PAID (TSH)",
    "BALANCE (TSH)",
    "AMOUNT (USD)",
    "AMOUNT PAID (USD)",
    "BALANCE (USD)",
  ]);
  for (const c of summary.byExpenseCode) {
    rows.push([
      c.label,
      c.count,
      c.amountTzs,
      c.paidTzs,
      c.balanceTzs,
      c.amountUsd,
      c.paidUsd,
      c.balanceUsd,
    ]);
  }

  return createRichXlsxWorkbook({
    sheetName: `${summary.period.toUpperCase()} Budget Summary`,
    rows,
    columnWidths: [34, 10, 18, 18, 18, 15, 15, 15],
  });
}

// =============================================================================
// BUDGET REQUEST DETAILS — EXCEL (.XLSX) BULK IMPORT & LIVE WORKBOOK EXPORT
// =============================================================================

export const BUDGET_EXCEL_HEADERS = [
  "DESCRIPTION",
  "EXPENSES FOR",
  "EXPENSES CODE",
  "REQUESTED BY",
  "TRUCK NO",
  "CATEGORY",
  "AMOUNT (TSH)",
  "AMOUNT PAID (TSH)",
  "BALANCE (TSH)",
  "AMOUNT (USD)",
  "AMOUNT PAID (USD)",
  "BALANCE (USD)",
  "PAID STATUS",
  "RECEIVED BY",
  "DATE",
  "NOTES",
] as const;

export interface ImportedBudgetLine {
  budget_date: string;
  description: string;
  expenses_for: string;
  expenses_code: string;
  requested_by: string;
  truck_no: string;
  category: string;
  amount_tzs: number;
  paid_tzs: number;
  balance_tzs: number;
  amount_usd: number;
  paid_usd: number;
  balance_usd: number;
  received_by: string;
  notes: string;
}

/**
 * Parses currency strings like "Tsh 1,050,000", "$450.50", "220,000/-", "-" into clean numbers.
 */
export function parseBudgetMoneyValue(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const s = String(raw ?? "").trim();
  if (!s || s === "-" || s === "--" || s.toLowerCase() === "n/a") return 0;
  const cleaned = s
    .replace(/(tsh|tzs|usd|shs|\/-|\$|€|£)/gi, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Infers a budget category from an expense code or description when the Excel sheet omits Category.
 */
export function inferBudgetCategory(code?: string | null, description?: string | null): string {
  const cleanCode = normalizeExpensesCode(code);
  if (cleanCode) {
    const std = STANDARD_EXPENSE_CATEGORIES.find(
      (c) => c.label.toLowerCase() === cleanCode.toLowerCase()
    );
    if (std) return std.label;
    const preset = EXPENSE_CODE_PRESETS.find(
      (p) => p.code.toUpperCase() === cleanCode.toUpperCase()
    );
    if (preset) return preset.categoryMatch;
  }
  const d = String(description || "").toLowerCase();
  if (d.includes("fuel") || d.includes("diesel") || d.includes("petrol")) return "Fuel & Lubricants";
  if (d.includes("posho") || d.includes("allowance") || d.includes("driver")) return "Driver & Turnboy Posho";
  if (d.includes("border") || d.includes("transit") || d.includes("tunduma") || d.includes("kasumbalesa")) return "Border Clearance & Transit";
  if (d.includes("comesa") || d.includes("permit") || d.includes("carbon")) return "COMESA & Regional Road Permits";
  if (d.includes("customs") || d.includes("bond") || d.includes("clearing")) return "Customs Bonds & Clearing Fees";
  if (d.includes("toll") || d.includes("weighbridge") || d.includes("road")) return "Tolls & Weighbridges";
  if (d.includes("port") || d.includes("demurrage") || d.includes("parking") || d.includes("yard")) return "Port Demurrage & Yard Parking";
  if (d.includes("tyre") || d.includes("tire") || d.includes("tube")) return "Tyres & Tubes";
  if (d.includes("repair") || d.includes("brake") || d.includes("spares") || d.includes("workshop") || d.includes("service")) return "Workshop & Repairs";
  if (d.includes("rescue") || d.includes("breakdown") || d.includes("towing")) return "Emergency Roadside Field Rescue";
  if (d.includes("kibarua") || d.includes("offload") || d.includes("stevedor")) return "Casual Stevedoring & Offloading (Kibarua)";
  if (d.includes("escort") || d.includes("security") || d.includes("convoy")) return "Escort & Convoy Security";
  if (d.includes("adblue") || d.includes("lubricant") || d.includes("oil")) return "AdBlue / DEF & Lubricants";
  if (d.includes("wht") || d.includes("withholding") || d.includes("tax")) return "Withholding Tax (WHT) Remittances";
  if (d.includes("rent")) return "Depot, Workshop & Yard Rent";
  if (d.includes("gps") || d.includes("airtime") || d.includes("telematics")) return "GPS Telematics & Airtime Subscriptions";
  if (d.includes("insur")) return "Transit Insurance & Regulatory Compliance";
  return "Contingency / Other";
}

function normalizeHeaderKey(h: string): string {
  return String(h || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function matchBudgetColumnIndex(headers: string[], aliases: string[]): number {
  const normHeaders = headers.map(normalizeHeaderKey);
  // 1. Exact normalized match
  for (const alias of aliases) {
    const idx = normHeaders.indexOf(alias);
    if (idx !== -1) return idx;
  }
  // 2. Partial contains match
  for (const alias of aliases) {
    const idx = normHeaders.findIndex((h) => h.includes(alias));
    if (idx !== -1) return idx;
  }
  return -1;
}

function normalizeExcelDate(raw: string, fallbackDate: string): string {
  const s = String(raw || "").trim();
  if (!s) return fallbackDate;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Excel serial date (e.g. 46362)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 25569 && serial < 70000) {
      const utcMs = (serial - 25569) * 86400 * 1000;
      return new Date(utcMs).toISOString().slice(0, 10);
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return fallbackDate;
}

/**
 * Parses any Excel / CSV 2D grid in the "Budget Request Details" format into normalized daily budget lines.
 * Automatically detects the true header row (even if row 1 is a group banner) and skips summary TOTAL rows.
 */
export function parseBudgetImportGrid(
  grid: string[][],
  defaultDate: string,
  defaultRequestedBy: string = ""
): {
  items: ImportedBudgetLine[];
  skippedCount: number;
  headerRowIndex: number;
} {
  if (!Array.isArray(grid) || grid.length === 0) {
    return { items: [], skippedCount: 0, headerRowIndex: 0 };
  }

  // Locate header row among first 10 rows
  let headerRowIndex = 0;
  const maxProbe = Math.min(10, grid.length);
  for (let r = 0; r < maxProbe; r++) {
    const normCells = grid[r].map(normalizeHeaderKey);
    const hasDesc = normCells.some(
      (c) =>
        c === "description" ||
        c === "item" ||
        c === "particulars" ||
        c === "expense description" ||
        c === "budget description" ||
        c === "details"
    );
    const hasMoneyOrCode = normCells.some(
      (c) =>
        c.includes("tsh") ||
        c.includes("tzs") ||
        c.includes("usd") ||
        c.includes("amount") ||
        c.includes("expenses for") ||
        c.includes("expense for") ||
        c.includes("expenses code") ||
        c.includes("expense code")
    );
    if (hasDesc && hasMoneyOrCode) {
      headerRowIndex = r;
      break;
    }
  }

  const headers = grid[headerRowIndex] || [];
  const colDesc = matchBudgetColumnIndex(headers, [
    "description",
    "budget description",
    "expense description",
    "particulars",
    "item",
    "details",
  ]);
  const colExpFor = matchBudgetColumnIndex(headers, [
    "expenses for",
    "expense for",
    "exp for",
    "expense purpose",
    "purpose",
  ]);
  const colCode = matchBudgetColumnIndex(headers, [
    "expenses code",
    "expense code",
    "exp code",
    "code",
  ]);
  const colReqBy = matchBudgetColumnIndex(headers, [
    "requested by",
    "requester",
    "request by",
    "department",
  ]);
  const colTruck = matchBudgetColumnIndex(headers, [
    "truck no",
    "truck number",
    "truck",
    "vehicle",
    "plate",
    "plate number",
  ]);
  const colCat = matchBudgetColumnIndex(headers, ["category", "expense category", "type"]);
  const colAmtTzs = matchBudgetColumnIndex(headers, [
    "amount tsh",
    "amount tzs",
    "budget tsh",
    "tsh",
    "tzs",
  ]);
  const colPaidTzs = matchBudgetColumnIndex(headers, [
    "amount paid tsh",
    "amt paid tsh",
    "paid tsh",
    "amount paid tzs",
    "paid tzs",
  ]);
  const colAmtUsd = matchBudgetColumnIndex(headers, [
    "amount usd",
    "budget usd",
    "usd",
  ]);
  const colPaidUsd = matchBudgetColumnIndex(headers, [
    "amount paid usd",
    "amt paid usd",
    "paid usd",
  ]);
  const colRecBy = matchBudgetColumnIndex(headers, [
    "received by",
    "payee",
    "recipient",
    "vendor",
    "supplier",
  ]);
  const colDate = matchBudgetColumnIndex(headers, ["date", "budget date"]);
  const colNotes = matchBudgetColumnIndex(headers, ["notes", "remarks", "comment", "comments"]);

  const items: ImportedBudgetLine[] = [];
  let skippedCount = 0;

  for (let r = headerRowIndex + 1; r < grid.length; r++) {
    const row = grid[r];
    if (!row || row.every((c) => !String(c || "").trim())) continue;

    const getCell = (idx: number) => (idx >= 0 ? String(row[idx] ?? "").trim() : "");
    const rawDesc = getCell(colDesc >= 0 ? colDesc : 0);

    // Skip summary/total rows automatically (allows safe round-trip import of exported Excel files!)
    const descUpper = rawDesc.toUpperCase();
    const rowJoinedUpper = row.slice(0, 4).join(" ").toUpperCase();
    if (
      !rawDesc ||
      /^(DAILY\s+)?TOTALS?:?$/.test(descUpper) ||
      /^GRAND\s+TOTAL:?$/.test(descUpper) ||
      descUpper.startsWith("DAILY TOTALS") ||
      rowJoinedUpper.includes("DAILY TOTALS") ||
      rowJoinedUpper.includes("GRAND TOTAL")
    ) {
      skippedCount++;
      continue;
    }

    const rawCode = normalizeExpensesCode(getCell(colCode));
    const rawCat = getCell(colCat);
    const category = rawCat || inferBudgetCategory(rawCode, rawDesc);
    const expenses_code = rawCode || suggestExpenseCode(category);

    const amount_tzs = parseBudgetMoneyValue(getCell(colAmtTzs));
    const paid_tzs = parseBudgetMoneyValue(getCell(colPaidTzs));
    const amount_usd = parseBudgetMoneyValue(getCell(colAmtUsd));
    const paid_usd = parseBudgetMoneyValue(getCell(colPaidUsd));

    const settlement = computeDailyBudgetSettlement({
      amount_tzs,
      paid_tzs,
      amount_usd,
      paid_usd,
    });

    items.push({
      budget_date: normalizeExcelDate(getCell(colDate), defaultDate),
      description: rawDesc,
      expenses_for: getCell(colExpFor),
      expenses_code,
      requested_by: getCell(colReqBy) || defaultRequestedBy || "Fleet Operations",
      truck_no: getCell(colTruck) || "--",
      category,
      amount_tzs: settlement.amountTzs,
      paid_tzs: settlement.paidTzs,
      balance_tzs: settlement.balanceTzs,
      amount_usd: settlement.amountUsd,
      paid_usd: settlement.paidUsd,
      balance_usd: settlement.balanceUsd,
      received_by: getCell(colRecBy) || "--",
      notes: getCell(colNotes),
    });
  }

  return { items, skippedCount, headerRowIndex };
}

/**
 * Generates a real Microsoft Excel (.xlsx) workbook in the exact "Budget Request Details" format,
 * containing all current ledger lines (manual + Excel imported) plus a bottom DAILY TOTALS row.
 */
export function buildBudgetLedgerXlsx(
  entries: Array<DailyBudgetEntryLike & { notes?: string | null }>,
  options: {
    date: string;
    organisationName?: string;
    includeTotalsRow?: boolean;
  }
): Uint8Array {
  const rows: Array<Array<string | number>> = [];

  // Row 1: Group header matching the on-screen Budget Request Details layout
  rows.push([
    "BUDGET REQUEST DETAILS",
    "",
    "",
    "",
    "",
    "",
    "TANZANIAN SHILLINGS (TSH)",
    "",
    "",
    "US DOLLARS (USD $)",
    "",
    "",
    "SETTLEMENT & VERIFICATION",
    "",
    `DATE: ${options.date}`,
    options.organisationName || "MachineCare Fleet",
  ]);

  // Row 2: Exact column headers
  rows.push([...BUDGET_EXCEL_HEADERS]);

  let sumAmtTzs = 0;
  let sumPaidTzs = 0;
  let sumBalTzs = 0;
  let sumAmtUsd = 0;
  let sumPaidUsd = 0;
  let sumBalUsd = 0;

  for (const e of entries) {
    const s = computeDailyBudgetSettlement(e);
    sumAmtTzs += s.amountTzs;
    sumPaidTzs += s.paidTzs;
    sumBalTzs += s.balanceTzs;
    sumAmtUsd = Number((sumAmtUsd + s.amountUsd).toFixed(2));
    sumPaidUsd = Number((sumPaidUsd + s.paidUsd).toFixed(2));
    sumBalUsd = Number((sumBalUsd + s.balanceUsd).toFixed(2));

    rows.push([
      e.description || "",
      e.expenses_for && e.expenses_for !== "--" ? e.expenses_for : "",
      e.expenses_code || suggestExpenseCode(e.category),
      e.requested_by || "",
      e.truck_no && e.truck_no !== "--" ? e.truck_no : "",
      e.category || "Contingency / Other",
      s.amountTzs,
      s.paidTzs,
      s.balanceTzs,
      s.amountUsd,
      s.paidUsd,
      s.balanceUsd,
      s.paidStatus.toUpperCase(),
      e.received_by && e.received_by !== "--" ? e.received_by : "",
      e.budget_date || options.date,
      e.notes || "",
    ]);
  }

  if (options.includeTotalsRow !== false && entries.length > 0) {
    rows.push([
      `DAILY TOTALS (${entries.length} lines)`,
      "",
      "",
      "",
      "",
      "",
      sumAmtTzs,
      sumPaidTzs,
      sumBalTzs,
      sumAmtUsd,
      sumPaidUsd,
      sumBalUsd,
      "",
      "",
      options.date,
      "",
    ]);
  }

  return createRichXlsxWorkbook({
    sheetName: "Budget Request Details",
    rows,
    columnWidths: [34, 22, 15, 18, 14, 24, 16, 16, 16, 14, 14, 14, 12, 20, 12, 24],
  });
}

/**
 * Generates a ready-to-fill blank Excel (.xlsx) import template matching Budget Request Details.
 */
export function buildBudgetImportTemplateXlsx(date: string): Uint8Array {
  const sampleEntries: Array<DailyBudgetEntryLike & { notes?: string }> = [
    {
      id: "tpl-1",
      budget_date: date,
      description: "Diesel Fuel 350L - ASAS FUEL",
      expenses_for: "Truck T 482 DXK — Dar to Lubumbashi",
      expenses_code: "EXP-FUEL",
      requested_by: "Fleet Operations",
      truck_no: "T 482 DXK",
      category: "Fuel & Lubricants",
      amount_tzs: 1050000,
      paid_tzs: 1050000,
      amount_usd: 0,
      paid_usd: 0,
      received_by: "ASAS FUEL",
      notes: "Sample row — replace or add your lines below",
    },
    {
      id: "tpl-2",
      budget_date: date,
      description: "Tunduma Border Transit Clearance",
      expenses_for: "Border Clearance — Truck T 915 DBM",
      expenses_code: "EXP-BORDER",
      requested_by: "Dispatch Officer",
      truck_no: "T 915 DBM",
      category: "Border Clearance & Transit",
      amount_tzs: 0,
      paid_tzs: 0,
      amount_usd: 450,
      paid_usd: 0,
      received_by: "Border Clearing Agent",
      notes: "Unpaid balance auto-calculates on import",
    },
  ];

  return buildBudgetLedgerXlsx(sampleEntries, {
    date,
    organisationName: "Budget Import Template",
    includeTotalsRow: false,
  });
}

