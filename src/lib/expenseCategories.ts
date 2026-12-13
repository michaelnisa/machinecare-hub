/**
 * Canonical Chart of Accounts / Expense Categories for Finance Expenses & Budgets.
 * Includes all 24 Direct & Operating Activity categories plus legacy fleet categories
 * so existing live database records continue to render and report identically.
 */

import type { ReceiptType } from "@/services/accountantService";

export type ExpenseCategoryGroup =
  | "direct_cost_of_sales"
  | "operating_activities"
  | "fleet_corridor";

export interface ExpenseCategoryDefinition {
  /** Machine key stored in accountant_receipts.category / filters */
  key: string;
  /** Human-readable label shown in Record Expenses, Budgets, and reports */
  label: string;
  /** Default budget expenses code (e.g. EXP-SAL, EXP-SDL) */
  code: string;
  /** Chart-of-accounts grouping */
  group: ExpenseCategoryGroup;
  /** Receipt type mapping for accountant_receipts */
  receiptType: ReceiptType;
  /** KPI summary bucket on Finance Expenses */
  kpiBucket: "fuel" | "maintenance" | "trip" | "other";
  /** Optional aliases matched when importing Excel or rendering legacy rows */
  aliases?: string[];
}

export const EXPENSE_CATEGORY_GROUP_LABELS: Record<ExpenseCategoryGroup, string> = {
  direct_cost_of_sales: "Direct & Cost of Sales",
  operating_activities: "Operating Activities",
  fleet_corridor: "Fleet & Corridor Operations",
};

/**
 * All 24 primary business & operating activity categories from the company's Chart of Accounts.
 */
export const STANDARD_EXPENSE_CATEGORIES: ExpenseCategoryDefinition[] = [
  // Direct / Cost of Sales (3)
  {
    key: "aggregate_purchases_cement",
    label: "Aggregate purchases & cement",
    code: "EXP-AGG",
    group: "direct_cost_of_sales",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["aggregate purchases & cement", "aggregate", "cement"],
  },
  {
    key: "fuel",
    label: "Fuel",
    code: "EXP-FUEL",
    group: "direct_cost_of_sales",
    receiptType: "other_service",
    kpiBucket: "fuel",
    aliases: ["fuel", "fuel & lubricants", "diesel", "petrol"],
  },
  {
    key: "transit_transport_charges",
    label: "Transit & Transport charges",
    code: "EXP-TRANSIT",
    group: "direct_cost_of_sales",
    receiptType: "other_service",
    kpiBucket: "trip",
    aliases: ["transit & transport charges", "transit charges", "transport charges"],
  },

  // Operating Activities (21)
  {
    key: "salaries_and_wages",
    label: "Salaries and Wages",
    code: "EXP-SAL",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["salaries and wages", "salaries", "wages", "payroll"],
  },
  {
    key: "sdl",
    label: "SDL",
    code: "EXP-SDL",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["sdl", "skills development levy"],
  },
  {
    key: "wcf",
    label: "WCF",
    code: "EXP-WCF",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["wcf", "workers compensation fund"],
  },
  {
    key: "nssf",
    label: "NSSF",
    code: "EXP-NSSF",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["nssf", "social security"],
  },
  {
    key: "nhif",
    label: "NHIF",
    code: "EXP-NHIF",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["nhif", "health insurance"],
  },
  {
    key: "mineral_levy",
    label: "Mineral levy",
    code: "EXP-MINERAL",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["mineral levy"],
  },
  {
    key: "spare_part",
    label: "Spare parts",
    code: "EXP-PARTS",
    group: "operating_activities",
    receiptType: "spare_part",
    kpiBucket: "maintenance",
    aliases: ["spare parts", "spare_part", "spare parts & hardware"],
  },
  {
    key: "labour_charge_maintenance",
    label: "Labour charge-maintenance",
    code: "EXP-MAINT",
    group: "operating_activities",
    receiptType: "maintenance_service",
    kpiBucket: "maintenance",
    aliases: ["labour charge-maintenance", "labour charge maintenance", "maintenance labour"],
  },
  {
    key: "insurance_other_compliances",
    label: "Insurance & other compliances",
    code: "EXP-INS",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: [
      "insurance & other compliances",
      "transit_insurance",
      "transit insurance & regulatory compliance",
    ],
  },
  {
    key: "oil_and_lubricants",
    label: "Oil and lubricants",
    code: "EXP-LUBE",
    group: "operating_activities",
    receiptType: "spare_part",
    kpiBucket: "maintenance",
    aliases: ["oil and lubricants", "lubricants", "engine oil", "adblue / def & lubricants"],
  },
  {
    key: "telephone_and_internet",
    label: "Telephone and internet",
    code: "EXP-TEL",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["telephone and internet", "telephone", "internet", "airtime"],
  },
  {
    key: "printing_and_stationary",
    label: "Printing and Stationary",
    code: "EXP-STAT",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["printing and stationary", "printing and stationery", "stationery", "stationary"],
  },
  {
    key: "electricity_bills",
    label: "Electricity bills",
    code: "EXP-ELEC",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["electricity bills", "electricity", "tanesco", "luku"],
  },
  {
    key: "local_transport",
    label: "Local transport",
    code: "EXP-LOCAL",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "trip",
    aliases: ["local transport"],
  },
  {
    key: "vehicle_tracking_system",
    label: "Vehicle tracking system",
    code: "EXP-GPS",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: [
      "vehicle tracking system",
      "telematics_subscription",
      "gps telematics & airtime subscriptions",
    ],
  },
  {
    key: "office_yard_rent",
    label: "Office & Yard Rent",
    code: "EXP-RENT",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["office & yard rent", "depot_yard_rent", "depot, workshop & yard rent"],
  },
  {
    key: "stamp_duty",
    label: "Stamp duty",
    code: "EXP-STAMP",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["stamp duty"],
  },
  {
    key: "parking_charges",
    label: "Parking Charges",
    code: "EXP-PARK",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "trip",
    aliases: ["parking charges", "parking", "port demurrage & yard parking"],
  },
  {
    key: "general_office_expenses",
    label: "General Office Expenses",
    code: "EXP-OFFICE",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["general office expenses", "office expenses", "overhead & admin"],
  },
  {
    key: "water_bill",
    label: "Water Bill",
    code: "EXP-WATER",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["water bill", "dawasa"],
  },
  {
    key: "auditing_fee",
    label: "Auditing fee",
    code: "EXP-AUDIT",
    group: "operating_activities",
    receiptType: "other_service",
    kpiBucket: "other",
    aliases: ["auditing fee", "auditing fee 2024", "audit fee"],
  },
];

/**
 * Legacy & corridor-specific fleet expense categories preserved for 100% backwards compatibility
 * with existing live records and cross-border corridor templates.
 */
export const FLEET_LEGACY_EXPENSE_CATEGORIES: ExpenseCategoryDefinition[] = [
  {
    key: "maintenance_service",
    label: "Maintenance & Servicing",
    code: "EXP-REP",
    group: "fleet_corridor",
    receiptType: "maintenance_service",
    kpiBucket: "maintenance",
    aliases: ["workshop & repairs", "maintenance_service"],
  },
  {
    key: "tyres",
    label: "Tyres & Wheel Service",
    code: "EXP-TYRE",
    group: "fleet_corridor",
    receiptType: "spare_part",
    kpiBucket: "maintenance",
    aliases: ["tyres", "tyres & tubes", "tyres & wheel service"],
  },
  {
    key: "trip_expense",
    label: "Trip / Driver Allowance (Posho)",
    code: "EXP-POSHO",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
    aliases: ["trip_expense", "driver & turnboy posho"],
  },
  {
    key: "tolls_weighbridges",
    label: "Tolls & Weighbridges",
    code: "EXP-TOLL",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "border_clearance_transit",
    label: "Border Clearance & Transit",
    code: "EXP-BORDER",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "comesa_road_permits",
    label: "COMESA & Regional Road Permits",
    code: "EXP-PERMIT",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "customs_bonds_clearing",
    label: "Customs Bonds & Clearing Fees",
    code: "EXP-CUSTOMS",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "roadside_field_rescue",
    label: "Emergency Roadside Field Rescue",
    code: "EXP-RESCUE",
    group: "fleet_corridor",
    receiptType: "maintenance_service",
    kpiBucket: "maintenance",
  },
  {
    key: "casual_stevedoring",
    label: "Casual Stevedoring & Offloading (Kibarua)",
    code: "EXP-LABOUR",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "escort_convoy_security",
    label: "Escort & Convoy Security",
    code: "EXP-ESCORT",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "trip",
  },
  {
    key: "statutory_levies_wht",
    label: "Withholding Tax (WHT) & Statutory Levies",
    code: "EXP-TAX",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "other",
  },
  {
    key: "other_service",
    label: "Contingency / Other",
    code: "EXP-OTHER",
    group: "fleet_corridor",
    receiptType: "other_service",
    kpiBucket: "other",
  },
];

export const ALL_EXPENSE_CATEGORIES: ExpenseCategoryDefinition[] = [
  ...STANDARD_EXPENSE_CATEGORIES,
  ...FLEET_LEGACY_EXPENSE_CATEGORIES,
];

const CATEGORY_BY_KEY = new Map<string, ExpenseCategoryDefinition>(
  ALL_EXPENSE_CATEGORIES.map((c) => [c.key.toLowerCase(), c])
);

const CATEGORY_BY_LABEL = new Map<string, ExpenseCategoryDefinition>();
for (const c of ALL_EXPENSE_CATEGORIES) {
  CATEGORY_BY_LABEL.set(c.label.toLowerCase(), c);
  for (const alias of c.aliases || []) {
    if (!CATEGORY_BY_LABEL.has(alias.toLowerCase())) {
      CATEGORY_BY_LABEL.set(alias.toLowerCase(), c);
    }
  }
}

export function findExpenseCategory(raw?: string | null): ExpenseCategoryDefinition | undefined {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return undefined;
  return CATEGORY_BY_KEY.get(s) || CATEGORY_BY_LABEL.get(s);
}

/**
 * All 24 canonical Expenses Code names from the Chart of Accounts.
 */
export const STANDARD_EXPENSE_CODES: readonly string[] = STANDARD_EXPENSE_CATEGORIES.map(
  (c) => c.label
);

/**
 * Normalizes a chosen or imported Expenses Code:
 * - If it matches one of the 24 standard Expenses Codes (case-insensitive or alias like "Auditing fee 2024"),
 *   returns its exact clean label (e.g. "Salaries and Wages", "SDL", "Office & Yard Rent", "Fuel").
 * - If it is a legacy short code like "EXP-FUEL" or "exp-border", preserves uppercase ("EXP-FUEL").
 * - Otherwise preserves the trimmed text as entered.
 */
export function normalizeExpensesCode(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";

  const lower = trimmed.toLowerCase();
  // Exact match against any of the 24 standard Expenses Codes or their aliases
  for (const item of STANDARD_EXPENSE_CATEGORIES) {
    if (item.label.toLowerCase() === lower || item.key.toLowerCase() === lower) {
      return item.label;
    }
    if (item.aliases?.some((a) => a.toLowerCase() === lower)) {
      return item.label;
    }
  }

  // Legacy EXP-* style codes remain uppercase
  if (/^exp-[a-z0-9_-]+$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  return trimmed;
}

export function formatExpenseCategoryLabel(raw?: string | null): string {
  if (!raw) return "General";
  const found = findExpenseCategory(raw);
  if (found) return found.label;
  return String(raw)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function getReceiptTypeForExpenseCategory(raw?: string | null): ReceiptType {
  const found = findExpenseCategory(raw);
  if (found) return found.receiptType;
  const s = String(raw || "").toLowerCase();
  if (s.includes("spare") || s.includes("tyre") || s.includes("part") || s.includes("oil")) {
    return "spare_part";
  }
  if (s.includes("maint") || s.includes("repair") || s.includes("labour")) {
    return "maintenance_service";
  }
  return "other_service";
}

export function getKpiBucketForExpenseCategory(
  raw?: string | null
): "fuel" | "maintenance" | "trip" | "other" {
  const found = findExpenseCategory(raw);
  if (found) return found.kpiBucket;
  const s = String(raw || "").toLowerCase();
  if (s === "fuel" || s.includes("diesel") || s.includes("petrol")) return "fuel";
  if (
    s.includes("maint") ||
    s.includes("spare") ||
    s.includes("tyre") ||
    s.includes("repair") ||
    s.includes("lubricant") ||
    s.includes("oil")
  ) {
    return "maintenance";
  }
  if (
    s.includes("trip") ||
    s.includes("posho") ||
    s.includes("transit") ||
    s.includes("transport") ||
    s.includes("parking") ||
    s.includes("toll") ||
    s.includes("border")
  ) {
    return "trip";
  }
  return "other";
}

/**
 * Encodes optional Trailer assignment & full detailed expense purpose safely into the
 * existing `accountant_receipts.notes` text field without changing any database schema or live data.
 */
const TRAILER_TAG_REGEX = /^\[Trailer:\s*([^\]]+)\]\s*/i;

export function composeExpenseNotes(input: {
  trailerLabel?: string | null;
  details?: string | null;
  extraNotes?: string | null;
}): string | undefined {
  const parts: string[] = [];
  const trailer = String(input.trailerLabel || "").trim();
  const details = String(input.details || "").trim();
  const extra = String(input.extraNotes || "").trim();

  if (trailer) {
    parts.push(`[Trailer: ${trailer}]`);
  }
  if (details) {
    parts.push(details);
  }
  if (extra && extra !== details) {
    parts.push(`Ref/Notes: ${extra}`);
  }
  const combined = parts.join("\n").trim();
  return combined || undefined;
}

export function parseExpenseNotes(rawNotes?: string | null): {
  trailerLabel: string | null;
  details: string;
} {
  const raw = String(rawNotes || "").trim();
  if (!raw) return { trailerLabel: null, details: "" };

  const match = raw.match(TRAILER_TAG_REGEX);
  if (!match) {
    return { trailerLabel: null, details: raw };
  }

  const trailerLabel = match[1].trim() || null;
  const details = raw.slice(match[0].length).trim();
  return { trailerLabel, details };
}
