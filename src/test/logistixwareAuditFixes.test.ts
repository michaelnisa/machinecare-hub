import { describe, it, expect, beforeEach } from "vitest";
import {
  computeTripBillingEstimate,
  isTripLinkedToActiveInvoice,
  isImmediateCashFuelLog,
} from "@/services/financeService";
import {
  buildDailyBudgetPeriodSummary,
  computeBudgetRollupOverview,
} from "@/lib/dailyBudgetUtils";
import {
  resolveDepartmentScope,
  isRouteAllowedForScope,
} from "@/core/permissions/usePermissions";
import { getRegisteredCustomers } from "@/services/customerService";
import { buildApprovalChain } from "@/services/fleetApprovalService";
import { MOCK_HR_EMP_IDS, MOCK_BAL_IDS } from "@/services/hrService";

describe("Logistixware Audit Fixes — Regression Suite", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe("Finance & Invoicing calculations", () => {
    it("never multiplies TZS fallback cost by USD exchange rate for unpriced trips", () => {
      const estNoPrice = computeTripBillingEstimate({
        cargo_description: JSON.stringify({ client: "BONITE BOTTLERS" }),
        cost: 1200000,
      });
      expect(estNoPrice.currency).toBe("TZS");
      expect(estNoPrice.amountTzs).toBe(Math.round(1200000 * 1.35));
      expect(estNoPrice.amountTzs).toBeLessThan(2000000);

      const estDefault = computeTripBillingEstimate({
        cargo_description: null,
        cost: 0,
      });
      expect(estDefault.currency).toBe("TZS");
      expect(estDefault.amountTzs).toBe(1500000);

      const estUsd = computeTripBillingEstimate({
        cargo_description: JSON.stringify({
          client_billing_amount: 3500,
          billing_currency: "USD",
          exchange_rate: 2600,
        }),
        cost: 500000,
      });
      expect(estUsd.currency).toBe("USD");
      expect(estUsd.amount).toBe(3500);
      expect(estUsd.amountTzs).toBe(9100000);
    });

    it("unlocks pre-cleanup trips with stale meta.invoice_id when that invoice no longer exists", () => {
      const trip = {
        id: "trip-1",
        cargo_description: JSON.stringify({
          invoice_id: "deleted-inv-999",
          invoice_number: "INV-2026-0001",
        }),
      };
      // After Finance cleanup (0 live invoices), trip must be billable again
      expect(isTripLinkedToActiveInvoice(trip, [])).toBe(false);
      // If a live non-cancelled invoice references it, trip is marked invoiced
      expect(
        isTripLinkedToActiveInvoice(trip, [
          { id: "deleted-inv-999", invoice_number: "INV-2026-0001", status: "sent" },
        ])
      ).toBe(true);
      // Cancelled invoice does NOT lock the trip
      expect(
        isTripLinkedToActiveInvoice(trip, [
          { id: "deleted-inv-999", invoice_number: "INV-2026-0001", status: "cancelled" },
        ])
      ).toBe(false);
    });

    it("includes direct /fuel logs (requisition_id === null) in Cash Flow even with legacy station_credit default", () => {
      // Direct /fuel log (no requisition_id) -> immediate cash outflow
      expect(
        isImmediateCashFuelLog({
          payment_mode: "station_credit",
          supplier_bill_id: null,
          requisition_id: null,
        })
      ).toBe(true);

      // Requisition-backed station credit -> waits for Supplier AP bill payment
      expect(
        isImmediateCashFuelLog({
          payment_mode: "station_credit",
          supplier_bill_id: null,
          requisition_id: "req-uuid-123",
        })
      ).toBe(false);

      // Already linked to AP bill -> excluded from direct Cash Flow
      expect(
        isImmediateCashFuelLog({
          payment_mode: "cash",
          supplier_bill_id: "bill-1",
          requisition_id: null,
        })
      ).toBe(false);
    });
  });

  describe("Daily Budget rejected items exclusion", () => {
    it("excludes Management-rejected 'Do Not Pay' lines from Daily/Weekly/Monthly/Yearly totals", () => {
      const entries = [
        {
          id: "e1",
          budget_date: "2026-12-09",
          description: "Approved Diesel",
          amount_tzs: 1000000,
          paid_tzs: 1000000,
          balance_tzs: 0,
          amount_usd: 0,
          paid_usd: 0,
          balance_usd: 0,
          approval_status: "approved",
        },
        {
          id: "e2",
          budget_date: "2026-12-09",
          description: "Rejected Repair",
          amount_tzs: 500000,
          paid_tzs: 0,
          balance_tzs: 500000,
          amount_usd: 200,
          paid_usd: 0,
          balance_usd: 200,
          approval_status: "rejected",
          rejection_reason: "Duplicate quote",
        },
      ];

      const rollup = computeBudgetRollupOverview(entries, "2026-12-09");
      expect(rollup.daily.amountTzs).toBe(1000000);
      expect(rollup.daily.entryCount).toBe(1);
      expect(rollup.weekly.amountTzs).toBe(1000000);
      expect(rollup.monthly.amountTzs).toBe(1000000);
      expect(rollup.yearly.amountTzs).toBe(1000000);

      const summary = buildDailyBudgetPeriodSummary(entries, {
        period: "monthly",
        monthValue: "2026-12",
      });
      expect(summary.entryCount).toBe(1);
      expect(summary.totals.amountTzs).toBe(1000000);
      expect(summary.totals.amountUsd).toBe(0);
    });
  });

  describe("Department Scope, Route Guards & Multi-Tenant Isolation", () => {
    it("routes department managers to their own department instead of trapping them in fleet_manager", () => {
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Human Resources & Administration" })
      ).toBe("hr");
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Finance & Accounts" })
      ).toBe("finance");
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Procurement & Sourcing" })
      ).toBe("procurement");
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Stores & Spare Parts" })
      ).toBe("stores");
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Fuel Requisition" })
      ).toBe("fuel_requisition");
      // Fleet manager / Executive management manager still stays fleet_manager
      expect(
        resolveDepartmentScope({ role: "manager", isManager: true, department: "Fleet Operations" })
      ).toBe("fleet_manager");
      // Workshop viewer goes to workshop, not fleet_operations
      expect(
        resolveDepartmentScope({ role: "viewer", department: "Workshop & Maintenance" })
      ).toBe("workshop");
    });

    it("enforces route guards for non-executive department scopes", () => {
      expect(isRouteAllowedForScope("/team", "fleet_operations")).toBe(false);
      expect(isRouteAllowedForScope("/finance", "fleet_operations")).toBe(false);
      expect(isRouteAllowedForScope("/hr", "fuel_requisition")).toBe(false);
      expect(isRouteAllowedForScope("/admin", "finance")).toBe(false);
      expect(isRouteAllowedForScope("/finance/invoices", "finance")).toBe(true);
      expect(isRouteAllowedForScope("/hr", "hr")).toBe(true);
      expect(isRouteAllowedForScope("/fleet/fuel-requisition", "fuel_requisition")).toBe(true);
    });

    it("does not leak Logistixware proprietary customer presets to other organisations", () => {
      const logistixCustomers = getRegisteredCustomers({
        id: "df6b0c4b-e56b-4694-838a-0381eb480043",
        name: "LOGISTIXWARE",
      });
      expect(logistixCustomers.length).toBeGreaterThan(0);

      const otherOrgCustomers = getRegisteredCustomers({
        id: "11111111-1111-1111-1111-111111111111",
        name: "Other Transport Co",
      });
      expect(otherOrgCustomers.length).toBe(0);
    });
  });

  describe("Fleet Approvals & HR Purge Hygiene", () => {
    it("populates role_required cleanly in buildApprovalChain", () => {
      const chain = buildApprovalChain("spare_parts", 15000000, true);
      expect(chain.length).toBe(5);
      for (const step of chain) {
        expect(step.role_required).toBeTruthy();
      }
    });

    it("includes emp-009, emp-010, and lb-009 in HR mock purge sets", () => {
      expect(MOCK_HR_EMP_IDS.has("emp-009")).toBe(true);
      expect(MOCK_HR_EMP_IDS.has("emp-010")).toBe(true);
      expect(MOCK_BAL_IDS.has("lb-009")).toBe(true);
    });
  });
});
