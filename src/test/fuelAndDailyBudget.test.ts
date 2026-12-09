import { describe, it, expect } from "vitest";
import { convertToTzs, DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";
import { computeFuelPeriodRange, buildFuelCostReport } from "@/lib/fuelReportUtils";
import {
  BUDGET_EXCEL_HEADERS,
  suggestExpenseCode,
  computeDailyBudgetSettlement,
  computeBudgetApprovalSummary,
  normalizeBudgetApprovalStatus,
  canPayBudgetEntry,
  validateBudgetRejectionReason,
  groupDailyBudgetsForApproval,
  buildDailyBudgetPeriodSummary,
  getDailyBudgetReportRange,
  computeBudgetRollupOverview,
  buildBudgetPeriodSummaryXlsx,
  parseBudgetMoneyValue,
  parseBudgetImportGrid,
  buildBudgetLedgerXlsx,
  buildBudgetImportTemplateXlsx,
} from "@/lib/dailyBudgetUtils";
import {
  DEFAULT_FUEL_COMPANIES,
  normalizeLegacyFuelStationName,
  formatFuelStationForCompany,
  parseFuelCompanyAndStation,
  doesStationBelongToCompany,
  saveCustomFuelStationForCompany,
  getSavedFuelStationsForCompany,
  deleteCustomFuelStation,
} from "@/services/customerService";
import { canManageBudgetApprovals } from "@/services/dailyBudgetApprovalService";
import { computePaginationSlice } from "@/components/ui/data-pagination";
import {
  buildStructuredLongListPdf,
  computeProportionalColumnWidths,
} from "@/lib/longListPdf";
import { parseXlsxGrid } from "@/lib/spreadsheetParser";
import {
  extractDriverOrderAutofill,
  generateNextOrderNumber,
} from "@/services/customerOrderRequestService";

describe("Multi-currency conversion to TZS", () => {
  it("keeps TZS/TSH unchanged and converts USD/ZMW/KES accurately", () => {
    expect(convertToTzs(450000, "TZS")).toBe(450000);
    expect(convertToTzs(300000, "Tsh")).toBe(300000);
    expect(convertToTzs(500, "USD")).toBe(500 * DEFAULT_USD_TO_TZS_RATE);
    expect(convertToTzs(500, "USD", 2700)).toBe(1350000);
    // 130 KES = 1 USD -> 2600 TZS
    expect(convertToTzs(1300, "KES", 2600)).toBe(26000);
    expect(convertToTzs(0, "USD")).toBe(0);
  });
});

describe("Weekly / Monthly / Yearly Fuel Cost Report", () => {
  const machines = [
    { id: "m1", name: "Howo A7", plate_number: "T 101 AAA" },
    { id: "m2", name: "Scania R450", plate_number: "T 202 BBB" },
  ];

  const logs = [
    {
      id: "l1",
      machine_id: "m1",
      recorded_at: "2026-12-02", // Wednesday in week 2026-11-30 .. 2026-12-06
      fuel_litres: 300,
      fuel_cost: 900000,
      currency: "TZS",
      station: "ASAS FUEL",
      odometer: 120000,
      notes: "[Trip: Dar es Salaam to Lubumbashi]",
    },
    {
      id: "l2",
      machine_id: "m2",
      recorded_at: "2026-12-04", // Friday in same week
      fuel_litres: 200,
      fuel_cost: 250,
      currency: "USD", // 250 * 2600 = 650,000 TZS
      station: "OLYMPIC FUEL",
      odometer: 85000,
    },
    {
      id: "l3",
      machine_id: "m1",
      recorded_at: "2026-12-20", // Later in December (same month, different week)
      fuel_litres: 400,
      fuel_cost: 1200000,
      currency: "TZS",
      station: "ASAS FUEL",
      odometer: 121500,
    },
    {
      id: "l4",
      machine_id: "m2",
      recorded_at: "2026-06-15", // Earlier in 2026 (same year, different month)
      fuel_litres: 500,
      fuel_cost: 1500000,
      currency: "TZS",
      station: "LAKE OIL",
      odometer: 70000,
    },
  ];

  it("computes inclusive Monday-Sunday weekly range", () => {
    const range = computeFuelPeriodRange("weekly", { weekDate: "2026-12-04" });
    expect(range.startDate).toBe("2026-11-30");
    expect(range.endDate).toBe("2026-12-06");
  });

  it("computes monthly and yearly ranges accurately", () => {
    const monthly = computeFuelPeriodRange("monthly", { monthValue: "2026-02" });
    expect(monthly.startDate).toBe("2026-02-01");
    expect(monthly.endDate).toBe("2026-02-28");

    const yearly = computeFuelPeriodRange("yearly", { yearValue: "2026" });
    expect(yearly.startDate).toBe("2026-01-01");
    expect(yearly.endDate).toBe("2026-12-31");
  });

  it("aggregates weekly, monthly, and yearly totals with USD-to-TZS conversion and filters", () => {
    const weekly = buildFuelCostReport(logs, machines, {
      period: "weekly",
      weekDate: "2026-12-04",
      usdToTzsRate: 2600,
    });
    expect(weekly.refillCount).toBe(2);
    expect(weekly.totalLitres).toBe(500);
    expect(weekly.totalCostTzs).toBe(900000 + 650000);
    // Weekly breakdown normalizes legacy "ASAS FUEL" -> "ASAS" & "OLYMPIC FUEL" -> "OLYMPIC"
    expect(weekly.byStation[0].station).toBe("ASAS");
    expect(weekly.byCompany[0].company).toBe("ASAS");

    const monthly = buildFuelCostReport(logs, machines, {
      period: "monthly",
      monthValue: "2026-12",
      usdToTzsRate: 2600,
    });
    expect(monthly.refillCount).toBe(3);
    expect(monthly.totalLitres).toBe(900);
    expect(monthly.totalCostTzs).toBe(900000 + 650000 + 1200000);

    const yearly = buildFuelCostReport(logs, machines, {
      period: "yearly",
      yearValue: "2026",
      usdToTzsRate: 2600,
    });
    expect(yearly.refillCount).toBe(4);
    expect(yearly.totalCostTzs).toBe(900000 + 650000 + 1200000 + 1500000);

    // Filter by station / filling company
    const asasOnly = buildFuelCostReport(logs, machines, {
      period: "yearly",
      yearValue: "2026",
      station: "ASAS FUEL",
    });
    expect(asasOnly.refillCount).toBe(2);
    expect(asasOnly.totalCostTzs).toBe(2100000);

    // Custom date range + All Time period + case-insensitive filling company match
    const customRange = computeFuelPeriodRange("custom", {
      customStartDate: "2026-12-01",
      customEndDate: "2026-12-10",
    });
    expect(customRange.startDate).toBe("2026-12-01");
    expect(customRange.endDate).toBe("2026-12-10");
    expect(customRange.fileSlug).toBe("custom_2026-12-01_to_2026-12-10");

    const customOlympic = buildFuelCostReport(logs, machines, {
      period: "custom",
      customStartDate: "2026-11-01",
      customEndDate: "2026-12-31",
      station: "olympic fuel",
      usdToTzsRate: 2600,
    });
    expect(customOlympic.refillCount).toBe(1);
    expect(customOlympic.totalCostTzs).toBe(650000);

    const allTimeLakeOil = buildFuelCostReport(logs, machines, {
      period: "all",
      station: "lake oil",
      usdToTzsRate: 2600,
    });
    expect(allTimeLakeOil.range.fileSlug).toBe("all_time");
    expect(allTimeLakeOil.refillCount).toBe(1);
    expect(allTimeLakeOil.totalCostTzs).toBe(1500000);

    const allTime = buildFuelCostReport(logs, machines, {
      period: "all",
      usdToTzsRate: 2600,
    });
    expect(allTime.range.fileSlug).toBe("all_time");
    expect(allTime.refillCount).toBe(4);
  });

  it("groups multi-branch ASAS & OLYMPIC stations under their Fuel Company while keeping exact station names", () => {
    const branchLogs = [
      {
        id: "b1",
        machine_id: "m1",
        recorded_at: "2026-12-03",
        fuel_litres: 350,
        fuel_cost: 1050000,
        currency: "TZS",
        station: "ASAS Kibaha",
      },
      {
        id: "b2",
        machine_id: "m2",
        recorded_at: "2026-12-05",
        fuel_litres: 400,
        fuel_cost: 1240000,
        currency: "TZS",
        station: "ASAS Iringa",
      },
      {
        id: "b3",
        machine_id: "m1",
        recorded_at: "2026-12-06",
        fuel_litres: 250,
        fuel_cost: 775000,
        currency: "TZS",
        station: "OLYMPIC Kibaha",
      },
    ];

    // Picking report for company "ASAS" includes BOTH ASAS Kibaha & ASAS Iringa with exact station names
    const asasReport = buildFuelCostReport(branchLogs, machines, {
      period: "monthly",
      monthValue: "2026-12",
      company: "ASAS",
    });
    expect(asasReport.refillCount).toBe(2);
    expect(asasReport.totalLitres).toBe(750);
    expect(asasReport.totalCostTzs).toBe(2290000);
    expect(asasReport.byCompany).toHaveLength(1);
    expect(asasReport.byCompany[0].company).toBe("ASAS");
    expect(asasReport.byCompany[0].stationCount).toBe(2);
    expect(asasReport.byStation.map((s) => s.station)).toEqual(["ASAS Iringa", "ASAS Kibaha"]);
    expect(asasReport.transactions.map((t) => ({ company: t.company, station: t.station }))).toEqual([
      { company: "ASAS", station: "ASAS Iringa" },
      { company: "ASAS", station: "ASAS Kibaha" },
    ]);

    // Drilling down to specific branch "ASAS Kibaha" returns only that branch
    const kibahaOnly = buildFuelCostReport(branchLogs, machines, {
      period: "monthly",
      monthValue: "2026-12",
      company: "ASAS",
      station: "ASAS Kibaha",
    });
    expect(kibahaOnly.refillCount).toBe(1);
    expect(kibahaOnly.transactions[0].station).toBe("ASAS Kibaha");
  });
});

describe("Daily Budget Expenses Codes & Dual-Currency Settlement", () => {
  it("maps budget categories to crisp expense codes", () => {
    expect(suggestExpenseCode("Fuel & Lubricants")).toBe("EXP-FUEL");
    expect(suggestExpenseCode("Driver & Turnboy Posho")).toBe("EXP-POSHO");
    expect(suggestExpenseCode("Border Clearance & Transit")).toBe("EXP-BORDER");
    expect(suggestExpenseCode("Workshop & Repairs")).toBe("EXP-REP");
    expect(suggestExpenseCode("Unknown Custom")).toBe("EXP-OTHER");
  });

  it("computes unpaid, partial, and paid statuses cleanly in Tsh and USD", () => {
    const paidBoth = computeDailyBudgetSettlement({
      amount_tzs: 300000,
      paid_tzs: 300000,
      amount_usd: 500,
      paid_usd: 500,
    });
    expect(paidBoth.balanceTzs).toBe(0);
    expect(paidBoth.balanceUsd).toBe(0);
    expect(paidBoth.paidStatus).toBe("paid");

    const partialMixed = computeDailyBudgetSettlement({
      amount_tzs: 300000,
      paid_tzs: 300000,
      amount_usd: 500,
      paid_usd: 200,
    });
    expect(partialMixed.balanceTzs).toBe(0);
    expect(partialMixed.balanceUsd).toBe(300);
    expect(partialMixed.paidStatus).toBe("partial");

    const unpaid = computeDailyBudgetSettlement({
      amount_tzs: 1000000,
      paid_tzs: 0,
      amount_usd: 0,
      paid_usd: 0,
    });
    expect(unpaid.balanceTzs).toBe(1000000);
    expect(unpaid.paidStatus).toBe("unpaid");
  });

  it("compiles Monthly and Yearly total reports directly from Daily Budget lines", () => {
    const rows = [
      {
        id: "b1",
        budget_date: "2026-12-01",
        description: "Diesel top-up ASAS FUEL",
        expenses_code: "EXP-FUEL",
        amount_tzs: 1000000,
        paid_tzs: 1000000,
        amount_usd: 0,
        paid_usd: 0,
      },
      {
        id: "b2",
        budget_date: "2026-12-04",
        description: "Dar to SA Route Posho",
        expenses_code: "EXP-POSHO",
        amount_tzs: 300000,
        paid_tzs: 300000,
        amount_usd: 500,
        paid_usd: 200,
      },
      {
        id: "b3",
        budget_date: "2026-06-15",
        description: "Tunduma Border Clearance",
        expenses_code: "EXP-BORDER",
        amount_tzs: 0,
        paid_tzs: 0,
        amount_usd: 450,
        paid_usd: 450,
      },
    ];

    const decSummary = buildDailyBudgetPeriodSummary(rows, {
      period: "monthly",
      monthValue: "2026-12",
    });
    expect(decSummary.entryCount).toBe(2);
    expect(decSummary.totals.amountTzs).toBe(1300000);
    expect(decSummary.totals.paidTzs).toBe(1300000);
    expect(decSummary.totals.balanceTzs).toBe(0);
    expect(decSummary.totals.amountUsd).toBe(500);
    expect(decSummary.totals.paidUsd).toBe(200);
    expect(decSummary.totals.balanceUsd).toBe(300);
    expect(decSummary.byTimeBucket.length).toBe(2);

    const annualSummary = buildDailyBudgetPeriodSummary(rows, {
      period: "yearly",
      yearValue: "2026",
    });
    expect(annualSummary.entryCount).toBe(3);
    expect(annualSummary.byTimeBucket.length).toBe(12); // Jan - Dec
    expect(annualSummary.totals.amountTzs).toBe(1300000);
    expect(annualSummary.totals.amountUsd).toBe(950);
    expect(annualSummary.totals.paidUsd).toBe(650);
    expect(annualSummary.totals.balanceUsd).toBe(300);
  });

  it("parses formatted currency strings and round-trips Budget Request Details Excel (.xlsx) cleanly", () => {
    expect(parseBudgetMoneyValue("Tsh 1,050,000")).toBe(1050000);
    expect(parseBudgetMoneyValue("$450.50")).toBe(450.5);
    expect(parseBudgetMoneyValue("220,000/-")).toBe(220000);
    expect(parseBudgetMoneyValue("-")).toBe(0);

    // Exact column order: DESCRIPTION -> EXPENSES FOR -> EXPENSES CODE -> REQUESTED BY -> ...
    expect(BUDGET_EXCEL_HEADERS[0]).toBe("DESCRIPTION");
    expect(BUDGET_EXCEL_HEADERS[1]).toBe("EXPENSES FOR");
    expect(BUDGET_EXCEL_HEADERS[2]).toBe("EXPENSES CODE");
    expect(BUDGET_EXCEL_HEADERS[3]).toBe("REQUESTED BY");

    const exportedEntries = [
      {
        id: "e1",
        budget_date: "2026-12-07",
        description: "Diesel 400L - ASAS FUEL",
        expenses_for: "Truck T 482 DXK — Dar to Lubumbashi",
        expenses_code: "EXP-FUEL",
        requested_by: "Fleet Operations",
        truck_no: "T 482 DXK",
        category: "Fuel & Lubricants",
        amount_tzs: 1200000,
        paid_tzs: 1200000,
        amount_usd: 0,
        paid_usd: 0,
        received_by: "ASAS FUEL",
        notes: "Urgent dispatch",
      },
      {
        id: "e2",
        budget_date: "2026-12-07",
        description: "Kasumbalesa Border Clearance",
        expenses_for: "Border Transit — Truck T 915 DBM",
        expenses_code: "EXP-BORDER",
        requested_by: "Dispatch Lead",
        truck_no: "T 915 DBM",
        category: "Border Clearance & Transit",
        amount_tzs: 0,
        paid_tzs: 0,
        amount_usd: 520,
        paid_usd: 200,
        received_by: "Border Clearing Agent",
      },
    ];

    // Export live entries (including group banner Row 1 + DAILY TOTALS footer row)
    const xlsxBytes = buildBudgetLedgerXlsx(exportedEntries, {
      date: "2026-12-07",
      organisationName: "LOGISTIXWARE",
      includeTotalsRow: true,
    });
    expect(xlsxBytes.byteLength).toBeGreaterThan(500);

    // Re-import the exact exported Excel workbook and verify round-trip fidelity
    const grid = parseXlsxGrid(xlsxBytes);
    expect(grid[1][0]).toBe("DESCRIPTION");
    expect(grid[1][1]).toBe("EXPENSES FOR");
    expect(grid[1][2]).toBe("EXPENSES CODE");
    expect(grid[1][3]).toBe("REQUESTED BY");

    const parsed = parseBudgetImportGrid(grid, "2026-12-07", "Finance Officer");

    expect(parsed.headerRowIndex).toBe(1); // Skipped group banner row 0
    expect(parsed.items.length).toBe(2); // Skipped DAILY TOTALS footer row!
    expect(parsed.skippedCount).toBe(1);
    expect(parsed.items[0].description).toBe("Diesel 400L - ASAS FUEL");
    expect(parsed.items[0].expenses_for).toBe("Truck T 482 DXK — Dar to Lubumbashi");
    expect(parsed.items[0].amount_tzs).toBe(1200000);
    expect(parsed.items[0].balance_tzs).toBe(0);
    expect(parsed.items[1].expenses_for).toBe("Border Transit — Truck T 915 DBM");
    expect(parsed.items[1].expenses_code).toBe("EXP-BORDER");
    expect(parsed.items[1].amount_usd).toBe(520);
    expect(parsed.items[1].paid_usd).toBe(200);
    expect(parsed.items[1].balance_usd).toBe(320);

    // Template workbook also parses cleanly with EXPENSES FOR right after DESCRIPTION
    const tplBytes = buildBudgetImportTemplateXlsx("2026-12-07");
    const tplGrid = parseXlsxGrid(tplBytes);
    expect(tplGrid[1][0]).toBe("DESCRIPTION");
    expect(tplGrid[1][1]).toBe("EXPENSES FOR");
    expect(tplGrid[1][2]).toBe("EXPENSES CODE");
    const tplParsed = parseBudgetImportGrid(tplGrid, "2026-12-07");
    expect(tplParsed.items.length).toBe(2);
    expect(tplParsed.items[0].expenses_for).toBe("Truck T 482 DXK — Dar to Lubumbashi");
  });

  it("rolls up Daily Budgets into Weekly (Mon-Sun), Monthly (with week buckets), and Yearly totals", () => {
    // 2026-12-07 is Monday; 2026-12-13 is Sunday
    const wkRange = getDailyBudgetReportRange("weekly", { weekDate: "2026-12-09" });
    expect(wkRange.startDate).toBe("2026-12-07");
    expect(wkRange.endDate).toBe("2026-12-13");

    const rows = [
      // Selected day (Tue Dec 08)
      { id: "d1", budget_date: "2026-12-08", description: "Fuel Day 2", expenses_code: "EXP-FUEL", amount_tzs: 500000, paid_tzs: 500000, amount_usd: 100, paid_usd: 100 },
      // Same week (Thu Dec 10)
      { id: "d2", budget_date: "2026-12-10", description: "Posho Day 4", expenses_code: "EXP-POSHO", amount_tzs: 300000, paid_tzs: 300000, amount_usd: 50, paid_usd: 0 },
      // Earlier week in same month (Wed Dec 02)
      { id: "d3", budget_date: "2026-12-02", description: "Tyres Week 1", expenses_code: "EXP-TYRE", amount_tzs: 1200000, paid_tzs: 600000, amount_usd: 0, paid_usd: 0 },
      // Earlier month in same year (May 14)
      { id: "d4", budget_date: "2026-05-14", description: "Border May", expenses_code: "EXP-BORDER", amount_tzs: 0, paid_tzs: 0, amount_usd: 400, paid_usd: 400 },
    ];

    const overview = computeBudgetRollupOverview(rows, "2026-12-08");
    // Daily = Dec 08 only
    expect(overview.daily.amountTzs).toBe(500000);
    expect(overview.daily.amountUsd).toBe(100);
    expect(overview.daily.entryCount).toBe(1);
    // Weekly = Dec 07..Dec 13 (d1 + d2)
    expect(overview.weekly.amountTzs).toBe(800000);
    expect(overview.weekly.amountUsd).toBe(150);
    expect(overview.weekly.activeDaysCount).toBe(2);
    // Monthly = Dec 01..Dec 31 (d1 + d2 + d3)
    expect(overview.monthly.amountTzs).toBe(2000000);
    expect(overview.monthly.amountUsd).toBe(150);
    expect(overview.monthly.activeDaysCount).toBe(3);
    // Yearly = Jan 01..Dec 31 (d1 + d2 + d3 + d4)
    expect(overview.yearly.amountTzs).toBe(2000000);
    expect(overview.yearly.amountUsd).toBe(550);
    expect(overview.yearly.activeDaysCount).toBe(4);

    // Weekly summary pre-seeds all 7 days (Mon..Sun) and exports valid .xlsx
    const weeklySummary = buildDailyBudgetPeriodSummary(rows, { period: "weekly", weekDate: "2026-12-08" });
    expect(weeklySummary.byTimeBucket.length).toBe(7);
    expect(weeklySummary.totals.amountTzs).toBe(800000);
    const weeklyXlsx = buildBudgetPeriodSummaryXlsx(weeklySummary, "LOGISTIXWARE");
    expect(weeklyXlsx.byteLength).toBeGreaterThan(500);

    // Monthly summary includes week-by-week rollup buckets
    const monthlySummary = buildDailyBudgetPeriodSummary(rows, { period: "monthly", monthValue: "2026-12" });
    expect(monthlySummary.byWeekBucket?.length).toBe(2);
  });
});

describe("Customer Order Request Driver Auto-Fill & Order Numbering", () => {
  it("auto-fills driver full name, license number, passport, and phone from Driver Management", () => {
    const filled = extractDriverOrderAutofill({
      id: "drv-1",
      organisation_id: "org-1",
      full_name: "Juma Ramadhan Ally",
      phone: "+255 712 345 678",
      status: "active",
      notes: null,
      photo_url: null,
      email: null,
      license_number: "TZ-DL-449912",
      licence_number: "TZ-DL-449912",
      licence_class: "E",
      licence_expiry: "2028-01-01",
      medical_expiry: null,
      nida_number: null,
      passport_number: "TAE992841",
      other_id_type: null,
      other_id_number: null,
      next_of_kin_name: null,
      next_of_kin_relation: null,
      next_of_kin_phone: null,
      next_of_kin_nida: null,
      user_notes: null,
    } as any);

    expect(filled).toEqual({
      driver_id: "drv-1",
      driver_full_name: "Juma Ramadhan Ally",
      driver_license_number: "TZ-DL-449912",
      driver_passport: "TAE992841",
      driver_phone: "+255 712 345 678",
    });
  });

  it("generates sequential COR-YYYY-NNNN reference numbers", () => {
    expect(generateNextOrderNumber([], "2026-12-07")).toBe("COR-2026-0001");
    expect(
      generateNextOrderNumber(
        [{ order_number: "COR-2026-0001" }, { order_number: "COR-2026-0005" }],
        "2026-12-07"
      )
    ).toBe("COR-2026-0006");
  });
});

describe("Daily Budget Management Approval Workflow (Accept / Reject + Reason Not to Pay)", () => {
  it("normalizes approval statuses, requires a mandatory reason not to pay, and blocks paying rejected lines", () => {
    expect(normalizeBudgetApprovalStatus(undefined)).toBe("draft");
    expect(normalizeBudgetApprovalStatus("pending_approval")).toBe("pending_approval");
    expect(normalizeBudgetApprovalStatus("approved")).toBe("approved");
    expect(normalizeBudgetApprovalStatus("rejected")).toBe("rejected");

    expect(() => validateBudgetRejectionReason("")).toThrow();
    expect(() => validateBudgetRejectionReason("  ")).toThrow();
    expect(validateBudgetRejectionReason("  Missing supporting quotation  ")).toBe(
      "Missing supporting quotation"
    );

    expect(canPayBudgetEntry({ approval_status: "approved" })).toBe(true);
    expect(canPayBudgetEntry({ approval_status: "draft" })).toBe(true);
    expect(canPayBudgetEntry({ approval_status: "rejected" })).toBe(false);

    // Only Management roles (Owner / GM / Manager / Admin) can accept/reject budget payments
    expect(canManageBudgetApprovals({ isOwner: true })).toBe(true);
    expect(canManageBudgetApprovals({ isManager: true })).toBe(true);
    expect(canManageBudgetApprovals({ position: "General Manager" })).toBe(true);
    expect(canManageBudgetApprovals({ role: "accountant", departmentScope: "finance" })).toBe(false);
    expect(canManageBudgetApprovals({ role: "viewer", departmentScope: "fleet_operations" })).toBe(false);
  });

  it("summarizes Approved to Pay vs Rejected (Do Not Pay) totals and groups batches for Management", () => {
    const entries = [
      {
        id: "e1",
        budget_date: "2026-12-09",
        description: "Fuel top-up T 482 DXK",
        amount_tzs: 1000000,
        amount_usd: 0,
        approval_status: "approved" as const,
        submitted_by_name: "Amina Accountant",
        submitted_for_approval_at: "2026-12-09T08:00:00Z",
      },
      {
        id: "e2",
        budget_date: "2026-12-09",
        description: "Unverified extra workshop quote",
        amount_tzs: 450000,
        amount_usd: 100,
        approval_status: "rejected" as const,
        rejection_reason: "Over budget — bring 2nd quotation",
        submitted_by_name: "Amina Accountant",
        submitted_for_approval_at: "2026-12-09T08:05:00Z",
      },
      {
        id: "e3",
        budget_date: "2026-12-09",
        description: "Driver route posho",
        amount_tzs: 250000,
        amount_usd: 200,
        approval_status: "draft" as const,
      },
      {
        id: "e4",
        budget_date: "2026-12-08",
        description: "Border clearance fee",
        amount_tzs: 0,
        amount_usd: 350,
        approval_status: "pending_approval" as const,
        submitted_by_name: "Amina Accountant",
        submitted_for_approval_at: "2026-12-08T10:00:00Z",
      },
    ];

    const summary = computeBudgetApprovalSummary(entries);
    expect(summary.approvedCount).toBe(1);
    expect(summary.approvedTzs).toBe(1000000);
    expect(summary.rejectedCount).toBe(1);
    expect(summary.rejectedTzs).toBe(450000);
    expect(summary.rejectedUsd).toBe(100);
    expect(summary.pendingCount).toBe(1);
    expect(summary.pendingUsd).toBe(350);
    expect(summary.draftCount).toBe(1);

    // Grouping excludes drafts, sorts pending batches first, and flags partially_approved cleanly
    const batches = groupDailyBudgetsForApproval(entries);
    expect(batches).toHaveLength(2);
    expect(batches[0].budgetDate).toBe("2026-12-08");
    expect(batches[0].overallStatus).toBe("pending_approval");
    expect(batches[1].budgetDate).toBe("2026-12-09");
    expect(batches[1].overallStatus).toBe("partially_approved");
    expect(batches[1].entries).toHaveLength(2); // Draft e3 excluded
  });
});

describe("System-Wide Long-List Pagination & Multi-Page Vector PDF Engine", () => {
  it("slices long datasets cleanly, clamps out-of-range pages, and supports All mode", () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({ id: i + 1 }));

    const page1 = computePaginationSlice(rows, 1, 25);
    expect(page1.totalPages).toBe(6);
    expect(page1.startIndex).toBe(1);
    expect(page1.endIndex).toBe(25);
    expect(page1.pageItems).toHaveLength(25);

    const clamped = computePaginationSlice(rows, 99, 25);
    expect(clamped.safePage).toBe(6);
    expect(clamped.startIndex).toBe(126);
    expect(clamped.endIndex).toBe(130);
    expect(clamped.pageItems).toHaveLength(5);

    const allMode = computePaginationSlice(rows, 1, 0);
    expect(allMode.totalPages).toBe(1);
    expect(allMode.pageItems).toHaveLength(130);
  });

  it("generates true multi-page vector PDFs for 120-row long lists with proportional column widths", () => {
    const columns = [
      { key: "idx", label: "#", weight: 0.5, align: "center" as const },
      { key: "description", label: "Description", weight: 2.5, bold: true },
      { key: "amount", label: "Amount (Tsh)", weight: 1.2, align: "right" as const },
      { key: "decision", label: "Decision & Reason", weight: 2.0 },
    ];
    const widths = computeProportionalColumnWidths(columns, 279);
    const sumWidth = widths.reduce((s, w) => s + w, 0);
    expect(sumWidth).toBeCloseTo(279, 5);

    const longRows = Array.from({ length: 120 }, (_, i) => ({
      tone: (i % 3 === 0 ? "rejected" : i % 2 === 0 ? "approved" : "default") as "default" | "approved" | "rejected",
      cells: {
        idx: i + 1,
        description: `Daily Budget Item #${i + 1} — Long corridor operational expense description`,
        amount: ((i + 1) * 25000).toLocaleString(),
        decision: i % 3 === 0 ? "DO NOT PAY: Exceeds budget cap" : "APPROVED TO PAY",
      },
    }));

    const pdf = buildStructuredLongListPdf({
      fileName: "Long_List_Test.pdf",
      orientation: "landscape",
      organisationName: "LOGISTIXWARE TANZANIA LIMITED",
      title: "LONG BUDGET REGISTER TEST",
      columns,
      rows: longRows,
      totalsRow: { description: "GRAND TOTAL (120 items)", amount: "181,500,000" },
      signatures: ["Accountant", "General Manager"],
    });

    // 120 rows must cleanly span multiple A4 landscape pages (never squished into 1 page!)
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(4);
  });
});

describe("Two-Step Fuel Company -> Filling Station (ASAS / OLYMPIC) & Company Report", () => {
  it("uses ASAS and OLYMPIC as canonical fuel companies and normalizes legacy labels", () => {
    expect(Array.from(DEFAULT_FUEL_COMPANIES)).toEqual([
      "ASAS",
      "OLYMPIC",
      "LAKE OIL",
      "TOTAL ENERGY",
    ]);

    expect(normalizeLegacyFuelStationName("ASAS FUEL")).toBe("ASAS");
    expect(normalizeLegacyFuelStationName("ASAS FUEL - Kibaha")).toBe("ASAS Kibaha");
    expect(normalizeLegacyFuelStationName("OLYMPIC FUEL")).toBe("OLYMPIC");
    expect(normalizeLegacyFuelStationName("OLYIMPIC FUEL")).toBe("OLYMPIC");
    expect(normalizeLegacyFuelStationName("OLYMPIC FUEL Iringa")).toBe("OLYMPIC Iringa");

    expect(formatFuelStationForCompany("ASAS", "Kibaha")).toBe("ASAS Kibaha");
    expect(formatFuelStationForCompany("ASAS", "ASAS Iringa")).toBe("ASAS Iringa");
    expect(formatFuelStationForCompany("OLYMPIC", "OLYMPIC - Mbeya")).toBe("OLYMPIC Mbeya");

    expect(parseFuelCompanyAndStation("ASAS Kibaha")).toEqual({
      company: "ASAS",
      branch: "Kibaha",
      fullStation: "ASAS Kibaha",
    });
    expect(parseFuelCompanyAndStation("ASAS Iringa")).toEqual({
      company: "ASAS",
      branch: "Iringa",
      fullStation: "ASAS Iringa",
    });

    expect(doesStationBelongToCompany("ASAS Kibaha", "ASAS")).toBe(true);
    expect(doesStationBelongToCompany("ASAS Iringa", "ASAS")).toBe(true);
    expect(doesStationBelongToCompany("ASAS FUEL", "ASAS")).toBe(true);
    expect(doesStationBelongToCompany("OLYMPIC Kibaha", "ASAS")).toBe(false);
    expect(doesStationBelongToCompany("ASAS Kibaha", "ASAS Iringa")).toBe(false);

    // Custom branch saved under ASAS appears in ASAS branch list
    deleteCustomFuelStation("ASAS Makambako");
    const saved = saveCustomFuelStationForCompany("ASAS", "Makambako");
    expect(saved).toBe("ASAS Makambako");
    expect(getSavedFuelStationsForCompany("ASAS")).toContain("ASAS Makambako");
    deleteCustomFuelStation("ASAS Makambako");
  });

  it("includes every branch station name (ASAS Kibaha, ASAS Iringa) when filtering Fuel Report by company ASAS", () => {
    const machines = [{ id: "m1", name: "Scania R500", plate_number: "T 445 DKA" }];
    const logs = [
      {
        id: "f1",
        machine_id: "m1",
        recorded_at: "2026-12-08",
        fuel_litres: 350,
        fuel_cost: 1050000,
        currency: "TZS",
        station: "ASAS Kibaha",
      },
      {
        id: "f2",
        machine_id: "m1",
        recorded_at: "2026-12-09",
        fuel_litres: 400,
        fuel_cost: 1240000,
        currency: "TZS",
        station: "ASAS Iringa",
      },
      {
        id: "f3",
        machine_id: "m1",
        recorded_at: "2026-12-09",
        fuel_litres: 200,
        fuel_cost: 620000,
        currency: "TZS",
        station: "OLYMPIC Kibaha",
      },
    ];

    const asasReport = buildFuelCostReport(logs, machines, {
      period: "all",
      company: "ASAS",
    });

    expect(asasReport.refillCount).toBe(2);
    expect(asasReport.totalLitres).toBe(750);
    expect(asasReport.totalCostTzs).toBe(2290000);
    expect(asasReport.byCompany).toHaveLength(1);
    expect(asasReport.byCompany[0].company).toBe("ASAS");
    expect(asasReport.byCompany[0].stationCount).toBe(2);

    // Both exact filling station names appear clearly in station breakdown & transactions!
    const stationNames = asasReport.byStation.map((s) => s.station);
    expect(stationNames).toContain("ASAS Kibaha");
    expect(stationNames).toContain("ASAS Iringa");
    expect(stationNames).not.toContain("OLYMPIC Kibaha");

    expect(asasReport.transactions.map((t) => t.station)).toEqual([
      "ASAS Iringa",
      "ASAS Kibaha",
    ]);
    expect(asasReport.transactions.every((t) => t.company === "ASAS")).toBe(true);
  });
});
