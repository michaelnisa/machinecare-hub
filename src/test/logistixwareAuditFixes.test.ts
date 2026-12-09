import { describe, it, expect, beforeEach, vi } from "vitest";
import { supabase } from "@/integrations/supabase/client";
import {
  submitDriverMoneyRequestPublic,
  refreshQrMoneyStubsStatus,
  getSavedQrMoneyStubs,
  reviewDriverMoneyRequest,
  disburseDriverMoneyRequest,
  getDriverMoneyCategoryLabel,
} from "@/services/driverMoneyRequestService";
import {
  serializeDriverPayload,
  verifyDriverPinServer,
  setupOrResetDriverPinServer,
  changeDriverPinServer,
} from "@/lib/fleet-metadata";
import {
  LOGISTIXWARE_ORG_ID,
  isLogistixwareFrozenAccount,
  shouldApplyLogisticsFleetChange,
  getNeutralCompanyName,
} from "@/lib/logistixwareFreeze";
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

  describe("QR Driver Money Requests (Ask for Money)", () => {
    it("resolves English and Swahili category labels cleanly", () => {
      expect(getDriverMoneyCategoryLabel("trip_float", "en")).toContain("Trip Float");
      expect(getDriverMoneyCategoryLabel("trip_float", "sw")).toContain("Posho");
      expect(getDriverMoneyCategoryLabel("emergency_breakdown", "en")).toContain("Breakdown");
    });

    it("submits a QR money request via rate-limited RPC and caches device receipt stub", async () => {
      const origRpc = (supabase as any).rpc;
      const rpcSpy = vi.fn(async (fnName: string, params: any) => {
        if (fnName === "submit_driver_money_request_public") {
          expect(params._machine_id).toBe("veh-1");
          expect(params._amount).toBe(150000);
          expect(params._currency).toBe("TZS");
          return {
            data: [
              {
                id: "dmr-uuid-1",
                request_number: "DMR-20261209-AB12",
                status: "pending",
                created_at: "2026-12-09T13:00:00Z",
                vehicle_name: "Scania R500",
                vehicle_plate: "T 842 DKL",
              },
            ],
            error: null,
          };
        }
        if (fnName === "get_driver_money_request_status_public") {
          return {
            data: [
              {
                id: "dmr-uuid-1",
                request_number: "DMR-20261209-AB12",
                amount: 150000,
                currency: "TZS",
                category: "trip_float",
                priority: "urgent",
                status: "disbursed",
                disbursement_method: "mobile_money",
                disbursement_reference: "MPESA-9988",
                disbursed_at: "2026-12-09T13:15:00Z",
                created_at: "2026-12-09T13:00:00Z",
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      });
      (supabase as any).rpc = rpcSpy;

      try {
        const res = await submitDriverMoneyRequestPublic({
          machineId: "veh-1",
          driverName: "Juma Hassan",
          driverPhone: "+255712345678",
          amount: 150000,
          currency: "TZS",
          category: "trip_float",
          priority: "urgent",
          paymentMethod: "mobile_money",
          reason: "Border clearance and safari float",
        });

        expect(res.request_number).toBe("DMR-20261209-AB12");
        const stubs = getSavedQrMoneyStubs("veh-1");
        expect(stubs).toHaveLength(1);
        expect(stubs[0].status).toBe("pending");

        const refreshed = await refreshQrMoneyStubsStatus("veh-1");
        expect(refreshed[0].status).toBe("disbursed");
        expect(refreshed[0].disbursement_reference).toBe("MPESA-9988");
      } finally {
        (supabase as any).rpc = origRpc;
      }
    });

    it("enforces mandatory rejection reason and disbursement reference", async () => {
      await expect(
        reviewDriverMoneyRequest("dmr-1", "rejected", { id: "u1", name: "GM" }, "   "),
      ).rejects.toThrow(/reason/i);

      await expect(
        disburseDriverMoneyRequest(
          {
            id: "dmr-1",
            organisation_id: "org-1",
            machine_id: "veh-1",
            request_number: "DMR-20261209-0001",
            driver_name: "Driver A",
            driver_phone: "+255700000000",
            category: "trip_float",
            priority: "standard",
            amount: 50000,
            currency: "TZS",
            payment_method: "mobile_money",
            reason: "Float",
            status: "approved",
            created_at: "2026-12-09T10:00:00Z",
            updated_at: "2026-12-09T10:00:00Z",
          },
          { id: "acc-1", name: "Accountant" },
          { method: "mobile_money", reference: "  " },
        ),
      ).rejects.toThrow(/reference/i);
    });
  });

  describe("Critical & High Security Hardening", () => {
    it("never serializes plaintext login_pin into drivers.notes", () => {
      const payload = serializeDriverPayload({
        full_name: "Hassan Juma",
        phone: "+255712000111",
        status: "active",
        login_pin: "4321",
      });
      const notes = JSON.parse(payload.notes);
      expect(notes.login_pin).toBeNull();

      const hashedPayload = serializeDriverPayload({
        full_name: "Hassan Juma",
        phone: "+255712000111",
        status: "active",
        login_pin: "sha256:v1:abcdef1234",
      });
      const hashedNotes = JSON.parse(hashedPayload.notes);
      expect(hashedNotes.login_pin).toBe("sha256:v1:abcdef1234");
    });

    it("authenticates, resets, and changes driver PINs via server-side RPCs", async () => {
      const origRpc = (supabase as any).rpc;
      const rpcSpy = vi.fn(async (fnName: string, params: any) => {
        if (fnName === "verify_driver_pin_public") {
          expect(params._identifier).toBe("+255712345678");
          expect(params._pin).toBe("1234");
          return {
            data: {
              success: true,
              session_token: "signed-session-tok-abc",
              driver: { id: "drv-1", full_name: "Hassan Juma", status: "active" },
            },
            error: null,
          };
        }
        if (fnName === "setup_or_reset_driver_pin_public") {
          expect(params._identity_secret).toBe("DRV-001");
          return {
            data: {
              success: true,
              session_token: "signed-session-tok-xyz",
              driver: { id: "drv-1", full_name: "Hassan Juma", status: "active" },
            },
            error: null,
          };
        }
        if (fnName === "change_driver_pin_public") {
          expect(params._session_token).toBe("signed-session-tok-xyz");
          return { data: { success: true }, error: null };
        }
        return { data: null, error: null };
      });
      (supabase as any).rpc = rpcSpy;

      try {
        const loginRes = await verifyDriverPinServer(" +255712345678 ", "1234");
        expect(loginRes.success).toBe(true);
        expect(loginRes.session_token).toBe("signed-session-tok-abc");

        const resetRes = await setupOrResetDriverPinServer("+255712345678", "DRV-001", "5678");
        expect(resetRes.success).toBe(true);
        expect(resetRes.session_token).toBe("signed-session-tok-xyz");

        const changeRes = await changeDriverPinServer("signed-session-tok-xyz", "5678", "9012");
        expect(changeRes.success).toBe(true);
      } finally {
        (supabase as any).rpc = origRpc;
      }
    });

    it("excludes frozen Logistixware account from future Logistics & Fleet rollouts by default", () => {
      const logistix = { id: LOGISTIXWARE_ORG_ID, name: "LOGISTIXWARE", is_frozen: true };
      const otherFleet = { id: "22222222-2222-2222-2222-222222222222", name: "Safari Haulage Ltd", is_frozen: false };

      expect(isLogistixwareFrozenAccount(logistix)).toBe(true);
      expect(isLogistixwareFrozenAccount(LOGISTIXWARE_ORG_ID)).toBe(true);
      expect(isLogistixwareFrozenAccount(otherFleet)).toBe(false);

      expect(shouldApplyLogisticsFleetChange(logistix)).toBe(false);
      expect(shouldApplyLogisticsFleetChange(logistix, "new_fleet_dispatch_v2")).toBe(false);
      expect(shouldApplyLogisticsFleetChange(otherFleet)).toBe(true);
      expect(shouldApplyLogisticsFleetChange(otherFleet, "new_fleet_dispatch_v2")).toBe(true);

      expect(getNeutralCompanyName(null)).toBe("MachineCare Fleet Operations");
      expect(getNeutralCompanyName(otherFleet)).toBe("Safari Haulage Ltd");
    });
  });
});
