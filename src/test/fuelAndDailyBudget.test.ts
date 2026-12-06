import { describe, it, expect } from "vitest";
import { convertToTzs, DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";
import { computeFuelPeriodRange, buildFuelCostReport } from "@/lib/fuelReportUtils";
import {
  suggestExpenseCode,
  computeDailyBudgetSettlement,
  buildDailyBudgetPeriodSummary,
} from "@/lib/dailyBudgetUtils";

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
    expect(weekly.byStation[0].station).toBe("ASAS FUEL");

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
});
