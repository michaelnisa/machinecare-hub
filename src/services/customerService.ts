import {
  pushOrgSharedStoreKey,
  getActiveCloudSyncOrgId,
} from "@/services/orgCloudSyncService";

function resolveScopedStorageKey(baseKey: string): string {
  const orgId = getActiveCloudSyncOrgId();
  return orgId ? `${baseKey}_${orgId}` : baseKey;
}

function readScopedStorageItem(baseKey: string): string | null {
  if (typeof localStorage === "undefined") return null;
  const scoped = resolveScopedStorageKey(baseKey);
  const direct = localStorage.getItem(scoped);
  if (direct !== null) return direct;
  // Backward-compatible read of pre-scoping local data when active org has not synced yet
  if (scoped !== baseKey) {
    return localStorage.getItem(baseKey);
  }
  return null;
}

function writeScopedStorageItem(baseKey: string, value: string): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(resolveScopedStorageKey(baseKey), value);
}

/**
 * MachineCare Hub - Registered Customer Directory Service
 *
 * Manages official client accounts and preferred fuel stations with organization isolation.
 * Official registered clients:
 * - BONITE BOTTLERS
 * - ROUND THE WORLD SHIPPING AND LOGISTIC LLC FZ
 * - HONEST
 * - COCACOLA KWANZA
 * - INTER TZ
 * - PROTEAS
 * - ASAS FUEL
 * - OLYMPIC FUEL
 */

export const DEFAULT_FUEL_COMPANIES = [
  "ASAS",
  "OLYMPIC",
  "LAKE OIL",
  "TOTAL ENERGY",
] as const;

export const DEFAULT_FUEL_STATIONS = DEFAULT_FUEL_COMPANIES;

export type DefaultFuelCompany = (typeof DEFAULT_FUEL_COMPANIES)[number];
export type DefaultFuelStation = DefaultFuelCompany;

export const DEFAULT_FUEL_COMPANY_BRANCHES: Record<string, readonly string[]> = {
  ASAS: [
    "ASAS Kibaha",
    "ASAS Iringa",
    "ASAS Dar es Salaam",
    "ASAS Morogoro",
    "ASAS Mbeya",
    "ASAS Tunduma",
  ],
  OLYMPIC: [
    "OLYMPIC Kibaha",
    "OLYMPIC Iringa",
    "OLYMPIC Dar es Salaam",
    "OLYMPIC Morogoro",
    "OLYMPIC Mbeya",
    "OLYMPIC Tunduma",
  ],
  "LAKE OIL": [
    "LAKE OIL Kibaha",
    "LAKE OIL Dar es Salaam",
    "LAKE OIL Morogoro",
    "LAKE OIL Iringa",
    "LAKE OIL Mbeya",
  ],
  "TOTAL ENERGY": [
    "TOTAL ENERGY Kibaha",
    "TOTAL ENERGY Dar es Salaam",
    "TOTAL ENERGY Morogoro",
    "TOTAL ENERGY Iringa",
    "TOTAL ENERGY Mbeya",
  ],
};

const CUSTOM_FUEL_COMPANIES_KEY = "mc_custom_fuel_companies_v1";
const CUSTOM_FUEL_STATIONS_KEY = "mc_custom_fuel_stations_v1";

function normalizeFuelStationLabel(name: string): string {
  return String(name || "")
    .replace(/\s+/g, " ")
    .trim();
}

function isPlaceholderFuelName(name: string): boolean {
  const lowered = normalizeFuelStationLabel(name).toLowerCase();
  return (
    !lowered ||
    lowered === "-" ||
    lowered === "--" ||
    lowered === "—" ||
    lowered === "n/a" ||
    lowered === "none" ||
    lowered === "filling station" ||
    lowered === "select fuel station" ||
    lowered === "select fuel company"
  );
}

/**
 * Normalizes legacy Logistixware / fleet fuel station names so:
 *  - "ASAS FUEL" -> "ASAS", "ASAS FUEL Kibaha" / "ASAS FUEL - Kibaha" -> "ASAS Kibaha"
 *  - "OLYMPIC FUEL" / "OLYIMPIC FUEL" / "OLYIMPIC" -> "OLYMPIC",
 *    "OLYMPIC FUEL Iringa" / "OLYIMPIC Iringa" -> "OLYMPIC Iringa"
 */
export function normalizeLegacyFuelStationName(raw?: string | null): string {
  let cleaned = normalizeFuelStationLabel(raw || "");
  if (!cleaned) return "";

  if (/^asas\s+fuel$/i.test(cleaned)) {
    return "ASAS";
  }
  if (/^asas\s+fuel[\s\-–/:]+(.+)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/^asas\s+fuel[\s\-–/:]+/i, "ASAS ");
  } else if (/^asas\s*[-–/:]+\s*(.+)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/^asas\s*[-–/:]+\s*/i, "ASAS ");
  } else if (/^asas$/i.test(cleaned)) {
    return "ASAS";
  }

  if (/^olyi?mpic\s+fuel$/i.test(cleaned) || /^olyi?mpic$/i.test(cleaned)) {
    return "OLYMPIC";
  }
  if (/^olyi?mpic\s+fuel[\s\-–/:]+(.+)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/^olyi?mpic\s+fuel[\s\-–/:]+/i, "OLYMPIC ");
  } else if (/^olyi?mpic[\s\-–/:]+(.+)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/^olyi?mpic[\s\-–/:]+/i, "OLYMPIC ");
  }

  return normalizeFuelStationLabel(cleaned);
}

/**
 * Retrieves custom fuel companies added by the organization from localStorage.
 */
export function getCustomFuelCompanies(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = readScopedStorageItem(CUSTOM_FUEL_COMPANIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of parsed) {
      const clean = normalizeLegacyFuelStationName(typeof item === "string" ? item : "");
      const key = clean.toLowerCase();
      if (!clean || isPlaceholderFuelName(clean) || seen.has(key)) continue;
      seen.add(key);
      list.push(clean);
    }
    return list;
  } catch {
    return [];
  }
}

/**
 * Returns all selectable fuel companies (ASAS, OLYMPIC, LAKE OIL, TOTAL ENERGY + org custom companies).
 */
export function getSavedFuelCompanies(): string[] {
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const name of [...DEFAULT_FUEL_COMPANIES, ...getCustomFuelCompanies()]) {
    const clean = normalizeLegacyFuelStationName(name);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    combined.push(clean);
  }
  return combined;
}

/**
 * Adds and persists a custom fuel company for the organization (localStorage + org_shared_store).
 */
export function saveCustomFuelCompany(name: string): string {
  const clean = normalizeLegacyFuelStationName(name);
  if (isPlaceholderFuelName(clean)) {
    throw new Error("Please enter a valid Fuel Company name.");
  }

  const existing = getSavedFuelCompanies().find(
    (c) => c.toLowerCase() === clean.toLowerCase()
  );
  if (existing) return existing;

  const nextCustom = [...getCustomFuelCompanies(), clean];
  try {
    if (typeof localStorage !== "undefined") {
      writeScopedStorageItem(CUSTOM_FUEL_COMPANIES_KEY, JSON.stringify(nextCustom));
    }
    pushOrgSharedStoreKey(null, "custom_fuel_companies", nextCustom);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("mc_fuel_stations_updated", { detail: clean }));
    }
  } catch {
    // ignore storage errors
  }
  return clean;
}

/**
 * Formats a filling station branch under a selected Fuel Company without duplicating the company prefix.
 * Example: formatFuelStationForCompany("ASAS", "Kibaha") -> "ASAS Kibaha"
 *          formatFuelStationForCompany("ASAS", "ASAS Iringa") -> "ASAS Iringa"
 */
export function formatFuelStationForCompany(company: string, branchOrStation: string): string {
  const cleanCompany = normalizeLegacyFuelStationName(company);
  let cleanBranch = normalizeLegacyFuelStationName(branchOrStation);
  if (!cleanCompany) return cleanBranch;
  if (!cleanBranch) return cleanCompany;

  const compLower = cleanCompany.toLowerCase();
  const branchLower = cleanBranch.toLowerCase();
  if (branchLower === compLower) return cleanCompany;

  if (branchLower.startsWith(compLower)) {
    const rest = cleanBranch.slice(cleanCompany.length);
    if (/^[\s\-–/:]+/.test(rest)) {
      cleanBranch = rest.replace(/^[\s\-–/:]+/, "").trim();
    }
  }

  return cleanBranch ? `${cleanCompany} ${cleanBranch}` : cleanCompany;
}

/**
 * Extracts Fuel Company + Branch + canonical Full Station name from any stored filling station string.
 */
export function parseFuelCompanyAndStation(
  rawStation?: string | null,
  extraKnownCompanies?: readonly string[]
): { company: string; branch: string; fullStation: string } {
  const clean = normalizeLegacyFuelStationName(rawStation);
  if (!clean) {
    return { company: "", branch: "", fullStation: "" };
  }

  const companies = new Map<string, string>();
  for (const c of [...getSavedFuelCompanies(), ...(extraKnownCompanies || [])]) {
    const nc = normalizeLegacyFuelStationName(c);
    if (nc && !companies.has(nc.toLowerCase())) {
      companies.set(nc.toLowerCase(), nc);
    }
  }

  // Match longest company name first so "TOTAL ENERGY" matches before any shorter prefix
  const sortedCompanies = Array.from(companies.values()).sort((a, b) => b.length - a.length);
  const cleanLower = clean.toLowerCase();

  for (const comp of sortedCompanies) {
    const compLower = comp.toLowerCase();
    if (cleanLower === compLower) {
      return { company: comp, branch: "", fullStation: comp };
    }
    if (cleanLower.startsWith(compLower)) {
      const rest = clean.slice(comp.length);
      if (/^[\s\-–/:]+/.test(rest)) {
        const branch = rest.replace(/^[\s\-–/:]+/, "").trim();
        return {
          company: comp,
          branch,
          fullStation: branch ? `${comp} ${branch}` : comp,
        };
      }
    }
  }

  return { company: clean, branch: "", fullStation: clean };
}

/**
 * Checks whether a fuel log / requisition station belongs to a selected Fuel Company or exact station filter.
 * Picking company "ASAS" matches "ASAS", "ASAS FUEL", "ASAS Kibaha", "ASAS Iringa", etc.
 * Picking specific station "ASAS Kibaha" matches only "ASAS Kibaha".
 */
export function doesStationBelongToCompany(
  station?: string | null,
  companyOrStationFilter?: string | null,
  extraKnownCompanies?: readonly string[]
): boolean {
  const rawFilter = normalizeFuelStationLabel(companyOrStationFilter || "");
  if (!rawFilter || rawFilter.toLowerCase() === "all") return true;

  const stParsed = parseFuelCompanyAndStation(station, extraKnownCompanies);
  const fltParsed = parseFuelCompanyAndStation(rawFilter, extraKnownCompanies);
  if (!stParsed.fullStation) return false;

  if (stParsed.fullStation.toLowerCase() === fltParsed.fullStation.toLowerCase()) {
    return true;
  }

  // If filter specifies a Fuel Company (no specific branch), match ALL branches under that company!
  if (!fltParsed.branch) {
    return stParsed.company.toLowerCase() === fltParsed.company.toLowerCase();
  }

  return false;
}

/**
 * Retrieves custom fuel stations added by the organization from localStorage.
 */
export function getCustomFuelStations(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = readScopedStorageItem(CUSTOM_FUEL_STATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of parsed) {
      const clean = normalizeLegacyFuelStationName(typeof item === "string" ? item : "");
      const key = clean.toLowerCase();
      if (!clean || isPlaceholderFuelName(clean) || seen.has(key)) continue;
      seen.add(key);
      list.push(clean);
    }
    return list;
  } catch {
    return [];
  }
}

/**
 * Returns all selectable fuel stations/branches belonging to a specific Fuel Company
 * (default branches for that company + org-saved custom stations under that company).
 */
export function getSavedFuelStationsForCompany(company: string): string[] {
  const cleanCompany = normalizeLegacyFuelStationName(company);
  if (!cleanCompany) return [];
  const compKey = cleanCompany.toLowerCase();

  const seen = new Set<string>();
  const results: string[] = [];

  const pushUnique = (val: string) => {
    const normalized = formatFuelStationForCompany(cleanCompany, val);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) return;
    seen.add(key);
    results.push(normalized);
  };

  // Default branches for this company
  for (const [defComp, branches] of Object.entries(DEFAULT_FUEL_COMPANY_BRANCHES)) {
    if (defComp.toLowerCase() === compKey) {
      branches.forEach(pushUnique);
    }
  }

  // Custom org stations that belong to this company
  for (const st of getCustomFuelStations()) {
    const parsed = parseFuelCompanyAndStation(st, [cleanCompany]);
    if (parsed.company.toLowerCase() === compKey && parsed.branch) {
      pushUnique(parsed.fullStation);
    }
  }

  return results;
}

/**
 * Adds and persists a specific Filling Station branch under a selected Fuel Company
 * (e.g. company="ASAS", branch="Kibaha" -> saves & returns "ASAS Kibaha").
 */
export function saveCustomFuelStationForCompany(company: string, branchName: string): string {
  const cleanCompany = normalizeLegacyFuelStationName(company);
  if (isPlaceholderFuelName(cleanCompany)) {
    throw new Error("Please select a Fuel Company first.");
  }
  const cleanBranchInput = normalizeFuelStationLabel(branchName);
  if (isPlaceholderFuelName(cleanBranchInput)) {
    throw new Error(`Please enter a ${cleanCompany} Filling Station / branch name (e.g. Kibaha or Iringa).`);
  }

  // Ensure company itself is saved if it was custom
  if (!getSavedFuelCompanies().some((c) => c.toLowerCase() === cleanCompany.toLowerCase())) {
    saveCustomFuelCompany(cleanCompany);
  }

  const formatted = formatFuelStationForCompany(cleanCompany, cleanBranchInput);
  return saveCustomFuelStation(formatted);
}

/**
 * Returns all selectable fuel stations (defaults + org-saved custom stations),
 * deduplicated case-insensitively.
 */
export function getSavedFuelStations(): string[] {
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const name of [...DEFAULT_FUEL_STATIONS, ...getCustomFuelStations()]) {
    const clean = normalizeLegacyFuelStationName(name);
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    combined.push(clean);
  }
  return combined;
}

/**
 * Adds and persists a custom fuel station for the organization (localStorage + org_shared_store).
 * Returns the canonical station name, or throws if the input is blank/placeholder.
 */
export function saveCustomFuelStation(name: string): string {
  const clean = normalizeLegacyFuelStationName(name);
  if (isPlaceholderFuelName(clean)) {
    throw new Error("Please enter a valid Fuel Station name.");
  }

  // If already in defaults or custom list (case-insensitive), return canonical existing name
  const existing = getSavedFuelStations().find((s) => s.toLowerCase() === clean.toLowerCase());
  if (existing) {
    return existing;
  }

  const nextCustom = [...getCustomFuelStations(), clean];
  try {
    if (typeof localStorage !== "undefined") {
      writeScopedStorageItem(CUSTOM_FUEL_STATIONS_KEY, JSON.stringify(nextCustom));
    }
    pushOrgSharedStoreKey(null, "custom_fuel_stations", nextCustom);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("mc_fuel_stations_updated", { detail: clean }));
    }
  } catch {
    // ignore storage errors
  }

  return clean;
}

/**
 * Removes a user-added custom fuel station by name.
 */
export function deleteCustomFuelStation(name: string): void {
  const target = normalizeLegacyFuelStationName(name).toLowerCase();
  if (!target) return;
  const nextCustom = getCustomFuelStations().filter((s) => s.toLowerCase() !== target);
  try {
    if (typeof localStorage !== "undefined") {
      writeScopedStorageItem(CUSTOM_FUEL_STATIONS_KEY, JSON.stringify(nextCustom));
    }
    pushOrgSharedStoreKey(null, "custom_fuel_stations", nextCustom);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("mc_fuel_stations_updated"));
    }
  } catch {
    // ignore storage errors
  }
}

export const LOGISTIXWARE_COMPANY_INFO = {
  name: "LOGISTIXWARE TANZANIA LIMITED",
  address:
    "P.O BOX 72675 DAR ES SALAAM, TANZANIA, MBEZI BEACH, SHAMO TOWER GF, LEFT WING PLOT 246/247 BLOCK D",
  email: "info@logistixware.co.tz",
  phone: "+255769882024",
} as const;

/**
 * Resolves official company contact details (Address, Email, Phone) for invoices, waybills,
 * fuel orders, customer order requests, settlement vouchers, and HR printouts.
 * For Logistixware, guarantees the real Shamo Tower / Mbezi Beach address, info@logistixware.co.tz,
 * and +255769882024 even if cached organisation metadata still holds legacy placeholders.
 */
export function resolveCompanyContactDetails(
  org?: {
    id?: string | null;
    name?: string | null;
    address?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null
): { address: string; email: string; phone: string } {
  const rawAddr = String(org?.address || "").trim();
  const isPlaceholderAddr =
    !rawAddr ||
    rawAddr.toLowerCase().includes("kurasini industrial area") ||
    rawAddr.toLowerCase() === "dar es salaam, tanzania";
  const rawPhone = String(org?.phone || "").trim();
  const isPlaceholderPhone = !rawPhone || rawPhone === "+255 784 000 000";
  const rawEmail = String(org?.email || "").trim();

  if (!org || isLogistixwareAccount(org)) {
    return {
      address: isPlaceholderAddr ? LOGISTIXWARE_COMPANY_INFO.address : rawAddr,
      email: rawEmail || LOGISTIXWARE_COMPANY_INFO.email,
      phone: isPlaceholderPhone ? LOGISTIXWARE_COMPANY_INFO.phone : rawPhone,
    };
  }

  return {
    address: rawAddr || LOGISTIXWARE_COMPANY_INFO.address,
    email: rawEmail || LOGISTIXWARE_COMPANY_INFO.email,
    phone: rawPhone || LOGISTIXWARE_COMPANY_INFO.phone,
  };
}

export interface RegisteredCustomer {
  id: string;
  name: string;
  shortName: string;
  industryCategory: string;
  defaultCargo: string;
  defaultPaymentTerms: string;
  isFuelCarrier?: boolean;
  address?: string;
  contactDetails?: string;
  tin?: string;
  vrn?: string;
  phone?: string;
  email?: string;
  country?: string;
  city?: string;
  notes?: string;
  isCustom?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const LOGISTIXWARE_CUSTOMERS: RegisteredCustomer[] = [
  {
    id: "cust_bonite_bottlers",
    name: "BONITE BOTTLERS",
    shortName: "Bonite Bottlers",
    industryCategory: "Beverage & Bottling (Coca-Cola / Kilimanjaro)",
    defaultCargo: "Bottled Mineral Water & Beverage Consignment",
    defaultPaymentTerms: "Within 30 Days (Direct Bank Transfer / EFT)",
  },
  {
    id: "cust_rtw_shipping",
    name: "ROUND THE WORLD SHIPPING AND LOGISTIC LLC FZ",
    shortName: "Round The World Shipping",
    industryCategory: "International Shipping, Clearing & Forwarding",
    defaultCargo: "Transit Containerized Cargo / Freight Forwarding",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_honest",
    name: "HONEST",
    shortName: "Honest",
    industryCategory: "Commercial Distribution & Haulage",
    defaultCargo: "Commercial Goods & General Merchandise Haulage",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_coca_cola_kwanza",
    name: "COCACOLA KWANZA",
    shortName: "CocaCola Kwanza",
    industryCategory: "Fast-Moving Consumer Goods & Beverages",
    defaultCargo: "FMCG / Carbonated Soft Drinks & Crates Haulage",
    defaultPaymentTerms: "Within 15 Days (Direct Bank Transfer)",
  },
  {
    id: "cust_inter_tz",
    name: "INTER TZ",
    shortName: "Inter TZ",
    industryCategory: "Cross-Border Freight & Regional Transit",
    defaultCargo: "General Cross-Border Commercial Freight",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_proteas",
    name: "PROTEAS",
    shortName: "Proteas",
    industryCategory: "Commercial Cargo & Logistics",
    defaultCargo: "Commercial Cargo / Bulk Consignment",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_asas_fuel",
    name: "ASAS FUEL",
    shortName: "ASAS Fuel",
    industryCategory: "Bulk Petroleum & Fuel Haulage",
    defaultCargo: "Bulk Petroleum Diesel (AGO)",
    defaultPaymentTerms: "Upon Delivery & Offloading / Lipa Namba",
    isFuelCarrier: true,
  },
  {
    id: "cust_olympic_fuel",
    name: "OLYMPIC FUEL",
    shortName: "Olympic Fuel",
    industryCategory: "Bulk Petroleum Products & Oil Distribution",
    defaultCargo: "Bulk Petroleum Products (Diesel AGO / Petrol PMS)",
    defaultPaymentTerms: "Upon Delivery & Offloading / Lipa Namba",
    isFuelCarrier: true,
  },
];

const CUSTOM_CUSTOMERS_KEY = "mc_custom_registered_customers";

/**
 * Retrieves custom customers saved by the user from localStorage.
 */
export function getCustomCustomers(): RegisteredCustomer[] {
  try {
    const raw = readScopedStorageItem(CUSTOM_CUSTOMERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

/**
 * Saves or updates a customer (supports both newly created custom customers and editing/enriching
 * existing registered customer profiles with TIN, VRN, Address, Contact Details, Phone, Email, Country, City).
 */
export function saveCustomCustomer(
  input: Omit<RegisteredCustomer, "id"> & { id?: string }
): RegisteredCustomer {
  const customList = getCustomCustomers();
  const id = input.id || `cust_custom_${Date.now()}`;
  const nowIso = new Date().toISOString();
  const cleanName = input.name.trim();
  const existingIdx = customList.findIndex(
    (c) => c.id === id || c.name.trim().toLowerCase() === cleanName.toLowerCase()
  );
  const existing = existingIdx >= 0 ? customList[existingIdx] : undefined;

  const newCustomer: RegisteredCustomer = {
    ...existing,
    ...input,
    id: existing?.id || id,
    name: cleanName,
    isCustom: true,
    shortName: input.shortName?.trim() || cleanName,
    address: input.address?.trim() || undefined,
    contactDetails: input.contactDetails?.trim() || undefined,
    tin: input.tin?.trim() || undefined,
    vrn: input.vrn?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
    country: input.country?.trim() || undefined,
    city: input.city?.trim() || undefined,
    createdAt: existing?.createdAt || input.createdAt || nowIso,
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    customList[existingIdx] = newCustomer;
  } else {
    customList.push(newCustomer);
  }

  try {
    writeScopedStorageItem(CUSTOM_CUSTOMERS_KEY, JSON.stringify(customList));
    pushOrgSharedStoreKey(null, "custom_customers", customList);
    window.dispatchEvent(new CustomEvent("mc_customers_updated", { detail: newCustomer }));
  } catch (_e) {
    // ignore storage errors
  }

  return newCustomer;
}

/**
 * Deletes a custom customer by id.
 */
export function deleteCustomCustomer(id: string): void {
  const customList = getCustomCustomers().filter((c) => c.id !== id);
  try {
    writeScopedStorageItem(CUSTOM_CUSTOMERS_KEY, JSON.stringify(customList));
    pushOrgSharedStoreKey(null, "custom_customers", customList);
    window.dispatchEvent(new CustomEvent("mc_customers_updated"));
  } catch (_e) {
    // ignore storage errors
  }
}

/**
 * Checks if an organization is Logistixware.
 */
export function isLogistixwareAccount(org?: { id?: string | null; name?: string | null } | null): boolean {
  if (!org) return false;
  if (org.id === "df6b0c4b-e56b-4694-838a-0381eb480043") return true;
  const name = (org.name || "").toLowerCase();
  return name.includes("logistix") || name.includes("logistics ware") || name.includes("logistixware");
}

/**
 * Retrieves all registered customers (official presets + user-added custom clients)
 * deduplicated by normalized name so every account (including Logistixware) can pick directly.
 */
export function getRegisteredCustomers(
  org?: { id?: string | null; name?: string | null } | null
): RegisteredCustomer[] {
  const custom = getCustomCustomers();
  const includeLogistixPresets = !org || isLogistixwareAccount(org);
  // Put custom/edited entries FIRST so edited profile details (TIN, VRN, address, phone, email, city, country)
  // override static preset defaults with the same name or ID!
  const sourceList = includeLogistixPresets ? [...custom, ...LOGISTIXWARE_CUSTOMERS] : custom;
  const seen = new Set<string>();
  const combined: RegisteredCustomer[] = [];
  for (const item of sourceList) {
    const key = String(item?.name || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
  }
  return combined;
}

/**
 * Completely purges all cached mock and test records for the Logistixware account from localStorage.
 */
export function purgeLogistixwareMockData(orgId?: string | null): void {
  if (typeof window === "undefined") return;
  const targetOrgId = orgId || "df6b0c4b-e56b-4694-838a-0381eb480043";

  try {
    // 1. HR Mock Employees, Leaves, Probation, and Loans
    const mockEmpIds = new Set(["emp-001", "emp-002", "emp-003", "emp-004", "emp-005", "emp-006", "emp-007", "emp-008", "emp-009", "emp-010"]);
    const mockEmpNames = new Set([
      "Farida A. Mwaimu",
      "Rashid S. Mwinyi",
      "Mwajuma Seif",
      "Godson Nyiti",
      "Ernest Mkongo",
      "Christopher Mtwoye",
      "Jumanne Khalfan",
      "Beatrice Lema",
      "Jeremiah Mwakibete",
      "Kelvin M. Mwita",
      "Mock Farida",
    ]);
    const mockLeaveAppIds = new Set(["lapp-001", "lapp-002", "lv-app-001", "lv-app-002"]);
    const mockProbationIds = new Set(["prb-001", "prb-002"]);
    const mockLoanIds = new Set(["loan-001", "loan-002"]);
    const mockBalIds = new Set(["lb-001", "lb-002", "lb-003", "lb-004", "lb-005", "lb-006", "lb-007", "lb-008", "lb-009"]);

    const hrEmpKey = `mc_hr_employees_${targetOrgId}`;
    const rawEmp = localStorage.getItem(hrEmpKey);
    if (rawEmp) {
      try {
        const list = JSON.parse(rawEmp);
        if (Array.isArray(list)) {
          const cleaned = list.filter((e: any) => !mockEmpIds.has(e.id) && e.full_name !== "Mock Farida");
          localStorage.setItem(hrEmpKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(hrEmpKey);
      }
    }

    const hrBalKeys = [`mc_hr_leaves_${targetOrgId}`, `mc_leave_balances_${targetOrgId}`];
    hrBalKeys.forEach((key) => {
      const rawBal = localStorage.getItem(key);
      if (rawBal) {
        try {
          const list = JSON.parse(rawBal);
          if (Array.isArray(list)) {
            const cleaned = list.filter(
              (b: any) =>
                !mockBalIds.has(b.id) &&
                !String(b.id || "").startsWith("lv-bal-") &&
                b.employee_name !== "Mock Farida"
            );
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
    });

    const hrAppKeys = [`mc_hr_leave_apps_${targetOrgId}`, `mc_leave_applications_${targetOrgId}`];
    hrAppKeys.forEach((key) => {
      const rawApp = localStorage.getItem(key);
      if (rawApp) {
        try {
          const list = JSON.parse(rawApp);
          if (Array.isArray(list)) {
            const cleaned = list.filter(
              (a: any) =>
                !mockLeaveAppIds.has(a.id) &&
                !String(a.id || "").startsWith("lv-app-") &&
                !(a.id === "lapp-001" && a.employee_name === "Ally Uledi") &&
                !(a.id === "lapp-002" && a.employee_name === "Mwajuma Seif")
            );
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
    });

    const hrPrbKeys = [`mc_probation_evaluations_${targetOrgId}`, `mc_hr_probations_${targetOrgId}`];
    hrPrbKeys.forEach((key) => {
      const rawPrb = localStorage.getItem(key);
      if (rawPrb) {
        try {
          const list = JSON.parse(rawPrb);
          if (Array.isArray(list)) {
            const cleaned = list.filter(
              (p: any) =>
                !mockProbationIds.has(p.id) &&
                !(p.id === "prb-001" && p.employee_name === "Kelvin M. Mwita")
            );
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
    });

    const hrLoanKeys = [`mc_staff_loans_${targetOrgId}`, `mc_hr_loans_${targetOrgId}`];
    hrLoanKeys.forEach((key) => {
      const rawLoan = localStorage.getItem(key);
      if (rawLoan) {
        try {
          const list = JSON.parse(rawLoan);
          if (Array.isArray(list)) {
            const cleaned = list.filter(
              (l: any) =>
                !mockLoanIds.has(l.id) &&
                !(l.id === "loan-001" && l.employee_name === "Ally Uledi") &&
                !(l.id === "loan-002" && l.employee_name === "Godson Nyiti")
            );
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
    });

    // 2. Finance Payroll Workers and Overtime
    const payrollWorkersKey = `mc_staff_workers_${targetOrgId}`;
    const rawWorkers = localStorage.getItem(payrollWorkersKey);
    if (rawWorkers) {
      try {
        const list = JSON.parse(rawWorkers);
        if (Array.isArray(list)) {
          const cleaned = list.filter((w: any) => !String(w.id || "").startsWith("w-00") && w.id !== "w-010" && w.full_name !== "Kelvin M. Mwita");
          localStorage.setItem(payrollWorkersKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(payrollWorkersKey);
      }
    }

    const payrollOtKey = `mc_staff_overtime_${targetOrgId}`;
    const rawOt = localStorage.getItem(payrollOtKey);
    if (rawOt) {
      try {
        const list = JSON.parse(rawOt);
        if (Array.isArray(list)) {
          const cleaned = list.filter((o: any) => !String(o.id || "").startsWith("ot-00"));
          localStorage.setItem(payrollOtKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(payrollOtKey);
      }
    }

    // 3. Budgets & Daily Ledger
    const budgetKey = `company_budgets_${targetOrgId}`;
    const rawBudget = localStorage.getItem(budgetKey);
    if (rawBudget) {
      try {
        const list = JSON.parse(rawBudget);
        if (Array.isArray(list)) {
          const cleaned = list.filter((b: any) => !String(b.id || "").startsWith("b-daily-") && !String(b.id || "").startsWith("b-monthly-"));
          localStorage.setItem(budgetKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(budgetKey);
      }
    }

    // Clear sample daily ledger entries
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`mc_daily_budget_${targetOrgId}`)) {
        try {
          const val = localStorage.getItem(k);
          if (val) {
            const list = JSON.parse(val);
            if (Array.isArray(list)) {
              const cleaned = list.filter((item: any) => !String(item.id || "").startsWith("sample-"));
              localStorage.setItem(k, JSON.stringify(cleaned));
            }
          }
        } catch (_) {
          // ignore malformed daily budget storage entries
        }
      }
    }

    // 4. Test driver complaints & spares fixtures
    localStorage.removeItem(`machinecare_driver_complaints_${targetOrgId}`);
    localStorage.removeItem(`smart_parts_catalog_${targetOrgId}`);
    localStorage.removeItem(`smart_parts_issuance_${targetOrgId}`);
  } catch (err) {
    console.warn("Notice: purgeLogistixwareMockData encountered an error:", err);
  }
}

