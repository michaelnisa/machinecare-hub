import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  getHrEmployees,
  saveHrEmployee,
  getLeaveBalances,
  getStaffLoans,
  saveStaffLoan,
  getProbationEvaluations,
  saveProbationEvaluation,
  deleteProbationEvaluation,
  type HrEmployee,
  type ProbationEvaluation,
  type StaffLoanRecord,
} from "@/services/hrService";
import {
  getAllCorridors,
  saveCustomCorridor,
  deleteCustomCorridor,
  isBuiltInCorridor,
  hasCustomCorridorOverride,
  getSavedExchangeRates,
  saveExchangeRates,
  getActiveUsdToTzsRate,
  convertToTzs,
  resolveCorridorExpenseAmounts,
  DEFAULT_USD_TO_TZS_RATE,
} from "@/services/crossBorderCorridors";
import {
  CorridorExpenseCatalogDialog,
  type CorridorSelectionPayload,
} from "@/components/CorridorExpenseCatalogDialog";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe("HR Probation Clean Start (Non-Destructive to Other HR Data)", () => {
  const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";

  beforeEach(() => {
    localStorage.clear();
  });

  it("clears pre-existing probation list once while preserving employees, leaves, and loans", () => {
    // Seed existing HR employee & loan data + pre-existing probation record before clean reset flag
    const emp: HrEmployee = {
      id: "emp-real-1",
      organisation_id: orgId,
      employee_id: "EMP-2026-001",
      full_name: "Baraka Mwakasege",
      department: "Fleet Operations",
      designation: "Fleet Supervisor",
      employment_type: "permanent",
      location: "Dar-es-salaam",
      phone: "+255769882024",
      residential_address: "Mbezi Beach",
      date_of_joining: "2026-01-15",
      base_salary_tzs: 1500000,
      payment_method: "bank",
      status: "active",
      next_of_kin_1: {
        name: "Neema Mwakasege",
        relation: "Spouse",
        phone: "+255712000111",
        address: "Mbezi Beach",
      },
      created_at: new Date().toISOString(),
    };
    saveHrEmployee(orgId, emp);

    const loan: StaffLoanRecord = {
      id: "loan-real-1",
      loan_reference: "LN-2026-001",
      employee_id: "EMP-2026-001",
      employee_name: "Baraka Mwakasege",
      department: "Fleet Operations",
      designation: "Fleet Supervisor",
      basic_salary_tzs: 1500000,
      loan_amount_tzs: 600000,
      repayment_period_months: 3,
      monthly_deduction_tzs: 200000,
      purpose_of_loan: "School fees",
      status: "approved_active",
      created_at: new Date().toISOString(),
    };
    saveStaffLoan(orgId, loan);

    // Simulate stale probation list created prior to the clean reset
    localStorage.setItem(
      `mc_hr_probations_${orgId}`,
      JSON.stringify([{ id: "old-prb-1", employee_name: "Old Listed Person" }])
    );
    localStorage.removeItem(`mc_hr_probation_clean_v1_${orgId}`);

    // Reading probations performs the one-time Probation-only clean reset
    expect(getProbationEvaluations(orgId)).toEqual([]);

    // Other HR data remains 100% intact!
    expect(getHrEmployees(orgId).find((e) => e.id === "emp-real-1")).toBeDefined();
    expect(getLeaveBalances(orgId).length).toBeGreaterThan(0);
    expect(getStaffLoans(orgId).find((l) => l.id === "loan-real-1")).toBeDefined();

    // Now HR starts a brand-new probation and can edit & delete it
    const newPrb: ProbationEvaluation = {
      id: "prb-fresh-1",
      evaluation_number: "PRB-2026-001",
      employee_id: "DRV-101",
      employee_name: "Hassan Selemani",
      job_title: "Commercial Fleet Driver",
      department: "Fleet Operations",
      probation_start_date: "2026-12-15",
      probation_end_date: "2027-03-15",
      section_2_self_assessment: { key_achievements: "", challenges_encountered: "" },
      section_3_supervisor_evaluation: {
        job_knowledge_rating: "Satisfactory",
        quality_of_work_rating: "Satisfactory",
        attendance_rating: "Satisfactory",
        teamwork_rating: "Satisfactory",
        recommendation: "Confirm Appointment (Permanent)",
        supervisor_comments: "",
        supervisor_name: "",
      },
      section_4_hr_review: { hr_officer_name: "", compliance_comments: "" },
      section_5_ceo_approval: { ceo_name: "", final_decision: "Pending", ceo_comments: "" },
      status: "under_review",
      created_at: new Date().toISOString(),
    };

    saveProbationEvaluation(orgId, newPrb);
    expect(getProbationEvaluations(orgId).length).toBe(1);
    expect(getProbationEvaluations(orgId)[0].employee_name).toBe("Hassan Selemani");

    deleteProbationEvaluation(orgId, "prb-fresh-1");
    expect(getProbationEvaluations(orgId)).toEqual([]);
  });
});

describe("Cross-Border Corridors, Exact Posho Math, Exchange Rates & Trip Integration", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps native TZS Posho exact (800,000 TZS — zero 799,994 rounding drift) and persists exchange rates", () => {
    const kyela = getAllCorridors().find((c) => c.id === "kyela_rwanda")!;
    const poshoItem = kyela.expenses[0];
    const resolved = resolveCorridorExpenseAmounts(poshoItem);
    expect(resolved.amountTzs).toBe(800000);

    expect(getActiveUsdToTzsRate()).toBe(DEFAULT_USD_TO_TZS_RATE);
    saveExchangeRates({ TZS: 2700, RWF: 1400 });
    expect(getActiveUsdToTzsRate()).toBe(2700);
    expect(getSavedExchangeRates().RWF).toBe(1400);
    expect(convertToTzs(100, "USD")).toBe(270000);
  });

  it("allows editing a built-in corridor without duplicating it and resetting back to default", () => {
    const baseCount = getAllCorridors().length;
    const kyela = getAllCorridors().find((c) => c.id === "kyela_rwanda")!;
    expect(isBuiltInCorridor(kyela.id)).toBe(true);

    saveCustomCorridor({
      ...kyela,
      defaultFreightAmount: 3400,
      defaultFreightCurrency: "USD",
    });

    const afterEdit = getAllCorridors();
    expect(afterEdit.length).toBe(baseCount);
    expect(hasCustomCorridorOverride("kyela_rwanda")).toBe(true);
    expect(afterEdit.find((c) => c.id === "kyela_rwanda")?.defaultFreightAmount).toBe(3400);

    deleteCustomCorridor("kyela_rwanda");
    expect(hasCustomCorridorOverride("kyela_rwanda")).toBe(false);
    expect(getAllCorridors().find((c) => c.id === "kyela_rwanda")?.defaultFreightAmount).toBeUndefined();
  });

  it("renders CorridorExpenseCatalogDialog and passes Posho tier, ticked border fees, and saved rate to Trip", () => {
    let capturedPayload: CorridorSelectionPayload | undefined;

    render(
      <CorridorExpenseCatalogDialog
        open={true}
        onOpenChange={() => {}}
        onSelectCorridor={(_c, details) => {
          capturedPayload = details;
        }}
      />
    );

    expect(
      screen.getByText(/Cross-Border Corridors, Posho & Exchange Rates/i)
    ).toBeInTheDocument();

    // Switch to Dar es Salaam → Eswatini → Uganda (multi-tier Posho 450,000 or 300,000 + $500 USD)
    const eswatiniUgBtn = screen.getByRole("button", {
      name: /Dar es Salaam → Eswatini → Uganda/i,
    });
    fireEvent.click(eswatiniUgBtn);

    // Choose TZS 300,000 Posho tier
    const tier300Btn = screen.getByRole("button", { name: /^TZS 300,000$/i });
    fireEvent.click(tier300Btn);

    // Select all optional border fees
    const selectAllBtn = screen.getByRole("button", { name: /Select All/i });
    fireEvent.click(selectAllBtn);

    // Apply route to Trip
    const useInTripBtn = screen.getByRole("button", { name: /Use Route in Trip/i });
    fireEvent.click(useInTripBtn);

    expect(capturedPayload).toBeDefined();
    expect(capturedPayload?.corridor.id).toBe("dar_eswatini_uganda");
    expect(capturedPayload?.selectedPoshoTzs).toBe(300000);
    expect((capturedPayload?.selectedOptionalExpenseIds || []).length).toBeGreaterThan(0);
    expect(capturedPayload?.exchangeRateTzs).toBe(2600);
  });
});
