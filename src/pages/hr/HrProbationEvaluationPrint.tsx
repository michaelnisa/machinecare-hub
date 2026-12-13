import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getProbationEvaluations, type ProbationEvaluation } from "@/services/hrService";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, CheckCircle2 } from "lucide-react";

export default function HrProbationEvaluationPrint() {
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

  const evaluations = getProbationEvaluations(orgId);
  const ev: ProbationEvaluation | undefined = id
    ? evaluations.find((e) => e.id === id || e.evaluation_number === id)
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

  if (!ev) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Probationary period evaluation record not found.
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
            <Printer className="h-4 w-4" /> Print Evaluation Form
          </Button>
        </div>
      </div>

      {/* Printable Sheet */}
      <div
        ref={sheetRef}
        className="max-w-3xl mx-auto bg-white p-8 md:p-12 rounded-lg shadow-sm print:shadow-none print:border-none border border-slate-200"
        style={{ fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header */}
        <div className="border-b-2 border-slate-900 pb-3 mb-5">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 uppercase">
                {companyName}
              </h1>
              <p className="text-xs text-slate-600 uppercase tracking-widest mt-0.5">
                Human Resources & Personnel Department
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
                Form Ref: {ev.evaluation_number}
              </span>
            </div>
          </div>
          <div className="text-center mt-5">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Probationary Period Evaluation Form
            </h2>
          </div>
        </div>

        {/* SECTION 1: EMPLOYEE DETAILS */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 1: Employee Details
          </h3>
          <div className="space-y-2 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Employee Name:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                {ev.employee_name} ({ev.employee_id})
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Job Title:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {ev.job_title}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Department:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {ev.department}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700">• Probation Start Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {new Date(ev.probation_start_date).toLocaleDateString("en-GB")}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700">• End Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {new Date(ev.probation_end_date).toLocaleDateString("en-GB")}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: EMPLOYEE'S SELF-ASSESSMENT */}
        <div className="mb-5 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 2: Employee's Self-Assessment
            </h3>
            <span className="text-[11px] italic text-slate-500">To be completed by the employee</span>
          </div>
          <div className="space-y-3 pt-1 text-sm">
            <div>
              <p className="font-semibold text-slate-700 text-xs mb-1">
                Key Achievements: <span className="font-normal text-slate-600">What have you accomplished during your probation period?</span>
              </p>
              <div className="p-2.5 rounded border border-slate-300 bg-slate-50/50 min-h-[50px] text-xs">
                {ev.section_2_self_assessment.key_achievements || "__________________________________________________________________________________"}
              </div>
            </div>
            <div>
              <p className="font-semibold text-slate-700 text-xs mb-1">
                Challenges Encountered: <span className="font-normal text-slate-600">Are there any areas where you faced difficulties or need more support?</span>
              </p>
              <div className="p-2.5 rounded border border-slate-300 bg-slate-50/50 min-h-[50px] text-xs">
                {ev.section_2_self_assessment.challenges_encountered || "__________________________________________________________________________________"}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 pt-1">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700">• Employee's Signature:</span>
                <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900">
                  {ev.section_2_self_assessment.employee_signature || "________________________"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-16 font-semibold text-slate-700">• Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {ev.section_2_self_assessment.date ? new Date(ev.section_2_self_assessment.date).toLocaleDateString("en-GB") : "____/____/2026"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 3: SUPERVISOR'S EVALUATION & COMMENTS */}
        <div className="mb-5 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 3: Supervisor's Evaluation & Comments
            </h3>
            <span className="text-[11px] italic text-slate-500">To be completed by the immediate supervisor</span>
          </div>

          {/* Performance Criteria Table */}
          <table className="w-full border-collapse border border-slate-400 text-xs mt-2">
            <thead>
              <tr className="bg-slate-100 text-slate-900 font-bold">
                <th className="border border-slate-400 p-2 text-left">Performance Criteria</th>
                <th className="border border-slate-400 p-2 text-center w-24">Excellent</th>
                <th className="border border-slate-400 p-2 text-center w-28">Satisfactory</th>
                <th className="border border-slate-400 p-2 text-center w-36">Needs Improvement</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-400 p-2 font-medium">Job Knowledge & Skills</td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.job_knowledge_rating === "Excellent" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.job_knowledge_rating === "Satisfactory" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.job_knowledge_rating === "Needs Improvement" ? "[ ✓ ]" : "[   ]"}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-400 p-2 font-medium">Quality of Work</td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.quality_of_work_rating === "Excellent" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.quality_of_work_rating === "Satisfactory" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.quality_of_work_rating === "Needs Improvement" ? "[ ✓ ]" : "[   ]"}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-400 p-2 font-medium">Attendance & Punctuality</td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.attendance_rating === "Excellent" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.attendance_rating === "Satisfactory" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.attendance_rating === "Needs Improvement" ? "[ ✓ ]" : "[   ]"}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-400 p-2 font-medium">Teamwork & Communication</td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.teamwork_rating === "Excellent" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.teamwork_rating === "Satisfactory" ? "[ ✓ ]" : "[   ]"}
                </td>
                <td className="border border-slate-400 p-2 text-center font-bold">
                  {ev.section_3_supervisor_evaluation.teamwork_rating === "Needs Improvement" ? "[ ✓ ]" : "[   ]"}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Supervisor Recommendation Checkboxes */}
          <div className="pt-2 space-y-1.5 text-xs">
            <span className="font-bold text-slate-800">Supervisor's Recommendation:</span>
            <div className="space-y-1 pl-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {ev.section_3_supervisor_evaluation.recommendation === "Confirm Appointment (Permanent)" ? "[ ✓ ]" : "[   ]"}
                </span>
                <span className="font-semibold text-slate-900">Confirm Appointment (Permanent)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {ev.section_3_supervisor_evaluation.recommendation === "Extend Probation Period" ? "[ ✓ ]" : "[   ]"}
                </span>
                <span>
                  Extend Probation Period (Specify duration: {ev.section_3_supervisor_evaluation.extension_duration_months ? `${ev.section_3_supervisor_evaluation.extension_duration_months} Months` : "_________"})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">
                  {ev.section_3_supervisor_evaluation.recommendation === "Terminate Contract" ? "[ ✓ ]" : "[   ]"}
                </span>
                <span>Terminate Contract</span>
              </div>
            </div>
          </div>

          <div className="pt-1 text-xs">
            <span className="font-bold text-slate-700">Supervisor's Comments:</span>
            <div className="p-2 rounded border border-slate-300 bg-slate-50/50 min-h-[40px] mt-0.5">
              {ev.section_3_supervisor_evaluation.supervisor_comments || "__________________________________________________________________________________"}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700 text-xs">• Supervisor's Signature:</span>
              <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_3_supervisor_evaluation.supervisor_signature || "________________________"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 text-xs">• Date:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_3_supervisor_evaluation.date ? new Date(ev.section_3_supervisor_evaluation.date).toLocaleDateString("en-GB") : "____/____/2026"}
              </span>
            </div>
          </div>
        </div>

        {/* OPERATIONS MANAGER'S EVALUATION & COMMENTS */}
        <div className="mb-5 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Operations Manager&apos;s Evaluation &amp; Comments
            </h3>
            <span className="text-[11px] italic text-slate-500">Operational readiness, safety &amp; productivity review</span>
          </div>
          <div className="text-xs space-y-1">
            <span className="font-bold text-slate-700">
              Operations Manager Comments
              {ev.operations_manager_review?.manager_name ? ` (${ev.operations_manager_review.manager_name})` : ""}:
            </span>
            <div className="p-2 rounded border border-slate-300 bg-slate-50/50 min-h-[38px]">
              {ev.operations_manager_review?.comments || "__________________________________________________________________________________"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-40 font-semibold text-slate-700 text-xs">• Ops Manager Signature:</span>
              <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900 text-xs">
                {ev.operations_manager_review?.signature || "________________________"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 text-xs">• Date:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900 text-xs">
                {ev.operations_manager_review?.date ? new Date(ev.operations_manager_review.date).toLocaleDateString("en-GB") : "____/____/2026"}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION 4: HUMAN RESOURCES OFFICER'S REVIEW */}
        <div className="mb-5 space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 4: Human Resources Officer's Review
            </h3>
            <span className="text-[11px] italic text-slate-500">Verification of compliance with company policy and labor laws</span>
          </div>
          <div className="text-xs space-y-1">
            <span className="font-bold text-slate-700">Comments:</span>
            <div className="p-2 rounded border border-slate-300 bg-slate-50/50 min-h-[35px]">
              {ev.section_4_hr_review.compliance_comments || "__________________________________________________________________________________"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700 text-xs">• HR Officer's Signature:</span>
              <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_4_hr_review.hr_signature || "________________________"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 text-xs">• Date:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_4_hr_review.date ? new Date(ev.section_4_hr_review.date).toLocaleDateString("en-GB") : "____/____/2026"}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION 5: CEO'S FINAL APPROVAL */}
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <div className="flex justify-between items-baseline">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Section 5: CEO's Final Approval
            </h3>
            <span className="text-[11px] italic text-slate-500">Final decision on the employment status</span>
          </div>
          <div className="flex items-center gap-6 text-xs pt-1">
            <span className="font-bold text-slate-800">Final Decision:</span>
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold">
                {ev.section_5_ceo_approval.final_decision === "Approved" ? "[ ✓ ]" : "[   ]"}
              </span>
              <span className="font-bold text-emerald-800">Approved</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold">
                {ev.section_5_ceo_approval.final_decision === "Disapproved" ? "[ ✓ ]" : "[   ]"}
              </span>
              <span className="font-bold text-rose-800">Disapproved</span>
            </div>
          </div>
          <div className="text-xs space-y-1 pt-1">
            <span className="font-bold text-slate-700">CEO's Comments:</span>
            <div className="p-2 rounded border border-slate-300 bg-slate-50/50 min-h-[35px]">
              {ev.section_5_ceo_approval.ceo_comments || "__________________________________________________________________________________"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 pt-1 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700 text-xs">• CEO's Signature:</span>
              <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_5_ceo_approval.ceo_signature || "________________________"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 text-xs">• Date:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900 text-xs">
                {ev.section_5_ceo_approval.date ? new Date(ev.section_5_ceo_approval.date).toLocaleDateString("en-GB") : "____/____/2026"}
              </span>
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
