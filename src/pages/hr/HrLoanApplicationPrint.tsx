import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getStaffLoans, type StaffLoanRecord } from "@/services/hrService";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import {
  cleanHrPrintName,
  cleanHrPrintText,
  createBlankStaffLoan,
  formatHrPrintDate,
} from "@/lib/hrPrintUtils";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, FileText } from "lucide-react";
import { formatMoney } from "@/lib/format";

export default function HrLoanApplicationPrint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { organisation, user, profile } = useAuth();
  const { departmentScope } = useUserRole();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const sheetRef = useRef<HTMLDivElement>(null);
  const [, setSyncTick] = useState(0);
  const isBlankRoute = !id || id === "blank";
  const [blankMode, setBlankMode] = useState(isBlankRoute);

  useEffect(() => {
    setBlankMode(!id || id === "blank");
  }, [id]);

  useEffect(() => {
    if (!orgId || isBlankRoute) return;
    let cancelled = false;
    void syncHrDataFromCloud(orgId).then(() => {
      if (!cancelled) setSyncTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, isBlankRoute]);

  if (!isRouteAllowedForScope("/hr", departmentScope)) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Access denied: you do not have permission to view confidential HR documents.
      </div>
    );
  }

  const loans = getStaffLoans(orgId);
  const matchedLoan: StaffLoanRecord | undefined =
    !isBlankRoute && id
      ? loans.find((l) => l.id === id || l.loan_reference === id)
      : undefined;

  const loan: StaffLoanRecord | undefined = blankMode
    ? createBlankStaffLoan()
    : matchedLoan;

  const companyName =
    organisation?.name && organisation.name !== "MachineCare" && organisation.name !== "My Company"
      ? organisation.name
      : user?.user_metadata?.company_name ||
        user?.user_metadata?.organisation_name ||
        "LOGISTIXWARE LOGISTICS & HAULAGE LTD";

  const contact = resolveCompanyContactDetails(organisation);

  const handlePrint = () => {
    window.print();
  };

  if (!loan) {
    return (
      <div className="p-8 text-center text-muted-foreground space-y-3">
        <p>Staff loan application record not found.</p>
        <Button variant="outline" size="sm" onClick={() => setBlankMode(true)} className="gap-2">
          <FileText className="h-4 w-4" /> Open Blank Loan Form Instead
        </Button>
      </div>
    );
  }

  const isBlank = blankMode || loan.id === "blank";
  const employeeDisplay = isBlank
    ? ""
    : [loan.employee_name, loan.employee_id ? `(${loan.employee_id})` : ""].filter(Boolean).join(" ");

  const supervisorName = isBlank
    ? ""
    : cleanHrPrintName(loan.supervisor_name, {
        status: loan.supervisor_status,
        onlyWhenDecided: true,
      });
  const hrName = isBlank
    ? ""
    : cleanHrPrintName(loan.hr_name, {
        status: loan.hr_status,
        onlyWhenDecided: true,
      });
  const financeApprover = isBlank
    ? ""
    : cleanHrPrintName(loan.finance_approver, {
        status: loan.finance_status,
        onlyWhenDecided: true,
      });

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:bg-white text-slate-900">
      {/* Control Toolbar - Hidden during print */}
      <div className="max-w-3xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-2 bg-white">
          <ArrowLeft className="h-4 w-4" /> Back to HR Hub
        </Button>
        <div className="flex items-center gap-2">
          {!isBlankRoute && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBlankMode((v) => !v)}
              className="gap-2 bg-white"
            >
              <FileText className="h-4 w-4" />
              {blankMode ? "Show Filled Record" : "Print Empty Blank Form"}
            </Button>
          )}
          <Button size="sm" onClick={handlePrint} className="gap-2 bg-primary text-primary-foreground">
            <Printer className="h-4 w-4" /> Print Loan Application
          </Button>
        </div>
      </div>

      {/* Printable Sheet */}
      <div
        ref={sheetRef}
        className="max-w-3xl mx-auto bg-white p-8 md:p-10 rounded-lg shadow-sm print:shadow-none print:border-none print:p-6 border border-slate-200"
        style={{ minHeight: "1040px", fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header with Official Company Logo */}
        <div className="border-b-2 border-slate-900 pb-4 mb-5">
          <div className="flex justify-between items-start gap-4">
            <div className="flex items-start gap-3">
              <CompanyBrandLogo
                logoUrl={organisation?.logo_url}
                companyName={companyName}
                className="h-14 w-14 rounded-lg border border-slate-200"
              />
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900 uppercase">
                  {companyName}
                </h1>
                <p className="text-xs text-slate-600 uppercase tracking-widest mt-0.5">
                  Human Resources &amp; Finance Operations
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">{contact.address}</p>
                <p className="text-[10px] text-slate-500">
                  Tel: {contact.phone} · Email: {contact.email}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300 inline-block">
                Loan Ref: {loan.loan_reference || "________________"}
              </span>
              <div className="text-[11px] text-slate-600 mt-1.5">
                Date: {formatHrPrintDate(loan.created_at) || "____ / ____ / ________"}
              </div>
            </div>
          </div>
          <div className="text-center mt-5">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Staff Loan &amp; Salary Advance Application Form
            </h2>
          </div>
        </div>

        {/* Section 1: Employee Details */}
        <div className="mb-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Section 1: Employee Details
          </h3>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Employee Name &amp; ID:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                {employeeDisplay || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Department:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : loan.department || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Designation:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : loan.designation || "\u00A0"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Basic Monthly Salary:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                {!isBlank && loan.basic_salary_tzs > 0 ? formatMoney(loan.basic_salary_tzs) : "\u00A0"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 2: Loan & Repayment Terms */}
        <div className="mb-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Section 2: Loan Particulars &amp; Repayment Plan
          </h3>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Amount Requested:</span>
              <span className="flex-1 border-b border-slate-400 font-bold text-base px-2 py-0.5 min-h-[24px] text-primary">
                {!isBlank && loan.loan_amount_tzs > 0 ? formatMoney(loan.loan_amount_tzs) : "\u00A0"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Purpose of Loan:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                {isBlank ? "\u00A0" : cleanHrPrintText(loan.purpose_of_loan) || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700 shrink-0">• Repayment Term:</span>
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                  {!isBlank && loan.repayment_period_months > 0
                    ? `${loan.repayment_period_months} Month(s)`
                    : "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700 shrink-0">• Monthly Deduction:</span>
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                  {!isBlank && loan.monthly_deduction_tzs > 0
                    ? `${formatMoney(loan.monthly_deduction_tzs)} / month`
                    : "\u00A0"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Disbursement Channel:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900 uppercase">
                {isBlank
                  ? "\u00A0"
                  : [
                      loan.payment_disbursement_channel ? String(loan.payment_disbursement_channel).replace(/_/g, " ") : "",
                      loan.bank_or_mobile_account || "",
                    ]
                      .filter(Boolean)
                      .join(": ") || "\u00A0"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 3: Employee Authorization (Clean empty signature & date lines) */}
        <div className="mb-5 space-y-2 border-t border-slate-200 pt-3">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
            Section 3: Irrevocable Payroll Deduction Authorization
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded border border-slate-300">
            I hereby irrevocably authorize <strong>{companyName}</strong> to deduct{" "}
            <strong>
              {!isBlank && loan.monthly_deduction_tzs > 0
                ? formatMoney(loan.monthly_deduction_tzs)
                : "TZS ________________________"}
            </strong>{" "}
            every month from my monthly salary starting from the next payroll cycle until the full loan amount of{" "}
            <strong>
              {!isBlank && loan.loan_amount_tzs > 0
                ? formatMoney(loan.loan_amount_tzs)
                : "TZS ________________________"}
            </strong>{" "}
            is completely repaid. In the event of contract termination or departure before full settlement, any outstanding balance shall be offset against my terminal dues and accrued allowances.
          </p>
          <div className="grid grid-cols-2 gap-6 pt-3 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700 shrink-0">• Applicant Signature:</span>
              <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* Section 4: Approvals (Clean empty boxes for real names, dates & handwritten signatures) */}
        <div className="space-y-3 border-t border-slate-200 pt-3">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
            Section 4: Approvals &amp; Authorization Matrix
          </h3>

          <div className="grid grid-cols-3 gap-3 text-xs">
            {/* 1. Supervisor */}
            <div className="p-3 border border-slate-300 rounded space-y-3">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                1. Supervisor
              </span>
              <div className="flex items-baseline gap-1">
                <span className="text-slate-600 shrink-0">Name:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-1 min-h-[18px] text-slate-900">
                  {supervisorName || "\u00A0"}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Approved
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Rejected
                </span>
              </div>
              <div className="pt-2 space-y-2.5">
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Sign:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[22px]">&nbsp;</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Date:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[18px]">&nbsp;</span>
                </div>
              </div>
            </div>

            {/* 2. Human Resources */}
            <div className="p-3 border border-slate-300 rounded space-y-3">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                2. Human Resources
              </span>
              <div className="flex items-baseline gap-1">
                <span className="text-slate-600 shrink-0">Name:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-1 min-h-[18px] text-slate-900">
                  {hrName || "\u00A0"}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Verified
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Rejected
                </span>
              </div>
              <div className="pt-2 space-y-2.5">
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Sign:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[22px]">&nbsp;</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Date:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[18px]">&nbsp;</span>
                </div>
              </div>
            </div>

            {/* 3. Finance / MD Approval */}
            <div className="p-3 border border-slate-300 rounded space-y-3">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                3. Finance / MD Approval
              </span>
              <div className="flex items-baseline gap-1">
                <span className="text-slate-600 shrink-0">Name:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-1 min-h-[18px] text-slate-900">
                  {financeApprover || "\u00A0"}
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Approved
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Rejected
                </span>
              </div>
              <div className="pt-2 space-y-2.5">
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Sign:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[22px]">&nbsp;</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-slate-600 shrink-0">Date:</span>
                  <span className="flex-1 border-b border-slate-400 min-h-[18px]">&nbsp;</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-10 pt-3 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider">
          Company Internal Financial Policy • Direct Payroll Deduction Record • Confidential
        </div>
      </div>
    </div>
  );
}
