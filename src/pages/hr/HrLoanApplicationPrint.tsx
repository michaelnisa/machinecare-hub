import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getStaffLoans, type StaffLoanRecord } from "@/services/hrService";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, CheckCircle2 } from "lucide-react";
import { formatMoney } from "@/lib/format";

export default function HrLoanApplicationPrint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { organisation, user, profile } = useAuth();
  const { departmentScope } = useUserRole();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const sheetRef = useRef<HTMLDivElement>(null);
  const [, setSyncTick] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void syncHrDataFromCloud(orgId).then(() => {
      if (!cancelled) setSyncTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  if (!isRouteAllowedForScope("/hr", departmentScope)) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Access denied: you do not have permission to view confidential HR documents.
      </div>
    );
  }

  const loans = getStaffLoans(orgId);
  const loan: StaffLoanRecord | undefined = id
    ? loans.find((l) => l.id === id || l.loan_reference === id)
    : undefined;

  const companyName =
    organisation?.name && organisation.name !== "MachineCare" && organisation.name !== "My Company"
      ? organisation.name
      : user?.user_metadata?.company_name ||
        user?.user_metadata?.organisation_name ||
        "LOGISTIXWARE LOGISTICS & HAULAGE LTD";

  const handlePrint = () => {
    window.print();
  };

  if (!loan) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Staff loan application record not found.
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:bg-white text-slate-900">
      {/* Control Toolbar - Hidden during print */}
      <div className="max-w-3xl mx-auto mb-6 flex items-center justify-between print:hidden">
        <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-2">
          <ArrowLeft className="h-4 w-4" /> Back to HR Hub
        </Button>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={handlePrint} className="gap-2 bg-primary text-primary-foreground">
            <Printer className="h-4 w-4" /> Print Loan Application
          </Button>
        </div>
      </div>

      {/* Printable Sheet */}
      <div
        ref={sheetRef}
        className="max-w-3xl mx-auto bg-white p-8 md:p-12 rounded-lg shadow-sm print:shadow-none print:border-none border border-slate-200"
        style={{ minHeight: "1050px", fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header */}
        <div className="border-b-2 border-slate-900 pb-4 mb-6">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 uppercase">
                {companyName}
              </h1>
              <p className="text-xs text-slate-600 uppercase tracking-widest mt-0.5">
                Human Resources & Finance Operations
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">
                {resolveCompanyContactDetails(organisation).address}
              </p>
              <p className="text-[10px] text-slate-500">
                Tel: {resolveCompanyContactDetails(organisation).phone} · Email: {resolveCompanyContactDetails(organisation).email}
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300">
                Loan Ref: {loan.loan_reference}
              </span>
              <div className="text-[11px] text-slate-500 mt-1">
                Date: {new Date(loan.created_at).toLocaleDateString("en-GB")}
              </div>
            </div>
          </div>
          <div className="text-center mt-6">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Staff Loan & Salary Advance Application Form
            </h2>
          </div>
        </div>

        {/* Section 1: Employee Details */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Section 1: Employee Details
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Employee Name:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                {loan.employee_name} ({loan.employee_id})
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Department:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {loan.department}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Designation:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {loan.designation}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Basic Monthly Salary:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                {formatMoney(loan.basic_salary_tzs)}
              </span>
            </div>
          </div>
        </div>

        {/* Section 2: Loan & Repayment Terms */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Section 2: Loan Particulars & Repayment Plan
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Amount Requested:</span>
              <span className="flex-1 border-b border-slate-400 font-bold text-base px-2 py-0.5 text-primary">
                {formatMoney(loan.loan_amount_tzs)}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Purpose of Loan:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {loan.purpose_of_loan}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700">• Repayment Term:</span>
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                  {loan.repayment_period_months} Month(s)
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700">• Monthly Deduction:</span>
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                  {formatMoney(loan.monthly_deduction_tzs)} / month
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Disbursement Channel:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900 uppercase">
                {loan.payment_disbursement_channel}: {loan.bank_or_mobile_account || "—"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 3: Employee Authorization */}
        <div className="mb-6 space-y-2 border-t border-slate-200 pt-3">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
            Section 3: Irrevocable Payroll Deduction Authorization
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded border border-slate-300">
            I hereby irrevocably authorize <strong>{companyName}</strong> to deduct <strong>{formatMoney(loan.monthly_deduction_tzs)}</strong> every month from my monthly salary starting from next payroll cycle until the full loan amount of <strong>{formatMoney(loan.loan_amount_tzs)}</strong> is completely repaid. In the event of contract termination or departure before full settlement, any outstanding balance shall be offset against my terminal dues and accrued allowances.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700">• Applicant Signature:</span>
              <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900">
                {loan.applicant_signature || "________________________"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700">• Date:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {loan.applicant_date ? new Date(loan.applicant_date).toLocaleDateString("en-GB") : "____/____/2026"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 4: Approvals */}
        <div className="space-y-4 border-t border-slate-200 pt-3">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
            Section 4: Approvals & Authorization Matrix
          </h3>

          <div className="grid grid-cols-3 gap-3 text-xs">
            {/* Supervisor */}
            <div className="p-3 border border-slate-300 rounded space-y-2">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                1. Supervisor
              </span>
              <div>
                <span className="text-slate-500">Name:</span> {loan.supervisor_name || "_______________"}
              </div>
              <div className="pt-3">
                <span className="text-slate-500">Status:</span>{" "}
                <strong className={loan.supervisor_status === "approved" ? "text-emerald-700" : loan.supervisor_status === "rejected" ? "text-rose-700" : "text-amber-700"}>
                  {loan.supervisor_status === "approved" ? "RECOMMENDED" : loan.supervisor_status === "rejected" ? "REJECTED" : "PENDING"}
                </strong>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between">
                <span className="text-slate-500">Sign:</span>
                <span className="font-serif italic font-bold">
                  {loan.supervisor_status === "approved" ? "Approved" : loan.supervisor_status === "rejected" ? "Rejected" : "Pending"}
                </span>
              </div>
            </div>

            {/* HR */}
            <div className="p-3 border border-slate-300 rounded space-y-2">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                2. Human Resources
              </span>
              <div>
                <span className="text-slate-500">Name:</span> {loan.hr_name || "HR Officer"}
              </div>
              <div className="pt-3">
                <span className="text-slate-500">Status:</span>{" "}
                <strong className={loan.hr_status === "approved" ? "text-emerald-700" : "text-amber-700"}>
                  {loan.hr_status === "approved" ? "VERIFIED" : "PENDING"}
                </strong>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between">
                <span className="text-slate-500">Sign:</span>
                <span className="font-serif italic font-bold">
                  {loan.hr_name ? `${loan.hr_name.slice(0, 1)}. ${loan.hr_name.split(" ").slice(-1)[0]}` : "HR Dept"}
                </span>
              </div>
            </div>

            {/* Finance / CEO */}
            <div className="p-3 border border-slate-300 rounded space-y-2">
              <span className="font-bold text-slate-800 uppercase block border-b border-slate-200 pb-1">
                3. Finance / MD Approval
              </span>
              <div>
                <span className="text-slate-500">Name:</span> {loan.finance_approver || "Finance Manager"}
              </div>
              <div className="pt-3">
                <span className="text-slate-500">Status:</span>{" "}
                <strong className={loan.finance_status === "approved" ? "text-emerald-700" : "text-amber-700"}>
                  {loan.finance_status === "approved" ? "DISBURSED / ACTIVE" : "PENDING"}
                </strong>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between">
                <span className="text-slate-500">Sign:</span>
                <span className="font-serif italic font-bold">
                  {loan.finance_approver ? `${loan.finance_approver.slice(0, 1)}. ${loan.finance_approver.split(" ").slice(-1)[0]}` : "Finance Dept"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-12 pt-4 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider">
          Company Internal Financial Policy • Direct Payroll Deduction Record • Confidential
        </div>
      </div>
    </div>
  );
}
