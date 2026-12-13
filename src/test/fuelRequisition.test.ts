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
  canSubmitRequisitionWithStation,
  hasValidFillingStation,
  createFuelRequisition,
  submitFuelRequisition,
  canApproveOrReject,
  canConfirmFuelIssued,
  canAllocateToTrip,
  canCloseRequisition,
  canAdjustConfirmedRequisition,
  canReallocateRequisitionTrip,
  evaluateOdometerVariance,
  computeFuelRequisitionFinanceSummary,
  isTripEligibleForAllocation,
  generateNextSequentialCode,
  recomputeTripFuelTotals,
  parseFuelOrderMetaFromNotes,
  buildUnifiedFuelAccountViews,
  type FuelRequisitionRecord,
} from "@/services/fuelRequisitionService";
import {
  DEFAULT_FUEL_COMPANIES,
  normalizeLegacyFuelStationName,
  formatFuelStationForCompany,
  parseFuelCompanyAndStation,
  doesStationBelongToCompany,
  getSavedFuelStationsForCompany,
  saveCustomFuelStationForCompany,
  deleteCustomFuelStation,
} from "@/services/customerService";
import {
  isFuelBillLinkedToFuelLogs,
  isImmediateCashFuelLog,
  computeActualVehicleKmMap,
} from "@/services/financeService";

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

  it("restricts Fuel Requisition approval and rejection to Executive Management (GM / Owner / Admin) and excludes Fleet Operations Manager", () => {
    expect(canApproveFuelRequisitions({ role: "owner", isOwner: true })).toBe(true);
    expect(canApproveFuelRequisitions({ isAdmin: true })).toBe(true);
    expect(canApproveFuelRequisitions({ departmentScope: "executive" })).toBe(true);
    expect(canApproveFuelRequisitions({ position: "General Manager" })).toBe(true);
    expect(canApproveFuelRequisitions({ position: "Managing Director" })).toBe(true);

    // Fleet Operations Manager & non-executive roles must NOT approve or reject fuel requests
    expect(canApproveFuelRequisitions({ role: "manager", isManager: true })).toBe(false);
    expect(canApproveFuelRequisitions({ departmentScope: "fleet_manager" })).toBe(false);
    expect(canApproveFuelRequisitions({ position: "Fleet Operations Manager" })).toBe(false);
    expect(canApproveFuelRequisitions({ position: "Operations Manager" })).toBe(false);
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

describe("Fuel Requisition <-> Finance & Accounts Integration (P0/P1/P2)", () => {
  it("computes Finance pipeline summary, variance, and case-normalized Station Credit AP groups cleanly", () => {
    const reqs: Partial<FuelRequisitionRecord>[] = [
      // 1. Approved PDF awaiting fill-up (Committed spend)
      {
        id: "r-app",
        status: "approved",
        filling_station: "Puma Energy",
        requested_litres: 300,
        requested_amount: 900000,
        currency: "TZS",
        payment_mode: "station_credit",
        fuel_log_id: null,
      },
      // 2. Confirmed Station Credit (unbilled, over-approved variance, pending allocation)
      {
        id: "r-cred-1",
        status: "pending_allocation",
        filling_station: "  PUMA   energy ",
        requested_litres: 400,
        requested_amount: 1200000,
        actual_litres: 420,
        actual_amount: 1260000,
        actual_amount_tzs: 1260000,
        currency: "TZS",
        payment_mode: "station_credit",
        fuel_log_id: "log-1",
        supplier_bill_id: null,
        daily_budget_entry_id: null,
      },
      // 3. Second confirmed Station Credit at same station (USD converted cleanly)
      {
        id: "r-cred-2",
        status: "closed",
        filling_station: "Puma Energy",
        requested_litres: 200,
        requested_amount: 250,
        actual_litres: 200,
        actual_amount: 250,
        actual_amount_tzs: 650000,
        currency: "USD",
        payment_mode: "station_credit",
        fuel_log_id: "log-2",
        supplier_bill_id: null,
        daily_budget_entry_id: null,
      },
      // 4. Already AP-billed Station Credit (must NOT show in unbilled AP group)
      {
        id: "r-cred-billed",
        status: "closed",
        filling_station: "Puma Energy",
        requested_litres: 100,
        requested_amount: 300000,
        actual_litres: 100,
        actual_amount: 300000,
        actual_amount_tzs: 300000,
        currency: "TZS",
        payment_mode: "station_credit",
        fuel_log_id: "log-3",
        supplier_bill_id: "bill-99",
        daily_budget_entry_id: null,
      },
      // 5. Cash fill-up synced to Finance Daily Budget (must NOT show in Station Credit AP)
      {
        id: "r-cash",
        status: "allocated",
        filling_station: "TotalEnergies",
        requested_litres: 150,
        requested_amount: 450000,
        actual_litres: 145,
        actual_amount: 435000,
        actual_amount_tzs: 435000,
        currency: "TZS",
        payment_mode: "cash",
        fuel_log_id: "log-4",
        supplier_bill_id: null,
        daily_budget_entry_id: "db-1",
      },
    ];

    const summary = computeFuelRequisitionFinanceSummary(reqs as FuelRequisitionRecord[]);

    expect(summary.committedApprovedCount).toBe(1);
    expect(summary.committedApprovedTzs).toBe(900000);
    expect(summary.pendingAllocationCount).toBe(1);
    expect(summary.pendingAllocationTzs).toBe(1260000);
    expect(summary.confirmedCount).toBe(4);
    expect(summary.overBudgetCount).toBe(1); // r-cred-1 (+5%)
    expect(summary.totalLitresVariance).toBe(15); // +20 - 5
    expect(summary.totalCostVarianceTzs).toBe(45000); // +60000 - 15000
    expect(summary.unbilledStationCreditCount).toBe(2);
    expect(summary.unbilledStationCreditTzs).toBe(1910000);
    expect(summary.unbilledByStation).toHaveLength(1); // normalized case & spaces!
    expect(summary.unbilledByStation[0].fuelLogIds).toEqual(["log-1", "log-2"]);
    expect(summary.cashImmediateCount).toBe(1);
    expect(summary.cashImmediateTzs).toBe(435000);
    expect(summary.postedToDailyBudgetCount).toBe(1);
  });

  it("prevents OpEx & Cash Flow double-counting between fuel_logs and Station AP bills", () => {
    expect(
      isFuelBillLinkedToFuelLogs({
        category: "fuel",
        source_fuel_log_ids: ["log-1"],
        source_requisition_ids: ["req-1"],
      })
    ).toBe(true);
    expect(
      isFuelBillLinkedToFuelLogs({
        category: "spare_parts",
        source_fuel_log_ids: [],
        source_requisition_ids: [],
      })
    ).toBe(false);

    // Station credit or AP-billed fuel logs must NOT trigger immediate Cash Flow outflow
    expect(isImmediateCashFuelLog({ payment_mode: "station_credit", supplier_bill_id: null })).toBe(false);
    expect(isImmediateCashFuelLog({ payment_mode: "cash", supplier_bill_id: "bill-1" })).toBe(false);
    // Direct cash / fuel card / mobile money fills ARE immediate cash outflows
    expect(isImmediateCashFuelLog({ payment_mode: "cash", supplier_bill_id: null })).toBe(true);
    expect(isImmediateCashFuelLog({ payment_mode: "fuel_card", supplier_bill_id: null })).toBe(true);
    expect(isImmediateCashFuelLog({ payment_mode: "mobile_money", supplier_bill_id: null })).toBe(true);
  });

  it("computes actual KM driven from trip deltas with fuel-log odometer span fallback (never lifetime odometer)", () => {
    const kmMap = computeActualVehicleKmMap({
      trips: [
        { machine_id: "m-1", start_odo: 120000, end_odo: 121850 },
        { machine_id: "m-1", start_odo: 121850, end_odo: 123000 },
      ],
      fuelLogs: [
        { machine_id: "m-1", odometer: 120000 },
        { machine_id: "m-1", odometer: 123000 },
        // m-2 has no closed trips yet, only 2 fuel odometer readings
        { machine_id: "m-2", odometer: 85000 },
        { machine_id: "m-2", odometer: 86200 },
      ],
    });
    expect(kmMap.get("m-1")).toBe(3000);
    expect(kmMap.get("m-2")).toBe(1200);
  });

  it("evaluates odometer rollback and GPS discrepancy warnings accurately", () => {
    expect(evaluateOdometerVariance(99000, 100000, 100020).severity).toBe("high");
    expect(evaluateOdometerVariance(102000, 100000, 100500).severity).toBe("high");
    expect(evaluateOdometerVariance(105500, 100000, null).severity).toBe("warn");
    expect(evaluateOdometerVariance(100450, 100000, 100500).severity).toBe("ok");
  });

  it("enforces workflow guards for audited adjustment and trip reallocation", () => {
    expect(canAdjustConfirmedRequisition({ status: "approved", fuel_log_id: null })).toBe(false);
    expect(canAdjustConfirmedRequisition({ status: "pending_allocation", fuel_log_id: "log-1" })).toBe(true);
    expect(canAdjustConfirmedRequisition({ status: "closed", fuel_log_id: "log-1" })).toBe(true);

    expect(canReallocateRequisitionTrip({ status: "pending_allocation", fuel_log_id: "log-1", allocated_trip_id: null })).toBe(false);
    expect(canReallocateRequisitionTrip({ status: "allocated", fuel_log_id: "log-1", allocated_trip_id: "trip-1" })).toBe(true);
    expect(canReallocateRequisitionTrip({ status: "closed", fuel_log_id: "log-1", allocated_trip_id: "trip-1" })).toBe(true);
  });

  it("requires a valid Fuel Station before submitting for Management Approval and supports custom station persistence", async () => {
    expect(hasValidFillingStation("")).toBe(false);
    expect(hasValidFillingStation("   ")).toBe(false);
    expect(hasValidFillingStation("--")).toBe(false);
    expect(hasValidFillingStation("Filling Station")).toBe(false);
    expect(hasValidFillingStation("ASAS")).toBe(true);
    expect(hasValidFillingStation("ASAS Kibaha")).toBe(true);
    expect(hasValidFillingStation("Oryx Energy Depot")).toBe(true);

    expect(canSubmitRequisitionWithStation({ status: "draft", filling_station: "" })).toBe(false);
    expect(canSubmitRequisitionWithStation({ status: "draft", filling_station: "   " })).toBe(false);
    expect(canSubmitRequisitionWithStation({ status: "draft", filling_station: "Oryx Energy" })).toBe(true);
    expect(canSubmitRequisitionWithStation({ status: "returned", filling_station: "ASAS Iringa" })).toBe(true);

    // Editing is allowed after creation for draft, returned, AND pending_approval
    expect(canEditRequisition("draft")).toBe(true);
    expect(canEditRequisition("returned")).toBe(true);
    expect(canEditRequisition("pending_approval")).toBe(true);
    expect(canEditRequisition("approved")).toBe(false);
    expect(canEditRequisition("closed")).toBe(false);

    // 2-step Fuel Company -> Filling Station naming & persistence
    expect(Array.from(DEFAULT_FUEL_COMPANIES)).toEqual([
      "ASAS",
      "OLYMPIC",
      "LAKE OIL",
      "TOTAL ENERGY",
    ]);
    expect(normalizeLegacyFuelStationName("ASAS FUEL")).toBe("ASAS");
    expect(normalizeLegacyFuelStationName("ASAS FUEL - Kibaha")).toBe("ASAS Kibaha");
    expect(normalizeLegacyFuelStationName("OLYMPIC FUEL")).toBe("OLYMPIC");
    expect(normalizeLegacyFuelStationName("OLYIMPIC FUEL Iringa")).toBe("OLYMPIC Iringa");

    expect(formatFuelStationForCompany("ASAS", "Kibaha")).toBe("ASAS Kibaha");
    expect(formatFuelStationForCompany("ASAS", "ASAS Iringa")).toBe("ASAS Iringa");
    expect(parseFuelCompanyAndStation("ASAS Kibaha")).toEqual({
      company: "ASAS",
      branch: "Kibaha",
      fullStation: "ASAS Kibaha",
    });
    expect(doesStationBelongToCompany("ASAS Kibaha", "ASAS")).toBe(true);
    expect(doesStationBelongToCompany("ASAS Iringa", "ASAS")).toBe(true);
    expect(doesStationBelongToCompany("OLYMPIC Kibaha", "ASAS")).toBe(false);
    expect(doesStationBelongToCompany("ASAS Iringa", "ASAS Kibaha")).toBe(false);

    deleteCustomFuelStation("ASAS Makambako");
    const addedBranch = saveCustomFuelStationForCompany("ASAS", "Makambako");
    expect(addedBranch).toBe("ASAS Makambako");
    expect(getSavedFuelStationsForCompany("ASAS")).toContain("ASAS Makambako");
    expect(getSavedFuelStationsForCompany("ASAS")).toContain("ASAS Kibaha");
    expect(getSavedFuelStationsForCompany("ASAS")).toContain("ASAS Iringa");
    // Duplicate branch under same company returns canonical name
    expect(saveCustomFuelStationForCompany("ASAS", "asas makambako")).toBe("ASAS Makambako");
    expect(() => saveCustomFuelStationForCompany("ASAS", "   ")).toThrow();
    deleteCustomFuelStation("ASAS Makambako");

    // Service-level guard: creating with submitForApproval=true and empty station MUST reject
    await expect(
      createFuelRequisition(
        "org-test",
        {
          machine_id: "m-1",
          truck_registration: "T 445 DKA",
          driver_name: "Juma Hassan",
          fuel_type: "Diesel",
          filling_station: "   ",
          requested_litres: 300,
          pump_price: 3150,
          currency: "TZS",
          submitForApproval: true,
        },
        { name: "Ops Officer" }
      )
    ).rejects.toThrow(/Fuel Station is required/i);

    // Service-level guard: submitting an existing draft without a station MUST reject
    await expect(
      submitFuelRequisition(
        {
          id: "req-no-station",
          status: "draft",
          filling_station: "",
          audit_trail: [],
        } as unknown as FuelRequisitionRecord,
        { name: "Ops Officer" }
      )
    ).rejects.toThrow(/Fuel Station is required/i);
  });
});
