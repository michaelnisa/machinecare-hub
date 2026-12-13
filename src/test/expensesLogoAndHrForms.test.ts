import { describe, it, expect } from "vitest";
import {
  STANDARD_EXPENSE_CATEGORIES,
  STANDARD_EXPENSE_CODES,
  normalizeExpensesCode,
  composeExpenseNotes,
  parseExpenseNotes,
  formatExpenseCategoryLabel,
  getReceiptTypeForExpenseCategory,
  getKpiBucketForExpenseCategory,
} from "@/lib/expenseCategories";
import {
  EXPENSE_CODE_PRESETS,
  suggestExpenseCode,
  parseBudgetImportGrid,
  buildDailyBudgetPeriodSummary,
} from "@/lib/dailyBudgetUtils";
import { BUDGET_CATEGORIES } from "@/components/finance/DailyBudgetLedger";
import {
  LOGISTIXWARE_DEFAULT_LOGO,
  resolveCompanyLogoUrl,
} from "@/components/CompanyBrandLogo";
import {
  isAutoPlaceholderName,
  isAutoPlaceholderComment,
  cleanHrPrintName,
  cleanHrPrintText,
  createBlankLeaveApplication,
  createBlankStaffLoan,
  createBlankProbationEvaluation,
} from "@/lib/hrPrintUtils";

describe("24 Standard Expense Categories for Record Expenses & Budgets", () => {
  const EXPECTED_24_CATEGORIES = [
    "Aggregate purchases & cement",
    "Fuel",
    "Transit & Transport charges",
    "Salaries and Wages",
    "SDL",
    "WCF",
    "NSSF",
    "NHIF",
    "Mineral levy",
    "Spare parts",
    "Labour charge-maintenance",
    "Insurance & other compliances",
    "Oil and lubricants",
    "Telephone and internet",
    "Printing and Stationary",
    "Electricity bills",
    "Local transport",
    "Vehicle tracking system",
    "Office & Yard Rent",
    "Stamp duty",
    "Parking Charges",
    "General Office Expenses",
    "Water Bill",
    "Auditing fee",
  ];

  it("includes all 24 categories in STANDARD_EXPENSE_CATEGORIES, BUDGET_CATEGORIES, and EXPENSE_CODE_PRESETS", () => {
    expect(STANDARD_EXPENSE_CATEGORIES.length).toBe(24);
    const stdLabels = STANDARD_EXPENSE_CATEGORIES.map((c) => c.label);
    const presetMatches = EXPENSE_CODE_PRESETS.map((p) => p.categoryMatch);

    for (const label of EXPECTED_24_CATEGORIES) {
      expect(stdLabels).toContain(label);
      expect(BUDGET_CATEGORIES).toContain(label);
      expect(presetMatches).toContain(label);
      expect(suggestExpenseCode(label)).not.toBe("EXP-OTHER");
    }
  });

  it("preserves legacy expense categories & KPI bucketing with zero live data breakage", () => {
    expect(formatExpenseCategoryLabel("spare_part")).toBe("Spare parts");
    expect(formatExpenseCategoryLabel("auditing_fee")).toBe("Auditing fee");
    expect(formatExpenseCategoryLabel("maintenance_service")).toBe("Maintenance & Servicing");
    expect(getReceiptTypeForExpenseCategory("spare_part")).toBe("spare_part");
    expect(getReceiptTypeForExpenseCategory("labour_charge_maintenance")).toBe("maintenance_service");
    expect(getKpiBucketForExpenseCategory("oil_and_lubricants")).toBe("maintenance");
    expect(getKpiBucketForExpenseCategory("parking_charges")).toBe("trip");
    expect(getKpiBucketForExpenseCategory("salaries_and_wages")).toBe("other");
    expect(suggestExpenseCode("Auditing fee 2024")).toBe("EXP-AUDIT");
  });

  it("exposes all 24 items directly in Expenses Code and preserves clean labels across budgets & Excel imports", () => {
    expect(STANDARD_EXPENSE_CODES.length).toBe(24);
    for (const label of EXPECTED_24_CATEGORIES) {
      expect(STANDARD_EXPENSE_CODES).toContain(label);
      expect(normalizeExpensesCode(label)).toBe(label);
      expect(normalizeExpensesCode(label.toLowerCase())).toBe(label);
    }
    expect(normalizeExpensesCode("Auditing fee 2024")).toBe("Auditing fee");
    expect(normalizeExpensesCode("exp-fuel")).toBe("EXP-FUEL");

    const parsed = parseBudgetImportGrid(
      [
        ["DESCRIPTION", "EXPENSES FOR", "EXPENSES CODE", "REQUESTED BY", "AMOUNT (TSH)", "DATE"],
        ["Monthly office rent", "HQ Shamo Tower", "Office & Yard Rent", "Finance", "3500000", "2026-12-13"],
        ["Staff payroll statutory", "All Staff", "SDL", "HR", "420000", "2026-12-13"],
        ["Cement & aggregate order", "Site A", "Aggregate purchases & cement", "Ops", "1800000", "2026-12-13"],
      ],
      "2026-12-13"
    );
    expect(parsed.items.length).toBe(3);
    expect(parsed.items[0].expenses_code).toBe("Office & Yard Rent");
    expect(parsed.items[1].expenses_code).toBe("SDL");
    expect(parsed.items[2].expenses_code).toBe("Aggregate purchases & cement");

    const summary = buildDailyBudgetPeriodSummary(
      parsed.items.map((it, i) => ({ id: `r-${i}`, ...it })),
      { period: "monthly", monthValue: "2026-12" }
    );
    const codeLabels = summary.byExpenseCode.map((b) => b.label);
    expect(codeLabels).toContain("Office & Yard Rent");
    expect(codeLabels).toContain("SDL");
    expect(codeLabels).toContain("Aggregate purchases & cement");
  });
});

describe("Record Expenses Trailer & Detailed Description Encoding (Zero Schema Changes)", () => {
  it("encodes and decodes trailer + detailed explanation cleanly", () => {
    const encoded = composeExpenseNotes({
      trailerLabel: "T 774 DQL (Tri-Axle Flatbed)",
      details: "Replaced rear axle air spring bellows and brake slack adjuster after Tunduma trip.",
      extraNotes: "INV-2026-882",
    });
    expect(encoded).toContain("[Trailer: T 774 DQL (Tri-Axle Flatbed)]");

    const parsed = parseExpenseNotes(encoded);
    expect(parsed.trailerLabel).toBe("T 774 DQL (Tri-Axle Flatbed)");
    expect(parsed.details).toContain("Replaced rear axle air spring bellows");
    expect(parsed.details).toContain("Ref/Notes: INV-2026-882");
  });

  it("reads legacy plain-text notes without trailer tag cleanly", () => {
    const parsed = parseExpenseNotes("Paid workshop invoice #442 for radiator flush");
    expect(parsed.trailerLabel).toBeNull();
    expect(parsed.details).toBe("Paid workshop invoice #442 for radiator flush");
  });
});

describe("Company Logo Resolution for Printed Documents & PDFs", () => {
  it("resolves organisation logo_url first and falls back to official Logistixware logo", () => {
    expect(
      resolveCompanyLogoUrl({
        id: "org-1",
        name: "Custom Fleet",
        logo_url: "https://example.com/custom-logo.png",
      })
    ).toBe("https://example.com/custom-logo.png");

    expect(
      resolveCompanyLogoUrl({
        id: "df6b0c4b-e56b-4694-838a-0381eb480043",
        name: "Logistixware",
        logo_url: null,
      })
    ).toBe(LOGISTIXWARE_DEFAULT_LOGO);

    expect(resolveCompanyLogoUrl(null, "LOGISTIXWARE LOGISTICS")).toBe(LOGISTIXWARE_DEFAULT_LOGO);

    // Non-Logistixware accounts must never inherit Logistixware's logo
    expect(
      resolveCompanyLogoUrl({
        id: "org-other",
        name: "Acme Freight Ltd",
        logo_url: null,
      })
    ).toBeNull();
    expect(resolveCompanyLogoUrl(null, null)).toBeNull();
  });
});

describe("HR Printable Forms Clean Empty Fields & Signature Rules", () => {
  it("suppresses unwanted placeholder names, fake initials, and pending approver names", () => {
    expect(isAutoPlaceholderName("Immediate Supervisor")).toBe(true);
    expect(isAutoPlaceholderName("HR Officer")).toBe(true);
    expect(isAutoPlaceholderName("Finance Manager")).toBe(true);
    expect(isAutoPlaceholderName("Management / Finance")).toBe(true);
    expect(isAutoPlaceholderName("J. Doe")).toBe(true);
    expect(isAutoPlaceholderName("Neema Mwakasege")).toBe(false);

    expect(
      cleanHrPrintName("Neema Mwakasege", { status: "pending", onlyWhenDecided: true })
    ).toBe("");
    expect(
      cleanHrPrintName("Neema Mwakasege", { status: "approved", onlyWhenDecided: true })
    ).toBe("Neema Mwakasege");
    expect(
      cleanHrPrintName("HR Officer", { status: "approved", onlyWhenDecided: true })
    ).toBe("");
  });

  it("suppresses canned probation & leave boilerplate comments without touching live data", () => {
    expect(
      isAutoPlaceholderComment("Accomplished assigned duties with consistency and technical competence.")
    ).toBe(true);
    expect(isAutoPlaceholderComment("Awaiting Management / CEO final decision.")).toBe(true);
    expect(cleanHrPrintText("None reported.")).toBe("");
    expect(cleanHrPrintText("Delivered 12 cross-border trips with zero safety incidents.")).toBe(
      "Delivered 12 cross-border trips with zero safety incidents."
    );
  });

  it("creates completely blank Leave, Loan, and Probation templates for physical signing", () => {
    const leave = createBlankLeaveApplication();
    expect(leave.employee_name).toBe("");
    expect(leave.supervisor_approval.supervisor_name).toBe("");
    expect(leave.hr_approval.hr_name).toBe("");

    const loan = createBlankStaffLoan();
    expect(loan.employee_name).toBe("");
    expect(loan.applicant_signature).toBe("");
    expect(loan.supervisor_name).toBe("");
    expect(loan.hr_name).toBe("");
    expect(loan.finance_approver).toBe("");

    const prb = createBlankProbationEvaluation();
    expect(prb.employee_name).toBe("");
    expect(prb.section_2_self_assessment.key_achievements).toBe("");
    expect(prb.section_3_supervisor_evaluation.supervisor_name).toBe("");
    expect(prb.section_4_hr_review.hr_officer_name).toBe("");
    expect(prb.section_5_ceo_approval.ceo_name).toBe("");
  });
});
