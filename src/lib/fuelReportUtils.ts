import { convertToTzs, DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";
import {
  doesStationBelongToCompany,
  normalizeLegacyFuelStationName,
  parseFuelCompanyAndStation,
} from "@/services/customerService";

export type FuelReportPeriod = "weekly" | "monthly" | "yearly" | "custom" | "all";

export interface FuelLogLike {
  id: string;
  machine_id: string;
  recorded_at: string;
  fuel_litres?: number | null;
  fuel_cost?: number | null;
  currency?: string | null;
  odometer?: number | null;
  station?: string | null;
  notes?: string | null;
  machines?: { name?: string | null; plate_number?: string | null } | null;
}

export interface FuelMachineLike {
  id: string;
  name: string;
  plate_number?: string | null;
}

export interface FuelPeriodRange {
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  label: string;
  fileSlug: string;
}

export interface FuelStationSummary {
  company: string;
  station: string;
  refills: number;
  litres: number;
  costTzs: number;
  sharePct: number;
}

export interface FuelCompanySummary {
  company: string;
  stationCount: number;
  refills: number;
  litres: number;
  costTzs: number;
  sharePct: number;
}

export interface FuelVehicleSummary {
  machineId: string;
  label: string;
  plate: string;
  refills: number;
  litres: number;
  costTzs: number;
  avgCostPerLitre: number;
}

export interface EnrichedFuelTransaction {
  id: string;
  recorded_at: string;
  vehicleLabel: string;
  company: string;
  station: string;
  odometer: number | null;
  litres: number;
  nativeCost: number;
  currency: string;
  costTzs: number;
  notes: string;
}

export interface FuelReportResult {
  period: FuelReportPeriod;
  range: FuelPeriodRange;
  totalCostTzs: number;
  totalCostUsdEquiv: number;
  totalLitres: number;
  avgCostPerLitreTzs: number;
  refillCount: number;
  byCompany: FuelCompanySummary[];
  byStation: FuelStationSummary[];
  byVehicle: FuelVehicleSummary[];
  transactions: EnrichedFuelTransaction[];
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function formatReadableDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${SHORT_MONTHS[m - 1] || m} ${y}`;
}

/**
 * Computes inclusive [startDate, endDate] in YYYY-MM-DD for weekly (Mon–Sun),
 * monthly (YYYY-MM), yearly (YYYY), custom range, or all-time fuel reporting.
 */
export function computeFuelPeriodRange(
  period: FuelReportPeriod,
  reference: {
    weekDate?: string;
    monthValue?: string;
    yearValue?: string;
    customStartDate?: string;
    customEndDate?: string;
  }
): FuelPeriodRange {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;

  if (period === "all") {
    return {
      startDate: "2000-01-01",
      endDate: "2099-12-31",
      label: "All Time",
      fileSlug: "all_time",
    };
  }

  if (period === "custom") {
    const rawStart = (reference.customStartDate || `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-01`).slice(0, 10);
    const rawEnd = (reference.customEndDate || todayIso).slice(0, 10);
    const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
    const endDate = rawStart <= rawEnd ? rawEnd : rawStart;
    return {
      startDate,
      endDate,
      label: `Custom (${formatReadableDate(startDate)} – ${formatReadableDate(endDate)})`,
      fileSlug: `custom_${startDate}_to_${endDate}`,
    };
  }

  if (period === "weekly") {
    const raw = (reference.weekDate || todayIso).slice(0, 10);
    const [y, m, d] = raw.split("-").map(Number);
    const anchor = new Date(Date.UTC(y || now.getFullYear(), (m || now.getMonth() + 1) - 1, d || now.getDate()));
    // Monday = 0 ... Sunday = 6
    const dayOfWeek = (anchor.getUTCDay() + 6) % 7;
    const monday = new Date(anchor);
    monday.setUTCDate(anchor.getUTCDate() - dayOfWeek);
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    const startDate = toIsoDate(monday);
    const endDate = toIsoDate(sunday);
    return {
      startDate,
      endDate,
      label: `Weekly (${formatReadableDate(startDate)} – ${formatReadableDate(endDate)})`,
      fileSlug: `weekly_${startDate}_to_${endDate}`,
    };
  }

  if (period === "monthly") {
    const raw = (reference.monthValue || todayIso.slice(0, 7)).slice(0, 7);
    const [yStr, mStr] = raw.split("-");
    const year = Number(yStr) || now.getFullYear();
    const month = Math.min(12, Math.max(1, Number(mStr) || now.getMonth() + 1));
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = `${year}-${pad2(month)}-01`;
    const endDate = `${year}-${pad2(month)}-${pad2(lastDay)}`;
    return {
      startDate,
      endDate,
      label: `${MONTH_NAMES[month - 1]} ${year}`,
      fileSlug: `monthly_${year}-${pad2(month)}`,
    };
  }

  // Yearly
  const year = Number(reference.yearValue) || now.getFullYear();
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    label: `Annual ${year} (Jan – Dec ${year})`,
    fileSlug: `yearly_${year}`,
  };
}

/**
 * Filters fuel logs by date range, optional vehicle, and optional station,
 * and computes normalized TZS / USD totals, station breakdown, and vehicle breakdown.
 */
export function buildFuelCostReport(
  logs: FuelLogLike[],
  machines: FuelMachineLike[],
  options: {
    period: FuelReportPeriod;
    weekDate?: string;
    monthValue?: string;
    yearValue?: string;
    customStartDate?: string;
    customEndDate?: string;
    machineId?: string;
    company?: string;
    station?: string;
    usdToTzsRate?: number;
  }
): FuelReportResult {
  const rate = options.usdToTzsRate || DEFAULT_USD_TO_TZS_RATE;
  const range = computeFuelPeriodRange(options.period, {
    weekDate: options.weekDate,
    monthValue: options.monthValue,
    yearValue: options.yearValue,
    customStartDate: options.customStartDate,
    customEndDate: options.customEndDate,
  });

  const machineMap = new Map<string, FuelMachineLike>();
  machines.forEach((m) => machineMap.set(m.id, m));

  const companyFilter = (options.company || "all").trim();
  const stationFilter = (options.station || "all").trim();
  const machineFilter = options.machineId || "all";

  const filtered = (logs || []).filter((l) => {
    const dateKey = String(l.recorded_at || "").slice(0, 10);
    if (!dateKey || dateKey < range.startDate || dateKey > range.endDate) return false;
    if (machineFilter !== "all" && l.machine_id !== machineFilter) return false;

    const normalizedStation =
      normalizeLegacyFuelStationName(l.station) || "Unassigned Station";

    if (companyFilter && companyFilter.toLowerCase() !== "all") {
      if (!doesStationBelongToCompany(normalizedStation, companyFilter)) return false;
    }
    if (stationFilter && stationFilter.toLowerCase() !== "all") {
      if (!doesStationBelongToCompany(normalizedStation, stationFilter)) return false;
    }
    return true;
  });

  // Sort chronologically newest first
  filtered.sort((a, b) => String(b.recorded_at || "").localeCompare(String(a.recorded_at || "")));

  let totalCostTzs = 0;
  let totalLitres = 0;

  const companyAgg = new Map<
    string,
    { company: string; stations: Set<string>; refills: number; litres: number; costTzs: number }
  >();
  const stationAgg = new Map<
    string,
    { company: string; station: string; refills: number; litres: number; costTzs: number }
  >();
  const vehicleAgg = new Map<string, { label: string; plate: string; refills: number; litres: number; costTzs: number }>();
  const transactions: EnrichedFuelTransaction[] = [];

  for (const log of filtered) {
    const litres = Number(log.fuel_litres || 0);
    const nativeCost = Number(log.fuel_cost || 0);
    const currency = String(log.currency || "TZS").trim().toUpperCase();
    const costTzs = convertToTzs(nativeCost, currency, rate);
    const parsedStation = parseFuelCompanyAndStation(log.station);
    const station = parsedStation.fullStation || "Unassigned Station";
    const company = parsedStation.company || "Unassigned Station";

    const m = machineMap.get(log.machine_id);
    const plate = m?.plate_number || log.machines?.plate_number || m?.name || log.machines?.name || "Vehicle";
    const mName = m?.name || log.machines?.name || plate;
    const vehicleLabel = plate !== mName ? `${plate} (${mName})` : mName;

    totalCostTzs += costTzs;
    totalLitres += litres;

    const cKey = company.toLowerCase();
    if (!companyAgg.has(cKey)) {
      companyAgg.set(cKey, { company, stations: new Set(), refills: 0, litres: 0, costTzs: 0 });
    }
    const cEntry = companyAgg.get(cKey)!;
    cEntry.stations.add(station.toLowerCase());
    cEntry.refills += 1;
    cEntry.litres += litres;
    cEntry.costTzs += costTzs;

    const sKey = station.toLowerCase();
    if (!stationAgg.has(sKey)) {
      stationAgg.set(sKey, { company, station, refills: 0, litres: 0, costTzs: 0 });
    }
    const sEntry = stationAgg.get(sKey)!;
    sEntry.refills += 1;
    sEntry.litres += litres;
    sEntry.costTzs += costTzs;

    const vKey = log.machine_id || vehicleLabel;
    if (!vehicleAgg.has(vKey)) {
      vehicleAgg.set(vKey, { label: vehicleLabel, plate, refills: 0, litres: 0, costTzs: 0 });
    }
    const vEntry = vehicleAgg.get(vKey)!;
    vEntry.refills += 1;
    vEntry.litres += litres;
    vEntry.costTzs += costTzs;

    transactions.push({
      id: log.id,
      recorded_at: String(log.recorded_at || "").slice(0, 10),
      vehicleLabel,
      company,
      station,
      odometer: log.odometer != null ? Number(log.odometer) : null,
      litres,
      nativeCost,
      currency,
      costTzs,
      notes: String(log.notes || "").trim(),
    });
  }

  const byCompany: FuelCompanySummary[] = Array.from(companyAgg.values())
    .map((agg) => ({
      company: agg.company,
      stationCount: agg.stations.size,
      refills: agg.refills,
      litres: Number(agg.litres.toFixed(2)),
      costTzs: Math.round(agg.costTzs),
      sharePct: totalCostTzs > 0 ? Math.round((agg.costTzs / totalCostTzs) * 100) : 0,
    }))
    .sort((a, b) => b.costTzs - a.costTzs);

  const byStation: FuelStationSummary[] = Array.from(stationAgg.values())
    .map((agg) => ({
      company: agg.company,
      station: agg.station,
      refills: agg.refills,
      litres: Number(agg.litres.toFixed(2)),
      costTzs: Math.round(agg.costTzs),
      sharePct: totalCostTzs > 0 ? Math.round((agg.costTzs / totalCostTzs) * 100) : 0,
    }))
    .sort((a, b) => b.costTzs - a.costTzs);

  const byVehicle: FuelVehicleSummary[] = Array.from(vehicleAgg.entries())
    .map(([machineId, agg]) => ({
      machineId,
      label: agg.label,
      plate: agg.plate,
      refills: agg.refills,
      litres: Number(agg.litres.toFixed(2)),
      costTzs: Math.round(agg.costTzs),
      avgCostPerLitre: agg.litres > 0 ? Math.round(agg.costTzs / agg.litres) : 0,
    }))
    .sort((a, b) => b.costTzs - a.costTzs);

  return {
    period: options.period,
    range,
    totalCostTzs: Math.round(totalCostTzs),
    totalCostUsdEquiv: Number((totalCostTzs / rate).toFixed(2)),
    totalLitres: Number(totalLitres.toFixed(2)),
    avgCostPerLitreTzs: totalLitres > 0 ? Math.round(totalCostTzs / totalLitres) : 0,
    refillCount: transactions.length,
    byCompany,
    byStation,
    byVehicle,
    transactions,
  };
}
