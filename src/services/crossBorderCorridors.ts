import {
  pushOrgSharedStoreKey,
  getActiveCloudSyncOrgId,
} from "@/services/orgCloudSyncService";

export interface CorridorExpenseItem {
  id: string;
  title: string;
  category: "toll" | "receipt" | "parking" | "fine" | "fuel" | "repair" | "other";
  defaultAmountUsd: number;
  defaultAmountTzs: number;
  localCurrency?: string; // e.g. "TZS", "USD", "ZMW", "BWP", "ZAR", "KES", "MWK"
  defaultAmountLocal?: number; // Amount in country's native currency
  isRequired: boolean;
  notes?: string;
  countryStage?:
    | "Driver Posho"
    | "Tanzania"
    | "Zambia"
    | "Botswana"
    | "South Africa"
    | "Eswatini"
    | "DRC"
    | "Rwanda"
    | "Uganda"
    | "Kenya"
    | "Malawi"
    | "Driver Allowance"
    | string;
}

export interface CorridorDriverPosho {
  tzs: number;
  /** Optional alternate TZS Posho tiers the dispatcher can pick from (e.g. [450000, 300000]) */
  tzsOptions?: number[];
  usd?: number;
  label: string;
}

export interface CrossBorderCorridor {
  id: string;
  name: string;
  country: string;
  countryCode: string;
  flag: string;
  borderPost: string;
  routeWaypoints?: string[];
  defaultOrigin: string;
  defaultDestination: string;
  estimatedRoundtripHours: number;
  description: string;
  driverPosho?: CorridorDriverPosho;
  defaultFreightAmount?: number;
  defaultFreightCurrency?: "USD" | "TZS";
  isCustom?: boolean;
  expenses: CorridorExpenseItem[];
}

export interface RegionalCurrencyInfo {
  code: string;
  name: string;
  symbol: string;
  country: string;
  defaultRateToUsd: number; // Units per 1 USD
}

export const REGIONAL_CURRENCIES: Record<string, RegionalCurrencyInfo> = {
  USD: { code: "USD", name: "US Dollar", symbol: "$", country: "United States / Regional Transit", defaultRateToUsd: 1 },
  TZS: { code: "TZS", name: "Tanzanian Shilling", symbol: "TSh", country: "Tanzania", defaultRateToUsd: 2600 },
  ZMW: { code: "ZMW", name: "Zambian Kwacha", symbol: "K", country: "Zambia", defaultRateToUsd: 27.5 },
  BWP: { code: "BWP", name: "Botswana Pula", symbol: "P", country: "Botswana", defaultRateToUsd: 13.8 },
  ZAR: { code: "ZAR", name: "South African Rand", symbol: "R", country: "South Africa", defaultRateToUsd: 18.5 },
  SZL: { code: "SZL", name: "Eswatini Lilangeni", symbol: "E", country: "Eswatini (Swaziland)", defaultRateToUsd: 18.5 },
  KES: { code: "KES", name: "Kenyan Shilling", symbol: "KSh", country: "Kenya", defaultRateToUsd: 130 },
  UGX: { code: "UGX", name: "Ugandan Shilling", symbol: "USh", country: "Uganda", defaultRateToUsd: 3750 },
  RWF: { code: "RWF", name: "Rwandan Franc", symbol: "FRw", country: "Rwanda", defaultRateToUsd: 1350 },
  MWK: { code: "MWK", name: "Malawian Kwacha", symbol: "MK", country: "Malawi", defaultRateToUsd: 1750 },
  CDF: { code: "CDF", name: "Congolese Franc", symbol: "FC", country: "DRC", defaultRateToUsd: 2850 },
};

export const DEFAULT_USD_TO_TZS_RATE = 2600;
export const DEFAULT_USD_TO_ZMW_RATE = 27.5;
export const DEFAULT_USD_TO_BWP_RATE = 13.8;
export const DEFAULT_USD_TO_ZAR_RATE = 18.5;

const EXCHANGE_RATES_KEY = "mc_corridor_exchange_rates";

function getScopedExchangeRatesKey(): string {
  const orgId = getActiveCloudSyncOrgId();
  return orgId ? `${EXCHANGE_RATES_KEY}_${orgId}` : EXCHANGE_RATES_KEY;
}

export function getDefaultExchangeRates(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [code, info] of Object.entries(REGIONAL_CURRENCIES)) {
    if (code !== "USD") {
      out[code] = info.defaultRateToUsd;
    }
  }
  return out;
}

/**
 * Returns org-scoped, persisted regional currency exchange rates (units per 1 USD).
 */
export function getSavedExchangeRates(): Record<string, number> {
  const defaults = getDefaultExchangeRates();
  if (typeof localStorage === "undefined") return defaults;
  try {
    const scopedKey = getScopedExchangeRatesKey();
    const raw =
      localStorage.getItem(scopedKey) ??
      (scopedKey !== EXCHANGE_RATES_KEY ? localStorage.getItem(EXCHANGE_RATES_KEY) : null);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaults;
    const merged: Record<string, number> = { ...defaults };
    for (const [k, v] of Object.entries(parsed)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        merged[k.toUpperCase()] = num;
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function saveExchangeRates(nextRates: Record<string, number>): Record<string, number> {
  const defaults = getDefaultExchangeRates();
  const clean: Record<string, number> = { ...defaults };
  for (const [k, v] of Object.entries(nextRates || {})) {
    const code = k.toUpperCase();
    if (code === "USD") continue;
    const num = Number(v);
    if (Number.isFinite(num) && num > 0) {
      clean[code] = num;
    }
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(getScopedExchangeRatesKey(), JSON.stringify(clean));
    }
    pushOrgSharedStoreKey(null, "corridor_exchange_rates", clean);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("mc_exchange_rates_updated", { detail: clean }));
    }
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function getActiveUsdToTzsRate(): number {
  const rates = getSavedExchangeRates();
  return rates.TZS && rates.TZS > 0 ? rates.TZS : DEFAULT_USD_TO_TZS_RATE;
}

export function convertUsdToTzs(usd: number, rate = DEFAULT_USD_TO_TZS_RATE): number {
  return Math.round(usd * rate);
}

export function convertTzsToUsd(tzs: number, rate = DEFAULT_USD_TO_TZS_RATE): number {
  const safeRate = rate > 0 ? rate : DEFAULT_USD_TO_TZS_RATE;
  return Number((tzs / safeRate).toFixed(2));
}

export function convertToTzs(
  amount: number,
  currencyCode?: string | null,
  usdToTzsRate?: number
): number {
  const num = Number(amount) || 0;
  if (num === 0) return 0;
  const code = String(currencyCode || "TZS").trim().toUpperCase();
  if (code === "TZS" || code === "TSH") return Math.round(num);
  const savedRates = getSavedExchangeRates();
  const activeTzsRate =
    typeof usdToTzsRate === "number" && usdToTzsRate > 0
      ? usdToTzsRate
      : savedRates.TZS || DEFAULT_USD_TO_TZS_RATE;
  if (code === "USD") return Math.round(num * activeTzsRate);
  const regionalRate = savedRates[code] || REGIONAL_CURRENCIES[code]?.defaultRateToUsd;
  if (regionalRate && regionalRate > 0) {
    return Math.round((num / regionalRate) * activeTzsRate);
  }
  return Math.round(num);
}

/**
 * Computes exact native, USD, and TZS amounts for a corridor expense item without
 * round-trip precision drift (e.g. TZS 800,000 always stays exact 800,000 TZS, never 799,994 TZS).
 */
export function resolveCorridorExpenseAmounts(
  item: Pick<
    CorridorExpenseItem,
    "localCurrency" | "defaultAmountLocal" | "defaultAmountTzs" | "defaultAmountUsd"
  >,
  customRates?: Record<string, number>
): {
  localCurrency: string;
  localAmount: number;
  amountUsd: number;
  amountTzs: number;
} {
  const rates = customRates || getSavedExchangeRates();
  const tzsRate = rates.TZS && rates.TZS > 0 ? rates.TZS : DEFAULT_USD_TO_TZS_RATE;
  const localCurrency = String(item.localCurrency || "USD").trim().toUpperCase();

  if (localCurrency === "TZS" || localCurrency === "TSH") {
    const exactTzs = Math.round(
      Number(item.defaultAmountLocal ?? item.defaultAmountTzs) ||
        Math.round((Number(item.defaultAmountUsd) || 0) * tzsRate)
    );
    return {
      localCurrency: "TZS",
      localAmount: exactTzs,
      amountTzs: exactTzs,
      amountUsd: convertTzsToUsd(exactTzs, tzsRate),
    };
  }

  if (localCurrency === "USD") {
    const exactUsd = Number(item.defaultAmountLocal ?? item.defaultAmountUsd) || 0;
    return {
      localCurrency: "USD",
      localAmount: exactUsd,
      amountUsd: exactUsd,
      amountTzs: Math.round(exactUsd * tzsRate),
    };
  }

  const localAmount =
    item.defaultAmountLocal != null
      ? Number(item.defaultAmountLocal) || 0
      : Number(item.defaultAmountUsd) || 0;
  const regRate = rates[localCurrency] || REGIONAL_CURRENCIES[localCurrency]?.defaultRateToUsd;
  const amountUsd =
    item.defaultAmountLocal != null && regRate && regRate > 0
      ? Number((localAmount / regRate).toFixed(2))
      : Number(item.defaultAmountUsd) || 0;
  return {
    localCurrency,
    localAmount,
    amountUsd,
    amountTzs: Math.round(amountUsd * tzsRate),
  };
}

export function convertUsdToLocal(
  usd: number,
  currencyCode: string,
  customRates?: Record<string, number>
): number {
  const code = (currencyCode || "USD").toUpperCase();
  if (code === "USD") return usd;
  const rate = customRates?.[code] || REGIONAL_CURRENCIES[code]?.defaultRateToUsd || 1;
  const converted = usd * rate;
  return ["TZS", "UGX", "RWF", "CDF", "MWK"].includes(code)
    ? Math.round(converted)
    : Number(converted.toFixed(2));
}

export function formatCorridorAmount(
  amount: number,
  currencyCode: string = "USD"
): string {
  const code = (currencyCode || "USD").toUpperCase();
  const cfg = REGIONAL_CURRENCIES[code];
  const symbol = cfg?.symbol || code;
  const isZeroDecimals = ["TZS", "UGX", "RWF", "CDF", "MWK"].includes(code);

  return `${symbol} ${amount.toLocaleString(undefined, {
    minimumFractionDigits: isZeroDecimals ? 0 : 2,
    maximumFractionDigits: isZeroDecimals ? 0 : 2,
  })}`;
}

export function formatDualCurrency(
  amountUsd: number,
  rate = DEFAULT_USD_TO_TZS_RATE,
  primaryCurrency: "USD" | "TZS" = "USD"
): string {
  const amountTzs = convertUsdToTzs(amountUsd, rate);
  if (primaryCurrency === "USD") {
    return `$${amountUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (≈ ${amountTzs.toLocaleString()} TZS)`;
  }
  return `${amountTzs.toLocaleString()} TZS (≈ $${amountUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`;
}

export function formatTripCurrency(
  amount: number,
  currency: string = "TZS",
  rate = DEFAULT_USD_TO_TZS_RATE
) {
  const curr = (currency || "TZS").toUpperCase();
  if (curr === "USD") {
    const tzs = Math.round(amount * rate);
    return {
      primary: `$${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      secondary: `≈ ${tzs.toLocaleString()} TZS`,
      full: `$${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (≈ ${tzs.toLocaleString()} TZS)`,
    };
  } else {
    const usd = Number((amount / rate).toFixed(2));
    return {
      primary: `${Math.round(amount).toLocaleString()} TZS`,
      secondary: `≈ $${usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      full: `${Math.round(amount).toLocaleString()} TZS (≈ $${usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
    };
  }
}

export function hoursToDaysAndHours(totalHours: number | null | undefined): {
  days: number;
  hours: number;
  totalHours: number;
  formatted: string;
} {
  if (!totalHours || totalHours <= 0) {
    return { days: 0, hours: 0, totalHours: 0, formatted: "0 hrs" };
  }
  const h = Math.round(totalHours);
  const days = Math.floor(h / 24);
  const remainingHours = h % 24;

  let formatted = "";
  if (days > 0 && remainingHours > 0) {
    formatted = `${days}d ${remainingHours}h`;
  } else if (days > 0) {
    formatted = `${days} Day${days > 1 ? "s" : ""}`;
  } else {
    formatted = `${remainingHours} Hour${remainingHours !== 1 ? "s" : ""}`;
  }

  return { days, hours: remainingHours, totalHours: h, formatted };
}

export function formatTurnaroundDuration(totalHours: number | null | undefined): string {
  if (!totalHours || totalHours <= 0) return "—";
  const { days, hours, totalHours: h } = hoursToDaysAndHours(totalHours);
  if (days > 0 && hours > 0) {
    return `${days} Day${days > 1 ? "s" : ""} ${hours} Hr${hours !== 1 ? "s" : ""} (${h}h)`;
  }
  if (days > 0) {
    return `${days} Day${days > 1 ? "s" : ""} (${h}h)`;
  }
  return `${hours} Hour${hours !== 1 ? "s" : ""}`;
}

export function formatTurnaroundDays(totalHours: number | null | undefined): string {
  if (!totalHours || totalHours <= 0) return "—";
  const days = Math.max(1, Math.round(Number(totalHours) / 24));
  return `${days} Day${days === 1 ? "" : "s"}`;
}

export function daysAndHoursToHours(days: number | string, hours: number | string): number {
  const d = Math.max(0, Number(days) || 0);
  const h = Math.max(0, Number(hours) || 0);
  return d * 24 + h;
}

export const CROSS_BORDER_CORRIDORS: CrossBorderCorridor[] = [
  // 1. DAR ES SALAAM → CONGO (LUBUMBASHI)
  {
    id: "dar_congo_lubumbashi",
    name: "Dar es Salaam → Congo (Lubumbashi)",
    country: "DR Congo (DRC)",
    countryCode: "CD",
    flag: "🇨🇩",
    borderPost: "Tunduma → Kasumbalesa → Wiski → Kanyaka → Lubumbashi",
    routeWaypoints: ["Dar es Salaam", "Tunduma", "Kasumbalesa", "Wiski", "Kanyaka", "Lubumbashi"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Lubumbashi, Congo",
    estimatedRoundtripHours: 240, // 10 Days
    description: "Transit route via Tunduma → Kasumbalesa → Wiski → Kanyaka → Lubumbashi.",
    driverPosho: {
      tzs: 1000000,
      usd: 0,
      label: "TZS 1,000,000",
    },
    expenses: [
      {
        id: "congo_driver_posho",
        title: "Driver Posho (Dar es Salaam → Congo)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(1000000),
        defaultAmountTzs: 1000000,
        localCurrency: "TZS",
        defaultAmountLocal: 1000000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Dar es Salaam to Congo (TZS 1,000,000).",
      },
      {
        id: "congo_tunduma_border",
        title: "Tunduma / Nakonde Border Clearance & Weighbridge",
        category: "toll",
        defaultAmountUsd: 120,
        defaultAmountTzs: convertUsdToTzs(120),
        localCurrency: "USD",
        defaultAmountLocal: 120,
        countryStage: "Tanzania",
        isRequired: false,
        notes: "TRA exit clearance, Tunduma OSBP processing, and statutory weighbridge.",
      },
      {
        id: "congo_zambia_transit",
        title: "Zambia Road Tolls & Transit Levy",
        category: "toll",
        defaultAmountUsd: 150,
        defaultAmountTzs: convertUsdToTzs(150),
        localCurrency: "ZMW",
        defaultAmountLocal: 4125,
        countryStage: "Zambia",
        isRequired: false,
        notes: "Zambia transit corridor road tolls and carbon/bridge fees en route to Kasumbalesa.",
      },
      {
        id: "congo_kasumbalesa_wiski_kanyaka",
        title: "Kasumbalesa → Wiski → Kanyaka DRC Border & Transit Fees",
        category: "receipt",
        defaultAmountUsd: 260,
        defaultAmountTzs: convertUsdToTzs(260),
        localCurrency: "USD",
        defaultAmountLocal: 260,
        countryStage: "DRC",
        isRequired: false,
        notes: "Kasumbalesa entry clearance, Wiski & Kanyaka checkpoints, and Lubumbashi road fees.",
      },
    ],
  },

  // 2. ZAMBIA → UGANDA (KAMPALA)
  {
    id: "zambia_uganda_kampala",
    name: "Zambia → Uganda (Kampala)",
    country: "Uganda",
    countryCode: "UG",
    flag: "🇺🇬",
    borderPost: "Nakonde → Mtukula → Kampala",
    routeWaypoints: ["Zambia", "Nakonde", "Mtukula", "Kampala"],
    defaultOrigin: "Zambia",
    defaultDestination: "Kampala, Uganda",
    estimatedRoundtripHours: 216, // 9 Days
    description: "Transit route via Nakonde → Mtukula → Kampala.",
    driverPosho: {
      tzs: 1000000,
      usd: 0,
      label: "TZS 1,000,000",
    },
    expenses: [
      {
        id: "zm_ug_driver_posho",
        title: "Driver Posho (Zambia → Uganda)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(1000000),
        defaultAmountTzs: 1000000,
        localCurrency: "TZS",
        defaultAmountLocal: 1000000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Zambia to Uganda (TZS 1,000,000).",
      },
      {
        id: "zm_ug_nakonde_border",
        title: "Nakonde / Tunduma Border Transit Clearance",
        category: "toll",
        defaultAmountUsd: 110,
        defaultAmountTzs: convertUsdToTzs(110),
        localCurrency: "USD",
        defaultAmountLocal: 110,
        countryStage: "Zambia",
        isRequired: false,
        notes: "Nakonde exit and Tanzania transit entry clearance.",
      },
      {
        id: "zm_ug_mtukula_border",
        title: "Mtukula OSBP Border Clearance & Uganda Transit Fees",
        category: "receipt",
        defaultAmountUsd: 180,
        defaultAmountTzs: convertUsdToTzs(180),
        localCurrency: "USD",
        defaultAmountLocal: 180,
        countryStage: "Uganda",
        isRequired: false,
        notes: "Mtukula border customs, URA transit processing, and road fees to Kampala.",
      },
    ],
  },

  // 3. DAR ES SALAAM → SWAZILAND / ESWATINI (OSHOEK)
  {
    id: "dar_swaziland_oshoek",
    name: "Dar es Salaam → Eswatini / Swaziland (Oshoek)",
    country: "Eswatini (Swaziland)",
    countryCode: "SZ",
    flag: "🇸🇿",
    borderPost: "Tunduma → Kazungula → Martins Drift → Oshoek",
    routeWaypoints: ["Dar es Salaam", "Tunduma", "Kazungula", "Martins Drift", "Oshoek"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Oshoek / Swaziland (Eswatini)",
    estimatedRoundtripHours: 336, // 14 Days
    description: "Transit route via Tunduma → Kazungula → Martins Drift → Oshoek.",
    driverPosho: {
      tzs: 300000,
      usd: 500,
      label: "TZS 300,000 + $500 USD",
    },
    expenses: [
      {
        id: "sz_driver_posho_tzs",
        title: "Driver Posho — Local Leg (TZS 300,000)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(300000),
        defaultAmountTzs: 300000,
        localCurrency: "TZS",
        defaultAmountLocal: 300000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Local Tanzania leg Driver Posho (TZS 300,000).",
      },
      {
        id: "sz_driver_posho_usd",
        title: "Driver Posho — Cross-Border Allowance ($500 USD)",
        category: "other",
        defaultAmountUsd: 500,
        defaultAmountTzs: convertUsdToTzs(500),
        localCurrency: "USD",
        defaultAmountLocal: 500,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Cross-border USD Driver Posho allowance ($500 USD).",
      },
      {
        id: "sz_kazungula_bridge",
        title: "Tunduma & Kazungula Bridge Transit Tolls",
        category: "toll",
        defaultAmountUsd: 165,
        defaultAmountTzs: convertUsdToTzs(165),
        localCurrency: "BWP",
        defaultAmountLocal: 2277,
        countryStage: "Botswana",
        isRequired: false,
        notes: "Tunduma clearance, Zambia transit, and Kazungula Bridge toll into Botswana.",
      },
      {
        id: "sz_martinsdrift_oshoek",
        title: "Martins Drift & Oshoek Border Clearance",
        category: "receipt",
        defaultAmountUsd: 220,
        defaultAmountTzs: convertUsdToTzs(220),
        localCurrency: "ZAR",
        defaultAmountLocal: 4070,
        countryStage: "Eswatini",
        isRequired: false,
        notes: "Martins Drift (Botswana–SA) and Oshoek (SA–Eswatini) border permits and road tolls.",
      },
    ],
  },

  // 4. DAR ES SALAAM → SOUTH AFRICA
  {
    id: "dar_south_africa",
    name: "Dar es Salaam → South Africa",
    country: "South Africa",
    countryCode: "ZA",
    flag: "🇿🇦",
    borderPost: "Tunduma → Kazungula → Martins Drift → South Africa",
    routeWaypoints: ["Dar es Salaam", "Tunduma", "Kazungula", "Martins Drift", "South Africa"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "South Africa",
    estimatedRoundtripHours: 336, // 14 Days
    description: "Transit route via Tunduma → Kazungula → Martins Drift → South Africa.",
    driverPosho: {
      tzs: 300000,
      usd: 500,
      label: "TZS 300,000 + $500 USD",
    },
    expenses: [
      {
        id: "sa_driver_posho_tzs",
        title: "Driver Posho — Tanzania Leg (TZS 300,000)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(300000),
        defaultAmountTzs: 300000,
        localCurrency: "TZS",
        defaultAmountLocal: 300000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho TZS portion for Dar es Salaam to South Africa (TZS 300,000).",
      },
      {
        id: "sa_driver_posho_usd",
        title: "Driver Posho — Cross-Border South Africa ($500 USD)",
        category: "other",
        defaultAmountUsd: 500,
        defaultAmountTzs: convertUsdToTzs(500),
        localCurrency: "USD",
        defaultAmountLocal: 500,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho USD portion for Dar es Salaam to South Africa ($500 USD).",
      },
      {
        id: "sa_tunduma_zambia",
        title: "Tunduma Border & Zambia Corridor Road Tolls",
        category: "toll",
        defaultAmountUsd: 145,
        defaultAmountTzs: convertUsdToTzs(145),
        localCurrency: "ZMW",
        defaultAmountLocal: 3987.5,
        countryStage: "Zambia",
        isRequired: false,
        notes: "Tunduma clearance and Zambia RDA transit road tolls.",
      },
      {
        id: "sa_kazungula_botswana",
        title: "Kazungula Bridge & Botswana Transit Road Fee",
        category: "toll",
        defaultAmountUsd: 130,
        defaultAmountTzs: convertUsdToTzs(130),
        localCurrency: "BWP",
        defaultAmountLocal: 1794,
        countryStage: "Botswana",
        isRequired: false,
        notes: "Kazungula Bridge toll and Botswana road permit to Martins Drift.",
      },
      {
        id: "sa_martinsdrift_sars",
        title: "Martins Drift Border & South Africa SANRAL Tolls",
        category: "receipt",
        defaultAmountUsd: 190,
        defaultAmountTzs: convertUsdToTzs(190),
        localCurrency: "ZAR",
        defaultAmountLocal: 3515,
        countryStage: "South Africa",
        isRequired: false,
        notes: "Martins Drift / Groblersbrug SARS customs clearance and SA highway toll plazas.",
      },
    ],
  },

  // 5. DAR ES SALAAM → MOMBASA (KENYA)
  {
    id: "dar_mombasa_horohoro",
    name: "Dar es Salaam → Mombasa (Kenya)",
    country: "Kenya",
    countryCode: "KE",
    flag: "🇰🇪",
    borderPost: "Horohoro → Mombasa",
    routeWaypoints: ["Dar es Salaam", "Horohoro", "Mombasa"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Mombasa, Kenya",
    estimatedRoundtripHours: 96, // 4 Days
    description: "Coastal transit route via Horohoro → Mombasa.",
    driverPosho: {
      tzs: 700000,
      usd: 0,
      label: "TZS 700,000",
    },
    expenses: [
      {
        id: "mba_driver_posho",
        title: "Driver Posho (Dar es Salaam → Mombasa)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(700000),
        defaultAmountTzs: 700000,
        localCurrency: "TZS",
        defaultAmountLocal: 700000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Dar es Salaam to Mombasa (TZS 700,000).",
      },
      {
        id: "mba_horohoro_border",
        title: "Horohoro / Lunga Lunga OSBP Border & KRA Transit Fees",
        category: "receipt",
        defaultAmountUsd: 95,
        defaultAmountTzs: convertUsdToTzs(95),
        localCurrency: "KES",
        defaultAmountLocal: 12350,
        countryStage: "Kenya",
        isRequired: false,
        notes: "Horohoro border clearance, road transit permit, and Mariakani weighbridge.",
      },
    ],
  },

  // 6. DAR ES SALAAM → MALAWI (VIA KASUMULO)
  {
    id: "dar_malawi_kasumulo",
    name: "Dar es Salaam → Malawi (via Kasumulo)",
    country: "Malawi",
    countryCode: "MW",
    flag: "🇲🇼",
    borderPost: "Kasumulo → Malawi",
    routeWaypoints: ["Dar es Salaam", "Kasumulo", "Malawi"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Malawi",
    estimatedRoundtripHours: 144, // 6 Days
    description: "Transit route via Kasumulo → Malawi.",
    driverPosho: {
      tzs: 700000,
      usd: 0,
      label: "TZS 700,000",
    },
    expenses: [
      {
        id: "mw_driver_posho",
        title: "Driver Posho (Dar es Salaam → Malawi)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(700000),
        defaultAmountTzs: 700000,
        localCurrency: "TZS",
        defaultAmountLocal: 700000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Dar es Salaam to Malawi (TZS 700,000).",
      },
      {
        id: "mw_kasumulo_border",
        title: "Kasumulo / Songwe Border & Malawi Road Access Fee",
        category: "toll",
        defaultAmountUsd: 115,
        defaultAmountTzs: convertUsdToTzs(115),
        localCurrency: "MWK",
        defaultAmountLocal: 201250,
        countryStage: "Malawi",
        isRequired: false,
        notes: "Kasumulo border exit, MRA customs entry, and Malawi heavy vehicle road tolls.",
      },
    ],
  },

  // 7. DAR ES SALAAM → LILONGWE, MALAWI
  {
    id: "dar_malawi_lilongwe",
    name: "Dar es Salaam → Malawi (Lilongwe)",
    country: "Malawi",
    countryCode: "MW",
    flag: "🇲🇼",
    borderPost: "Kasumulo → Lilongwe",
    routeWaypoints: ["Dar es Salaam", "Kasumulo", "Lilongwe"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Lilongwe, Malawi",
    estimatedRoundtripHours: 168, // 7 Days
    description: "Transit route via Kasumulo → Lilongwe.",
    driverPosho: {
      tzs: 700000,
      usd: 0,
      label: "TZS 700,000",
    },
    expenses: [
      {
        id: "mw_llw_driver_posho",
        title: "Driver Posho (Dar es Salaam → Lilongwe, Malawi)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(700000),
        defaultAmountTzs: 700000,
        localCurrency: "TZS",
        defaultAmountLocal: 700000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Dar es Salaam to Lilongwe, Malawi (TZS 700,000).",
      },
      {
        id: "mw_llw_kasumulo",
        title: "Kasumulo Border & Lilongwe Transit Road Tolls",
        category: "toll",
        defaultAmountUsd: 120,
        defaultAmountTzs: convertUsdToTzs(120),
        localCurrency: "MWK",
        defaultAmountLocal: 210000,
        countryStage: "Malawi",
        isRequired: false,
        notes: "Kasumulo clearance, MRA transit bond, and road tolls to Lilongwe.",
      },
    ],
  },

  // 8. DAR ES SALAAM → BLANTYRE, MALAWI
  {
    id: "dar_malawi_blantyre",
    name: "Dar es Salaam → Blantyre (Malawi)",
    country: "Malawi",
    countryCode: "MW",
    flag: "🇲🇼",
    borderPost: "Kasumulo → Blantyre",
    routeWaypoints: ["Dar es Salaam", "Kasumulo", "Lilongwe", "Blantyre"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Blantyre, Malawi",
    estimatedRoundtripHours: 192, // 8 Days
    description: "Transit route via Kasumulo → Blantyre, Malawi.",
    driverPosho: {
      tzs: 800000,
      usd: 0,
      label: "TZS 800,000",
    },
    expenses: [
      {
        id: "mw_blz_driver_posho",
        title: "Driver Posho (Dar es Salaam → Blantyre)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(800000),
        defaultAmountTzs: 800000,
        localCurrency: "TZS",
        defaultAmountLocal: 800000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Dar es Salaam to Blantyre (TZS 800,000).",
      },
      {
        id: "mw_blz_kasumulo",
        title: "Kasumulo Border & Southern Malawi Transit Tolls",
        category: "toll",
        defaultAmountUsd: 135,
        defaultAmountTzs: convertUsdToTzs(135),
        localCurrency: "MWK",
        defaultAmountLocal: 236250,
        countryStage: "Malawi",
        isRequired: false,
        notes: "Kasumulo border entry, Malawi road tolls, and Blantyre weighbridge fees.",
      },
    ],
  },

  // 9. ZAMBIA → RWANDA
  {
    id: "zambia_rwanda_rusumo",
    name: "Zambia → Rwanda",
    country: "Rwanda",
    countryCode: "RW",
    flag: "🇷🇼",
    borderPost: "Nakonde → Rusumo",
    routeWaypoints: ["Zambia", "Nakonde", "Rusumo", "Rwanda"],
    defaultOrigin: "Zambia",
    defaultDestination: "Rwanda",
    estimatedRoundtripHours: 192, // 8 Days
    description: "Transit route via Nakonde → Rusumo.",
    driverPosho: {
      tzs: 1000000,
      usd: 0,
      label: "TZS 1,000,000",
    },
    expenses: [
      {
        id: "zm_rw_driver_posho",
        title: "Driver Posho (Zambia → Rwanda)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(1000000),
        defaultAmountTzs: 1000000,
        localCurrency: "TZS",
        defaultAmountLocal: 1000000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Zambia to Rwanda (TZS 1,000,000).",
      },
      {
        id: "zm_rw_nakonde",
        title: "Nakonde / Tunduma Border Transit Clearance",
        category: "toll",
        defaultAmountUsd: 110,
        defaultAmountTzs: convertUsdToTzs(110),
        localCurrency: "USD",
        defaultAmountLocal: 110,
        countryStage: "Zambia",
        isRequired: false,
        notes: "Nakonde exit and Tanzania transit entry documentation.",
      },
      {
        id: "zm_rw_rusumo",
        title: "Rusumo OSBP Border & Rwanda Road Toll",
        category: "receipt",
        defaultAmountUsd: 145,
        defaultAmountTzs: convertUsdToTzs(145),
        localCurrency: "RWF",
        defaultAmountLocal: 195750,
        countryStage: "Rwanda",
        isRequired: false,
        notes: "Rusumo One-Stop Border Post customs clearance and Rwanda heavy truck road toll.",
      },
    ],
  },

  // 10. ZAMBIA → DAR ES SALAAM
  {
    id: "zambia_dar_es_salaam",
    name: "Zambia → Dar es Salaam",
    country: "Tanzania",
    countryCode: "TZ",
    flag: "🇹🇿",
    borderPost: "Nakonde → Tunduma → Dar es Salaam",
    routeWaypoints: ["Zambia", "Nakonde", "Tunduma", "Dar es Salaam"],
    defaultOrigin: "Zambia",
    defaultDestination: "Dar es Salaam",
    estimatedRoundtripHours: 144, // 6 Days
    description: "Return / Northbound transit route via Nakonde → Tunduma → Dar es Salaam.",
    driverPosho: {
      tzs: 450000,
      usd: 0,
      label: "TZS 450,000",
    },
    expenses: [
      {
        id: "zm_dar_driver_posho",
        title: "Driver Posho (Zambia → Dar es Salaam)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(450000),
        defaultAmountTzs: 450000,
        localCurrency: "TZS",
        defaultAmountLocal: 450000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Zambia to Dar es Salaam (TZS 450,000).",
      },
      {
        id: "zm_dar_nakonde_tunduma",
        title: "Nakonde / Tunduma Border & Weighbridge Fees",
        category: "toll",
        defaultAmountUsd: 95,
        defaultAmountTzs: convertUsdToTzs(95),
        localCurrency: "USD",
        defaultAmountLocal: 95,
        countryStage: "Tanzania",
        isRequired: false,
        notes: "Nakonde exit, Tunduma TRA entry, and TANROADS weighbridge checkpoints.",
      },
    ],
  },

  // 11. KYELA → RWANDA
  {
    id: "kyela_rwanda",
    name: "Kyela → Rwanda",
    country: "Rwanda",
    countryCode: "RW",
    flag: "🇷🇼",
    borderPost: "Kyela → Mbeya → Rusumo → Rwanda",
    routeWaypoints: ["Kyela", "Mbeya", "Rusumo", "Kigali, Rwanda"],
    defaultOrigin: "Kyela",
    defaultDestination: "Rwanda",
    estimatedRoundtripHours: 168, // 7 Days
    description: "Transit route from Kyela to Rwanda via Rusumo OSBP.",
    driverPosho: {
      tzs: 800000,
      usd: 0,
      label: "TZS 800,000",
    },
    expenses: [
      {
        id: "kyela_rw_driver_posho",
        title: "Driver Posho (Kyela → Rwanda)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(800000),
        defaultAmountTzs: 800000,
        localCurrency: "TZS",
        defaultAmountLocal: 800000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Kyela to Rwanda (TZS 800,000).",
      },
      {
        id: "kyela_rw_rusumo",
        title: "Rusumo OSBP Border & Rwanda Road Toll",
        category: "receipt",
        defaultAmountUsd: 145,
        defaultAmountTzs: convertUsdToTzs(145),
        localCurrency: "RWF",
        defaultAmountLocal: 195750,
        countryStage: "Rwanda",
        isRequired: false,
        notes: "Rusumo One-Stop Border Post customs clearance and Rwanda heavy truck road toll.",
      },
    ],
  },

  // 12. IFAKARA → RWANDA
  {
    id: "ifakara_rwanda",
    name: "Ifakara → Rwanda",
    country: "Rwanda",
    countryCode: "RW",
    flag: "🇷🇼",
    borderPost: "Ifakara → Morogoro → Rusumo → Rwanda",
    routeWaypoints: ["Ifakara", "Morogoro", "Rusumo", "Kigali, Rwanda"],
    defaultOrigin: "Ifakara",
    defaultDestination: "Rwanda",
    estimatedRoundtripHours: 168, // 7 Days
    description: "Transit route from Ifakara to Rwanda via Rusumo OSBP.",
    driverPosho: {
      tzs: 800000,
      usd: 0,
      label: "TZS 800,000",
    },
    expenses: [
      {
        id: "ifakara_rw_driver_posho",
        title: "Driver Posho (Ifakara → Rwanda)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(800000),
        defaultAmountTzs: 800000,
        localCurrency: "TZS",
        defaultAmountLocal: 800000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Standard Driver Posho allowance for Ifakara to Rwanda (TZS 800,000).",
      },
      {
        id: "ifakara_rw_rusumo",
        title: "Rusumo OSBP Border & Rwanda Road Toll",
        category: "receipt",
        defaultAmountUsd: 145,
        defaultAmountTzs: convertUsdToTzs(145),
        localCurrency: "RWF",
        defaultAmountLocal: 195750,
        countryStage: "Rwanda",
        isRequired: false,
        notes: "Rusumo One-Stop Border Post customs clearance and Rwanda heavy truck road toll.",
      },
    ],
  },

  // 13. DAR ES SALAAM → ESWATINI → UGANDA
  {
    id: "dar_eswatini_uganda",
    name: "Dar es Salaam → Eswatini → Uganda",
    country: "Eswatini & Uganda",
    countryCode: "SZ-UG",
    flag: "🇸🇿",
    borderPost: "Tunduma → Kazungula → Martins Drift → Oshoek → Mtukula → Uganda",
    routeWaypoints: ["Dar es Salaam", "Tunduma", "Kazungula", "Oshoek (Eswatini)", "Mtukula", "Kampala, Uganda"],
    defaultOrigin: "Dar es Salaam",
    defaultDestination: "Eswatini → Uganda",
    estimatedRoundtripHours: 432, // 18 Days
    description: "Multi-leg regional corridor from Dar es Salaam to Eswatini and onward to Uganda.",
    driverPosho: {
      tzs: 450000,
      tzsOptions: [450000, 300000],
      usd: 500,
      label: "TZS 450,000 / 300,000 + $500 USD",
    },
    expenses: [
      {
        id: "dar_sz_ug_driver_posho_tzs",
        title: "Driver Posho — Local Leg (TZS 450,000)",
        category: "other",
        defaultAmountUsd: convertTzsToUsd(450000),
        defaultAmountTzs: 450000,
        localCurrency: "TZS",
        defaultAmountLocal: 450000,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Selectable Local Leg Driver Posho for Dar es Salaam → Eswatini → Uganda (TZS 450,000 or TZS 300,000).",
      },
      {
        id: "dar_sz_ug_driver_posho_usd",
        title: "Driver Posho — Cross-Border Allowance ($500 USD)",
        category: "other",
        defaultAmountUsd: 500,
        defaultAmountTzs: convertUsdToTzs(500),
        localCurrency: "USD",
        defaultAmountLocal: 500,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: "Cross-border USD Driver Posho allowance for Dar es Salaam → Eswatini → Uganda ($500 USD).",
      },
      {
        id: "dar_sz_ug_oshoek_border",
        title: "Tunduma, Kazungula & Oshoek Eswatini Border Tolls",
        category: "toll",
        defaultAmountUsd: 220,
        defaultAmountTzs: convertUsdToTzs(220),
        localCurrency: "ZAR",
        defaultAmountLocal: 4070,
        countryStage: "Eswatini",
        isRequired: false,
        notes: "Southern corridor border permits, Kazungula Bridge, and Oshoek clearance.",
      },
      {
        id: "dar_sz_ug_mtukula_border",
        title: "Mtukula OSBP Border & Uganda Transit Fees",
        category: "receipt",
        defaultAmountUsd: 180,
        defaultAmountTzs: convertUsdToTzs(180),
        localCurrency: "USD",
        defaultAmountLocal: 180,
        countryStage: "Uganda",
        isRequired: false,
        notes: "Mtukula border customs, URA transit processing, and Uganda road fees.",
      },
    ],
  },
];

const CUSTOM_CORRIDORS_KEY = "mc_custom_cross_border_corridors";

function getScopedCorridorsKey(): string {
  const orgId = getActiveCloudSyncOrgId();
  return orgId ? `${CUSTOM_CORRIDORS_KEY}_${orgId}` : CUSTOM_CORRIDORS_KEY;
}

/**
 * Retrieves user-created custom cross-border corridors from org-scoped localStorage.
 */
export function getCustomCorridors(): CrossBorderCorridor[] {
  try {
    const scopedKey = getScopedCorridorsKey();
    const raw =
      localStorage.getItem(scopedKey) ??
      (scopedKey !== CUSTOM_CORRIDORS_KEY ? localStorage.getItem(CUSTOM_CORRIDORS_KEY) : null);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Saves a custom cross-border corridor to persistent storage.
 */
export function saveCustomCorridor(corridor: CrossBorderCorridor): CrossBorderCorridor {
  const list = getCustomCorridors();
  const idx = list.findIndex((c) => c.id === corridor.id);
  if (idx >= 0) {
    list[idx] = corridor;
  } else {
    list.unshift(corridor);
  }
  try {
    localStorage.setItem(getScopedCorridorsKey(), JSON.stringify(list));
    pushOrgSharedStoreKey(null, "custom_corridors", list);
    window.dispatchEvent(new CustomEvent("mc_corridors_updated", { detail: corridor }));
  } catch {
    // ignore storage errors
  }
  return corridor;
}

/**
 * Deletes a custom cross-border corridor by id.
 */
export function deleteCustomCorridor(id: string): void {
  const list = getCustomCorridors().filter((c) => c.id !== id);
  try {
    localStorage.setItem(getScopedCorridorsKey(), JSON.stringify(list));
    pushOrgSharedStoreKey(null, "custom_corridors", list);
    window.dispatchEvent(new CustomEvent("mc_corridors_updated"));
  } catch {
    // ignore storage errors
  }
}

export function isBuiltInCorridor(id: string): boolean {
  return CROSS_BORDER_CORRIDORS.some((c) => c.id === id);
}

/**
 * Retrieves all corridors (user-created custom routes + standard presets with any saved edits applied cleanly).
 */
export function getAllCorridors(): CrossBorderCorridor[] {
  const custom = getCustomCorridors();
  if (custom.length === 0) return CROSS_BORDER_CORRIDORS;

  const builtInIds = new Set(CROSS_BORDER_CORRIDORS.map((c) => c.id));
  const overridesById = new Map<string, CrossBorderCorridor>();
  const brandNewCustom: CrossBorderCorridor[] = [];

  for (const item of custom) {
    if (!item?.id) continue;
    if (builtInIds.has(item.id)) {
      overridesById.set(item.id, item);
    } else {
      brandNewCustom.push({ ...item, isCustom: true });
    }
  }

  const mergedBuiltIns = CROSS_BORDER_CORRIDORS.map((preset) =>
    overridesById.has(preset.id) ? { ...overridesById.get(preset.id)!, isCustom: false } : preset
  );

  return [...brandNewCustom, ...mergedBuiltIns];
}

export function hasCustomCorridorOverride(id: string): boolean {
  return getCustomCorridors().some((c) => c.id === id);
}

export function isPoshoCorridorExpense(item: Pick<CorridorExpenseItem, "id" | "title" | "countryStage">): boolean {
  const stage = String(item.countryStage || "").trim().toLowerCase();
  const id = String(item.id || "").trim().toLowerCase();
  const title = String(item.title || "").trim().toLowerCase();
  return stage === "driver posho" || id.includes("posho") || title.includes("posho");
}

/**
 * Returns ONLY the route's automatic Driver Posho expense line(s) for a corridor,
 * always keeping TZS Posho exact in TZS and USD Posho exact in USD.
 * If a custom corridor defines `driverPosho` without explicit expense rows, synthesizes them cleanly.
 */
export function buildCorridorPoshoExpenses(
  corridor: CrossBorderCorridor,
  exchangeRate = DEFAULT_USD_TO_TZS_RATE,
  poshoTzsOverride?: number
): CorridorExpenseItem[] {
  const safeRate = exchangeRate > 0 ? exchangeRate : DEFAULT_USD_TO_TZS_RATE;
  const hasTzsOverride =
    typeof poshoTzsOverride === "number" && Number.isFinite(poshoTzsOverride) && poshoTzsOverride > 0;
  const explicitPosho = (corridor.expenses || []).filter((e) => isPoshoCorridorExpense(e));

  if (explicitPosho.length > 0) {
    return explicitPosho.map((e) => {
      const nativeCur = String(e.localCurrency || "TZS").toUpperCase();
      if (nativeCur === "USD") {
        const usd = Number(e.defaultAmountLocal ?? e.defaultAmountUsd) || 0;
        return {
          ...e,
          countryStage: "Driver Posho",
          localCurrency: "USD",
          defaultAmountLocal: usd,
          defaultAmountUsd: usd,
          defaultAmountTzs: convertUsdToTzs(usd, safeRate),
          isRequired: true,
        };
      }
      const tzs = hasTzsOverride
        ? Math.round(poshoTzsOverride!)
        : Math.round(Number(e.defaultAmountLocal ?? e.defaultAmountTzs) || 0);
      const updatedTitle = hasTzsOverride
        ? e.title.replace(/TZS\s*[\d,]+/i, `TZS ${tzs.toLocaleString()}`)
        : e.title;
      return {
        ...e,
        title: updatedTitle,
        countryStage: "Driver Posho",
        localCurrency: "TZS",
        defaultAmountLocal: tzs,
        defaultAmountTzs: tzs,
        defaultAmountUsd: convertTzsToUsd(tzs, safeRate),
        isRequired: true,
      };
    });
  }

  const synthesized: CorridorExpenseItem[] = [];
  if (corridor.driverPosho) {
    const tzsVal = hasTzsOverride ? Math.round(poshoTzsOverride!) : Math.round(corridor.driverPosho.tzs || 0);
    if (tzsVal > 0) {
      synthesized.push({
        id: `${corridor.id}_driver_posho_tzs`,
        title: `Driver Posho (${corridor.name})`,
        category: "other",
        defaultAmountTzs: tzsVal,
        defaultAmountUsd: convertTzsToUsd(tzsVal, safeRate),
        localCurrency: "TZS",
        defaultAmountLocal: tzsVal,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: `Automatic Route Driver Posho for ${corridor.name} (TZS ${tzsVal.toLocaleString()}).`,
      });
    }
    if ((corridor.driverPosho.usd || 0) > 0) {
      const usd = Number(corridor.driverPosho.usd);
      synthesized.push({
        id: `${corridor.id}_driver_posho_usd`,
        title: `Driver Posho USD (${corridor.name})`,
        category: "other",
        defaultAmountUsd: usd,
        defaultAmountTzs: convertUsdToTzs(usd, safeRate),
        localCurrency: "USD",
        defaultAmountLocal: usd,
        countryStage: "Driver Posho",
        isRequired: true,
        notes: `Automatic USD Route Driver Posho for ${corridor.name} ($${usd} USD).`,
      });
    }
  }
  return synthesized;
}

/**
 * Returns optional (non-Posho) border/checkpoint corridor expenses so dispatchers
 * can add them with one click only when incurred.
 */
export function getCorridorOptionalExpenses(corridor: CrossBorderCorridor): CorridorExpenseItem[] {
  return (corridor.expenses || []).filter((e) => !isPoshoCorridorExpense(e));
}
