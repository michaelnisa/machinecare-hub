import { describe, it, expect } from "vitest";
import { getFleetTierCapabilities } from "@/lib/fleetTiers";
import {
  resolveDepartmentScope,
  getDefaultRouteForScope,
  getFriendlyInviteRoleTitle,
  canApproveFuelRequisitions,
} from "@/core/permissions/usePermissions";
import {
  calculateRequisitionTotal,
  canGenerateAuthorizedPdf,
  canEditRequisition,
  canSubmitRequisition,
  canApproveOrReject,
  canConfirmFuelIssued,
  canAllocateToTrip,
  canCloseRequisition,
  isTripEligibleForAllocation,
  generateNextSequentialCode,
  recomputeTripFuelTotals,
  parseFuelOrderMetaFromNotes,
  buildUnifiedFuelAccountViews,
  type FuelRequisitionRecord,
} from "@/services/fuelRequisitionService";

describe("Enterprise vs Standard Fleet Gating for Fuel Requisition Department", () => {
  it("enables Fuel Requisition department for Enterprise Fleet & Logistixware accounts", () => {
    const enterpriseCaps = getFleetTierCapabilities({
      id: "org-ent",
      name: "Enterprise Logistics Ltd",
      plan: "enterprise",
    });
    expect(enterpriseCaps.isEnterprise).toBe(true);
    expect(enterpriseCaps.hasFuelRequisitionDept).toBe(true);

    const logistixCaps = getFleetTierCapabilities({
      id: "df6b0c4b-e56b-4694-838a-0381eb480043",
      name: "LOGISTIXWARE TANZANIA LIMITED",
      plan: "pro",
    });
    expect(logistixCaps.isEnterprise).toBe(true);
    expect(logistixCaps.hasFuelRequisitionDept).toBe(true);
  });

  it("keeps Standard Fleet accounts unchanged without the Enterprise Fuel Requisition department", () => {
    const standardCaps = getFleetTierCapabilities({
      id: "org-std",
      name: "Kibo Express Couriers",
      plan: "standard",
    });
    expect(standardCaps.isStandard).toBe(true);
    expect(standardCaps.hasFuelRequisitionDept).toBe(false);
  });

  it("resolves dedicated Fuel Requisition department scope and default route", () => {
    const scope = resolveDepartmentScope({
      role: "viewer",
      department: "Fuel Requisition",
      isOwner: false,
      isManager: false,
      isAdmin: false,
    });
    expect(scope).toBe("fuel_requisition");
    expect(getDefaultRouteForScope(scope)).toBe("/fleet/fuel-requisition");
    expect(getFriendlyInviteRoleTitle("viewer", "Fuel Requisition")).toBe("Fuel Requisition Officer");
  });

  it("restricts Fuel Requisition approval and rejection to Managers, GMs, Owners, and Admins", () => {
    expect(canApproveFuelRequisitions({ role: "owner", isOwner: true })).toBe(true);
    expect(canApproveFuelRequisitions({ role: "manager", isManager: true })).toBe(true);
    expect(canApproveFuelRequisitions({ isAdmin: true })).toBe(true);
    expect(canApproveFuelRequisitions({ departmentScope: "fleet_manager" })).toBe(true);
    expect(canApproveFuelRequisitions({ position: "Operations Manager" })).toBe(true);

    // Non-managerial roles must NOT approve or reject fuel requests
    expect(
      canApproveFuelRequisitions({
        role: "viewer",
        department: "Fuel Requisition",
        departmentScope: "fuel_requisition",
      })
    ).toBe(false);
    expect(
      canApproveFuelRequisitions({
        role: "viewer",
        department: "Dispatch",
        departmentScope: "fleet_operations",
      })
    ).toBe(false);
    expect(
      canApproveFuelRequisitions({
        role: "technician",
        departmentScope: "workshop",
      })
    ).toBe(false);
    expect(
      canApproveFuelRequisitions({
        role: "accountant",
        departmentScope: "finance",
      })
    ).toBe(false);
  });
});

describe("Fuel Requisition Workflow Controls & Math", () => {
  it("calculates Total amount = litres x pump price accurately for TZS and USD", () => {
    expect(calculateRequisitionTotal(400, 3150, "TZS")).toBe(1260000);
    expect(calculateRequisitionTotal(250.5, 1.35, "USD")).toBe(338.18);
    expect(calculateRequisitionTotal(0, 3150, "TZS")).toBe(0);
  });

  it("enforces Approved PDF Only control strictly", () => {
    expect(canGenerateAuthorizedPdf("draft")).toBe(false);
    expect(canGenerateAuthorizedPdf("pending_approval")).toBe(false);
    expect(canGenerateAuthorizedPdf("returned")).toBe(false);
    expect(canGenerateAuthorizedPdf("rejected")).toBe(false);

    expect(canGenerateAuthorizedPdf("approved")).toBe(true);
    expect(canGenerateAuthorizedPdf("pending_allocation")).toBe(true);
    expect(canGenerateAuthorizedPdf("allocated")).toBe(true);
    expect(canGenerateAuthorizedPdf("closed")).toBe(true);
  });

  it("enforces stage transition guards and prevents duplicate truck posting", () => {
    expect(canEditRequisition("draft")).toBe(true);
    expect(canEditRequisition("returned")).toBe(true);
    expect(canEditRequisition("approved")).toBe(false);
    expect(canSubmitRequisition("returned")).toBe(true);
    expect(canApproveOrReject("pending_approval")).toBe(true);
    expect(canApproveOrReject("draft")).toBe(false);

    // Can confirm only when approved AND not yet posted to fuel_logs
    expect(canConfirmFuelIssued({ status: "approved", fuel_log_id: null })).toBe(true);
    expect(canConfirmFuelIssued({ status: "approved", fuel_log_id: "log-1" })).toBe(false);
    expect(canConfirmFuelIssued({ status: "pending_approval", fuel_log_id: null })).toBe(false);

    // Can allocate only when pending_allocation with single posted fuel_log_id and no allocated trip
    expect(canAllocateToTrip({ status: "pending_allocation", fuel_log_id: "log-1", allocated_trip_id: null })).toBe(true);
    expect(canAllocateToTrip({ status: "pending_allocation", fuel_log_id: "log-1", allocated_trip_id: "trip-1" })).toBe(false);
    expect(canAllocateToTrip({ status: "approved", fuel_log_id: null, allocated_trip_id: null })).toBe(false);

    // Can close only when allocated to trip with valid fuel_log_id
    expect(canCloseRequisition({ status: "allocated", fuel_log_id: "log-1", allocated_trip_id: "trip-1" })).toBe(true);
    expect(canCloseRequisition({ status: "pending_allocation", fuel_log_id: "log-1", allocated_trip_id: null })).toBe(false);

    // Cancelled trips are never eligible for fuel allocation
    expect(isTripEligibleForAllocation({ id: "t-1", status: "in_progress" })).toBe(true);
    expect(isTripEligibleForAllocation({ id: "t-2", status: "planned" })).toBe(true);
    expect(isTripEligibleForAllocation({ id: "t-3", status: "cancelled" })).toBe(false);
  });

  it("generates unique sequential requisition and transaction IDs", () => {
    expect(generateNextSequentialCode("FR", [], 2026)).toBe("FR-2026-0001");
    expect(generateNextSequentialCode("FR", ["FR-2026-0001", "FR-2026-0009"], 2026)).toBe("FR-2026-0010");
    expect(generateNextSequentialCode("FTX", ["FTX-2026-0004"], 2026)).toBe("FTX-2026-0005");
  });

  it("accumulates multiple fuel issues per trip without duplicate posting", () => {
    const totals = recomputeTripFuelTotals([
      { id: "log-1", fuel_litres: 400, fuel_cost: 1260000, currency: "TZS" },
      { id: "log-2", fuel_litres: 200, fuel_cost: 640000, currency: "TZS" },
      // Duplicate reference to log-1 must be ignored
      { id: "log-1", fuel_litres: 400, fuel_cost: 1260000, currency: "TZS" },
    ]);
    expect(totals.issueCount).toBe(2);
    expect(totals.totalLitres).toBe(600);
    expect(totals.totalCostTzs).toBe(1900000);
  });

  it("parses Fuel Order, Tx ID, Receipt and Trip tags cleanly from fuel_logs notes", () => {
    const parsed = parseFuelOrderMetaFromNotes(
      "[Fuel Order: FR-2026-0012 | Tx: FTX-2026-0008 | Receipt: EFD-9091] [Trip: Dar es Salaam to Lubumbashi #a1b2c3d4]"
    );
    expect(parsed.requisitionNumber).toBe("FR-2026-0012");
    expect(parsed.transactionId).toBe("FTX-2026-0008");
    expect(parsed.receiptNumber).toBe("EFD-9091");
    expect(parsed.tripTagId).toBe("a1b2c3d4");
  });

  it("ensures Truck and Trip Fuel Accounts reference the exact same single fuel transaction", () => {
    const machines = [{ id: "m-1", name: "Scania R500", plate_number: "T 445 DKA" }];
    const trips = [
      {
        id: "trip-11112222-3333",
        machine_id: "m-1",
        origin: "Dar es Salaam",
        destination: "Lubumbashi",
        status: "in_progress",
        client_name: "BONITE BOTTLERS",
      },
    ];
    const fuelLogs = [
      {
        id: "log-100",
        machine_id: "m-1",
        trip_id: "trip-11112222-3333",
        fuel_litres: 450,
        fuel_cost: 1417500,
        currency: "TZS",
        station: "ASAS FUEL",
        recorded_at: "2026-12-06",
        transaction_id: "FTX-2026-0001",
        receipt_number: "EFD-101",
      },
      {
        id: "log-101",
        machine_id: "m-1",
        trip_id: null,
        fuel_litres: 150,
        fuel_cost: 472500,
        currency: "TZS",
        station: "OLYMPIC FUEL",
        recorded_at: "2026-12-06",
        transaction_id: "FTX-2026-0002",
        receipt_number: "EFD-102",
      },
    ];
    const requisitions: Partial<FuelRequisitionRecord>[] = [
      {
        id: "req-1",
        requisition_number: "FR-2026-0001",
        transaction_id: "FTX-2026-0001",
        status: "closed",
        machine_id: "m-1",
        fuel_log_id: "log-100",
        allocated_trip_id: "trip-11112222-3333",
        receipt_number: "EFD-101",
      },
      {
        id: "req-2",
        requisition_number: "FR-2026-0002",
        transaction_id: "FTX-2026-0002",
        status: "pending_allocation",
        machine_id: "m-1",
        fuel_log_id: "log-101",
        allocated_trip_id: null,
        receipt_number: "EFD-102",
      },
    ];

    const { truckAccounts, tripAccounts } = buildUnifiedFuelAccountViews({
      machines,
      trips,
      fuelLogs,
      requisitions: requisitions as FuelRequisitionRecord[],
    });

    // Truck holds BOTH confirmed transactions (450 + 150 = 600 L), 1 pending allocation
    expect(truckAccounts).toHaveLength(1);
    expect(truckAccounts[0].total_litres).toBe(600);
    expect(truckAccounts[0].total_cost_tzs).toBe(1890000);
    expect(truckAccounts[0].pending_allocation_count).toBe(1);

    // Trip holds ONLY the allocated transaction and shares the exact same fuel_log_id & transaction_id
    expect(tripAccounts).toHaveLength(1);
    expect(tripAccounts[0].total_litres).toBe(450);
    expect(tripAccounts[0].total_cost_tzs).toBe(1417500);
    expect(tripAccounts[0].transactions[0].fuel_log_id).toBe("log-100");
    expect(tripAccounts[0].transactions[0].transaction_id).toBe("FTX-2026-0001");
  });
});
