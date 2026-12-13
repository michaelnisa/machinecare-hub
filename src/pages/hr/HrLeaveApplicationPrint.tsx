import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getLeaveApplications, type LeaveApplication } from "@/services/hrService";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import {
  cleanHrPrintName,
  cleanHrPrintText,
  createBlankLeaveApplication,
  formatHrPrintDate,
} from "@/lib/hrPrintUtils";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, CheckCircle2, FileText } from "lucide-react";

export default function HrLeaveApplicationPrint() {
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

  const applications = getLeaveApplications(orgId);
  const matchedApp: LeaveApplication | undefined =
    !isBlankRoute && id
      ? applications.find((a) => a.id === id || a.application_number === id)
      : undefined;

  const app: LeaveApplication | undefined = blankMode
    ? createBlankLeaveApplication()
    : matchedApp;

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

  if (!app) {
    return (
      <div className="p-8 text-center text-muted-foreground space-y-3">
        <p>Leave application record not found.</p>
        <Button variant="outline" size="sm" onClick={() => setBlankMode(true)} className="gap-2">
          <FileText className="h-4 w-4" /> Open Blank Leave Form Instead
        </Button>
      </div>
    );
  }

  const isBlank = blankMode || app.id === "blank";
  const employeeDisplay = isBlank
    ? ""
    : [app.employee_name, app.employee_id ? `(${app.employee_id})` : ""].filter(Boolean).join(" ");
  const supervisorName = isBlank
    ? ""
    : cleanHrPrintName(app.supervisor_approval?.supervisor_name, {
        status: app.supervisor_approval?.status,
        onlyWhenDecided: true,
      });
  const supervisorComments = isBlank ? "" : cleanHrPrintText(app.supervisor_approval?.comments);
  const hrName = isBlank
    ? ""
    : cleanHrPrintName(app.hr_approval?.hr_name, {
        status: app.hr_approval?.status,
        onlyWhenDecided: true,
      });
  const hrComments = isBlank ? "" : cleanHrPrintText(app.hr_approval?.comments);

  const leaveTypes = [
    "Annual leave",
    "Sick leave",
    "Compassionate leave",
    "Paternity leave",
    "Maternity leave",
  ];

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
            <Printer className="h-4 w-4" /> Print Official Form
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
                Ref: {app.application_number || "________________"}
              </span>
              <div className="text-[11px] text-slate-600 mt-1.5">
                Date: {formatHrPrintDate(app.created_at) || "____ / ____ / ________"}
              </div>
            </div>
          </div>
          <div className="text-center mt-5">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Staff Leave Application Form
            </h2>
          </div>
        </div>

        {/* Section 1: Employee Information */}
        <div className="mb-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            1. Employee Information
          </h3>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Employee Name &amp; ID:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                {employeeDisplay || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Department:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.department || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Designation:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.designation || "\u00A0"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Leave Details */}
        <div className="mb-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            2. Leave Details
          </h3>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline flex-wrap gap-y-1">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Leave Type:</span>
              {isBlank ? (
                <div className="flex-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-800 pt-0.5">
                  {leaveTypes.map((lt) => (
                    <span key={lt} className="inline-flex items-center gap-1">
                      <span className="inline-block h-3.5 w-3.5 border border-slate-500 rounded-[2px]" />
                      {lt}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                  {app.leave_type || "\u00A0"}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700 shrink-0">• Start Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : formatHrPrintDate(app.start_date) || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700 shrink-0">• End Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : formatHrPrintDate(app.end_date) || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-24 font-semibold text-slate-700 shrink-0">• Total Days:</span>
                <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 min-h-[24px] text-slate-900">
                  {!isBlank && app.number_of_days > 0 ? `${app.number_of_days} Day(s)` : "\u00A0"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Reason for Leave:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                {isBlank ? "\u00A0" : cleanHrPrintText(app.reason_for_leave) || "\u00A0"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 3: Contact & Emergency Contact Information */}
        <div className="mb-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            3. Contact &amp; Emergency Details (While on Leave)
          </h3>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-32 font-semibold text-slate-700 shrink-0">• Phone Number:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.phone_number || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Email:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.email_address || "\u00A0"}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-36 font-semibold text-slate-700 shrink-0">• Emergency Contact:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.emergency_contact_name || "\u00A0"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-32 font-semibold text-slate-700 shrink-0">• Emergency Phone:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {isBlank ? "\u00A0" : app.emergency_contact_phone || "\u00A0"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 4: Employee Signature */}
        <div className="mb-5 space-y-2 pt-2 border-t border-slate-200">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
            4. Employee Declaration &amp; Signature
          </h3>
          <p className="text-xs text-slate-600">
            I confirm that the information above is accurate and that I will resume duty on the next working day after my leave ends.
          </p>
          <div className="grid grid-cols-2 gap-6 pt-3 text-sm">
            <div className="flex items-baseline">
              <span className="w-36 font-semibold text-slate-700 shrink-0">• Employee Signature:</span>
              <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-16 font-semibold text-slate-700 shrink-0">• Date:</span>
              <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* Section 5: Supervisor Approval (Empty lines for real handwritten name & signature) */}
        <div className="mb-5 space-y-2 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
              5. Supervisor Approval
            </h3>
            {!isBlank && app.supervisor_approval.status === "approved" ? (
              <span className="text-xs font-bold text-emerald-700 uppercase flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> Approved
              </span>
            ) : (
              <span className="text-xs text-slate-600 flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Approved
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Rejected
                </span>
              </span>
            )}
          </div>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Supervisor Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                {supervisorName || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-6">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Signature:</span>
                <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
              </div>
              <div className="flex items-baseline">
                <span className="w-16 font-semibold text-slate-700 shrink-0">• Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {!isBlank && app.supervisor_approval.status !== "pending"
                    ? formatHrPrintDate(app.supervisor_approval.date) || "\u00A0"
                    : "\u00A0"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• Remarks / Comments:</span>
              <span className="flex-1 border-b border-slate-400 text-xs px-2 py-0.5 min-h-[22px] text-slate-800">
                {supervisorComments || "\u00A0"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 6: HR Approval (Empty lines for real handwritten name & signature) */}
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
              6. Human Resources Verification &amp; Approval
            </h3>
            {!isBlank && app.hr_approval.status === "approved" ? (
              <span className="text-xs font-bold text-emerald-700 uppercase flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> Approved by HR
              </span>
            ) : (
              <span className="text-xs text-slate-600 flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Approved
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-3 w-3 border border-slate-500 rounded-[2px]" /> Rejected
                </span>
              </span>
            )}
          </div>
          <div className="space-y-3 pt-1.5 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• HR Representative Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                {hrName || "\u00A0"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-6">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700 shrink-0">• Signature:</span>
                <span className="flex-1 border-b border-slate-400 px-2 py-0.5 min-h-[24px]">&nbsp;</span>
              </div>
              <div className="flex items-baseline">
                <span className="w-16 font-semibold text-slate-700 shrink-0">• Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 min-h-[24px] text-slate-900">
                  {!isBlank && app.hr_approval.status !== "pending"
                    ? formatHrPrintDate(app.hr_approval.date) || "\u00A0"
                    : "\u00A0"}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700 shrink-0">• HR Remarks:</span>
              <span className="flex-1 border-b border-slate-400 text-xs px-2 py-0.5 min-h-[22px] text-slate-800">
                {hrComments || "\u00A0"}
              </span>
            </div>
          </div>
        </div>

        {/* Official Footer */}
        <div className="mt-10 pt-3 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider">
          Tanzania Employment and Labour Relations Act (ELRA) No. 6 of 2004 Compliance • Confidential Staff Document
        </div>
      </div>
    </div>
  );
}
