import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getProbationEvaluations, type ProbationEvaluation } from "@/services/hrService";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import {
  cleanHrPrintName,
  cleanHrPrintText,
  createBlankProbationEvaluation,
  formatHrPrintDate,
} from "@/lib/hrPrintUtils";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, FileText } from "lucide-react";

export default function HrProbationEvaluationPrint() {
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

  const evaluations = getProbationEvaluations(orgId);
  const matchedEv: ProbationEvaluation | undefined =
    !isBlankRoute && id
      ? evaluations.find((e) => e.id === id || e.evaluation_number === id)
      : undefined;

  const ev: ProbationEvaluation | undefined = blankMode
    ? createBlankProbationEvaluation()
    : matchedEv;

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

  if (!ev) {
    return (
      <div className="p-8 text-center text-muted-foreground space-y-3">
        <p>Probationary period evaluation record not found.</p>
        <Button variant="outline" size="sm" onClick={() => setBlankMode(true)} className="gap-2">
          <FileText className="h-4 w-4" /> Open Blank Probation Form Instead
        </Button>
      </div>
    );
  }

  const isBlank = blankMode || ev.id === "blank";
  const employeeDisplay = isBlank
    ? ""
    : [ev.employee_name, ev.employee_id ? `(${ev.employee_id})` : ""].filter(Boolean).join(" ");

  const achievements = isBlank ? "" : cleanHrPrintText(ev.section_2_self_assessment?.key_achievements);
  const challenges = isBlank ? "" : cleanHrPrintText(ev.section_2_self_assessment?.challenges_encountered);
  const supComments = isBlank ? "" : cleanHrPrintText(ev.section_3_supervisor_evaluation?.supervisor_comments);
  const supName = isBlank ? "" : cleanHrPrintName(ev.section_3_supervisor_evaluation?.supervisor_name);

  const opsName = isBlank ? "" : cleanHrPrintName(ev.operations_manager_review?.manager_name);
  const opsComments = isBlank ? "" : cleanHrPrintText(ev.operations_manager_review?.comments);

  const hrName = isBlank ? "" : cleanHrPrintName(ev.section_4_hr_review?.hr_officer_name);
  const hrComments = isBlank ? "" : cleanHrPrintText(ev.section_4_hr_review?.compliance_comments);

  const ceoName = isBlank
    ? ""
    : cleanHrPrintName(ev.section_5_ceo_approval?.ceo_name, {
        status: ev.section_5_ceo_approval?.final_decision === "Pending" ? "pending" : "decided",
        onlyWhenDecided: true,
      });
  const ceoComments = isBlank ? "" : cleanHrPrintText(ev.section_5_ceo_approval?.ceo_comments);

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
            <Printer className="h-4 w-4" /> Print Evaluation Form
          </Button>
        </div>
      </div>

      {/* Printable Sheet */}
      <div
        ref={sheetRef}
        className="max-w-3xl mx-auto bg-white p-8 md:p-10 rounded-lg shadow-sm print:shadow-none print:border-none print:p-6 border border-slate-200"
        style={{ fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header with Official Company Logo */}
        <div className="border-b-2 border-slate-900 pb-3 mb-5">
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
                  Human Resources &amp; Personnel Department
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">{contact.address}</p>
                <p className="text-[10px] text-slate-500">
                  Tel: {contact.phone} · Email: {contact.email}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300 inline-block">
                Form Ref: {ev.evaluation_number || "________________"}
              </span>
            </div>
          </div>
          <div className="text-center mt-4">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Probationary Period Evaluation Form
            </h2>
          </div>
        </div>

        {/* SECTION 1: EMPLOYEE DETAILS */}
        <div className="mb-4 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 1: Employee Details
          </h3>
          <div className="space-y-2 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-44 font-semibold text-slate-700 shrink-0">• Employee Name &amp; ID:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[22px] text-slate-900">
                {employeeDisplay || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700 shrink-0">• Job Title:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[22px] text-slate-900">
                  {isBlank ? "\u00A0" : ev.job_title || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Department:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[22px] text-slate-900">
                  {isBlank ? "\u00A0" : ev.department || "\u00A0"}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700 shrink-0">• Probation Start Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[22px] text-slate-900">
                  {isBlank ? "\u00A0" : formatHrPrintDate(ev.probation_start_date) || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700 shrink-0">• End Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[22px] text-slate-900">
                  {isBlank ? "\u00A0" : formatHrPrintDate(ev.probation_end_date) || "\u00A0"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: EMPLOYEE'S SELF-ASSESSMENT */}
        <div className="mb-4 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 2: Employee&apos;s Self-Assessment
            </h3>
            <span className="text-[11px] italic text-slate-500">To be completed by the employee</span>
          </div>
          <div className="space-y-2.5 pt-1 text-sm">
            <div>
              <p className="font-semibold text-slate-700 text-xs mb-1">
                Key Achievements: <span className="font-normal text-slate-600">What have you accomplished during your probation period?</span>
              </p>
              <div className="p-2.5 rounded border border-slate-300 bg-white min-h-[54px] text-xs text-slate-900 whitespace-pre-line">
                {achievements || "\u00A0"}
              </div>
            </div>
            <div>
              <p className="font-semibold text-slate-700 text-xs mb-1">
                Challenges Encountered: <span className="font-normal text-slate-600">Are there any areas where you faced difficulties or need more support?</span>
              </p>
              <div className="p-2.5 rounded border border-slate-300 bg-white min-h-[54px] text-xs text-slate-900 whitespace-pre-line">
                {challenges || "\u00A0"}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-6 pt-2 text-xs">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700 shrink-0">• Employee&apos;s Signature:</span>
                <span className="flex-1 border-b border-slate-400 min-h-[22px]">&nbsp;</span>
              </div>
              <div className="flex items-baseline">
                <span className="w-16 font-semibold text-slate-700 shrink-0">• Date:</span>
                <span className="flex-1 border-b border-slate-400 min-h-[22px]">&nbsp;</span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 3: SUPERVISOR'S EVALUATION & COMMENTS */}
        <div className="mb-4 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 3: Supervisor&apos;s Evaluation &amp; Comments
            </h3>
            <span className="text-[11px] italic text-slate-500">To be completed by the immediate supervisor</span>
          </div>

          {/* Performance Criteria Table */}
          <table className="w-full border-collapse border border-slate-400 text-xs mt-1">
            <thead>
              <tr className="bg-slate-100 text-slate-900 font-bold">
                <th className="border border-slate-400 p-1.5 text-left">Performance Criteria</th>
                <th className="border border-slate-400 p-1.5 text-center w-24">Excellent</th>
                <th className="border border-slate-400 p-1.5 text-center w-28">Satisfactory</th>
                <th className="border border-slate-400 p-1.5 text-center w-36">Needs Improvement</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: "Job Knowledge & Skills", val: ev.section_3_supervisor_evaluation?.job_knowledge_rating },
                { label: "Quality of Work", val: ev.section_3_supervisor_evaluation?.quality_of_work_rating },
                { label: "Attendance & Punctuality", val: ev.section_3_supervisor_evaluation?.attendance_rating },
                { label: "Teamwork & Communication", val: ev.section_3_supervisor_evaluation?.teamwork_rating },
              ].map((row) => (
                <tr key={row.label}>
                  <td className="border border-slate-400 p-1.5 font-medium">{row.label}</td>
                  <td className="border border-slate-400 p-1.5 text-center font-bold">
                    {!isBlank && row.val === "Excellent" ? "[ ✓ ]" : "[   ]"}
                  </td>
                  <td className="border border-slate-400 p-1.5 text-center font-bold">
                    {!isBlank && row.val === "Satisfactory" ? "[ ✓ ]" : "[   ]"}
                  </td>
                  <td className="border border-slate-400 p-1.5 text-center font-bold">
                    {!isBlank && row.val === "Needs Improvement" ? "[ ✓ ]" : "[   ]"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Supervisor Recommendation Checkboxes */}
          <div className="pt-1.5 space-y-1 text-xs">
            <span className="font-bold text-slate-800">Supervisor&apos;s Recommendation:</span>
            <div className="space-y-1 pl-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {!isBlank && ev.section_3_supervisor_evaluation?.recommendation === "Confirm Appointment (Permanent)"
                    ? "[ ✓ ]"
                    : "[   ]"}
                </span>
                <span className="font-semibold text-slate-900">Confirm Appointment (Permanent)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {!isBlank && ev.section_3_supervisor_evaluation?.recommendation === "Extend Probation Period"
                    ? "[ ✓ ]"
                    : "[   ]"}
                </span>
                <span>
                  Extend Probation Period (Specify duration:{" "}
                  {!isBlank && ev.section_3_supervisor_evaluation?.extension_duration_months
                    ? `${ev.section_3_supervisor_evaluation.extension_duration_months} Months`
                    : "_________"}
                  )
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {!isBlank && ev.section_3_supervisor_evaluation?.recommendation === "Terminate Contract"
                    ? "[ ✓ ]"
                    : "[   ]"}
                </span>
                <span>Terminate Contract</span>
              </div>
            </div>
          </div>

          <div className="pt-1 text-xs">
            <span className="font-bold text-slate-700">Supervisor&apos;s Comments:</span>
            <div className="p-2 rounded border border-slate-300 bg-white min-h-[44px] mt-0.5 text-slate-900 whitespace-pre-line">
              {supComments || "\u00A0"}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-2 text-xs">
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Name:</span>
              <span className="flex-1 border-b border-slate-400 px-1.5 min-h-[20px] text-slate-900">
                {supName || "\u00A0"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-20 font-semibold text-slate-700 shrink-0">• Signature:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-12 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* OPERATIONS MANAGER'S EVALUATION & COMMENTS */}
        <div className="mb-4 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Operations Manager&apos;s Evaluation &amp; Comments
            </h3>
            <span className="text-[11px] italic text-slate-500">Operational readiness, safety &amp; productivity review</span>
          </div>
          <div className="text-xs space-y-1">
            <div className="p-2 rounded border border-slate-300 bg-white min-h-[42px] text-slate-900 whitespace-pre-line">
              {opsComments || "\u00A0"}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-2 text-xs">
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Name:</span>
              <span className="flex-1 border-b border-slate-400 px-1.5 min-h-[20px] text-slate-900">
                {opsName || "\u00A0"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-20 font-semibold text-slate-700 shrink-0">• Signature:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-12 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* SECTION 4: HUMAN RESOURCES OFFICER'S REVIEW */}
        <div className="mb-4 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 4: Human Resources Officer&apos;s Review
            </h3>
            <span className="text-[11px] italic text-slate-500">Verification of compliance with company policy and labor laws</span>
          </div>
          <div className="text-xs space-y-1">
            <div className="p-2 rounded border border-slate-300 bg-white min-h-[40px] text-slate-900 whitespace-pre-line">
              {hrComments || "\u00A0"}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-2 text-xs">
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Name:</span>
              <span className="flex-1 border-b border-slate-400 px-1.5 min-h-[20px] text-slate-900">
                {hrName || "\u00A0"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-20 font-semibold text-slate-700 shrink-0">• Signature:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-12 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* SECTION 5: CEO'S FINAL APPROVAL */}
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 5: CEO / Managing Director Final Approval
            </h3>
            <span className="text-[11px] italic text-slate-500">Final decision on employment status</span>
          </div>
          <div className="flex items-center gap-6 text-xs pt-1">
            <span className="font-bold text-slate-800">Final Decision:</span>
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold">
                {!isBlank && ev.section_5_ceo_approval?.final_decision === "Approved" ? "[ ✓ ]" : "[   ]"}
              </span>
              <span className="font-bold text-emerald-800">Approved</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold">
                {!isBlank && ev.section_5_ceo_approval?.final_decision === "Disapproved" ? "[ ✓ ]" : "[   ]"}
              </span>
              <span className="font-bold text-rose-800">Disapproved</span>
            </div>
          </div>
          <div className="text-xs space-y-1 pt-1">
            <span className="font-bold text-slate-700">Comments:</span>
            <div className="p-2 rounded border border-slate-300 bg-white min-h-[40px] text-slate-900 whitespace-pre-line">
              {ceoComments || "\u00A0"}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-2 text-xs">
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Name:</span>
              <span className="flex-1 border-b border-slate-400 px-1.5 min-h-[20px] text-slate-900">
                {ceoName || "\u00A0"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-20 font-semibold text-slate-700 shrink-0">• Signature:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-12 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 min-h-[20px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-8 pt-3 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider">
          Compliance with Tanzania Employment and Labour Relations Act (ELRA) No. 6 of 2004 • Permanent Employment Dossier
        </div>
      </div>
    </div>
  );
}
