/**
 * MachineCare Hub - Registered Customer & Consignor Directory Service
 * 
 * Manages official client accounts with organization isolation.
 * Registered customers:
 * - BONITE BOTTLES
 * - ROUND THE WORLD SHIPPING AND LOGISTIC LLC FZ/EMROLE FREIGHT ERVICES LTD
 * - HONEST
 * - COCACOLA KWANZA
 * - PROTEAS
 * - ASAS FUEL
 * - OLYMPIC FUEL
 */

export interface RegisteredCustomer {
  id: string;
  name: string;
  shortName: string;
  industryCategory: string;
  defaultCargo: string;
  defaultPaymentTerms: string;
  isFuelCarrier?: boolean;
  phone?: string;
  email?: string;
  notes?: string;
  isCustom?: boolean;
}

export const LOGISTIXWARE_CUSTOMERS: RegisteredCustomer[] = [
  {
    id: "cust_bonite",
    name: "BONITE BOTTLES",
    shortName: "Bonite Bottles",
    industryCategory: "Beverage & Bottling (Coca-Cola / Kilimanjaro)",
    defaultCargo: "Bottled Mineral Water / Beverage Consignment (Bonite Bottles)",
    defaultPaymentTerms: "Within 30 Days (Direct Bank Transfer / EFT)",
  },
  {
    id: "cust_rtw_emrole",
    name: "ROUND THE WORLD SHIPPING AND LOGISTIC LLC FZ/EMROLE FREIGHT ERVICES LTD",
    shortName: "Round The World / Emrole Freight",
    industryCategory: "International Shipping, Clearing & Forwarding",
    defaultCargo: "Transit Containerized Cargo / Freight Forwarding",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_honest",
    name: "HONEST",
    shortName: "Honest Logistics",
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
    id: "cust_proteas",
    name: "PROTEAS",
    shortName: "Proteas Logistics",
    industryCategory: "Commercial Cargo & Logistics",
    defaultCargo: "Commercial Cargo / Bulk Consignment",
    defaultPaymentTerms: "Upon Delivery & Offloading",
  },
  {
    id: "cust_asas_fuel",
    name: "ASAS FUEL",
    shortName: "ASAS Fuel",
    industryCategory: "Bulk Petroleum & Fuel Haulage",
    defaultCargo: "40,000 Litres Bulk Petroleum Diesel (AGO)",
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
    const raw = localStorage.getItem(CUSTOM_CUSTOMERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

/**
 * Saves or updates a custom customer.
 */
export function saveCustomCustomer(
  input: Omit<RegisteredCustomer, "id"> & { id?: string }
): RegisteredCustomer {
  const customList = getCustomCustomers();
  const id = input.id || `cust_custom_${Date.now()}`;
  const newCustomer: RegisteredCustomer = {
    ...input,
    id,
    isCustom: true,
    shortName: input.shortName?.trim() || input.name.trim(),
  };

  const existingIdx = customList.findIndex((c) => c.id === id);
  if (existingIdx >= 0) {
    customList[existingIdx] = newCustomer;
  } else {
    customList.push(newCustomer);
  }

  try {
    localStorage.setItem(CUSTOM_CUSTOMERS_KEY, JSON.stringify(customList));
    window.dispatchEvent(new CustomEvent("mc_customers_updated", { detail: newCustomer }));
  } catch (_e) {}

  return newCustomer;
}

/**
 * Deletes a custom customer by id.
 */
export function deleteCustomCustomer(id: string): void {
  const customList = getCustomCustomers().filter((c) => c.id !== id);
  try {
    localStorage.setItem(CUSTOM_CUSTOMERS_KEY, JSON.stringify(customList));
    window.dispatchEvent(new CustomEvent("mc_customers_updated"));
  } catch (_e) {}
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
 * Retrieves all registered customers (standard + custom) for dropdowns and filter pills.
 * For Logistixware accounts, mock customers are excluded, showing only real registered clients.
 */
export function getRegisteredCustomers(
  org?: { id?: string | null; name?: string | null } | null
): RegisteredCustomer[] {
  const custom = getCustomCustomers();
  if (isLogistixwareAccount(org)) {
    return custom;
  }
  return [...LOGISTIXWARE_CUSTOMERS, ...custom];
}

/**
 * Completely purges all cached mock and test records for the Logistixware account from localStorage.
 */
export function purgeLogistixwareMockData(orgId?: string | null): void {
  if (typeof window === "undefined") return;
  const targetOrgId = orgId || "df6b0c4b-e56b-4694-838a-0381eb480043";

  try {
    // 1. HR Mock Employees, Leaves, Probation, and Loans
    const hrEmpKey = `mc_hr_employees_${targetOrgId}`;
    const rawEmp = localStorage.getItem(hrEmpKey);
    if (rawEmp) {
      try {
        const list = JSON.parse(rawEmp);
        if (Array.isArray(list)) {
          const cleaned = list.filter((e: any) => !String(e.id || "").startsWith("emp-00") && !String(e.employee_id || "").startsWith("EMP-00"));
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
                !String(b.id || "").startsWith("lv-bal-") &&
                !String(b.id || "").startsWith("lb-00") &&
                !String(b.id || "").startsWith("lb-0") &&
                !String(b.employee_id || "").startsWith("EMP-00")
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
                !String(a.id || "").startsWith("lv-app-") &&
                !String(a.id || "").startsWith("lapp-00") &&
                !String(a.id || "").startsWith("la-00") &&
                !String(a.application_number || "").startsWith("LAPP-2026-00") &&
                !String(a.employee_id || "").startsWith("EMP-00") &&
                !String(a.employee_id || "").startsWith("DRV-00")
            );
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
        } catch (_) {
          localStorage.removeItem(key);
        }
      }
    });

    const hrPrbKey = `mc_probation_evaluations_${targetOrgId}`;
    const rawPrb = localStorage.getItem(hrPrbKey);
    if (rawPrb) {
      try {
        const list = JSON.parse(rawPrb);
        if (Array.isArray(list)) {
          const cleaned = list.filter((p: any) => !String(p.id || "").startsWith("prb-00") && !String(p.evaluation_number || "").startsWith("PRB-2026-00"));
          localStorage.setItem(hrPrbKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(hrPrbKey);
      }
    }

    const hrLoanKey = `mc_staff_loans_${targetOrgId}`;
    const rawLoan = localStorage.getItem(hrLoanKey);
    if (rawLoan) {
      try {
        const list = JSON.parse(rawLoan);
        if (Array.isArray(list)) {
          const cleaned = list.filter((l: any) => !String(l.id || "").startsWith("loan-00") && !String(l.loan_reference || "").startsWith("LN-2026-00"));
          localStorage.setItem(hrLoanKey, JSON.stringify(cleaned));
        }
      } catch (_) {
        localStorage.removeItem(hrLoanKey);
      }
    }

    // 2. Finance Payroll Workers and Overtime
    const payrollWorkersKey = `mc_staff_workers_${targetOrgId}`;
    const rawWorkers = localStorage.getItem(payrollWorkersKey);
    if (rawWorkers) {
      try {
        const list = JSON.parse(rawWorkers);
        if (Array.isArray(list)) {
          const cleaned = list.filter((w: any) => !String(w.id || "").startsWith("w-00") && !String(w.employee_id || "").startsWith("EMP-010"));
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
        } catch (_) {}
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

