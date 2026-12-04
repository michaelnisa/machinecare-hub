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
