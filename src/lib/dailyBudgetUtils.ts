export interface ExpenseCodePreset {
  code: string;
  label: string;
  categoryMatch: string;
}

export const EXPENSE_CODE_PRESETS: ExpenseCodePreset[] = [
  { code: "EXP-FUEL", label: "Fuel & Diesel", categoryMatch: "Fuel & Lubricants" },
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
  { code: "EXP-LUBE", label: "AdBlue / DEF & Oil", categoryMatch: "AdBlue / DEF & Lubricants" },
  { code: "EXP-TAX", label: "Withholding Tax / Levies", categoryMatch: "Withholding Tax (WHT) Remittances" },
  { code: "EXP-RENT", label: "Depot & Yard Rent", categoryMatch: "Depot, Workshop & Yard Rent" },
  { code: "EXP-GPS", label: "GPS & Airtime", categoryMatch: "GPS Telematics & Airtime Subscriptions" },
  { code: "EXP-INS", label: "Insurance & Compliance", categoryMatch: "Transit Insurance & Regulatory Compliance" },
  { code: "EXP-ADM", label: "Office & Admin Overhead", categoryMatch: "Overhead & Admin" },
  { code: "EXP-OTHER", label: "Contingency / Other", categoryMatch: "Contingency / Other" },
];

export function suggestExpenseCode(category?: string | null): string {
  const cat = String(category || "").trim().toLowerCase();
  if (!cat) return "EXP-OTHER";
  const exact = EXPENSE_CODE_PRESETS.find((p) => p.categoryMatch.toLowerCase() === cat);
  if (exact) return exact.code;
  if (cat.includes("fuel") || cat.includes("diesel")) return "EXP-FUEL";
  if (cat.includes("posho") || cat.includes("driver")) return "EXP-POSHO";
  if (cat.includes("toll") || cat.includes("weigh")) return "EXP-TOLL";
  if (cat.includes("border") || cat.includes("transit")) return "EXP-BORDER";
  if (cat.includes("permit") || cat.includes("comesa")) return "EXP-PERMIT";
  if (cat.includes("customs") || cat.includes("bond")) return "EXP-CUSTOMS";
  if (cat.includes("port") || cat.includes("parking") || cat.includes("demurrage")) return "EXP-PORT";
  if (cat.includes("tyre") || cat.includes("tire")) return "EXP-TYRE";
  if (cat.includes("repair") || cat.includes("workshop")) return "EXP-REP";
  if (cat.includes("rescue")) return "EXP-RESCUE";
  if (cat.includes("rent")) return "EXP-RENT";
  if (cat.includes("insur")) return "EXP-INS";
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

export type DailyBudgetReportPeriod = "monthly" | "yearly";

export interface DailyBudgetEntryLike {
  id: string;
  budget_date: string;
  description: string;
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
  byTimeBucket: BudgetTotalsBucket[]; // Days for monthly, Months (Jan-Dec) for yearly
  byExpenseCode: BudgetTotalsBucket[];
  entries: DailyBudgetEntryLike[];
}

const REPORT_MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function getDailyBudgetReportRange(
  period: DailyBudgetReportPeriod,
  reference: { monthValue?: string; yearValue?: string }
): { startDate: string; endDate: string; periodLabel: string; fileSlug: string } {
  const now = new Date();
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
 * Aggregates Daily Budget rows into Monthly (broken down by Day & Expense Code)
 * or Yearly (broken down by Month & Expense Code) summaries in both Tsh and USD.
 */
export function buildDailyBudgetPeriodSummary(
  allEntries: DailyBudgetEntryLike[],
  options: {
    period: DailyBudgetReportPeriod;
    monthValue?: string;
    yearValue?: string;
  }
): DailyBudgetPeriodSummary {
  const range = getDailyBudgetReportRange(options.period, options);
  const filtered = (allEntries || [])
    .filter((e) => {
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
  const codeMap = new Map<string, BudgetTotalsBucket>();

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
    const tKey = options.period === "monthly" ? dateStr : dateStr.slice(0, 7);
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

    const code = String(row.expenses_code || "").trim().toUpperCase() || suggestExpenseCode(row.category);
    if (!codeMap.has(code)) {
      const preset = EXPENSE_CODE_PRESETS.find((p) => p.code === code);
      codeMap.set(code, {
        key: code,
        label: preset ? `${code} — ${preset.label}` : code,
        count: 0,
        amountTzs: 0,
        paidTzs: 0,
        balanceTzs: 0,
        amountUsd: 0,
        paidUsd: 0,
        balanceUsd: 0,
      });
    }
    const cb = codeMap.get(code)!;
    cb.count += 1;
    cb.amountTzs += s.amountTzs;
    cb.paidTzs += s.paidTzs;
    cb.balanceTzs += s.balanceTzs;
    cb.amountUsd = Number((cb.amountUsd + s.amountUsd).toFixed(2));
    cb.paidUsd = Number((cb.paidUsd + s.paidUsd).toFixed(2));
    cb.balanceUsd = Number((cb.balanceUsd + s.balanceUsd).toFixed(2));
  }

  const byTimeBucket = Array.from(timeMap.values()).sort((a, b) => a.key.localeCompare(b.key));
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
    byExpenseCode,
    entries: filtered,
  };
}
